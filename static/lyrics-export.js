'use strict';

const saveLyricExport = (() => {
  const wordType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const readWrite = { mode: 'readwrite' };
  const maxDocumentSize = 8 * 1024 * 1024;
  const folderKey = 'folder';
  const memory = new Map();
  let database;
  let dialogOpen = false;

  function openDatabase() {
    database ??= new Promise(resolve => {
      try {
        const request = indexedDB.open('panda-karaoke-lyric-exports', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('destinations');
        request.onsuccess = () => resolve(request.result);
        request.onerror = request.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return database;
  }

  async function storedDestination(key) {
    if (memory.has(key)) return memory.get(key);
    const db = await openDatabase();
    if (!db) return null;
    return new Promise(resolve => {
      const request = db.transaction('destinations').objectStore('destinations').get(key);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => resolve(null);
    });
  }

  async function rememberDestination(key, value) {
    memory.set(key, value);
    const db = await openDatabase();
    if (!db) return;
    await new Promise(resolve => {
      const transaction = db.transaction('destinations', 'readwrite');
      transaction.oncomplete = transaction.onabort = resolve;
      try {
        transaction.objectStore('destinations').put(value, key);
      } catch {
        resolve();
      }
    });
  }

  function downloadCopy(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function storedFile(directory, filename) {
    try {
      return await directory.getFileHandle(filename);
    } catch (error) {
      if (error.name === 'NotFoundError') return null;
      throw error;
    }
  }

  async function fileVersion(file) {
    if (file.size > maxDocumentSize) throw new Error('Файл слишком большой для проверки версии.');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
    return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async function documentMetadata(file) {
    if (file.size > maxDocumentSize) throw new Error('Файл слишком большой для проверки метаданных.');
    const input = new FormData();
    input.set('file', file);
    const response = await fetch('/api/lyrics-tools/document-metadata', { method: 'POST', body: input });
    if (!response.ok) throw new Error('Не удалось проверить метаданные DOCX.');
    return (await response.json()).metadata ?? null;
  }

  async function writeDocument(handle, blob, expectedVersion) {
    const stream = await handle.createWritable({ mode: 'exclusive' });
    try {
      await stream.write(blob);
      if (await fileVersion(await handle.getFile()) !== expectedVersion) {
        throw new Error('Файл изменился во время записи. Проверь его и подтверди замену снова.');
      }
      await stream.close();
    } catch (error) {
      await stream.abort().catch(() => {});
      throw error;
    }
  }

  function openSaveDialog(filename) {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-labelledby', 'lyric-export-title');
    dialog.setAttribute('aria-describedby', 'lyric-export-description');
    dialog.innerHTML = `
      <h2 id="lyric-export-title">Сохранить текст DOCX</h2>
      <p class="lyric-export-filename"></p>
      <p id="lyric-export-description" role="status"></p>
      <div class="dialog-actions">
        <button type="button" data-export-pick-file hidden>Выбрать прежний DOCX…</button>
        <button type="button" data-export-folder>Выбрать папку…</button>
        <button type="button" data-export-copy>Скачать копию</button>
        <button type="button" data-export-cancel>Отмена</button>
        <button class="primary" type="button" data-export-action hidden></button>
      </div>`;
    dialog.querySelector('.lyric-export-filename').textContent = filename;
    document.body.append(dialog);
    return dialog;
  }

  return async (blob, filename, metadata) => {
    if (!metadata?.trackId || !metadata.stage || typeof window.showDirectoryPicker !== 'function') {
      downloadCopy(blob, filename);
      return true;
    }
    if (dialogOpen) return false;
    dialogOpen = true;

    const key = JSON.stringify([metadata.trackId, metadata.stage]);
    const dialog = openSaveDialog(filename);
    const description = dialog.querySelector('#lyric-export-description');
    const fileButton = dialog.querySelector('[data-export-pick-file]');
    const folderButton = dialog.querySelector('[data-export-folder]');
    const copyButton = dialog.querySelector('[data-export-copy]');
    const cancelButton = dialog.querySelector('[data-export-cancel]');
    const primary = dialog.querySelector('[data-export-action]');
    const buttons = [...dialog.querySelectorAll('button')];
    const closed = new Promise(resolve => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'saved'), { once: true });
    });
    let remembered = null;
    let folder = null;
    let working = false;

    function note(value) {
      description.textContent = value;
    }

    function run(action) {
      return async () => {
        if (working) return;
        working = true;
        buttons.forEach(button => { button.disabled = true; });
        try {
          await action();
        } catch (error) {
          if (error.name === 'AbortError') return;
          if (error.name === 'SecurityError') {
            note('Браузер ограничил доступ к файлам. Выбери другую папку или скачай копию.');
          } else if (error.name === 'NotAllowedError') {
            note('Доступ к сохранению не предоставлен. Выбери другую папку или скачай копию.');
          } else note(error.message || 'Не удалось сохранить файл.');
        } finally {
          working = false;
          buttons.forEach(button => { button.disabled = false; });
        }
      };
    }

    function offer(label, action) {
      primary.hidden = !action;
      primary.textContent = label;
      primary.onclick = action ? run(action) : null;
    }

    function sameTrack(other) {
      return other?.trackId === metadata.trackId && other.stage === metadata.stage;
    }

    async function finish(handle, directory) {
      const digest = await fileVersion(blob);
      await rememberDestination(key, { handle, directory, digest });
      dialog.close('saved');
    }

    async function offerReplacement(handle, directory, allowLegacy, prefix = '', knownFile = null, knownMetadata = undefined) {
      const file = knownFile ?? await handle.getFile();
      const previous = knownMetadata === undefined ? await documentMetadata(file) : knownMetadata;
      if (previous ? !sameTrack(previous) : !allowLegacy || file.name !== filename) {
        offer('', null);
        note(`«${file.name}» относится к другому треку или варианту. Выбери другой файл или скачай копию.`);
        return;
      }

      const digest = await fileVersion(file);
      if (previous?.revision === metadata.revision && remembered?.digest === digest) {
        note(`${prefix}В файле «${file.name}» уже сохранена эта редакция.`);
        offer('Готово', () => dialog.close('saved'));
        return;
      }
      let summary = 'Текущая редакция отличается от сохранённой.';
      if (!previous) summary = 'В старом файле нет данных о треке. Замена предложена по имени файла.';
      else if (remembered?.digest && remembered.digest !== digest) summary = 'Файл редактировали вне студии.';
      else if (previous.revision === metadata.revision) summary = 'В файле уже сохранена эта редакция.';
      else if (previous.sourceRevision && metadata.sourceRevision && previous.sourceRevision !== metadata.sourceRevision) {
        summary = 'Исходный текст изменился с прошлого сохранения.';
      }
      note(`${prefix}Прежний файл «${file.name}». ${summary}`);
      offer('Заменить файл', async () => {
        if (await handle.requestPermission(readWrite) !== 'granted') throw new DOMException('Доступ запрещён', 'NotAllowedError');
        if (await fileVersion(await handle.getFile()) !== digest) {
          await offerReplacement(handle, directory, allowLegacy, 'Файл изменился после проверки. ');
          return;
        }
        try {
          await writeDocument(handle, blob, digest);
        } catch (error) {
          if (await fileVersion(await handle.getFile()) === digest) throw error;
          await offerReplacement(handle, directory, allowLegacy, 'Файл изменился во время записи. ');
          return;
        }
        await finish(handle, directory);
      });
    }

    async function recoverRenamedFile(directory) {
      let found = null;
      let scanned = 0;
      for await (const entry of directory.values()) {
        if (entry.kind !== 'file' || !/\.docx$/i.test(entry.name)) continue;
        if (++scanned > 40) return null;
        try {
          const file = await entry.getFile();
          if (file.size > maxDocumentSize) continue;
          const previous = await documentMetadata(file);
          if (!sameTrack(previous)) continue;
          if (found) return null;
          found = { entry, file, previous };
        } catch {
          // Other Word documents can use formatting or packaging outside the studio.
        }
      }
      return found;
    }

    async function offerFolder(directory, tryRenamed = false) {
      folder = directory;
      const existing = await storedFile(directory, filename);
      if (existing) {
        await offerReplacement(existing, directory, true);
        return;
      }
      if (tryRenamed) {
        note('Ищу прежний DOCX в выбранной папке…');
        const renamed = await recoverRenamedFile(directory);
        if (renamed) {
          await offerReplacement(renamed.entry, directory, false, '', renamed.file, renamed.previous);
          return;
        }
      }

      note(`Новый файл будет сохранён в папке «${directory.name}».`);
      offer('Сохранить в папку', async () => {
        if (await directory.requestPermission(readWrite) !== 'granted') throw new DOMException('Доступ запрещён', 'NotAllowedError');
        const appeared = await storedFile(directory, filename);
        if (appeared) {
          await offerReplacement(appeared, directory, true);
          return;
        }
        const handle = await directory.getFileHandle(filename, { create: true });
        const file = await handle.getFile();
        if (file.size) {
          await offerReplacement(handle, directory, true);
          return;
        }
        await writeDocument(handle, blob, await fileVersion(file));
        await finish(handle, directory);
      });
    }

    const chooseFolder = async () => {
      const selected = await window.showDirectoryPicker({ id: 'panda-lyric-exports', ...readWrite });
      await rememberDestination(folderKey, selected);
      await offerFolder(selected, Boolean(remembered));
    };

    async function useSavedFolder(tryRenamed) {
      if (!folder) {
        note('Выбери рабочую папку. Студия сможет найти этот DOCX при следующем сохранении.');
        offer('', null);
        return;
      }
      if (await folder.queryPermission({ mode: 'read' }) === 'granted') {
        await offerFolder(folder, tryRenamed);
      } else {
        note(`Рабочая папка «${folder.name}». Подтверди доступ, чтобы найти прежний файл.`);
        offer('Проверить папку', async () => {
          if (await folder.requestPermission(readWrite) !== 'granted') throw new DOMException('Доступ запрещён', 'NotAllowedError');
          await offerFolder(folder, tryRenamed);
        });
      }
    }

    async function inspectRemembered() {
      try {
        await offerReplacement(remembered.handle, remembered.directory, false);
      } catch (error) {
        if (error.name !== 'NotFoundError') throw error;
        await useSavedFolder(true);
      }
    }

    folderButton.onclick = run(chooseFolder);
    fileButton.hidden = typeof window.showOpenFilePicker !== 'function';
    fileButton.onclick = run(async () => {
      const [handle] = await window.showOpenFilePicker({
        types: [{ description: 'Документ Word', accept: { [wordType]: ['.docx'] } }],
        multiple: false,
      });
      if (handle) await offerReplacement(handle, null, true);
    });
    copyButton.onclick = () => {
      downloadCopy(blob, filename);
      dialog.close('saved');
    };
    cancelButton.onclick = () => dialog.close();
    dialog.addEventListener('cancel', event => { if (working) event.preventDefault(); });

    try {
      dialog.showModal();
      await run(async () => {
        note('Проверяю прежние сохранения…');
        const [destination, savedFolder] = await Promise.all([storedDestination(key), storedDestination(folderKey)]);
        remembered = destination;
        folder = remembered?.directory ?? savedFolder;
        if (!remembered?.handle) {
          await useSavedFolder(false);
          return;
        }
        if (await remembered.handle.queryPermission({ mode: 'read' }) === 'granted') {
          await inspectRemembered();
        } else {
          note(`Прежний файл «${remembered.handle.name}». Подтверди доступ, чтобы проверить редакцию.`);
          offer('Проверить прежний файл', async () => {
            if (await remembered.handle.requestPermission(readWrite) !== 'granted') throw new DOMException('Доступ запрещён', 'NotAllowedError');
            await inspectRemembered();
          });
        }
      })();
      return await closed;
    } finally {
      dialog.remove();
      dialogOpen = false;
    }
  };
})();
