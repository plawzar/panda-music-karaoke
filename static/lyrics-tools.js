'use strict';

const toolTabs = [...document.querySelectorAll('.studio-tabs [role="tab"]')];
const reviewForm = byId('review-form');
const geniusForm = byId('genius-form');
const reviewFile = byId('review-file');
const reviewSoundToggle = byId('review-sound-toggle');
const geniusResult = byId('genius-result');
const copyGenius = byId('copy-genius');
const geniusGuide = byId('genius-guide');
const reviewResults = byId('review-results');
let reviewing = false;
const reviewSubmit = reviewForm.querySelector('button[type="submit"]');

const reviewSoundKey = 'panda-review-sound';
let reviewSoundEnabled = localStorage.getItem(reviewSoundKey) !== 'off';
let reviewAudioContext;
let reviewSoundBuffer;
let activeReviewCue;

function updateReviewSoundToggle() {
  reviewSoundToggle.setAttribute('aria-pressed', String(reviewSoundEnabled));
  reviewSoundToggle.title = reviewSoundEnabled ? 'Выключить звук проверки' : 'Включить звук проверки';
  reviewSoundToggle.querySelector('use').setAttribute('href', reviewSoundEnabled ? '#icon-volume-2' : '#icon-volume-x');
}

function stopReviewSound() {
  const source = activeReviewCue?.source;
  activeReviewCue = null;
  if (!source) return;
  source.onended = null;
  source.disconnect();
  source.stop();
}

async function prepareReviewSound() {
  try {
    if (!window.AudioContext) return null;
    if (!reviewAudioContext) {
      reviewAudioContext = new AudioContext();
      reviewSoundBuffer = fetch('/static/review-start.mp3').then(async (response) => {
        if (!response.ok) return null;
        return reviewAudioContext.decodeAudioData(await response.arrayBuffer());
      }).catch(() => null);
    }
    if (reviewAudioContext.state !== 'running') await reviewAudioContext.resume();
    return reviewSoundBuffer;
  } catch {
    return null;
  }
}

async function playReviewSound(cue) {
  try {
    const buffer = await prepareReviewSound();
    if (activeReviewCue !== cue || !buffer || reviewAudioContext.state !== 'running') return;
    const source = reviewAudioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(reviewAudioContext.destination);
    source.onended = () => {
      source.disconnect();
      if (activeReviewCue === cue) activeReviewCue = null;
    };
    if (!player.paused) player.pause();
    source.start();
    cue.source = source;
  } catch {
    // Audio is optional, so an unavailable device or decoder cannot fail a review.
  }
}

updateReviewSoundToggle();
reviewSoundToggle.addEventListener('click', () => {
  reviewSoundEnabled = !reviewSoundEnabled;
  if (!reviewSoundEnabled) stopReviewSound();
  else prepareReviewSound();
  localStorage.setItem(reviewSoundKey, reviewSoundEnabled ? 'on' : 'off');
  updateReviewSoundToggle();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopReviewSound();
});
window.addEventListener('pagehide', stopReviewSound);

let recheckReviewResult;

function updateReviewInput() {
  updateTextAction(reviewForm, reviewSubmit, reviewing, Boolean(recheckReviewResult), 'Проверить текст');
}

const pendingTextPastes = new WeakSet();
const processedSources = new WeakMap();
const recheckedResults = new WeakSet();
const resultSelected = new WeakSet();

function setExportMetadata(form, { artist, title }) {
  if (!form.elements.artist) return;
  form.elements.artist.value = artist || '';
  form.elements.name.value = title || '';
}

function fileExportMetadata(file) {
  const stripTextPrefix = (value) => value.replace(/^текст(?:\s+(?:песни|трека))?(?:\s*[:–—-]\s*|\s+)(?=[\p{L}\p{N}«])/iu, '');
  const stem = stripTextPrefix(file.name.replace(/\.(?:docx|txt)$/i, '').trim().replace(/^\d+[\s._-]+/, ''))
    .replace(/\s+[-–—]\s+(?:караоке|текст для синхронизации|текст для Apple Music|текст · (?:вне РФ · оригинал|RU · Clean))$/i, '');
  const match = stem.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  const title = stripTextPrefix(match ? match[2] : stem).trim().replace(/^«(.+)»$/, '$1');
  return { artist: match?.[1].trim(), title };
}

function sourceExportMetadata(form) {
  return { artist: form.elements.artist.value.trim(), title: form.elements.name.value.trim() };
}

function currentTextSource(form) {
  return form.querySelector('input[type="file"]').files[0] || form.elements.text.value.trim();
}

function checksResult(form, available) {
  const source = currentTextSource(form);
  return available && (resultSelected.has(form) || !source || processedSources.get(form) === source);
}

function updateTextAction(form, button, busy, available, initialLabel) {
  const source = currentTextSource(form);
  button.disabled = busy || (!source && !available);
  button.textContent = checksResult(form, available) ? 'Перепроверить результат'
    : available ? 'Заменить и проверить' : initialLabel;
}

function confirmSourceProcessing(form, source, draftChanged) {
  if (!processedSources.has(form)) return true;
  if (processedSources.get(form) !== source) {
    return confirm('Заменить весь исходный текст? После проверки новый результат заменит текущий вместе с ручными правками.');
  }
  return !(draftChanged || recheckedResults.has(form)) || confirm('Проверить исходный текст заново? Ручные правки результата будут заменены.');
}

function submitPastedText(form) {
  const submit = form.querySelector('button[type="submit"]');
  if (!form.elements.text.value.trim()) {
    pendingTextPastes.delete(form);
    return;
  }
  if (submit.disabled) {
    pendingTextPastes.add(form);
    return;
  }
  pendingTextPastes.delete(form);
  form.requestSubmit(submit);
}

function finishTextOperation(form, controller) {
  endOperation(controller);
  if (pendingTextPastes.delete(form) && !controller.signal.aborted) submitPastedText(form);
}

for (const field of document.querySelectorAll('.text-source-field')) {
  const input = field.querySelector('input[type="file"]');
  const text = field.querySelector('textarea');
  const filename = field.querySelector('[data-source-filename]');
  const clear = field.querySelector('[data-source-clear]');
  filename.setAttribute('aria-live', 'polite');

  function showAttachments() {
    filename.textContent = input.files[0]?.name || '';
    filename.title = filename.textContent;
    filename.removeAttribute('data-invalid');
    if (clear) clear.hidden = !input.files.length;
  }

  input.addEventListener('change', () => {
    if (input.files.length) {
      text.value = '';
      setExportMetadata(text.form, fileExportMetadata(input.files[0]));
      resultSelected.delete(text.form);
    }
    showAttachments();
    if (input !== lyricsFile) recordTextChange(field.closest('.text-tool'));
  });
  text.addEventListener('input', () => {
    resultSelected.delete(text.form);
    if (text.form === reviewForm) updateReviewInput();
    if (text.value.trim() && input.files.length) {
      input.value = '';
      input.dispatchEvent(new Event('change'));
    }
    showAttachments();
  });
  clear?.addEventListener('click', () => {
    if (input.disabled) return;
    input.value = '';
    input.dispatchEvent(new Event('change'));
    text.focus();
  });
  if (input === lyricsFile) continue; // The sync screen accepts an audio and lyrics pair anywhere.
  let previousSelection = [];
  input.addEventListener('click', () => {
    previousSelection = [...input.files];
    input.value = '';
  });
  input.addEventListener('cancel', () => {
    const transfer = new DataTransfer();
    for (const file of previousSelection) transfer.items.add(file);
    input.files = transfer.files;
    previousSelection = [];
    showAttachments();
  });
  input.addEventListener('change', () => { previousSelection = []; });
  text.addEventListener('paste', (event) => {
    if (event.clipboardData?.getData('text/plain').trim()) {
      setTimeout(() => submitPastedText(text.form), 0);
    }
  });

  const dropArea = field.closest('.text-tool');
  dropArea.addEventListener('dragover', (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = input.disabled ? 'none' : 'copy';
    field.classList.toggle('is-dragging', !input.disabled);
  });
  dropArea.addEventListener('dragleave', (event) => {
    if (!dropArea.contains(event.relatedTarget)) field.classList.remove('is-dragging');
  });
  dropArea.addEventListener('drop', (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    field.classList.remove('is-dragging');
    if (input.disabled) return;
    const files = event.dataTransfer.files;
    if (files.length !== 1 || !/\.(docx|txt)$/i.test(files[0].name)) {
      filename.textContent = 'Добавь один файл DOCX или TXT.';
      filename.title = '';
      filename.setAttribute('data-invalid', '');
      return;
    }
    input.files = files;
    input.dispatchEvent(new Event('change'));
  });
}

const studioAbout = byId('studio-about');
for (const button of document.querySelectorAll('[data-focus-source]')) {
  button.addEventListener('click', () => button.closest('.text-tool').querySelector('.text-source-field textarea').focus());
}

function revealTextToolResult(tool) {
  if (studio.dataset.tool === tool && matchMedia('(max-width: 700px)').matches) {
    byId('studio-' + tool).querySelector('.text-tool-result').scrollIntoView({ block: 'start' });
  }
}

const textHistories = new Map();
for (const panel of document.querySelectorAll('.text-tool')) {
  const fields = [...panel.querySelectorAll('textarea')];
  const history = { previous: fields.map(field => field.value), fields, undo: [], redo: [] };
  textHistories.set(panel.id.replace('studio-', ''), history);
  panel.addEventListener('input', event => {
    if (fields.includes(event.target)) recordTextChange(panel);
  });
}

function updateTextHistoryButtons() {
  const history = textHistories.get(studio.dataset.tool);
  if (!history) {
    updateControls();
    return;
  }
  back.disabled = !history.undo.length;
  forward.disabled = !history.redo.length;
}

function recordTextChange(panel) {
  const history = textHistories.get(panel.id.replace('studio-', ''));
  if (!history || history.restoring) return;
  const current = history.fields.map(field => field.value);
  if (current.every((value, index) => value === history.previous[index])) return;
  history.undo.push(history.previous);
  if (history.undo.length > 60) history.undo.shift();
  history.previous = current;
  history.redo.length = 0;
  if (!panel.hidden) updateTextHistoryButtons();
}

function replaceHistoryBaseline(field) {
  const panel = field.closest('.text-tool');
  const history = textHistories.get(panel.id.replace('studio-', ''));
  const index = history.fields.indexOf(field);
  for (const snapshot of [...history.undo, ...history.redo, history.previous]) snapshot[index] = field.value;
  history.undo = history.undo.filter(snapshot => snapshot.some((value, i) => value !== history.previous[i]));
  history.redo.length = 0;
  if (!panel.hidden) updateTextHistoryButtons();
}

function moveTextHistory(direction) {
  const history = textHistories.get(studio.dataset.tool);
  if (!history?.[direction].length) return;
  const other = direction === 'undo' ? 'redo' : 'undo';
  history[other].push(history.previous);
  const snapshot = history[direction].pop();
  history.previous = snapshot;
  history.restoring = true;
  try {
    history.fields.forEach((field, index) => {
      if (field.value === snapshot[index]) return;
      field.value = snapshot[index];
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  } finally {
    history.restoring = false;
  }
  updateTextHistoryButtons();
}

back.addEventListener('click', () => moveTextHistory('undo'));
forward.addEventListener('click', () => moveTextHistory('redo'));
document.addEventListener('keydown', event => {
  const history = textHistories.get(studio.dataset.tool);
  if (!history || event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)
      || event.target.matches?.('input, select, [contenteditable="true"]')
      || !['KeyZ', 'KeyY'].includes(event.code)) return;
  event.preventDefault();
  moveTextHistory(event.shiftKey || event.code === 'KeyY' ? 'redo' : 'undo');
});

function openStudioTool(tab) {
  byId(tab.getAttribute('aria-controls')).querySelector('.editor-sidebar').append(studioAbout);
  studio.dataset.tool = tab.dataset.tool;
  reviewSoundToggle.hidden = tab.dataset.tool !== 'review';
  if (reviewSoundToggle.hidden) stopReviewSound();
  else if (reviewSoundEnabled) prepareReviewSound();
  for (const button of toolTabs) {
    const selected = button === tab;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    byId(button.getAttribute('aria-controls')).hidden = !selected;
  }
  updateTextHistoryButtons();
  document.documentElement.classList.remove('file-drag-active');
  for (const field of document.querySelectorAll('.text-source-field.is-dragging')) field.classList.remove('is-dragging');
  for (const button of document.querySelectorAll('[data-use-track]')) button.disabled = !currentStudioText();
  if (tab.dataset.tool === 'distribution') updateDistributionInput();
}

for (const [index, tab] of toolTabs.entries()) {
  tab.addEventListener('click', () => openStudioTool(tab));
  tab.addEventListener('keydown', (event) => {
    const key = event.key;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    const step = key === 'ArrowLeft' ? -1 : 1;
    const next = key === 'Home' ? 0 : key === 'End' ? toolTabs.length - 1
      : (index + step + toolTabs.length) % toolTabs.length;
    openStudioTool(toolTabs[next]);
    toolTabs[next].focus();
  });
}

for (const button of document.querySelectorAll('[data-use-track]')) {
  button.addEventListener('click', () => {
    const track = currentStudioText();
    if (!track) return;
    const form = button.form;
    const input = form.querySelector('input[type="file"]');
    if (input.disabled) return;
    const hasOtherSource = input.files.length || (form.elements.text.value.trim() && form.elements.text.value !== track.text);
    if (hasOtherSource && !confirm('Заменить исходник текстом из трека «' + track.name + '»? Готовый результат пока останется прежним.')) return;
    setExportMetadata(form, { artist: track.artist, title: track.name });
    form.elements.text.value = track.text;
    form.elements.text.dispatchEvent(new Event('input', { bubbles: true }));
    form.elements.text.focus();
    if (form === distributionForm) showStatus('distribution-source-status', 'Источник: трек «' + track.name + '».');
  });
}

async function requestLyricsTool(tool, body, signal) {
  const response = await fetch('/api/lyrics-tools/' + tool, { method: 'POST', body, signal });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(typeof error.detail === 'string' ? error.detail : 'Не удалось обработать текст.');
  }
  return response.json();
}

function makeLyricDocx(data) {
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

const reviewNotes = byId('review-notes');
const reviewNotesContent = byId('review-notes-content');

function reviewEditorRows(editor) {
  const rows = [[]];
  function read(node, color = null) {
    if (node.nodeType === Node.TEXT_NODE) {
      node.data.split('\n').forEach((text, index) => {
        if (index) rows.push([]);
        if (text) rows.at(-1).push([text, color]);
      });
      return;
    }
    if (node.tagName === 'BR') {
      if (node.nextSibling) rows.push([]);
      return;
    }
    if (node.matches?.('div, p') && (node.previousSibling || rows.at(-1).length)) rows.push([]);
    const mark = node.dataset?.reviewColor;
    for (const child of node.childNodes) read(child, mark || color);
  }
  for (const child of editor.childNodes) read(child);
  return rows;
}

function showReviewTrack(result, drafts = [], initialVersion = 0) {
  const card = document.createElement('article');
  const title = document.createElement('h3');
  const exportMetadata = result.exportMetadata || { title: result.name };
  title.textContent = [exportMetadata.artist, exportMetadata.title].filter(Boolean).join(' — ') || result.name;
  const previewControls = document.createElement('div');
  previewControls.className = 'review-preview-controls';
  previewControls.setAttribute('role', 'group');
  previewControls.setAttribute('aria-label', 'Версии документа');
  const preview = document.createElement('div');
  preview.className = 'review-preview';
  preview.contentEditable = 'true';
  preview.setAttribute('role', 'textbox');
  preview.setAttribute('aria-multiline', 'true');
  preview.addEventListener('paste', (event) => {
    event.preventDefault();
    document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
  });
  preview.addEventListener('drop', (event) => event.preventDefault());
  let activeVersion;
  preview.addEventListener('input', () => {
    card.dataset.edited = '';
    resultSelected.add(reviewForm);
    updateReviewInput();
    drafts[activeVersion] = { markup: preview.innerHTML, rows: reviewEditorRows(preview) };
  });
  const previews = [];
  const links = result.documents.map((file, index) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(makeLyricDocx(file.data));
    const label = index === 0 ? 'Для площадок вне СНГ (Оригинал)' : 'Для площадок СНГ (Clean)';
    const purpose = index === 0 ? 'текст · вне РФ · оригинал' : 'текст · RU · Clean';
    link.download = trackDownloadName(exportMetadata, purpose, 'docx');
    link.className = 'review-download';
    link.title = 'Скачать DOCX';
    link.setAttribute('aria-label', 'Скачать ' + label);
    link.append(studioIcon('download'));
    link.addEventListener('click', async (event) => {
      const metadata = currentTextSource(reviewForm) === processedSources.get(reviewForm)
        ? sourceExportMetadata(reviewForm) : exportMetadata;
      link.download = trackDownloadName(metadata, purpose, 'docx');
      const draft = drafts[index];
      if (!draft) return;
      event.preventDefault();
      try {
        const response = await fetch('/api/lyrics-tools/review/document', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft.rows),
        });
        if (!response.ok) throw new Error('Не удалось скачать отредактированный текст.');
        const url = URL.createObjectURL(makeLyricDocx((await response.json()).data));
        const download = document.createElement('a');
        download.href = url;
        download.download = link.download;
        download.click();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
      } catch (error) {
        showStatus('review-status', error.message, true);
      }
    });
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = index === 0 ? 'Оригинал · вне СНГ' : 'Clean · строгий';
    button.setAttribute('aria-label', label);
    button.addEventListener('click', () => {
      showPreview(index);
      preview.focus({ preventScroll: true });
    });
    previews.push(button);
    const version = document.createElement('div');
    version.className = 'review-version';
    version.append(button, link);
    previewControls.append(version);
    return link;
  });
  function showPreview(index) {
    if (activeVersion === index) return;
    activeVersion = index;
    previews.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    preview.setAttribute('aria-label', links[index].download);
    if (drafts[index]) {
      preview.innerHTML = drafts[index].markup;
      preview.scrollTop = 0;
      return;
    }
    preview.replaceChildren(...(result.documents[index].lines || []).map((line) => {
      const row = document.createElement('div');
      for (const [text, flagged] of line) {
        if (flagged) {
          const span = document.createElement('mark');
          span.className = 'review-highlight-' + flagged;
          span.dataset.reviewColor = flagged;
          span.textContent = text;
          row.append(span);
        } else row.append(text);
      }
      if (!row.hasChildNodes()) row.append(document.createElement('br'));
      return row;
    }));
    preview.scrollTop = 0;
  }
  if (previews.length) showPreview(initialVersion);
  recheckReviewResult = () => {
    if (reviewing) return;
    const version = activeVersion;
    const rows = drafts[version]?.rows || result.documents[version].lines;
    const text = rows.map(row => row.map(([part]) => part).join('')).join('\n');
    if (!text.trim()) {
      showStatus('review-status', 'В выбранной версии нет текста для проверки.', true);
      return;
    }
    if (version === 0 && drafts[1] && !confirm('Перепроверить «Оригинал»? Ручные правки версии Clean будут заменены.')) return;
    runReview(null, {
      text, exportMetadata, version,
      show: version === 0 ? showReviewTrack : (checked) => showReviewTrack({
        ...checked, documents: [result.documents[0], checked.documents[1]],
      }, [drafts[0]], 1),
    });
  };
  card.append(title, previewControls, preview);
  reviewNotesContent.replaceChildren();
  const labels = {
    red: 'Красным — упоминания, удалённые из строгого Clean',
    yellow: 'Жёлтым — проверь контекст, фрагменты сохранены в Clean',
    gray: 'Explicit · серым, сохранено в обеих версиях',
  };
  for (const [color, label] of Object.entries(labels)) {
    const words = result.marked.filter(item => item.color === color);
    if (!words.length) continue;
    const marked = document.createElement('p');
    marked.textContent = label + ': ' + words.map(({ text, count }) => `«${text}»${count > 1 ? ` ×${count}` : ''}`).join(', ');
    marked.className = 'text-source';
    reviewNotesContent.append(marked);
  }
  if (result.title_mentions?.length) {
    const titleNote = document.createElement('p');
    titleNote.className = 'text-source';
    titleNote.textContent = 'Проверь название трека: ' + result.title_mentions.map(text => '«' + text + '»').join(', ') + '.';
    reviewNotesContent.append(titleNote);
  }
  if (!result.marked.some(({ color }) => color !== 'gray') && !result.title_mentions?.length) {
    const message = document.createElement('p');
    message.textContent = 'Наркотики: совпадений по словарю нет';
    message.className = 'text-source';
    reviewNotesContent.prepend(message);
  }
  if (result.suggestions?.length) {
    const suggestions = document.createElement('details');
    const heading = document.createElement('summary');
    heading.className = 'icon-summary attention-summary';
    heading.append(studioIcon('chevron-down'), 'На ручную проверку (' + result.suggestions.length + ')');
    const list = document.createElement('ul');
    for (const { line, text, reason } of result.suggestions) {
      const item = document.createElement('li');
      item.textContent = 'Строка ' + line + ' · «' + text + '» · ' + reason;
      list.append(item);
    }
    suggestions.append(heading, list);
    reviewNotesContent.append(suggestions);
  }
  if (result.marked.some(item => item.color !== 'gray') || result.title_mentions?.length) {
    const note = document.createElement('p');
    note.textContent = 'Перед отправкой в РФ сверь упоминания с аудио и названием релиза. Версия Clean — текстовый черновик. Решение о размещении принимает площадка.';
    note.className = 'text-source';
    reviewNotesContent.append(note);
  }
  for (const link of reviewResults.querySelectorAll('.review-download')) URL.revokeObjectURL(link.href);
  reviewResults.replaceChildren(card);
  reviewNotes.hidden = !reviewNotesContent.childElementCount;
}

async function runReview(file, resultInput) {
  if (reviewing) return;
  const source = file || reviewForm.elements.text.value.trim();
  if (!resultInput && !confirmSourceProcessing(reviewForm, source, Boolean(reviewResults.querySelector('[data-edited]')))) return;
  const currentPreview = reviewResults.querySelector('.review-preview');
  let changedDuringReview = false;
  const trackEdit = () => { changedDuringReview = true; };
  currentPreview?.addEventListener('input', trackEdit);
  reviewing = true;
  reviewFile.disabled = true;
  updateReviewInput();
  const controller = beginOperation(reviewSubmit, resultInput ? 'Перепроверяю выбранную версию…' : 'Проверяю текст…');
  const { signal } = controller;
  const data = new FormData();
  const exportMetadata = resultInput?.exportMetadata ?? sourceExportMetadata(reviewForm);
  data.set('name', exportMetadata.title);
  if (file) data.set('file', file);
  else data.set('text', resultInput?.text ?? reviewForm.elements.text.value);
  showStatus('review-status', '');
  let cue;
  let reviewSucceeded = false;
  try {
    stopReviewSound();
    if (reviewSoundEnabled && studio.dataset.tool === 'review' && !document.hidden) {
      cue = {};
      activeReviewCue = cue;
      void playReviewSound(cue);
    }
    const checker = await fetch('/api/lyrics-tools/review', { signal });
    if (!checker.ok || (await checker.json()).policyVersion !== 9) {
      throw new Error('Студия запущена со старым проверщиком. Перезапусти её, чтобы использовать словарь.');
    }
    const result = await requestLyricsTool('review', data, signal);
    signal.throwIfAborted();
    result.exportMetadata = { ...exportMetadata, title: exportMetadata.title || result.name };
    if (!Array.isArray(result.suggestions)) {
      throw new Error('Студия запущена со старым проверщиком. Перезапусти её, чтобы использовать словарь.');
    }
    if (changedDuringReview) {
      showStatus('review-status', 'Результат изменился во время проверки. Твои правки сохранены.');
      return;
    }
    if (resultInput) {
      resultInput.show(result);
      recheckedResults.add(reviewForm);
      showStatus('review-status', resultInput.version ? 'Версия Clean перепроверена.' : 'Оригинал перепроверен. Версия Clean обновлена.');
    }
    else {
      showReviewTrack(result);
      processedSources.set(reviewForm, source);
      recheckedResults.delete(reviewForm);
    }
    revealTextToolResult('review');
    reviewSucceeded = true;
  } catch (error) {
    showStatus('review-status', signal.aborted ? 'Проверка остановлена.' : error.message, !signal.aborted);
  } finally {
    // Let an audible start cue finish, but cancel playback still waiting for the MP3.
    if (cue && activeReviewCue === cue && (!reviewSucceeded || !cue.source)) stopReviewSound();
    currentPreview?.removeEventListener('input', trackEdit);
    reviewing = false;
    reviewFile.disabled = false;
    updateReviewInput();
    finishTextOperation(reviewForm, controller);
  }
}

reviewFile.addEventListener('change', () => {
  const [file] = reviewFile.files;
  if (!file) return;
  runReview(file);
});
reviewForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (reviewSubmit.disabled) return;
  if (checksResult(reviewForm, Boolean(recheckReviewResult))) recheckReviewResult();
  else runReview(reviewFile.files[0]);
});

const distributionForm = byId('distribution-form');
const distributionFile = distributionForm.elements.file;
const distributionResult = byId('distribution-result');
const distributionSubmit = distributionForm.querySelector('button[type="submit"]');
const distributionActions = byId('distribution-actions');
let distributionDocument;

function updateDistributionInput() {
  updateTextAction(distributionForm, distributionSubmit, distributionFile.disabled,
    Boolean(distributionResult.value.trim()), 'Проверить и оформить текст');
  distributionForm.querySelector('[data-use-track]').disabled = distributionFile.disabled || !currentStudioText();
}

distributionForm.elements.text.addEventListener('input', () => {
  showStatus('distribution-source-status', '');
  updateDistributionInput();
});
distributionFile.addEventListener('change', () => {
  showStatus('distribution-source-status', '');
  updateDistributionInput();
  if (distributionFile.files.length && !distributionSubmit.disabled) distributionForm.requestSubmit(distributionSubmit);
});
updateDistributionInput();

const distributionCheck = byId('distribution-check');

const distributionSuggestions = byId('distribution-suggestions');
const distributionSuggestionList = byId('distribution-suggestion-list');
const applyDistributionSuggestions = byId('apply-distribution-suggestions');

function showSuggestionChange(container, before, after) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let suffix = 0;
  while (suffix < before.length - start && suffix < after.length - start
      && before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix++;
  function appendVersion(value, tag) {
    const end = value.length - suffix;
    container.append('«' + value.slice(0, start));
    if (end > start) {
      const highlight = document.createElement(tag);
      highlight.className = 'proofreading-' + tag;
      highlight.textContent = value.slice(start, end);
      container.append(highlight);
    }
    container.append(value.slice(end) + '»');
  }
  appendVersion(before, 'del');
  container.append(' → ');
  appendVersion(after, 'mark');
}

function showProofreading(suggestions) {
  if (!suggestions.length) {
    distributionCheck.hidden = true;
    distributionSuggestionList.replaceChildren();
    distributionResult.oninput = null;
    applyDistributionSuggestions.onclick = null;
    showStatus('distribution-status', 'Орфографических и пунктуационных правок не предложено.');
    return;
  }
  const pending = new Set();
  function applySuggestions(entries) {
    const rows = distributionResult.value.split('\n');
    let applied = 0;
    let skipped = 0;
    for (const entry of entries) {
      const { line, before, text } = entry;
      if (rows[line - 1] === text) continue;
      if (rows[line - 1] !== before) {
        skipped++;
        continue;
      }
      rows[line - 1] = text;
      applied++;
    }
    if (applied) {
      distributionResult.value = rows.join('\n');
      distributionResult.dispatchEvent(new Event('input', { bubbles: true }));
    }
    updateSuggestionButtons();
    const skipNote = skipped ? ' Изменённые вручную строки пропущены (' + skipped + ').' : '';
    showStatus('distribution-status', 'Применено правок: ' + applied + '.' + skipNote);
  }

  distributionSuggestions.open = false;
  byId('distribution-suggestions-label').textContent = 'Предложенные правки (' + suggestions.length + ')';
  distributionSuggestionList.replaceChildren();
  for (const suggestion of suggestions) {
    const { line, before, text, reason } = suggestion;
    const item = document.createElement('li');
    const description = document.createElement('p');
    description.append('Строка ' + line + ' · ');
    showSuggestionChange(description, before, text);
    if (reason) description.append('. ' + reason);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'compact-button';
    button.textContent = 'Применить';
    button.setAttribute('aria-label', 'Применить правку к строке ' + line);
    const entry = { ...suggestion, button };
    pending.add(entry);
    button.addEventListener('click', () => applySuggestions([entry]));
    item.append(description, button);
    distributionSuggestionList.append(item);
  }
  function updateSuggestionButtons() {
    const rows = distributionResult.value.split('\n');
    for (const pendingEntry of pending) {
      const { line, text, button } = pendingEntry;
      const applied = rows[line - 1] === text;
      const stale = rows[line - 1] !== pendingEntry.before;
      button.disabled = applied || stale;
      button.textContent = applied ? 'Применено' : stale ? 'Строка изменена' : 'Применить';
    }
    applyDistributionSuggestions.disabled = [...pending].every(entry => entry.button.disabled);
  }
  distributionResult.oninput = updateSuggestionButtons;
  updateSuggestionButtons();
  applyDistributionSuggestions.onclick = () => applySuggestions(pending);
  distributionCheck.hidden = false;
  showStatus('distribution-status', '');
}

distributionForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (distributionSubmit.disabled) return;
  if (checksResult(distributionForm, Boolean(distributionResult.value.trim()))) return recheckDistribution();
  const previousText = distributionResult.value;
  const source = distributionFile.files[0] || distributionForm.elements.text.value.trim();
  if (!confirmSourceProcessing(distributionForm, source, distributionDocument && previousText !== distributionDocument.text)) return;
  const exportMetadata = sourceExportMetadata(distributionForm);
  const data = new FormData(distributionForm);
  if (!distributionFile.files.length) data.delete('file');
  const controller = beginOperation(distributionSubmit, 'Оформляю текст…');
  const { signal } = controller;
  distributionFile.disabled = true;
  updateDistributionInput();
  let formatted = false;
  showStatus('distribution-status', '');
  try {
    const result = await requestLyricsTool('distribution', data, signal);
    signal.throwIfAborted();
    if (distributionResult.value !== previousText) {
      showStatus('distribution-status', 'Результат изменился во время обработки. Твои правки сохранены.');
      return;
    }
    formatted = true;
    distributionCheck.hidden = true;
    distributionResult.oninput = null;
    distributionResult.value = result.text;
    replaceHistoryBaseline(distributionResult);
    distributionDocument = { ...result.document, text: result.text, exportMetadata };
    processedSources.set(distributionForm, source);
    recheckedResults.delete(distributionForm);
    distributionResult.hidden = distributionActions.hidden = byId('distribution-edit-hint').hidden = false;
    revealTextToolResult('distribution');
    if (!result.text.trim()) return;
    setOperationLabel(controller, 'Проверяю орфографию и пунктуацию…');
    const proofreading = new FormData();
    proofreading.set('text', result.text);
    const { suggestions, model_checked } = await requestLyricsTool('distribution/proofread', proofreading, signal);
    signal.throwIfAborted();
    if (distributionResult.value !== result.text) {
      showStatus('distribution-status', 'Текст изменился во время проверки. Запусти перепроверку ещё раз.');
      return;
    }
    showProofreading(suggestions);
    if (model_checked === false) {
      showStatus('distribution-status', 'Модель не завершила вычитку. ' + (suggestions.length
        ? 'Можно применить найденные правки.' : 'По правилам оформления правок не найдено.'));
    }
  } catch (error) {
    const stage = formatted ? 'Проверка орфографии и пунктуации' : 'Оформление текста';
    showStatus('distribution-status', signal.aborted ? stage + ' остановлено.' : stage + '. ' + error.message, !signal.aborted);
  } finally {
    distributionFile.disabled = false;
    updateDistributionInput();
    finishTextOperation(distributionForm, controller);
  }
});

distributionResult.addEventListener('input', () => {
  resultSelected.add(distributionForm);
  updateDistributionInput();
});

async function recheckDistribution() {
  if (distributionFile.disabled || !distributionResult.value.trim()) return;
  const text = distributionResult.value;
  const controller = beginOperation(distributionSubmit, 'Перепроверяю результат…');
  distributionFile.disabled = true;
  updateDistributionInput();
  const data = new FormData();
  data.set('text', text);
  try {
    const { suggestions, model_checked } = await requestLyricsTool('distribution/proofread', data, controller.signal);
    controller.signal.throwIfAborted();
    if (distributionResult.value !== text) {
      showStatus('distribution-status', 'Текст изменился во время проверки. Запусти перепроверку ещё раз.');
      return;
    }
    showProofreading(suggestions);
    recheckedResults.add(distributionForm);
    if (!model_checked) showStatus('distribution-status', 'Модель не завершила вычитку.');
    else showStatus('distribution-status', suggestions.length
      ? 'Результат перепроверен. Предложено правок: ' + suggestions.length + '.'
      : 'Результат перепроверен. Правок не предложено.');
  } catch (error) {
    showStatus('distribution-status', controller.signal.aborted ? 'Перепроверка остановлена.' : error.message, !controller.signal.aborted);
  } finally {
    distributionFile.disabled = false;
    updateDistributionInput();
    finishTextOperation(distributionForm, controller);
  }
}

byId('copy-distribution').addEventListener('click', () => copyLyricText(distributionResult, 'distribution-status'));
byId('download-distribution').addEventListener('click', async (event) => {
  if (!distributionDocument) return;
  const button = event.currentTarget;
  const source = distributionDocument;
  button.disabled = true;
  try {
    let docx = source.data;
    if (distributionResult.value !== source.text) {
      const form = new FormData();
      form.set('text', distributionResult.value);
      docx = (await requestLyricsTool('distribution/document', form)).data;
    }
    const link = document.createElement('a');
    const url = URL.createObjectURL(makeLyricDocx(docx));
    link.href = url;
    const metadata = currentTextSource(distributionForm) === processedSources.get(distributionForm)
      ? sourceExportMetadata(distributionForm) : source.exportMetadata;
    link.download = trackDownloadName(metadata, 'текст для Apple Music', 'docx');
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (error) {
    showStatus('distribution-status', error.message, true);
  } finally {
    button.disabled = false;
  }
});

const geniusFile = geniusForm.elements.file;
let lastGeneratedGeniusText;
const geniusSubmit = geniusForm.querySelector('button[type="submit"]');

function updateGeniusInput() {
  updateTextAction(geniusForm, geniusSubmit, geniusFile.disabled,
    Boolean(geniusResult.value.trim()), 'Оформить для Genius');
}

geniusForm.elements.text.addEventListener('input', updateGeniusInput);
updateGeniusInput();
geniusFile.addEventListener('change', () => {
  updateGeniusInput();
  if (geniusFile.files.length) geniusForm.requestSubmit();
});

geniusForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (geniusSubmit.disabled) return;
  runGenius(checksResult(geniusForm, Boolean(geniusResult.value.trim())) ? geniusResult.value : undefined);
});

async function runGenius(resultText) {
  if (geniusFile.disabled) return;
  const previousText = geniusResult.value;
  const source = geniusFile.files[0] || geniusForm.elements.text.value.trim();
  if (resultText === undefined && !confirmSourceProcessing(geniusForm, source, previousText !== lastGeneratedGeniusText)) return;
  const data = new FormData(geniusForm);
  if (resultText !== undefined) data.set('text', resultText);
  if (resultText !== undefined || !geniusFile.files.length) data.delete('file');
  const submit = geniusSubmit;
  const controller = beginOperation(submit, resultText === undefined ? 'Оформляю текст…' : 'Перепроверяю результат…');
  const { signal } = controller;
  geniusFile.disabled = true;
  updateGeniusInput();
  copyGenius.disabled = true;
  showStatus('genius-status', '');
  try {
    const result = await requestLyricsTool('genius', data, signal);
    signal.throwIfAborted();
    if (result.formatVersion !== 5) {
      throw new Error('Сервер Genius ещё работает со старыми правилами. Перезапусти студию.');
    }
    if (geniusResult.value !== previousText) {
      showStatus('genius-status', 'Черновик изменился во время обработки. Твои правки сохранены.');
      return;
    }
    lastGeneratedGeniusText = geniusResult.value = result.text;
    replaceHistoryBaseline(geniusResult);
    if (resultText === undefined) {
      processedSources.set(geniusForm, source);
      recheckedResults.delete(geniusForm);
    } else recheckedResults.add(geniusForm);
    geniusResult.hidden = copyGenius.hidden = false;
    byId('genius-quality-panel').parentElement.append(geniusGuide);
    revealTextToolResult('genius');
    const operation = activeOperations.get(controller);
    if (studio.dataset.tool === 'genius' && [operation.stop, document.body].includes(document.activeElement)) {
      geniusResult.focus({ preventScroll: true });
    }
    const messages = {
      ai: 'Добавлены предположительные секции.',
      source: 'Использованы секции из исходника.',
      inferred: 'Восстановлена граница куплета по повтору припева.',
      fallback: 'При необходимости расставь недостающие секции.',
    };
    const warnings = result.warnings || [];
    const message = messages[result.mode] || messages.fallback;
    byId('genius-quality-panel').hidden = false;
    showStatus('genius-quality', [message, ...warnings].join(' '));
    showStatus('genius-status', resultText === undefined ? '' : result.text === previousText
      ? 'Результат перепроверен. Изменений нет.' : 'Результат перепроверен и обновлён.');
  } catch (error) {
    showStatus('genius-status', signal.aborted ? 'Оформление остановлено.' : error.message, !signal.aborted);
    byId('genius-quality-panel').parentElement.append(geniusGuide);
  } finally {
    geniusFile.disabled = false;
    updateGeniusInput();
    copyGenius.disabled = !geniusResult.value.trim();
    finishTextOperation(geniusForm, controller);
  }
}

geniusResult.addEventListener('input', () => {
  resultSelected.add(geniusForm);
  updateGeniusInput();
  copyGenius.disabled = !geniusResult.value.trim() || geniusFile.disabled;
});

async function copyLyricText(field, statusId) {
  try {
    await navigator.clipboard.writeText(field.value);
    showStatus(statusId, 'Текст скопирован.');
  } catch {
    field.select();
    showStatus(statusId, 'Текст выделен. Нажми Ctrl+C.');
  }
}

copyGenius.addEventListener('click', () => copyLyricText(geniusResult, 'genius-status'));
