'use strict';

const toolTabs = [...document.querySelectorAll('.studio-tabs [data-tool]')];
const syncToolTab = byId('studio-sync-tab');
const textsTab = byId('studio-texts-tab');
const textNavigation = byId('studio-text-navigation');
const textToolTabs = [...textNavigation.querySelectorAll('[data-tool]')];
let currentTextTool;
const reviewForm = byId('review-form');
const geniusForm = byId('genius-form');
const reviewFile = byId('review-file');
const reviewSoundToggle = byId('review-sound-toggle');
const geniusResult = byId('genius-result');
const copyGenius = byId('copy-genius');
const reviewResults = byId('review-results');
const reviewPolicyVersion = 15;
let reviewing = false;
let reviewFromAppleMusic = false;
const reviewSubmit = reviewForm.querySelector('button[type="submit"]');
const reviewRecheck = byId('review-recheck');
let reviewDraftState;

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
      reviewSoundBuffer = fetch('/resources/review-start.mp3').then(async (response) => {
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

function reviewNeedsUpdate() {
  return reviewDraftState && reviewDraftState.result.policyVersion !== reviewPolicyVersion;
}

function updateReviewInput() {
  reviewDownload.disabled = reviewing || downloadingReview || !reviewDraftState;
  updateTextAction(reviewForm, reviewSubmit, reviewing, Boolean(recheckReviewResult), 'Проверить и создать версии', downloadingReview);
  reviewSubmit.disabled ||= !reviewFromAppleMusic;
  byId('review-source-panel').hidden = !reviewFromAppleMusic;
  byId('review-open-apple').textContent = !reviewFromAppleMusic && currentTextSource(reviewForm)
    ? 'Перенести прежний исходник в Apple Music' : 'К форматировке Apple Music';
  showStatus('review-policy-status', reviewNeedsUpdate() && !reviewing
    ? 'Результат сохранён по прежним правилам. Перепроверь оригинал, чтобы обновить обе версии.' : '');
  const updatedApple = reviewFromAppleMusic && distributionDocument?.exportMetadata?.trackId === textTracks.get(reviewForm)?.trackId
    && Boolean(distributionResult.value.trim()) && distributionResult.value.trim() !== currentTextSource(reviewForm);
  showStatus('review-lineage-status', updatedApple ? 'Текст Apple Music изменился после передачи в Explicit.' : '');
  const refresh = byId('refresh-review-source');
  refresh.hidden = !updatedApple;
  refresh.disabled = !updatedApple || sendToReview.disabled;
}

const pendingTextPastes = new WeakSet();
const processedSources = new WeakMap();
const processedTrackIds = new WeakMap();
const textTracks = new WeakMap();
const recheckedResults = new WeakSet();

function setExportMetadata(form, { artist, title, number, trackId, sourceRevision, syncSourceText }) {
  if (!form.elements.artist) return;
  form.elements.artist.value = artist || '';
  form.elements.name.value = title || '';
  form.elements.number.value = cleanTrackNumber(number);
  textTracks.set(form, { trackId: trackId || crypto.randomUUID(), sourceRevision, syncSourceText });
}

function fileExportMetadata(file) {
  return parseTrackFilename(file.name);
}

function sourceExportMetadata(form) {
  if (!textTracks.has(form)) textTracks.set(form, { trackId: crypto.randomUUID() });
  return {
    ...textTracks.get(form),
    artist: cleanMetadata(form.elements.artist.value),
    title: normaliseTrackTitle(form.elements.name.value),
    number: cleanTrackNumber(form.elements.number.value),
  };
}

function currentTextSource(form) {
  return form.querySelector('input[type="file"]').files[0] || form.elements.text.value.trim();
}

function matchesProcessedSource(form, source = currentTextSource(form)) {
  return processedSources.has(form) && processedSources.get(form) === source
    && processedTrackIds.get(form) === textTracks.get(form)?.trackId;
}

function rememberProcessedSource(form, source, metadata) {
  processedSources.set(form, source);
  processedTrackIds.set(form, metadata.trackId);
}

function legacyExportMetadata(form, metadata = {}) {
  if (metadata.trackId) return metadata;
  return { ...metadata, trackId: processedTrackIds.get(form) || sourceExportMetadata(form).trackId };
}

async function lyricTextRevision(text) {
  const bytes = new TextEncoder().encode(text.replace(/\r\n?/g, '\n'));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function processingMetadata(form, source, signal) {
  const initial = sourceExportMetadata(form);
  if (!(source instanceof File)) {
    return { ...initial, sourceRevision: initial.sourceRevision || await lyricTextRevision(source) };
  }
  if (!/\.docx$/i.test(source.name)) return initial;
  const data = new FormData();
  data.set('file', source);
  let document;
  try {
    ({ metadata: document } = await requestLyricsTool('document-metadata', data, signal));
  } catch {
    signal.throwIfAborted();
    return initial;
  }
  if (!document?.trackId) return initial;
  const latest = currentTextSource(form) === source ? sourceExportMetadata(form) : initial;
  const imported = { ...latest, trackId: document.trackId, sourceRevision: document.revision };
  for (const field of ['title', 'artist', 'number']) {
    if (initial[field] === latest[field] && typeof document[field] === 'string') imported[field] = document[field];
  }
  if (currentTextSource(form) === source) setExportMetadata(form, imported);
  return imported;
}

function updateTextAction(form, button, busy, available, initialLabel, downloading = false) {
  const source = currentTextSource(form);
  const panel = form.closest('.text-tool');
  const hasResult = available || Boolean(panel.querySelector('.result-disclosure textarea:not([hidden])'));
  const replacement = hasResult && source && !matchesProcessedSource(form, source);
  const tool = form.id.replace(/-form$/, '');
  const recheck = byId(tool + '-recheck');
  button.disabled = busy || !source;
  button.textContent = replacement ? 'Заменить исходник' : initialLabel;
  button.classList.toggle('primary', !hasResult || Boolean(replacement));
  if (!busy) recheck.hidden = !hasResult;
  recheck.disabled = busy || !available;

  const status = byId(tool + '-status');
  const failure = !status.hidden && status.classList.contains('error');
  const importHint = byId(tool + '-import-hint');
  const importMessage = busy ? ''
    : failure && (!hasResult || replacement) ? status.textContent
    : !hasResult && !status.hidden ? status.textContent
    : tool === 'review' && !reviewFromAppleMusic ? 'Передай вычитанный текст из Apple Music.'
    : !source ? 'Вставь текст или прикрепи DOCX/TXT.'
    : replacement ? 'После замены можно будет скачать новый результат.'
    : '';
  if (importHint.textContent !== importMessage) importHint.textContent = importMessage;
  importHint.hidden = !importMessage;
  importHint.classList.toggle('draft-error', failure && importMessage === status.textContent);

  const hint = byId(tool + '-export-hint');
  const next = downloading ? 'Готовлю DOCX…'
    : busy ? 'Обрабатываю текст…'
    : !available ? 'Добавь текст в редактор результата, чтобы скачать DOCX.'
    : replacement ? 'Для скачивания доступен предыдущий результат.'
    : (hint.dataset.ready || '');
  if (hint.textContent !== next) hint.textContent = next;
  hint.hidden = !next;
  hint.closest('.editor-downloads').hidden = !hasResult;
  const resultTab = byId(tool + '-result-tab');
  resultTab.disabled = !hasResult;
  if (resultTab.disabled && panel.dataset.pane === 'result') selectTextPane(panel, 'source');
  const filename = form.querySelector('[data-filename-preview]');
  const metadata = sourceExportMetadata(form);
  const purpose = tool === 'review' ? (reviewDraftState?.version === 1 ? 'текст · RU · Clean' : 'текст · вне РФ · оригинал')
    : tool === 'distribution' ? 'текст Apple Music' : 'текст для Genius';
  filename.hidden = !metadata.title && !metadata.artist && !metadata.number;
  filename.textContent = filename.hidden ? '' : trackDownloadName(metadata, purpose, 'docx');
  studioDraft.save(form.id.replace(/-form$/, ''));
}

function confirmSourceProcessing(form, source, draftChanged) {
  if (!processedSources.has(form)) return true;
  if (!matchesProcessedSource(form, source)) {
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

function restoreTextAttachment(input) {
  const field = input.closest('.text-source-field');
  if (!field) return;
  const filename = field.querySelector('[data-source-filename]');
  const clear = field.querySelector('[data-source-clear]');
  filename.textContent = filename.title = input.files[0]?.name || '';
  filename.removeAttribute('data-invalid');
  if (clear) clear.hidden = !input.files.length;
  updateSourceSummary(field);
}

for (const field of document.querySelectorAll('.text-source-field')) {
  const input = field.querySelector('input[type="file"]');
  const text = field.querySelector('textarea');
  const filename = field.querySelector('[data-source-filename]');
  const clear = field.querySelector('[data-source-clear]');
  filename.setAttribute('aria-live', 'polite');

  function showAttachments() {
    restoreTextAttachment(input);
  }

  input.addEventListener('change', () => {
    if (input.files.length) {
      text.value = '';
      setExportMetadata(text.form, fileExportMetadata(input.files[0]));
      if (input !== lyricsFile) replaceHistoryBaseline(text);
    }
    showAttachments();
    if (input !== lyricsFile) recordTextChange(field.closest('.text-tool'));
  });
  text.addEventListener('input', () => {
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
    selectTextPane(dropArea, 'source');
    field.closest('details').open = true;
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
const narrowTextPane = matchMedia('(max-width: 700px)');

function selectTextPane(panel, pane) {
  const tabs = [...panel.querySelectorAll('[data-text-pane]')];
  const target = tabs.find(tab => tab.dataset.textPane === pane);
  if (!target || target.disabled) return;
  const focused = document.activeElement?.closest('.text-tool-import, .text-tool-result-controls');
  panel.dataset.pane = pane;
  for (const tab of tabs) {
    tab.setAttribute('aria-selected', String(tab === target));
    tab.tabIndex = tab === target ? 0 : -1;
  }
  if (focused && panel.contains(focused) && !focused.getClientRects().length) target.focus({ preventScroll: true });
  if (narrowTextPane.matches) panel.scrollTop = 0;
  else panel.querySelector('.editor-sidebar').scrollTop = 0;
  studioDraft.save('disclosures');
}

for (const button of document.querySelectorAll('[data-focus-source]')) {
  button.addEventListener('click', () => {
    const panel = button.closest('.text-tool');
    selectTextPane(panel, 'source');
    const text = panel.querySelector('.sidebar-form textarea');
    text.closest('details').open = true;
    text.focus();
  });
}

for (const panel of document.querySelectorAll('.text-tool')) {
  for (const tab of panel.querySelectorAll('[data-text-pane]')) {
    tab.addEventListener('click', () => selectTextPane(panel, tab.dataset.textPane));
    tab.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const pane = event.key === 'Home' ? 'source' : event.key === 'End' ? 'result'
        : tab.dataset.textPane === 'source' ? 'result' : 'source';
      const target = panel.querySelector(`[data-text-pane="${pane}"]`);
      if (target.disabled) return;
      event.preventDefault();
      selectTextPane(panel, pane);
      target.focus();
    });
  }
}

function revealTextToolResult(tool) {
  const panel = byId('studio-' + tool);
  byId(tool + '-result-tab').disabled = false;
  if (studio.dataset.tool === tool) selectTextPane(panel, 'result');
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

function placeStudioAbout(tab) {
  const panel = byId(tab.getAttribute('aria-controls'));
  const parent = tab.dataset.tool !== 'sync' && narrowTextPane.matches ? panel : panel.querySelector('.editor-sidebar');
  parent.append(studioAbout);
}
narrowTextPane.addEventListener('change', () => placeStudioAbout(toolTabs.find(tab => tab.dataset.tool === studio.dataset.tool)));

function openStudioTool(tab) {
  const isTextTool = textToolTabs.includes(tab);
  if (isTextTool) currentTextTool = tab.dataset.tool;
  textNavigation.hidden = !isTextTool;
  textsTab.setAttribute('aria-selected', String(isTextTool));
  textsTab.tabIndex = isTextTool ? 0 : -1;
  placeStudioAbout(tab);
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
  const trackAvailable = Boolean(currentStudioText());
  for (const button of document.querySelectorAll('[data-use-track]')) {
    button.hidden = !trackAvailable;
    button.disabled = !trackAvailable;
  }
  if (tab !== syncToolTab) {
    const updateInput = { review: updateReviewInput, distribution: updateDistributionInput, genius: updateGeniusInput };
    updateInput[tab.dataset.tool]();
  }
  if (tab.dataset.tool === 'review' && reviewNeedsUpdate() && !reviewDraftState.drafts.some(Boolean)) {
    const source = currentTextSource(reviewForm);
    if (!source || matchesProcessedSource(reviewForm, source)) recheckReviewResult?.(0, true);
  }
  studioDraft.save('tool');
}

function openTextTools() {
  openStudioTool(textToolTabs.find(tab => tab.dataset.tool === currentTextTool) || textToolTabs[0]);
}

syncToolTab.addEventListener('click', () => openStudioTool(syncToolTab));
textsTab.addEventListener('click', openTextTools);
for (const tab of textToolTabs) {
  tab.addEventListener('click', () => openStudioTool(tab));
}

for (const tabs of [[syncToolTab, textsTab], textToolTabs]) {
  tabs.forEach((tab, index) => {
    tab.addEventListener('keydown', (event) => {
      const key = event.key;
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
      event.preventDefault();
      const step = key === 'ArrowLeft' ? -1 : 1;
      const next = key === 'Home' ? 0 : key === 'End' ? tabs.length - 1
        : (index + step + tabs.length) % tabs.length;
      tabs[next].click();
      tabs[next].focus();
    });
  });
}

async function useCurrentStudioText(form) {
  const track = currentStudioText();
  const input = form.querySelector('input[type="file"]');
  if (!track || busy || input.disabled) return false;
  const previous = currentTextSource(form);
  const sameTrack = textTracks.get(form)?.trackId === track.trackId;
  if (previous && (!sameTrack || previous !== track.text.trim())
      && !confirm('Взять текст из трека «' + track.title + '» вместо текущего исходника?')) return false;
  const sourceRevision = await linkedDocumentRevision(track.text, { ...track, stage: 'sync' });
  if (input.disabled || currentTextSource(form) !== previous || currentStudioText()?.trackId !== track.trackId
      || currentStudioText()?.text !== track.text) return false;
  setExportMetadata(form, { ...track, sourceRevision, syncSourceText: track.text });
  form.elements.text.value = track.text;
  if (!sameTrack) replaceHistoryBaseline(form.elements.text);
  form.elements.text.dispatchEvent(new Event('input', { bubbles: true }));
  form.elements.text.closest('details').open = true;
  if (form === distributionForm) showStatus('distribution-source-status', 'Источник — трек «' + track.title + '».');
  return true;
}

for (const button of document.querySelectorAll('[data-use-track]')) {
  button.addEventListener('click', async () => {
    try {
      if (await useCurrentStudioText(button.form)) button.form.elements.text.focus();
    } catch (error) {
      const tool = button.form.id.replace('-form', '');
      showStatus(tool + '-status', error.message, true);
      (tool === 'distribution' ? updateDistributionInput : updateGeniusInput)();
    }
  });
}

async function requestLyricsTool(tool, body, signal) {
  const options = body instanceof FormData
    ? { body } : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } };
  const response = await fetch('/api/lyrics-tools/' + tool, { method: 'POST', signal, ...options });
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

function lyricDocumentIdentity({ trackId, stage, title, artist, number, sourceRevision }) {
  return { trackId, stage, title, artist, number, sourceRevision };
}

async function linkedDocumentRevision(text, metadata) {
  const result = await requestLyricsTool('document-revision', { text, metadata: lyricDocumentIdentity(metadata) });
  return result.metadata.revision;
}

async function exportLyricDocx(content, fields, purpose) {
  const metadata = lyricDocumentIdentity(fields);
  const result = await requestLyricsTool('export-document', { ...content, metadata });
  return saveLyricExport(makeLyricDocx(result.data), trackDownloadName(metadata, purpose, 'docx'), result.metadata);
}

const reviewDownload = byId('download-review');
let downloadingReview = false;
reviewDownload.addEventListener('click', async () => {
  if (!reviewDraftState || reviewing || downloadingReview) return;
  const { result, drafts, version } = reviewDraftState;
  const purpose = version === 0 ? 'текст · вне РФ · оригинал' : 'текст · RU · Clean';
  const fallback = result.exportMetadata || { title: result.name };
  const metadata = matchesProcessedSource(reviewForm)
    ? { ...sourceExportMetadata(reviewForm), sourceRevision: fallback.sourceRevision } : fallback;
  downloadingReview = true;
  updateReviewInput();
  try {
    const rows = (drafts[version]?.rows || result.documents[version].lines)
      .map(row => row.map(([text, color]) => [text, version === 0 && color ? color : null]));
    if (await exportLyricDocx({ rows }, { ...metadata, stage: version === 0 ? 'explicit-original' : 'explicit-clean' }, purpose)) {
      showStatus('review-status', 'DOCX сохранён.');
    }
  } catch (error) {
    showStatus('review-status', error.message, true);
  } finally {
    downloadingReview = false;
    updateReviewInput();
  }
});

const distributionDownload = byId('download-distribution-sidebar');
let downloadingDistribution = false;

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
  reviewDraftState = { result, drafts, version: initialVersion };
  const card = document.createElement('article');
  const exportMetadata = legacyExportMetadata(reviewForm, result.exportMetadata || { title: result.name });
  result.exportMetadata = exportMetadata;
  const title = [exportMetadata.artist, exportMetadata.title].filter(Boolean).join(' — ') || result.name;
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
  if (drafts.some(Boolean)) card.dataset.edited = '';
  let activeVersion;
  preview.addEventListener('input', () => {
    card.dataset.edited = '';
    drafts[activeVersion] = { rows: reviewEditorRows(preview) };
    updateReviewInput();
  });
  const previews = result.documents.map((_, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = index === 0 ? 'Зарубежные · Оригинал' : 'РФ · Clean';
    button.addEventListener('click', () => showPreview(index));
    previewControls.append(button);
    return button;
  });
  function showPreview(index) {
    if (activeVersion === index) return;
    activeVersion = index;
    reviewDraftState.version = index;
    studioDraft.save('review');
    previews.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    const versionLabel = index === 0 ? 'Оригинал' : 'Clean';
    const hint = byId('review-export-hint');
    hint.dataset.ready = index === 0 ? 'Оригинал с пометками' : 'Clean без красных фрагментов';
    reviewDownload.setAttribute('aria-label', 'Сохранить DOCX · ' + versionLabel);
    reviewRecheck.textContent = index === 0 ? 'Перепроверить оригинал' : 'Перепроверить Clean';
    preview.setAttribute('aria-label', versionLabel);
    updateReviewInput();
    const rows = drafts[index]?.rows ?? result.documents[index].lines ?? [];
    preview.replaceChildren(...rows.map((line) => {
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
    const cleanReport = index === 1 && result.cleanReport;
    byId('review-notes-title').textContent = cleanReport ? 'Что нашла перепроверка Clean' : 'Что нашла проверка';
    showReviewNotes(cleanReport || result);
  }
  if (previews.length) showPreview(initialVersion);
  recheckReviewResult = (version = activeVersion, keepSelection = false) => {
    if (reviewing) return;
    const rows = drafts[version]?.rows || result.documents[version].lines;
    const text = rows.map(row => row.map(([part]) => part).join('')).join('\n');
    if (!text.trim()) {
      showStatus('review-status', 'В выбранной версии нет текста для проверки.', true);
      return;
    }
    if (version === 0 && drafts[1] && !confirm('Перепроверить «Оригинал»? Ручные правки версии Clean будут заменены.')) return;
    const metadata = matchesProcessedSource(reviewForm)
      ? { ...sourceExportMetadata(reviewForm), sourceRevision: exportMetadata.sourceRevision } : exportMetadata;
    runReview({
      text, exportMetadata: metadata, version,
      show: version === 0 ? (checked) => showReviewTrack(checked, [], keepSelection ? activeVersion : 0) : (checked) => showReviewTrack({
        ...result, name: checked.name, exportMetadata: checked.exportMetadata, documents: [result.documents[0], checked.documents[1]],
        cleanReport: { marked: checked.marked, title_mentions: checked.title_mentions, suggestions: checked.suggestions },
      }, [drafts[0]], 1),
    });
  };
  const section = document.createElement('details');
  const previous = byId('review-text-result-panel');
  section.id = 'review-text-result-panel';
  section.className = 'result-disclosure';
  section.dataset.draftDetails = '';
  section.open = previous?.open ?? true;
  const heading = document.createElement('summary');
  heading.className = 'icon-summary';
  heading.textContent = title || 'Текст';
  section.append(heading, preview);
  const picker = byId('review-version-picker');
  picker.replaceChildren(previewControls);
  picker.hidden = previews.length < 2;
  card.append(section);
  reviewResults.replaceChildren(card);
}

function showReviewNotes(result) {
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
    heading.className = 'icon-summary';
    heading.textContent = 'На ручную проверку (' + result.suggestions.length + ')';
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
  reviewNotes.hidden = !reviewNotesContent.childElementCount;
}

async function runReview(resultInput) {
  if (reviewing) return;
  const source = currentTextSource(reviewForm);
  if (!resultInput && !confirmSourceProcessing(reviewForm, source, Boolean(reviewResults.querySelector('[data-edited]')))) return;
  const currentPreview = reviewResults.querySelector('.review-preview');
  let changedDuringReview = false;
  const trackEdit = () => { changedDuringReview = true; };
  currentPreview?.addEventListener('input', trackEdit);
  reviewing = true;
  updateReviewInput();
  updateDistributionInput();
  const controller = beginOperation(resultInput ? reviewRecheck : reviewSubmit, resultInput ? 'Перепроверяю выбранную версию…' : 'Проверяю текст…');
  const { signal } = controller;
  const data = new FormData();
  const exportMetadata = resultInput?.exportMetadata ?? sourceExportMetadata(reviewForm);
  data.set('name', exportMetadata.title);
  data.set('text', resultInput?.text ?? reviewForm.elements.text.value);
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
    if (!checker.ok || (await checker.json()).policyVersion !== reviewPolicyVersion) {
      throw new Error('Студия запущена со старым проверщиком. Перезапусти её, чтобы использовать словарь.');
    }
    const result = await requestLyricsTool('review', data, signal);
    signal.throwIfAborted();
    const sourceRevision = exportMetadata.sourceRevision || await lyricTextRevision(data.get('text'));
    signal.throwIfAborted();
    result.exportMetadata = { ...exportMetadata, sourceRevision, title: exportMetadata.title || result.name };
    if (result.policyVersion !== reviewPolicyVersion || !Array.isArray(result.suggestions)) {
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
      rememberProcessedSource(reviewForm, source, exportMetadata);
      recheckedResults.delete(reviewForm);
    }
    if (resultInput || matchesProcessedSource(reviewForm)) revealTextToolResult('review');
    reviewSucceeded = true;
  } catch (error) {
    showStatus('review-status', signal.aborted ? 'Проверка остановлена.' : error.message, !signal.aborted);
  } finally {
    // Let an audible start cue finish, but cancel playback still waiting for the MP3.
    if (cue && activeReviewCue === cue && (!reviewSucceeded || !cue.source)) stopReviewSound();
    currentPreview?.removeEventListener('input', trackEdit);
    reviewing = false;
    updateReviewInput();
    updateDistributionInput();
    endOperation(controller);
  }
}

reviewForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (reviewSubmit.disabled) return;
  runReview();
});

reviewRecheck.addEventListener('click', () => recheckReviewResult?.());

const distributionForm = byId('distribution-form');
const distributionFile = distributionForm.elements.file;
const distributionResult = byId('distribution-result');
const distributionSubmit = distributionForm.querySelector('button[type="submit"]');
const distributionRecheck = byId('distribution-recheck');
const distributionActions = byId('distribution-actions');
const sendToReview = byId('send-to-review');
const sendToSync = byId('send-to-sync');
let distributionDocument;
let distributionChecked = false;

function updateDistributionInput() {
  const hasText = Boolean(distributionResult.value.trim());
  distributionDownload.disabled = downloadingDistribution || distributionFile.disabled || !distributionDocument || !hasText;
  sendToReview.disabled = distributionFile.disabled || reviewing || !distributionChecked || !hasText
    || !matchesProcessedSource(distributionForm);
  byId('copy-distribution').disabled = distributionFile.disabled || !hasText;
  updateTextAction(distributionForm, distributionSubmit, distributionFile.disabled,
    hasText, 'Проверить и оформить текст', downloadingDistribution);
  distributionForm.querySelector('[data-use-track]').disabled = distributionFile.disabled || !currentStudioText();
  const track = currentStudioText();
  const source = distributionDocument?.exportMetadata;
  const linked = Boolean(track && source?.trackId === track.trackId);
  const outgoing = sourceExportMetadata(distributionForm);
  const sameMetadata = linked && ['title', 'artist', 'number'].every(field => (track[field] || '') === outgoing[field]);
  sendToSync.hidden = !linked;
  sendToSync.disabled = !linked || busy || distributionFile.disabled || !distributionChecked || !hasText
    || !matchesProcessedSource(distributionForm) || (track.text === distributionResult.value && sameMetadata);
  showStatus('distribution-lineage-status', linked && typeof source.syncSourceText === 'string'
    && track.text !== source.syncSourceText && track.text !== distributionResult.value
    ? 'После передачи в Apple Music текст в синхронизации изменился.' : '');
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

async function sendAppleToReview() {
  if (sendToReview.disabled || reviewing) return;
  const text = distributionResult.value;
  const previous = currentTextSource(reviewForm);
  const { trackId, artist, title, number } = sourceExportMetadata(distributionForm);
  if (previous && !matchesProcessedSource(reviewForm, previous)
      && (previous !== text.trim() || textTracks.get(reviewForm)?.trackId !== trackId)
      && !confirm('Заменить текст, ожидающий проверки Explicit?')) return;
  let sourceRevision;
  try {
    sourceRevision = await linkedDocumentRevision(text, {
      trackId, artist, title, number, stage: 'apple', sourceRevision: distributionDocument.exportMetadata.sourceRevision,
    });
  } catch (error) {
    const target = studio.dataset.tool === 'review' ? 'review-status' : 'distribution-status';
    showStatus(target, error.message, true);
    return;
  }
  if (sendToReview.disabled || reviewing || distributionResult.value !== text
      || sourceExportMetadata(distributionForm).trackId !== trackId || currentTextSource(reviewForm) !== previous) return;
  reviewFromAppleMusic = true;
  reviewFile.value = '';
  reviewForm.elements.text.value = text;
  setExportMetadata(reviewForm, { trackId, artist, title, number, sourceRevision });
  replaceHistoryBaseline(reviewForm.elements.text);
  openStudioTool(byId('studio-review-tab'));
  selectTextPane(byId('studio-review'), 'source');
  reviewSubmit.focus({ preventScroll: true });
}

sendToReview.addEventListener('click', sendAppleToReview);
byId('refresh-review-source').addEventListener('click', sendAppleToReview);

byId('sync-send-to-apple').addEventListener('click', async () => {
  try {
    if (!(await useCurrentStudioText(distributionForm))) return;
    openStudioTool(byId('studio-distribution-tab'));
    selectTextPane(byId('studio-distribution'), 'source');
    distributionForm.elements.text.focus();
  } catch (error) {
    showStatus('result-status', error.message, true);
  }
});

sendToSync.addEventListener('click', async () => {
  if (sendToSync.disabled) return;
  const text = distributionResult.value;
  const metadata = sourceExportMetadata(distributionForm);
  const track = currentStudioText();
  const source = distributionDocument.exportMetadata;
  if (typeof source.syncSourceText === 'string' && source.syncSourceText !== track.text
      && !confirm('Текст в синхронизации изменился после передачи в Apple Music. Применить вычитанную версию?')) return;
  try {
    const sourceRevision = await linkedDocumentRevision(text, { ...metadata, stage: 'apple', sourceRevision: source.sourceRevision });
    if (sendToSync.disabled || distributionResult.value !== text || currentStudioText()?.trackId !== track.trackId) return;
    if (applyLinkedSyncText({ ...metadata, text, sourceRevision })) {
      openStudioTool(syncToolTab);
    } else {
      showStatus('distribution-status', 'В редакторе синхронизации есть неприменённые правки. Сохрани их или закрой редактор.', true);
    }
  } catch (error) {
    showStatus('distribution-status', error.message, true);
  }
});

byId('review-open-apple').addEventListener('click', () => {
  const source = currentTextSource(reviewForm);
  if (!reviewFromAppleMusic && source && !distributionFile.disabled) {
    const current = currentTextSource(distributionForm);
    if (!current || current === source || confirm('Заменить исходник Apple Music прежним текстом из Explicit?')) {
      distributionFile.files = reviewFile.files;
      distributionForm.elements.text.value = reviewForm.elements.text.value;
      setExportMetadata(distributionForm, sourceExportMetadata(reviewForm));
      restoreTextAttachment(distributionFile);
      replaceHistoryBaseline(distributionForm.elements.text);
    }
  }
  openStudioTool(byId('studio-distribution-tab'));
  selectTextPane(byId('studio-distribution'), 'source');
});

const distributionCheck = byId('distribution-check');

const distributionSuggestions = byId('distribution-suggestions');
const distributionSuggestionList = byId('distribution-suggestion-list');
const applyDistributionSuggestions = byId('apply-distribution-suggestions');
let distributionDraftSuggestions = [];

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
  distributionDraftSuggestions = suggestions;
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
  const previousText = distributionResult.value;
  const source = distributionFile.files[0] || distributionForm.elements.text.value.trim();
  if (!confirmSourceProcessing(distributionForm, source, distributionDocument && previousText !== distributionDocument.text)) return;
  const data = new FormData(distributionForm);
  if (!distributionFile.files.length) data.delete('file');
  const controller = beginOperation(distributionSubmit, 'Оформляю текст…');
  const { signal } = controller;
  distributionFile.disabled = true;
  updateDistributionInput();
  let formatted = false;
  showStatus('distribution-status', '');
  try {
    const exportMetadata = await processingMetadata(distributionForm, source, signal);
    const result = await requestLyricsTool('distribution', data, signal);
    signal.throwIfAborted();
    if (distributionResult.value !== previousText) {
      showStatus('distribution-status', 'Результат изменился во время обработки. Твои правки сохранены.');
      return;
    }
    formatted = true;
    distributionChecked = false;
    distributionDraftSuggestions = [];
    distributionCheck.hidden = true;
    distributionResult.oninput = null;
    distributionResult.value = result.text;
    replaceHistoryBaseline(distributionResult);
    distributionDocument = { ...result.document, text: result.text, exportMetadata };
    rememberProcessedSource(distributionForm, source, exportMetadata);
    recheckedResults.delete(distributionForm);
    byId('distribution-text-result-panel').hidden = distributionResult.hidden = distributionActions.hidden = false;
    if (!result.text.trim()) return;
    setOperationLabel(controller, 'Проверяю орфографию и пунктуацию…');
    const proofreading = new FormData();
    proofreading.set('text', result.text);
    const { suggestions, model_checked } = await requestLyricsTool('distribution/proofread', proofreading, signal);
    signal.throwIfAborted();
    distributionChecked = true;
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
    if (formatted && matchesProcessedSource(distributionForm)) revealTextToolResult('distribution');
  }
});

distributionResult.addEventListener('input', () => {
  updateDistributionInput();
});

async function recheckDistribution() {
  if (distributionFile.disabled || !distributionResult.value.trim()) return;
  const text = distributionResult.value;
  const controller = beginOperation(distributionRecheck, 'Перепроверяю результат…');
  distributionFile.disabled = true;
  updateDistributionInput();
  const data = new FormData();
  data.set('text', text);
  try {
    const { suggestions, model_checked } = await requestLyricsTool('distribution/proofread', data, controller.signal);
    controller.signal.throwIfAborted();
    distributionChecked = true;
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

distributionRecheck.addEventListener('click', recheckDistribution);
byId('copy-distribution').addEventListener('click', () => copyLyricText(distributionResult, 'distribution-status'));
async function downloadDistribution() {
  if (!distributionDocument || downloadingDistribution || !distributionResult.value.trim()) return;
  downloadingDistribution = true;
  const source = distributionDocument;
  updateDistributionInput();
  try {
    const metadata = matchesProcessedSource(distributionForm)
      ? { ...sourceExportMetadata(distributionForm), sourceRevision: source.exportMetadata.sourceRevision } : source.exportMetadata;
    if (await exportLyricDocx({ text: distributionResult.value }, { ...metadata, stage: 'apple' }, 'текст Apple Music')) {
      showStatus('distribution-status', 'DOCX сохранён.');
    }
  } catch (error) {
    showStatus('distribution-status', error.message, true);
  } finally {
    downloadingDistribution = false;
    updateDistributionInput();
  }
}
distributionDownload.addEventListener('click', downloadDistribution);

const geniusFile = geniusForm.elements.file;
const geniusDownload = byId('download-genius');
const geniusActions = byId('genius-actions');
let downloadingGenius = false;
async function downloadGenius() {
  if (downloadingGenius || !geniusResult.value.trim()) return;
  downloadingGenius = true;
  updateGeniusInput();
  try {
    const metadata = matchesProcessedSource(geniusForm)
      ? { ...sourceExportMetadata(geniusForm), sourceRevision: geniusExportMetadata.sourceRevision } : geniusExportMetadata;
    if (await exportLyricDocx({ text: geniusResult.value }, { ...metadata, stage: 'genius' }, 'текст для Genius')) {
      showStatus('genius-status', 'DOCX сохранён.');
    }
  } catch (error) {
    showStatus('genius-status', error.message, true);
  } finally {
    downloadingGenius = false;
    updateGeniusInput();
  }
}
geniusDownload.addEventListener('click', downloadGenius);
let lastGeneratedGeniusText;
let geniusExportMetadata;
const geniusSubmit = geniusForm.querySelector('button[type="submit"]');
const geniusRecheck = byId('genius-recheck');

function updateGeniusInput() {
  const unavailable = downloadingGenius || geniusFile.disabled || !geniusResult.value.trim();
  geniusDownload.disabled = unavailable;
  updateTextAction(geniusForm, geniusSubmit, geniusFile.disabled,
    Boolean(geniusResult.value.trim()), 'Оформить для Genius', downloadingGenius);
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
  runGenius();
});

geniusRecheck.addEventListener('click', () => runGenius(geniusResult.value));

async function runGenius(resultText) {
  if (geniusFile.disabled) return;
  const previousText = geniusResult.value;
  const source = geniusFile.files[0] || geniusForm.elements.text.value.trim();
  if (resultText === undefined && !confirmSourceProcessing(geniusForm, source, previousText !== lastGeneratedGeniusText)) return;
  const data = new FormData(geniusForm);
  if (resultText !== undefined) data.set('text', resultText);
  if (resultText !== undefined || !geniusFile.files.length) data.delete('file');
  const submit = resultText === undefined ? geniusSubmit : geniusRecheck;
  const controller = beginOperation(submit, resultText === undefined ? 'Оформляю текст…' : 'Перепроверяю результат…');
  const { signal } = controller;
  geniusFile.disabled = true;
  updateGeniusInput();
  copyGenius.disabled = true;
  showStatus('genius-status', '');
  try {
    const exportMetadata = resultText === undefined
      ? await processingMetadata(geniusForm, source, signal) : geniusExportMetadata;
    data.set('artists', exportMetadata.artist || '');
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
      geniusExportMetadata = exportMetadata;
      rememberProcessedSource(geniusForm, source, exportMetadata);
      recheckedResults.delete(geniusForm);
    } else recheckedResults.add(geniusForm);
    byId('genius-text-result-panel').hidden = geniusResult.hidden = geniusActions.hidden = false;
    const revealResult = resultText !== undefined || matchesProcessedSource(geniusForm);
    if (revealResult) revealTextToolResult('genius');
    const operation = activeOperations.get(controller);
    if (revealResult && studio.dataset.tool === 'genius' && byId('genius-text-result-panel').open
        && [operation.stop, document.body].includes(document.activeElement)) {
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
  } finally {
    geniusFile.disabled = false;
    updateGeniusInput();
    copyGenius.disabled = !geniusResult.value.trim();
    finishTextOperation(geniusForm, controller);
  }
}

geniusResult.addEventListener('input', () => {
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

function captureTextWorkspace(form) {
  const attachment = studioDraft.captureFile(form.querySelector('input[type="file"]').files[0]);
  const source = processedSources.get(form);
  const processedCurrent = matchesProcessedSource(form);
  const processed = !processedCurrent && source instanceof File ? studioDraft.captureFile(source) : source;
  const state = {
    ...sourceExportMetadata(form),
    text: form.elements.text.value,
    artist: form.elements.artist?.value,
    title: form.elements.name?.value,
    number: form.elements.number?.value,
    processedCurrent,
    processedTrackId: processedTrackIds.get(form),
    rechecked: recheckedResults.has(form),
  };
  if (form === reviewForm) state.fromAppleMusic = reviewFromAppleMusic;
  return studioDraft.attachFiles(state, { file: attachment, processed: processedCurrent ? undefined : processed });
}

function restoreTextWorkspace(form, state) {
  const file = form.querySelector('input[type="file"]');
  studioDraft.restoreFile(file, state.file);
  restoreTextAttachment(file);
  if (form === reviewForm) reviewFromAppleMusic = state.fromAppleMusic === true;
  form.elements.text.value = state.text;
  const field = file.closest('.text-source-field');
  if (field) updateSourceSummary(field);
  setExportMetadata(form, state);
  if (state.processedCurrent) {
    rememberProcessedSource(form, currentTextSource(form), sourceExportMetadata(form));
  } else if (state.processed !== undefined) {
    const source = typeof state.processed === 'string' ? state.processed : studioDraft.restoreFileValue(state.processed);
    rememberProcessedSource(form, source, { trackId: state.processedTrackId || crypto.randomUUID() });
  }
  if (state.rechecked) recheckedResults.add(form);
}

function registerTextDraft(tool, form, capture, restore) {
  studioDraft.register(tool, () => {
    const source = captureTextWorkspace(form);
    return studioDraft.attachFiles({ output: capture() }, { source });
  }, (state) => {
    if (!state) return;
    restoreTextWorkspace(form, state.source);
    restore(state.output);
    const history = textHistories.get(tool);
    history.previous = history.fields.map(field => field.value);
  });
  form.addEventListener('input', (event) => {
    if (event.target !== form.elements.text && event.target.matches('input[type="text"]')) {
      ({ review: updateReviewInput, distribution: updateDistributionInput, genius: updateGeniusInput })[tool]();
    }
    studioDraft.save(tool);
  });
  form.addEventListener('change', () => studioDraft.save(tool));
}

registerTextDraft('review', reviewForm, () => reviewDraftState, state => {
  if (state) showReviewTrack(state.result, state.drafts, state.version);
  updateReviewInput();
});
registerTextDraft('distribution', distributionForm, () => ({
  document: distributionDocument,
  text: distributionResult.value,
  suggestions: distributionDraftSuggestions,
  checked: distributionChecked,
}), state => {
  if (state?.document) {
    distributionDocument = state.document;
    distributionDocument.exportMetadata = legacyExportMetadata(distributionForm, distributionDocument.exportMetadata);
    distributionChecked = state.checked ?? true;
    distributionResult.value = state.text;
    byId('distribution-text-result-panel').hidden = distributionResult.hidden = distributionActions.hidden = false;
    showProofreading(state.suggestions || []);
    if (typeof state.suggestionsOpen === 'boolean') distributionSuggestions.open = state.suggestionsOpen;
  }
  updateDistributionInput();
});

registerTextDraft('genius', geniusForm, () => ({
  generated: lastGeneratedGeniusText,
  exportMetadata: geniusExportMetadata,
  text: geniusResult.value,
  quality: byId('genius-quality').textContent,
}), state => {
  if (state?.generated !== undefined) {
    lastGeneratedGeniusText = state.generated;
    geniusExportMetadata = legacyExportMetadata(geniusForm, state.exportMetadata);
    geniusResult.value = state.text;
    byId('genius-text-result-panel').hidden = geniusResult.hidden = geniusActions.hidden = false;
    byId('genius-quality-panel').hidden = !state.quality;
    showStatus('genius-quality', state.quality);
  }
  updateGeniusInput();
});

const draftDisclosureSelector = 'details[data-draft-details]';
const disclosureLayoutVersion = 1;
const defaultOpenTextSections = [
  'review-source-panel', 'review-metadata', 'review-text-result-panel',
  'distribution-source-panel', 'distribution-metadata', 'distribution-text-result-panel', 'distribution-suggestions',
  'genius-source-panel', 'genius-metadata', 'genius-text-result-panel',
];
studioDraft.register('disclosures', () => ({
  layoutVersion: disclosureLayoutVersion,
  sections: Object.fromEntries([...document.querySelectorAll(draftDisclosureSelector)].map(details => [details.id, details.open])),
  panes: Object.fromEntries([...document.querySelectorAll('.text-tool')].map(panel => [panel.id, panel.dataset.pane])),
}), state => {
  if (!state) return;
  for (const [id, open] of Object.entries(state.sections)) {
    const details = byId(id);
    if (details?.matches(draftDisclosureSelector)) details.open = open;
  }
  if (state.layoutVersion !== disclosureLayoutVersion) {
    for (const id of defaultOpenTextSections) {
      const details = byId(id);
      if (details) details.open = true;
    }
  }
  for (const [id, pane] of Object.entries(state.panes)) {
    const panel = byId(id);
    if (panel?.matches('.text-tool')) selectTextPane(panel, pane);
  }
});
document.addEventListener('toggle', event => {
  if (event.target.matches?.(draftDisclosureSelector)) studioDraft.save('disclosures');
}, true);

window.addEventListener('pagehide', () => studioDraft.save('disclosures'), { capture: true });

studioDraft.register('tool', () => ({ tool: studio.dataset.tool, textTool: currentTextTool }), state => {
  const tool = typeof state === 'string' ? state : state?.tool;
  const previous = state?.textTool ?? (tool !== 'sync' ? tool : undefined);
  currentTextTool = textToolTabs.find(tab => tab.dataset.tool === previous)?.dataset.tool
    ?? textToolTabs.find(tab => currentTextSource(byId(tab.dataset.tool + '-form')))?.dataset.tool;
  const tab = toolTabs.find(button => button.dataset.tool === tool);
  if (tab) openStudioTool(tab);
});
studioDraft.restore().then(() => studioDraft.save('disclosures'));
