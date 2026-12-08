/* IndexedDB keeps the working copy and attached files in this browser. */
const studioDraft = (() => {
  const sections = new Map();
  const pending = new Set();
  const revisions = new Map();
  const fileCopies = new WeakMap();
  let db;
  let ready = false;
  let queued = false;
  let stamp = 0;
  const journalPrefix = 'panda-karaoke-pending:';

  function status(message, error = false) {
    const element = document.getElementById('local-draft-status');
    if (!element) return;
    if (element.textContent !== message) element.textContent = message;
    element.hidden = false;
    element.classList.toggle('draft-error', error);
  }

  function flush() {
    queued = false;
    if (!ready || !db || !pending.size) return;
    const keys = [...pending];
    pending.clear();
    for (const key of keys) {
      const revision = revisions.get(key);
      write(key, revision);
    }
  }

  function journalFile(value) {
    return value?.bytes instanceof ArrayBuffer && typeof value.name === 'string';
  }

  function journalSnapshot(key, envelope) {
    try {
      localStorage.setItem(journalPrefix + key, JSON.stringify(envelope, (_, value) => {
        if (!journalFile(value)) return value;
        const { name, type, lastModified, bytes } = value;
        return { pendingFile: true, name, type, lastModified, size: bytes.byteLength };
      }));
    } catch {
      // IndexedDB is the main store. Its write can still succeed if localStorage is full.
    }
  }

  function readJournal(key) {
    try {
      return JSON.parse(localStorage.getItem(journalPrefix + key));
    } catch {
      return null;
    }
  }

  function recoverJournal(value, previous, missing) {
    if (value?.pendingFile) {
      if (journalFile(previous) && value.name === previous.name && value.type === previous.type
          && value.lastModified === previous.lastModified && value.size === previous.bytes.byteLength) return previous;
      missing.file = true;
      return undefined;
    }
    if (Array.isArray(value)) return value.map((item, index) => recoverJournal(item, previous?.[index], missing));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([field, item]) =>
        [field, recoverJournal(item, previous?.[field], missing)]));
    }
    return value;
  }

  async function write(key, revision) {
    try {
      const captured = sections.get(key).capture();
      const snapshot = captured instanceof Promise ? await captured : captured;
      if (revision !== revisions.get(key)) return;
      stamp = Math.max(Date.now(), stamp + 1);
      const envelope = { at: stamp, snapshot };
      journalSnapshot(key, envelope);
      const transaction = db.transaction('sections', 'readwrite');
      transaction.oncomplete = () => {
        if (readJournal(key)?.at === envelope.at) {
          try { localStorage.removeItem(journalPrefix + key); } catch {}
        }
        if (revision === revisions.get(key)) status('Черновик сохранён в этом браузере.');
      };
      transaction.onabort = () => status('Не удалось сохранить черновик в браузере.', true);
      transaction.objectStore('sections').put(envelope, key);
    } catch {
      status('Не удалось сохранить черновик в браузере.', true);
    }
  }

  function save(key) {
    if (!ready || !db) return;
    revisions.set(key, (revisions.get(key) || 0) + 1);
    pending.add(key);
    if (!queued) {
      queued = true;
      queueMicrotask(flush);
    }
  }

  function open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('panda-karaoke-drafts', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('sections');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Draft storage is blocked.'));
    });
  }

  function read(key) {
    return new Promise((resolve, reject) => {
      const request = db.transaction('sections').objectStore('sections').get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function restore() {
    const workspace = document.querySelector('main');
    workspace.inert = true;
    try {
      try {
        db = await open();
      } catch {
        status('Хранилище браузера недоступно. Черновик не сохранится.', true);
      }
      let restored = false;
      let failed = false;
      const missing = { file: false };
      const stored = await Promise.allSettled([...sections.keys()].map(key => db ? read(key) : undefined));
      let index = 0;
      for (const [key, section] of sections) {
        const record = stored[index++];
        try {
          const saved = record.value;
          const previous = saved?.at ? saved.snapshot : saved;
          const journal = readJournal(key);
          const snapshot = journal?.at > (saved?.at || 0)
            ? recoverJournal(journal.snapshot, previous, missing) : previous;
          await section.restore(snapshot);
          restored ||= snapshot !== undefined;
          failed ||= record.status === 'rejected';
        } catch {
          failed = true;
        }
      }
      if (failed) status('Не удалось восстановить часть черновика.', true);
      else if (missing.file) status('Черновик восстановлен. Один из файлов нужно прикрепить заново.', true);
      else if (restored) status('Черновик восстановлен.');
    } finally {
      ready = true;
      workspace.inert = false;
    }
  }

  function captureFile(file) {
    if (!file) return undefined;
    if (!fileCopies.has(file)) {
      // WebKit can reject File and Blob values in IndexedDB. Store bytes and metadata explicitly.
      const copy = file.arrayBuffer().then(bytes => {
        const saved = { bytes, name: file.name, type: file.type, lastModified: file.lastModified };
        fileCopies.set(file, saved);
        return saved;
      }).catch(error => {
        fileCopies.delete(file);
        throw error;
      });
      fileCopies.set(file, copy);
    }
    return fileCopies.get(file);
  }

  function attachFiles(state, files) {
    const keys = Object.keys(files);
    return keys.some(key => files[key] instanceof Promise)
      ? Promise.all(keys.map(key => files[key])).then(values => {
        keys.forEach((key, index) => { state[key] = values[index]; });
        return state;
      })
      : Object.assign(state, files);
  }

  function restoreFileValue(saved) {
    if (!saved || saved instanceof File) return saved;
    return new File([saved.bytes], saved.name, { type: saved.type, lastModified: saved.lastModified });
  }

  function restoreFile(input, saved) {
    const selection = new DataTransfer();
    const file = restoreFileValue(saved);
    if (file) selection.items.add(file);
    input.files = selection.files;
    if (file && saved?.bytes) fileCopies.set(input.files[0], saved);
  }

  window.addEventListener('pagehide', flush);
  return {
    register: (key, capture, restore) => sections.set(key, { capture, restore }),
    save,
    restore,
    captureFile,
    attachFiles,
    restoreFileValue,
    restoreFile,
  };
})();
