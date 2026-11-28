'use strict';
// PANDA MUSIC single-track workspace, 2026-11-27.

const byId = (id) => document.getElementById(id);

function studioIcon(name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(namespace, 'svg');
  const use = document.createElementNS(namespace, 'use');
  icon.classList.add('studio-icon');
  icon.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#icon-' + name);
  icon.append(use);
  return icon;
}
const form = byId('track-form');
const audioFile = byId('track-file');
const lyricsText = byId('lyrics-text');
const lyricsFile = byId('lyrics-file');
const language = byId('lyrics-language');
const syncMode = byId('sync-mode');
const clearAudio = byId('clear-audio');
let reusableAudio;
const sync = byId('sync');
const manual = byId('manual');
const result = byId('result');
const studio = byId('studio');
const emptyWorkspace = byId('empty-workspace');
const importPanel = byId('track-import');
const inspector = byId('project-inspector');
const uploadTab = byId('upload-tab');
const projectTab = byId('project-tab');
const player = byId('player');
const seek = byId('seek');
const lineList = byId('line-list');
const defaultBoundaryStepMs = 50;
const stepPreference = 'panda-timing-step-ms';
const stepButton = byId('timing-step');
const stepValue = byId('timing-step-value');
const stepDialog = byId('timing-step-dialog');
const stepInput = byId('timing-step-input');
const isValidStep = (value) => Number.isSafeInteger(value) && value > 0 && Number.isSafeInteger(value * 3);
const savedStep = Number(localStorage.getItem(stepPreference));
let boundaryStepMs = isValidStep(savedStep) ? savedStep : defaultBoundaryStepMs;
let shiftHeld = false;

function describeNudge(button) {
  const amount = boundaryStepMs * (shiftHeld ? 3 : 1);
  const direction = button.dataset.step === '1' ? 'позже' : 'раньше';
  const label = button.dataset.boundaryName + ' на ' + amount + ' мс ' + direction;
  button.setAttribute('aria-label', label);
  button.title = label;
}

function updateStepDisplay() {
  stepValue.textContent = boundaryStepMs * (shiftHeld ? 3 : 1);
  for (const button of lineList.querySelectorAll('.nudge')) describeNudge(button);
}

function setShiftHeld(held) {
  if (shiftHeld === held) return;
  shiftHeld = held;
  updateStepDisplay();
}

for (const eventName of ['keydown', 'keyup']) {
  window.addEventListener(eventName, (event) => setShiftHeld(event.shiftKey), true);
}
window.addEventListener('blur', () => setShiftHeld(false));

stepButton.addEventListener('click', () => {
  stepInput.value = boundaryStepMs;
  stepInput.setCustomValidity('');
  stepDialog.showModal();
  stepInput.select();
});
stepInput.addEventListener('input', () => stepInput.setCustomValidity(''));

function saveStep(value) {
  boundaryStepMs = value;
  localStorage.setItem(stepPreference, String(value));
  updateStepDisplay();
  stepDialog.close();
}

byId('timing-step-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!isValidStep(stepInput.valueAsNumber)) {
    stepInput.setCustomValidity('Введи целое положительное число миллисекунд.');
    stepInput.reportValidity();
    return;
  }
  saveStep(stepInput.valueAsNumber);
});
byId('timing-step-reset').addEventListener('click', () => saveStep(defaultBoundaryStepMs));
byId('timing-step-cancel').addEventListener('click', () => stepDialog.close());
const saveTimes = byId('save-times');
const resume = byId('resume');
const downloadButtons = [byId('export-ttml'), byId('export-lrc')];
const edits = new Map();
const autoShift = byId('auto-shift');
const autoFollow = byId('auto-follow');
const back = byId('undo');
const forward = byId('redo');
const reset = byId('reset-edits');
const helpDialog = byId('help-dialog');
const lyricsPanel = byId('lyrics-panel');
const editLyrics = byId('edit-lyrics');
const recheckTiming = byId('recheck-timing');
const clearTimings = byId('clear-timings');
const repairTimings = byId('repair-timings');
const lyricsEditor = byId('lyrics-editor');
const themeToggle = byId('theme-toggle');
const metadataFields = {
  title: byId('track-title'), artist: byId('track-artist'), language: byId('track-language'),
};
const undoStack = [];
const redoStack = [];
let metadata;
let metadataEdit;
let project;
let draftLines;
let busy = false;
let activeLine = 0;
let recheckAnchor;
let recheckFromLine;
let tapping = false;
let tappedStart = null;
let peaks = [];

const activeOperations = new WeakMap();

function beginOperation(button, message) {
  const controller = new AbortController();
  const container = document.createElement('span');
  container.className = 'operation';
  const status = document.createElement('span');
  status.className = 'operation-progress';
  status.setAttribute('role', 'status');
  const label = document.createTextNode('');
  const dots = document.createElement('span');
  dots.className = 'operation-dots';
  dots.setAttribute('aria-hidden', 'true');
  const progressText = document.createElement('span');
  progressText.append(label, dots);
  status.append(progressText);
  let dotCount = 1;
  dots.textContent = '.';
  const dotTimer = setInterval(() => {
    dotCount = dotCount % 3 + 1;
    dots.textContent = '.'.repeat(dotCount);
  }, 400);
  const stop = document.createElement('button');
  stop.type = 'button';
  stop.className = 'stop-processing button-with-icon';
  stop.append(studioIcon('square'), 'Остановить');
  stop.addEventListener('click', () => {
    stop.disabled = true;
    setOperationLabel(controller, 'Останавливаю…');
    controller.abort();
  });
  container.append(status, stop);
  const hadFocus = document.activeElement === button;
  button.hidden = true;
  button.after(container);
  if (hadFocus) stop.focus({ preventScroll: true });
  activeOperations.set(controller, { button, container, label, stop, dotTimer });
  setOperationLabel(controller, message);
  return controller;
}

function setOperationLabel(controller, message) {
  const { label } = activeOperations.get(controller);
  const text = message.replace(/(?:…|\.{3})$/, '');
  if (label.data !== text) label.data = text;
}

function endOperation(controller) {
  const { button, container, stop, dotTimer } = activeOperations.get(controller);
  clearInterval(dotTimer);
  const restoreFocus = document.activeElement === stop || (controller.signal.aborted && document.activeElement === document.body);
  button.hidden = false;
  if (restoreFocus && button.getClientRects().length && !button.disabled) button.focus({ preventScroll: true });
  container.remove();
  activeOperations.delete(controller);
}

// Text inputs and editors already have native Select All behavior.
// Formatted text regions opt in because their markup is outside a native field.
studio.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
  if (event.key.toLowerCase() !== 'a' && event.code !== 'KeyA') return;
  const target = event.target;
  if (target.isContentEditable || target.matches?.('input, textarea, select')) return;
  const region = target.closest?.('[data-selectable-text]');
  if (!region) return;
  const selection = window.getSelection();
  if (!selection) return;
  event.preventDefault();
  selection.selectAllChildren(region);
});

const help = {
  shift: ['Автосдвиг строк', [
    'При изменении начала или конца строки следующие отметки сдвигаются на ту же величину. Слоги сдвигаются вместе со своими строками.',
    'Если перенос начала назад создаёт пересечение, конец текущей строки подстраивается под начало следующей.',
    'При выключенном автосдвиге меняется только выбранная строка. Проверка таймингов отмечает пересечения.',
  ]],
  follow: ['Автосмена строки', [
    'Во время воспроизведения выделение и список следуют за текущей строкой. В паузах выделение остаётся на месте.',
    'При выключенной автосмене выбранная строка остаётся активной. В режиме разметки пробелом переход выполняется после отметки конца.',
  ]],
  keyboard: ['Горячие клавиши', [
    'Пробел — начало выбранной строки, второй пробел — конец. Esc — прервать разметку.',
    'Клик по строке запускает трек с её начала. Shift + × очищает тайминги от выбранной строки до той, где нажали ×.',
    'Клик по − или + с зажатым Shift сдвигает отметку на тройной шаг. По умолчанию это 150 мс. Чтобы изменить обычный шаг (50 мс по умолчанию), нажми «Шаг» над списком строк.',
    'Ctrl+Z — отменить. Ctrl+Shift+Z или Ctrl+Y — повторить.',
  ]],
};

for (const button of document.querySelectorAll('[data-help]')) {
  button.addEventListener('click', () => {
    const [title, paragraphs] = help[button.dataset.help];
    byId('help-title').textContent = title;
    byId('help-content').replaceChildren(...paragraphs.map((content) => {
      const paragraph = document.createElement('p');
      paragraph.textContent = content;
      return paragraph;
    }));
    helpDialog.showModal();
  });
}

function applyTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  themeToggle.querySelector('use').setAttribute('href', dark ? '#icon-sun' : '#icon-moon');
  themeToggle.setAttribute('aria-pressed', String(dark));
  const label = dark ? 'Светлая тема' : 'Тёмная тема';
  themeToggle.setAttribute('aria-label', label);
  themeToggle.title = label;
  drawWaveform();
}

themeToggle.addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  localStorage.setItem('panda-editor-theme', dark ? 'dark' : 'light');
  applyTheme(dark);
});
for (const control of [autoShift, autoFollow]) {
  const key = 'panda-' + control.id;
  control.checked = localStorage.getItem(key) === 'true';
  control.addEventListener('change', () => localStorage.setItem(key, String(control.checked)));
}

document.addEventListener('keydown', (event) => {
  if (studio.dataset.tool !== 'sync' || busy || !project || helpDialog.open || stepDialog.open || !lyricsPanel.hidden || event.altKey || !(event.ctrlKey || event.metaKey)
    || event.target.matches?.('textarea, select, input[type="text"], [contenteditable="true"]')) return;
  if (event.code === 'KeyZ' || event.code === 'KeyY') {
    event.preventDefault();
    if (event.shiftKey || event.code === 'KeyY') moveHistory(redoStack, undoStack);
    else moveHistory(undoStack, redoStack);
  }
});

const savedMetadata = () => ({
  title: project.tracks[0].title || '',
  artist: project.tracks[0].artist || '',
  language: project.language || 'ru',
});
const savedLines = () => project.tracks[0].lyrics.lines;
const lines = () => draftLines;
const hasChanges = () => !!project && (edits.size > 0 || lines() !== savedLines()
  || JSON.stringify(metadata) !== JSON.stringify(savedMetadata()));
const audioDuration = () => Number.isFinite(player.duration) ? player.duration : (project?.tracks[0].duration || 0);

function captureDraft() {
  return structuredClone({ lines: lines(), rows: lines().map((_, index) => currentRows(index)), metadata, activeLine, tapping, recheckAnchor });
}

function setDraftLines(next) {
  draftLines = JSON.stringify(next) === JSON.stringify(savedLines()) ? savedLines() : next;
}

function rememberDraft() {
  undoStack.push(captureDraft());
  if (undoStack.length > 60) undoStack.shift();
  redoStack.length = 0;
}

function showMetadata() {
  for (const [key, field] of Object.entries(metadataFields)) field.value = metadata[key];
  byId('result-title').textContent = metadata.title.trim() || 'Тайминги';
}

function restoreDraft(snapshot) {
  edits.clear();
  setDraftLines(snapshot.lines);
  snapshot.rows.forEach((rows, index) => setTimingDraft(index, rows));
  metadata = snapshot.metadata;
  metadataEdit = null;
  activeLine = Math.min(snapshot.activeLine, lines().length - 1);
  recheckAnchor = snapshot.recheckAnchor;
  showMetadata();
  setTapMode(snapshot.tapping);
  updateTimingDraft();
}

function moveHistory(from, to) {
  if (busy || !project || !from.length) return;
  to.push(captureDraft());
  restoreDraft(from.pop());
}

back.addEventListener('click', () => {
  if (studio.dataset.tool === 'sync') moveHistory(undoStack, redoStack);
});
forward.addEventListener('click', () => {
  if (studio.dataset.tool === 'sync') moveHistory(redoStack, undoStack);
});
reset.addEventListener('click', () => {
  if (busy || !hasChanges()) return;
  rememberDraft();
  restoreDraft({ lines: savedLines(), rows: savedLines().map(readTimingRows), metadata: savedMetadata(), activeLine, tapping });
  showStatus('result-status', 'Восстановлена последняя сохранённая версия.');
});

metadataFields.language.replaceChildren(...[...language.options].map((option) => option.cloneNode(true)));
for (const [key, field] of Object.entries(metadataFields)) {
  field.addEventListener('focus', () => { metadataEdit = null; });
  field.addEventListener('input', () => {
    if (!project || busy || field.value === metadata[key]) return;
    if (metadataEdit !== field) rememberDraft();
    metadataEdit = field;
    metadata[key] = field.value;
    byId('result-title').textContent = metadata.title.trim() || 'Тайминги';
    showStatus('result-status', hasChanges() ? 'Сохрани правки перед скачиванием.' : '');
    updateControls();
  });
}

function validateTimeline() {
  const counts = { missing: new Set(), invalid: new Set(), syllables: new Set(), overlaps: new Set(), timed: [], hasMarks: false };
  const duration = audioDuration();
  lines().forEach((_, index) => {
    const [line, ...parts] = currentRows(index);
    counts.hasMarks ||= line.start !== '' || line.end !== '';
    const start = Number(line.start);
    const end = Number(line.end);
    if (line.start === '' || line.end === '') {
      counts.missing.add(index);
      return;
    }
    if (!validRange(line.start, line.end) || start < 0 || (duration && end > duration + 0.001)) {
      counts.invalid.add(index);
      return;
    }
    if (parts.some((part) => !validRange(part.start, part.end) || Number(part.start) < start || Number(part.end) > end)) {
      counts.syllables.add(index);
    }
    counts.timed.push({ index, start, end });
  });
  let longest;
  for (const line of [...counts.timed].sort((a, b) => a.start - b.start)) {
    if (longest && Math.round(line.start * 1000) < Math.round(longest.end * 1000)) {
      counts.overlaps.add(longest.index);
      counts.overlaps.add(line.index);
    }
    if (!longest || line.end > longest.end) longest = line;
  }
  return counts;
}

function fitSyllables(rows, start, end, repairedEnd) {
  const scale = (repairedEnd - start) / (end - start);
  const toTime = (ms) => (ms / 1000).toFixed(3);
  const next = [{ start: rows[0].start, end: toTime(repairedEnd) }];
  for (const part of rows.slice(1)) {
    const from = Math.round(Number(part.start) * 1000);
    const until = Math.round(Number(part.end) * 1000);
    if (!validRange(part.start, part.end) || until <= start || from >= end) return null;
    const left = Math.min(repairedEnd - 1, start + Math.round((Math.max(from, start) - start) * scale));
    const right = Math.max(left + 1, start + Math.round((Math.min(until, end) - start) * scale));
    next.push({ start: toTime(left), end: toTime(right) });
  }
  return next;
}

function planTimingRepair(validation) {
  const fixes = new Map();
  const nextForVoice = new Map();
  const timeline = [...validation.timed].sort((a, b) => a.start - b.start || a.index - b.index);
  const duration = audioDuration();
  const audioEnd = duration ? Math.round(duration * 1000) : Infinity;
  for (let position = timeline.length - 1; position >= 0; position--) {
    const line = timeline[position];
    const { index } = line;
    const voice = lines()[index].agent || 'v1';
    const start = Math.round(line.start * 1000);
    const end = Math.round(line.end * 1000);
    const nextStart = nextForVoice.get(voice);
    nextForVoice.set(voice, start);
    const rows = currentRows(index);
    const parts = rows.slice(1);
    const nextLine = timeline[position + 1];
    const limit = nextLine ? Math.min(audioEnd, Math.round(nextLine.start * 1000)) : audioEnd;
    if (validation.syllables.has(index) && parts.every((part) => validRange(part.start, part.end)
      && Math.round(Number(part.start) * 1000) >= start)
      && parts.some((part) => Number(part.start) < line.end)) {
      const lastPartEnd = parts.reduce((latest, part) => Math.max(latest, Math.round(Number(part.end) * 1000)), end);
      if (lastPartEnd > end && lastPartEnd <= limit) {
        fixes.set(index, [{ start: rows[0].start, end: (lastPartEnd / 1000).toFixed(3) }, ...parts]);
        continue;
      }
    }
    // A later line with a known start sets the end limit for the same vocal part.
    // Coincident starts need a listening check to decide which line should move.
    const minimumDuration = Math.max(defaultBoundaryStepMs, rows.length - 1);
    const repairedEnd = nextStart - start >= minimumDuration && nextStart < end ? nextStart : end;
    if (repairedEnd === end && !validation.syllables.has(index)) continue;
    const repaired = fitSyllables(rows, start, end, repairedEnd);
    fixes.set(index, repaired || [{ start: rows[0].start, end: (repairedEnd / 1000).toFixed(3) }]);
  }
  return fixes;
}

repairTimings.addEventListener('click', () => {
  if (busy || !project) return;
  const fixes = planTimingRepair(validateTimeline());
  if (!fixes.size) return;
  rememberDraft();
  let removedSyllables = 0;
  const repairedLines = [...lines()];
  for (const [index, rows] of fixes) {
    if (rows.length === 1 && syllableGroups(repairedLines[index]).length) {
      repairedLines[index] = { ...repairedLines[index], rawSyllabi: [], adlibSyllabi: [] };
      removedSyllables++;
    }
  }
  if (removedSyllables) setDraftLines(repairedLines);
  for (const [index, rows] of fixes) setTimingDraft(index, rows);
  updateTimingDraft();
  const remaining = validateTimeline();
  const needsListening = hasTimingIssues(remaining);
  showStatus('result-status', 'Исправлено строк: ' + fixes.size + '. Проверь на слух и сохрани правки.'
    + (removedSyllables ? ' Оставлены только тайминги строк, где отметки слогов нельзя было совместить с границами (' + removedSyllables + ').' : '')
    + (needsListening ? ' Оставшиеся предупреждения можно проверить вручную.' : ''));
});

function hasTimingIssues(counts) {
  return counts.missing.size || counts.invalid.size || counts.syllables.size || counts.overlaps.size;
}

function showValidation(counts) {
  const box = byId('validation');
  if (!counts.hasMarks) {
    box.dataset.state = 'empty';
    box.textContent = 'Таймингов пока нет. Запусти трек и отмечай начало и конец строк пробелом.';
    return;
  }
  const blocked = hasTimingIssues(counts);
  box.textContent = blocked ? '' : 'Тайминги проверены';
  if (blocked) {
    const requirement = document.createElement('strong');
    requirement.className = 'timing-requirement';
    requirement.textContent = 'Исправь отмеченные строки, чтобы скачать TTML и LRC.';
    box.append(requirement);
  }
  const groups = [
    ['Без начала или конца', counts.missing],
    ['Некорректные границы строк', counts.invalid],
    ['Отметки слогов или слов некорректны либо выходят за границы строк', counts.syllables],
    ['Пересекаются строки', counts.overlaps],
  ];
  for (const [label, indices] of groups) {
    if (!indices.size) continue;
    const links = document.createElement('span');
    links.className = 'overlap-links';
    links.classList.add('blocking-overlap-links');
    links.append(label + ' ');
    for (const [position, index] of [...indices].sort((a, b) => a - b).entries()) {
      if (position) links.append(', ');
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.textContent = String(index + 1);
      jump.title = 'Перейти к строке ' + (index + 1);
      jump.disabled = busy;
      jump.addEventListener('click', () => {
        selectLine(index, true);
        lineList.children[index].querySelector('.line-text').focus();
      });
      links.append(jump);
    }
    box.append(links);
  }
  box.dataset.state = blocked ? 'blocked' : 'ok';
}

function showStatus(id, message, isError = false) {
  const status = byId(id);
  status.textContent = message;
  status.hidden = !message;
  status.classList.toggle('error', isError);
}

function getRecheckAnchor() {
  const { index, boundary } = recheckAnchor || { index: activeLine, boundary: 'start' };
  const fromStart = boundary === 'start';
  const time = currentRows(index)[0][boundary];
  const offset = fromStart ? index : index + 1;
  return time !== '' && Number(time) >= 0 && Number(time) < audioDuration() && offset < lines().length
    ? { index, fromStart, anchor: Number(time), offset } : null;
}

function updateRecheckControl() {
  const point = project && getRecheckAnchor();
  recheckTiming.disabled = busy || tapping || !point;
  recheckTiming.title = point
    ? `С ${point.fromStart ? 'начала' : 'конца'} строки ${point.index + 1} (${clock(point.anchor)})`
    : 'Отметь начало строки, с которой сбились тайминги';
}

function updateControls() {
  const changes = hasChanges();
  const validation = project && validateTimeline();
  const timingBlocked = validation && hasTimingIssues(validation);
  const audioName = audioFile.files[0]?.name || reusableAudio?.filename;
  const audioFilename = byId('track-file-name');
  audioFilename.textContent = audioName || 'Выбрать';
  audioFilename.title = audioName || '';
  audioFile.closest('.file-picker').classList.toggle('picked', Boolean(audioName));
  clearAudio.hidden = !audioName;
  for (const input of [audioFile, lyricsText, lyricsFile, language, syncMode, clearAudio]) input.disabled = busy;
  sync.disabled = busy || !audioName || !(lyricsFile.files.length || lyricsText.value.trim());
  manual.disabled = sync.disabled;
  for (const button of downloadButtons) {
    button.disabled = busy || changes || !validation || Boolean(timingBlocked);
    if (timingBlocked) button.setAttribute('aria-describedby', 'validation');
    else button.removeAttribute('aria-describedby');
  }
  for (const [index, row] of [...lineList.children].entries()) {
    row.classList.toggle('is-rechecking', recheckFromLine !== undefined && index >= recheckFromLine);
    row.classList.toggle('timing-error', Boolean(validation?.hasMarks
      && [validation.missing, validation.invalid, validation.syllables, validation.overlaps].some((group) => group.has(index))));
  }
  for (const button of lineList.querySelectorAll('button')) button.disabled = busy || button.dataset.unset === 'true';
  for (const input of [...Object.values(metadataFields), autoShift, autoFollow]) input.disabled = busy;
  if (studio.dataset.tool === 'sync') {
    back.disabled = busy || !undoStack.length;
    forward.disabled = busy || !redoStack.length;
  }
  reset.disabled = busy || !changes;
  editLyrics.disabled = busy || !project;
  lyricsEditor.disabled = busy;
  byId('download-edited-lyrics').disabled = busy;
  updateRecheckControl();
  clearTimings.disabled = busy || !project || !lines().some((_, index) => {
    const [{ start, end }] = currentRows(index);
    return start !== '' || end !== '';
  });
  saveTimes.disabled = busy || !changes;
  resume.disabled = busy;
  if (validation) showValidation(validation);
  const canRepair = validation && (validation.syllables.size || validation.overlaps.size) && planTimingRepair(validation).size > 0;
  repairTimings.hidden = !canRepair;
  repairTimings.disabled = busy || !canRepair;
}

async function post(path, body, signal) {
  const options = body instanceof FormData
    ? { body }
    : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } };
  const response = await fetch(path, { method: 'POST', signal, ...options });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || 'Студия не смогла завершить операцию. Попробуй ещё раз.');
  }
  return response;
}

const alignmentLabels = {
  vocal_model: 'Загружаю модель выделения вокала…',
  separating: 'Выделяю вокал…',
  speech_model: 'Загружаю модель распознавания…',
  recognizing: 'Распознаю слова…',
  aligning: 'Сопоставляю текст с аудио…',
};

async function alignImportedTrack(project, controller, data) {
  const url = '/api/project/' + encodeURIComponent(project.id);
  const progress = new AbortController();
  const stopPolling = () => progress.abort();
  controller.signal.addEventListener('abort', stopPolling, { once: true });
  let timer;
  const poll = async () => {
    try {
      const response = await fetch(url + '/alignment_progress', { signal: progress.signal, cache: 'no-store' });
      if (response.ok) {
        const { phase } = await response.json();
        if (alignmentLabels[phase] && !progress.signal.aborted) setOperationLabel(controller, alignmentLabels[phase]);
      }
    } catch {
      // The alignment request reports errors.
    } finally {
      if (!progress.signal.aborted) timer = setTimeout(poll, 350);
    }
  };
  timer = setTimeout(poll, 200);
  try {
    return await (await post(url + '/align_track', data, controller.signal)).json();
  } finally {
    stopPolling();
    clearTimeout(timer);
    controller.signal.removeEventListener('abort', stopPolling);
  }
}

function selectTrackFiles(files) {
  if (busy || !files.length) return;
  selectSidebarTab(uploadTab);
  importPanel.scrollIntoView({ block: 'nearest' });
  const selections = new Map();
  for (const file of files) {
    const extension = file.name.match(/\.[^.]+$/)?.[0].toLowerCase();
    const field = [audioFile, lyricsFile].find((input) => input.accept.split(',').includes(extension));
    if (!field || selections.has(field)) {
      const message = field ? 'Добавь по одному аудиофайлу и файлу с текстом.'
        : `Формат файла «${file.name}» не поддерживается. Текст можно загрузить в DOCX или TXT.`;
      showStatus('file-drop-status', message, true);
      return;
    }
    selections.set(field, file);
  }
  for (const [field, file] of selections) {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    field.files = transfer.files;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

const isFileDrag = (event) => studio.dataset.tool === 'sync' && event.dataTransfer.types.includes('Files');
let fileDragDepth = 0;
function clearFileDrag() {
  fileDragDepth = 0;
  document.documentElement.classList.remove('file-drag-active');
}
window.addEventListener('dragenter', (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  fileDragDepth += 1;
  document.documentElement.classList.toggle('file-drag-active', !busy);
});
window.addEventListener('dragover', (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  document.documentElement.classList.toggle('file-drag-active', !busy);
  event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
});
window.addEventListener('dragleave', (event) => {
  if (isFileDrag(event) && --fileDragDepth <= 0) clearFileDrag();
});
window.addEventListener('drop', (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  clearFileDrag();
  selectTrackFiles(event.dataTransfer.files);
});

// Reset the picker on open so that choosing the very same file fires change.
for (const input of [audioFile, lyricsFile]) {
  let previous;
  input.addEventListener('click', () => {
    previous = input.files;
    input.value = '';
  });
  input.addEventListener('cancel', () => {
    if (previous) input.files = previous;
    previous = undefined;
    updateControls();
  });
  input.addEventListener('change', () => { previous = undefined; });
}

clearAudio.addEventListener('click', () => {
  audioFile.value = '';
  reusableAudio = undefined;
  audioFile.dispatchEvent(new Event('change'));
  audioFile.focus();
});

let autoSyncQueued = false;
function syncAfterAttaching(input) {
  if (!input.files.length || autoSyncQueued) return;
  autoSyncQueued = true;
  queueMicrotask(() => {
    autoSyncQueued = false;
    if (!sync.disabled) form.requestSubmit(sync);
  });
}

audioFile.addEventListener('change', () => {
  if (audioFile.files.length) reusableAudio = undefined;
  showStatus('file-drop-status', '');
  updateControls();
  syncAfterAttaching(audioFile);
});
lyricsText.addEventListener('input', () => {
  if (lyricsText.value.trim()) lyricsFile.value = '';
  showStatus('file-drop-status', '');
  updateControls();
});
lyricsFile.addEventListener('change', () => {
  if (lyricsFile.files.length) lyricsText.value = '';
  showStatus('file-drop-status', '');
  updateControls();
  syncAfterAttaching(lyricsFile);
});
function rememberSelection(select, key) {
  const saved = localStorage.getItem(key);
  if ([...select.options].some(option => option.value === saved)) select.value = saved;
  select.addEventListener('change', () => localStorage.setItem(key, select.value));
}
rememberSelection(language, 'panda-track-language');
rememberSelection(syncMode, 'panda-sync-mode');

function finishImport(imported) {
  audioFile.value = '';
  reusableAudio = imported.tracks[0];
  showProject(imported);
  localStorage.setItem('panda-last-track-project', imported.id);
}

function placeUntimedLines(track) {
  track.lyrics.lines = (track.unplacedLines?.length ? track.unplacedLines : track.lyrics.lines).map(withoutTimings);
  track.unplacedLines = [];
  track.status = 'raw_lyrics';
  track.lyrics.meta = { ...track.lyrics.meta, timingType: 'Line' };
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const manualOnly = event.submitter === manual;
  const warning = manualOnly
    ? 'Импортировать этот текст и аудио без таймингов? Таймкоды в редакторе сбросятся.'
    : 'Запустить новую синхронизацию? Таймкоды в редакторе сбросятся, и студия рассчитает их заново по выбранным тексту и аудио.';
  if (sync.disabled || (project && !confirm(warning))) return;
  const document = lyricsFile.files[0];
  const fromFile = document || new Blob([lyricsText.value], { type: 'text/plain' });
  const extension = document?.name.match(/\.[^.]+$/)?.[0] || '.txt';
  const audio = new FormData();
  const selectedAudio = audioFile.files[0];
  const audioName = selectedAudio?.name || reusableAudio.filename;
  const sameAudio = !selectedAudio && reusableAudio.fileId === project?.tracks[0].fileId;
  let pending;
  let alignmentStarted = false;
  const controller = beginOperation(manualOnly ? manual : sync, 'Загружаю файлы…');
  const { signal } = controller;
  busy = true;
  updateControls();
  try {
    showStatus('sync-status', '');
    let uploaded;
    if (sameAudio) {
      uploaded = await (await post('/api/project/' + encodeURIComponent(project.id) + '/reuse_audio', {}, signal)).json();
    } else {
      audio.append('files', selectedAudio);
      uploaded = await (await post('/api/project/upload_audio', audio, signal)).json();
    }
    const lyrics = new FormData();
    const stem = audioName.replace(/\.[^.]+$/, '');
    lyrics.append('files', fromFile, stem + extension);
    const assigned = await (await post('/api/project/' + uploaded.project_id + '/upload_lyrics', lyrics, signal)).json();
    signal.throwIfAborted();
    if (!assigned.matched_count) {
      throw new Error(assigned.import_errors?.length
        ? 'Не удалось прочитать документ Word. Проверь, что в файле DOCX есть текст.'
        : 'Не удалось привязать текст к треку.');
    }
    if (assigned.project.tracks[0].status === 'empty') throw new Error('В файле нет текста песни.');
    pending = assigned.project;
    pending.language = language.value;
    if (sameAudio) {
      const track = pending.tracks[0];
      track.title = metadata.title;
      track.artist = metadata.artist;
      if (track.title) pending.title = track.title;
    }
    placeUntimedLines(pending.tracks[0]);
    await post('/api/project/save_project', pending, signal);
    signal.throwIfAborted();
    if (manualOnly) {
      finishImport(pending);
      setTapMode(true);
      showStatus('sync-status', '');
      return;
    }
    alignmentStarted = true;
    setOperationLabel(controller, 'Запускаю синхронизацию…');
    const started = performance.now();
    const aligned = await alignImportedTrack(pending, controller, {
      track_id: pending.tracks[0].id,
      language: pending.language,
      whisper_model: syncMode.value === 'turbo' ? 'large-v3-turbo' : 'base',
      mode: 'studio_ai',
      quality: syncMode.value === 'quality',
      mix_only: syncMode.value !== 'quality',
      cancellable: true,
    });
    signal.throwIfAborted();
    const elapsed = Math.max(1, Math.round((performance.now() - started) / 1000));
    if (!aligned.track?.lyrics?.lines?.length || aligned.track.lyrics.meta?.matchedLineCount === 0) {
      pending.tracks[0] = aligned.track || pending.tracks[0];
      placeUntimedLines(pending.tracks[0]);
      await post('/api/project/save_project', pending, signal);
      signal.throwIfAborted();
      finishImport(pending);
      const reason = aligned.track?.lyrics?.meta?.insufficientAudioMatches ? 'Найдено только одно совпадение. Проверь, что текст соответствует этой версии записи.'
        : 'Совпадений с аудио не найдено. Проверь текст и запись или разметь вручную.';
      showStatus('result-status', 'Новый текст открыт без таймингов. ' + reason + ' Время: ' + elapsed + ' с.', true);
      return;
    }
    pending.tracks[0] = aligned.track;
    finishImport(pending);
    const matched = aligned.track.lyrics.meta?.matchedLineCount;
    const total = aligned.track.lyrics.lines.length;
    const coverage = Number.isInteger(matched) ? ' · Совпадений по аудио: ' + matched + ' из ' + total : '';
    const estimated = aligned.track.lyrics.meta?.estimatedLineCount || 0;
    const unplaced = Number.isInteger(matched) ? total - matched - estimated : 0;
    const note = (estimated ? ' Примерных таймингов: ' + estimated + '. Проверь отмеченные строки на слух.' : '')
      + (unplaced > 0 ? ' Без таймингов: ' + unplaced + '.' : '')
      + (aligned.track.lyrics.meta?.insufficientAudioMatches ? ' Слишком мало совпадений для примерной разметки. Проверь версию текста и записи.' : '');
    const source = aligned.track.alignmentAudio === 'vocals' ? ' Выбран выделенный вокал.' : ' Выбран исходный микс.';
    const comparison = aligned.track.lyrics.meta?.comparedAudioSources === 2 ? ' Сравнил микс и вокал.' : '';
    const model = aligned.track.lyrics.meta?.whisperModel;
    const engine = model ? ' · Whisper ' + model : '';
    showStatus('result-status', 'Синхронизация за ' + elapsed + ' с' + engine + coverage + '.' + comparison + source + note);
    result.scrollIntoView({ block: 'nearest' });
  } catch (error) {
    if (alignmentStarted && !signal.aborted) {
      finishImport(pending);
      showStatus('result-status', 'Автосинхронизация не удалась. Новый текст открыт без таймингов. Запусти синхронизацию повторно или разметь строки вручную.', true);
    } else {
      selectSidebarTab(uploadTab);
      const stopped = manualOnly ? 'Загрузка остановлена.' : 'Синхронизация остановлена.';
      showStatus('sync-status', signal.aborted ? stopped : error.message, !signal.aborted);
    }
  } finally {
    busy = false;
    updateControls();
    endOperation(controller);
  }
});

function showProject(saved) {
  project = saved;
  draftLines = savedLines();
  edits.clear();
  undoStack.length = 0;
  redoStack.length = 0;
  metadataEdit = null;
  metadata = savedMetadata();
  activeLine = 0;
  recheckAnchor = undefined;
  setTapMode(false);
  setLyricsPanel(false);
  player.src = saved.tracks[0].audioUrl;
  loadWaveform(player.src);
  showMetadata();
  renderLineList();
  result.hidden = false;
  emptyWorkspace.hidden = true;
  projectTab.disabled = false;
  studio.classList.remove('studio-empty');
  selectSidebarTab(projectTab);
  resume.hidden = true;
  showStatus('result-status', '');
}

function selectSidebarTab(tab) {
  for (const button of [uploadTab, projectTab]) {
    const active = button === tab;
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  }
  importPanel.hidden = tab !== uploadTab;
  inspector.hidden = tab !== projectTab;
  byId('project-downloads').hidden = inspector.hidden;
  importPanel.parentElement.scrollTop = 0;
}

for (const tab of [uploadTab, projectTab]) {
  tab.addEventListener('click', () => selectSidebarTab(tab));
  tab.addEventListener('keydown', (event) => {
    if (projectTab.disabled || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const target = event.key === 'Home' ? uploadTab : event.key === 'End' ? projectTab
      : tab === uploadTab ? projectTab : uploadTab;
    selectSidebarTab(target);
    target.focus();
  });
}


function trackDownloadName({ artist, title }, purpose, extension) {
  const clean = (value) => (value || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim();
  return [clean(artist), '«' + (clean(title) || 'Без названия') + '»', purpose].filter(Boolean).join(' - ') + '.' + extension;
}

function currentStudioText() {
  return project ? { name: metadata.title, artist: metadata.artist, text: lines().map(formatLineText).join('\n') } : null;
}

async function findLastTrack() {
  let id = localStorage.getItem('panda-last-track-project');
  if (!id) {
    try { id = JSON.parse(localStorage.getItem('lrcgen_active_project'))?.id; } catch {}
  }
  if (!id) return;
  try {
    const response = await fetch('/api/project/' + encodeURIComponent(id));
    if (!response.ok) return;
    const saved = await response.json();
    if (project || saved.tracks?.length !== 1 || !saved.tracks[0].lyrics?.lines?.length) return;
    resume.hidden = false;
    resume.onclick = () => {
      audioFile.value = lyricsFile.value = '';
      lyricsFile.dispatchEvent(new Event('change'));
      reusableAudio = saved.tracks[0];
      lyricsText.value = saved.tracks[0].lyrics.lines.map(formatLineText).join('\n');
      if ([...language.options].some((option) => option.value === saved.language)) language.value = saved.language;
      showProject(saved);
      result.scrollIntoView({ block: 'start' });
      updateControls();
    };
  } catch {}
}

const clock = (seconds) => {
  const total = Math.round(seconds * 1000);
  const ms = Math.abs(total);
  const minutes = String(Math.floor(ms / 60000)).padStart(2, '0');
  const rest = ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
  return (total < 0 ? '−' : '') + minutes + ':' + rest;
};
const syllableGroups = (line) => [...(line.rawSyllabi || []), ...(line.adlibSyllabi || [])];
const validRange = (start, end) => start !== '' && end !== '' && Number.isFinite(Number(start))
  && Number.isFinite(Number(end)) && Number(end) > Number(start);
const currentRows = (index) => edits.get(index) || readTimingRows(lines()[index]);

function formatLineText(line) {
  const adlib = line.adlib && line.adlib !== line.text ? '(' + line.adlib + ')' : '';
  return [line.text, adlib].filter(Boolean).join(' ');
}

function withoutTimings(line) {
  return { ...line, start: 0, end: 0, rawSyllabi: [], adlibSyllabi: [], isSimultaneous: false, laneIndex: 0, estimatedTiming: false };
}

clearTimings.addEventListener('click', () => {
  if (clearTimings.disabled || !confirm('Очистить все тайминги и начать разметку с первой строки?')) return;
  rememberDraft();
  edits.clear();
  setDraftLines(lines().map(withoutTimings));
  player.pause();
  if (Number.isFinite(player.duration)) player.currentTime = 0;
  activeLine = 0;
  recheckAnchor = undefined;
  setTapMode(true);
  lineList.scrollTop = 0;
  updatePlayhead();
  updateTimingDraft();
  showStatus('result-status', 'Тайминги очищены.');
  lineList.children[0].querySelector('.line-text').focus();
});

function clearTimingRange(first, last) {
  rememberDraft();
  const next = [...lines()];
  for (let i = first; i <= last; i++) {
    next[i] = withoutTimings(next[i]);
    edits.delete(i);
  }
  setDraftLines(next);
  activeLine = first;
  recheckAnchor = undefined;
  setTapMode(true);
  updateTimingDraft();
  selectLine(first, true);
  lineList.children[first].querySelector('.line-text').focus({ preventScroll: true });
}

function parseEditedLine(value) {
  const adlibs = [];
  const text = value.replace(/\(([^()]+)\)/g, (_, adlib) => {
    adlibs.push(adlib.trim());
    return '';
  }).replace(/\s+/g, ' ').trim();
  return { text, adlib: adlibs.join(' ') || null };
}

function setLyricsPanel(open) {
  lyricsPanel.hidden = !open;
  editLyrics.setAttribute('aria-expanded', String(open));
}

editLyrics.addEventListener('click', () => {
  if (busy || !project) return;
  if (!lyricsPanel.hidden) {
    setLyricsPanel(false);
    return;
  }
  lyricsEditor.value = lines().map(formatLineText).join('\n');
  showStatus('lyrics-edit-error', '');
  setLyricsPanel(true);
  lyricsEditor.focus({ preventScroll: true });
});
function closeLyricsEditor() {
  setLyricsPanel(false);
  editLyrics.focus({ preventScroll: true });
}
byId('cancel-lyrics-edit').addEventListener('click', closeLyricsEditor);
lyricsPanel.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeLyricsEditor();
});

function editedLyrics() {
  const after = lyricsEditor.value.trimEnd().split(/\r?\n/).map((line) => line.trim());
  if (after.length !== lines().length || after.some((line) => !line)) {
    showStatus('lyrics-edit-error', 'Сохрани все ' + lines().length + ' строк и заполни каждую из них.', true);
    return null;
  }
  showStatus('lyrics-edit-error', '');
  return after;
}

byId('download-edited-lyrics').addEventListener('click', () => {
  const after = editedLyrics();
  if (!after) return;
  const url = URL.createObjectURL(new Blob([after.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = trackDownloadName(metadata, 'текст для синхронизации', 'txt');
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
});

byId('lyrics-edit-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (busy || !project) return;
  const after = editedLyrics();
  if (!after) return;
  const before = lines().map(formatLineText);
  if (before.every((line, index) => line === after[index])) {
    closeLyricsEditor();
    return;
  }

  rememberDraft();
  const sourceRows = lines().map((_, index) => currentRows(index));
  const nextLines = lines().map((line, index) => before[index] === after[index] ? line : {
    ...line, ...parseEditedLine(after[index]), rawSyllabi: [], adlibSyllabi: [],
  });
  edits.clear();
  setDraftLines(nextLines);
  sourceRows.forEach((rows, index) => setTimingDraft(index, before[index] === after[index] ? rows : [rows[0]]));
  closeLyricsEditor();
  updateTimingDraft();
  selectLine(activeLine, true);
  showStatus('result-status', 'Текст обновлён. Сохрани правки.');
});

function selectLine(index, scroll = false) {
  const previous = lineList.children[activeLine];
  if (!scroll && recheckAnchor?.index !== index) recheckAnchor = undefined;
  if (activeLine !== index) {
    if (tappedStart !== null && previous) {
      const time = currentRows(activeLine)[0].start;
      previous.querySelector('output').textContent = time === '' ? '—' : clock(Number(time));
    }
    tappedStart = null;
  }
  activeLine = index;
  previous?.classList.remove('selected');
  previous?.querySelector('.line-text').setAttribute('aria-pressed', 'false');
  const row = lineList.children[index];
  row.classList.add('selected');
  row.querySelector('.line-text').setAttribute('aria-pressed', 'true');
  if (scroll) {
    const listRect = lineList.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (rowRect.bottom > listRect.bottom) lineList.scrollTop += rowRect.bottom - listRect.bottom;
    if (rowRect.top < listRect.top) lineList.scrollTop -= listRect.top - rowRect.top;
  }
  renderTapHint();
  updateRecheckControl();
  drawWaveform();
}

function renderLineList() {
  byId('line-count').textContent = '(' + lines().length + ')';
  const position = lineList.scrollTop;
  lineList.replaceChildren(...lines().map((line, index) => {
    const row = document.createElement('div');
    row.className = 'line-row' + (index === activeLine ? ' selected' : '');
    const number = document.createElement('span');
    number.className = 'line-number';
    number.textContent = String(index + 1).padStart(2, '0');
    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'row-play';
    play.setAttribute('aria-label', 'Играть со строки ' + (index + 1));
    play.title = play.getAttribute('aria-label');
    play.append(studioIcon('skip-forward'));
    play.addEventListener('click', () => {
      selectLine(index);
      playLine(index);
    });
    const label = document.createElement('button');
    label.type = 'button';
    label.className = 'line-text';
    label.textContent = formatLineText(line) || 'Строка ' + (index + 1);
    label.title = 'Играть с начала строки';
    if (line.estimatedTiming && !edits.has(index)) {
      const marker = document.createElement('span');
      marker.className = 'estimated-timing';
      marker.textContent = 'Примерно';
      marker.title = 'Тайминг рассчитан по соседним строкам. Проверь на слух.';
      label.append(marker);
    }
    label.setAttribute('aria-pressed', String(index === activeLine));
    const options = document.createElement('div');
    options.className = 'row-times';
    const times = currentRows(index)[0];
    for (const [key, name] of [['start', 'Начало'], ['end', 'Конец']]) {
      const pair = document.createElement('span');
      pair.className = 'row-time';
      pair.dataset.boundary = key;
      const caption = document.createElement('span');
      caption.className = 'boundary-label';
      caption.textContent = name;
      const time = document.createElement('output');
      const value = key === 'start' && index === activeLine && tappedStart !== null ? tappedStart : times[key];
      time.textContent = value === '' ? '—' : clock(Number(value));
      time.setAttribute('aria-label', name);
      const target = document.createElement('button');
      target.type = 'button';
      target.className = 'target';
      target.dataset.boundary = key;
      target.setAttribute('aria-label', name + ' строки ' + (index + 1) + ' по курсору');
      target.title = target.getAttribute('aria-label');
      target.append(studioIcon('circle-dot'));
      target.addEventListener('click', () => stampBoundary(index, key));
      const steps = document.createElement('span');
      steps.className = 'boundary-steps';
      for (const [direction, icon] of [[-1, 'minus'], [1, 'plus']]) {
        const step = document.createElement('button');
        step.type = 'button';
        step.className = 'nudge';
        step.append(studioIcon(icon));
        step.dataset.boundaryName = name + ' строки ' + (index + 1);
        step.dataset.step = direction;
        describeNudge(step);
        step.dataset.unset = String(times[key] === '');
        step.disabled = busy || times[key] === '';
        step.addEventListener('click', (event) => {
          const previous = Number(currentRows(index)[0][key]);
          const ms = Math.round(previous * 1000) + direction * boundaryStepMs * (event.shiftKey ? 3 : 1);
          if (changeBoundary(index, key, ms)) {
            lineList.children[index].querySelector('.row-time[data-boundary="' + key + '"] [data-step="' + direction + '"]')
              ?.focus({ preventScroll: true });
          }
        });
        steps.append(step);
      }
      pair.append(caption, time, steps, target);
      options.append(pair);
    }
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'row-clear';
    clear.append(studioIcon('x'));
    clear.setAttribute('aria-label', 'Очистить тайминги строки ' + (index + 1));
    clear.title = 'Очистить тайминги. С Shift — очистить диапазон от выбранной строки.';
    clear.addEventListener('click', (event) => {
      if (busy) return;
      const from = event.shiftKey ? activeLine : index;
      clearTimingRange(Math.min(from, index), Math.max(from, index));
    });
    row.append(number, play, options, label, clear);
    row.addEventListener('click', (event) => {
      if (busy || event.detail > 1 || event.target.closest('.target, .row-play, .nudge, .row-clear')) return;
      selectLine(index);
      playLine(index);
    });
    return row;
  }));
  lineList.scrollTop = position;
}

function updateTimingDraft() {
  renderLineList();
  drawWaveform();
  showStatus('result-status', hasChanges() ? 'Сохрани правки перед скачиванием.' : '');
  updateControls();
}

function setTimingDraft(index, rows) {
  if (JSON.stringify(rows) === JSON.stringify(readTimingRows(lines()[index]))) edits.delete(index);
  else edits.set(index, rows);
}

function setLineRange(index, start, end, boundary = 'end') {
  const rows = currentRows(index);
  const [line, ...syllables] = rows;
  if (line.start === start && line.end === end) return;
  rememberDraft();
  const previousStart = Number(line.start);
  const previousEnd = Number(line.end);
  const changedTime = boundary === 'start' ? start : end;
  const previousTime = line[boundary];
  const shiftMs = autoShift.checked && previousTime !== '' && changedTime !== ''
    ? Math.round(Number(changedTime) * 1000) - Math.round(Number(previousTime) * 1000) : 0;
  if (boundary === 'start' && shiftMs < 0 && end !== '') {
    for (let next = index + 1; next < lines().length; next++) {
      const nextStart = currentRows(next)[0].start;
      if (nextStart === '') continue;
      const maxEnd = Math.max(Math.round(Number(nextStart) * 1000), Math.round(previousEnd * 1000)) + shiftMs;
      if (Math.round(Number(end) * 1000) > maxEnd) end = (maxEnd / 1000).toFixed(3);
      break;
    }
  }
  if (validRange(start, end) && validRange(line.start, line.end)) {
    const resize = syllables.some((part) => Number(part.start) < Number(start) || Number(part.end) > Number(end));
    for (const part of syllables) {
      for (const [key, oldBoundary, newBoundary] of [['start', previousStart, Number(start)], ['end', previousEnd, Number(end)]]) {
        const original = Number(part[key]);
        if (resize) {
          const relative = Math.max(0, Math.min(1, (original - previousStart) / (previousEnd - previousStart)));
          part[key] = (Number(start) + relative * (Number(end) - Number(start))).toFixed(3);
        } else if (Math.abs(original - oldBoundary) <= 0.003) {
          part[key] = newBoundary.toFixed(3);
        }
      }
    }
  }
  line.start = start;
  line.end = end;
  setTimingDraft(index, rows);
  if (shiftMs) {
    const move = (time) => time === '' ? '' : ((Math.round(Number(time) * 1000) + shiftMs) / 1000).toFixed(3);
    for (let next = index + 1; next < lines().length; next++) {
      const following = currentRows(next);
      if (following[0].start === '' && following[0].end === '') continue;
      setTimingDraft(next, following.map((part) => ({ start: move(part.start), end: move(part.end) })));
    }
  }
  updateTimingDraft();
}

function stampBoundary(index, key) {
  if (busy || !Number.isFinite(player.duration)) return;
  changeBoundary(index, key, Math.round(player.currentTime * 1000));
}

function changeBoundary(index, key, ms) {
  if (busy) return false;
  const duration = audioDuration();
  if (ms < 0 || (duration && ms > Math.ceil(duration * 1000))) {
    showStatus('result-status', 'Отметка должна быть в пределах трека.', true);
    return false;
  }
  tappedStart = null;
  selectLine(index);
  const line = currentRows(index)[0];
  const time = (ms / 1000).toFixed(3);
  const start = key === 'start' ? time : line.start;
  const end = key === 'end' ? time : line.end;
  if (start !== '' && end !== '' && !validRange(start, end)) {
    showStatus('result-status', 'Конец строки должен быть позже её начала.', true);
    return false;
  }
  setLineRange(index, start, end, key);
  recheckAnchor = { index, boundary: key };
  updateRecheckControl();
  return true;
}

recheckTiming.addEventListener('click', async () => {
  if (recheckTiming.disabled) return;
  const { fromStart, anchor, offset } = getRecheckAnchor();
  const text = lines().slice(offset).map(formatLineText);
  const controller = beginOperation(recheckTiming, 'Перепроверяю строки ' + (offset + 1) + '–' + lines().length + '…');
  const { signal } = controller;
  busy = true;
  recheckFromLine = offset;
  updateControls();
  showStatus('result-status', `Перепроверяю строки с ${offset + 1}-й до конца трека…`);
  try {
    const { suggestions } = await (await post('/api/project/' + project.id + '/recheck_timeline', {
      track_id: project.tracks[0].id, anchor, from_start: fromStart, language: metadata.language, lines: text,
    }, signal)).json();
    signal.throwIfAborted();
    const applicable = suggestions.filter(({ index, estimatedTiming }) => {
      const { start, end } = currentRows(offset + index)[0];
      return !estimatedTiming || !validRange(start, end) || lines()[offset + index].estimatedTiming;
    });
    if (!applicable.length) {
      showStatus('result-status', 'Уверенных совпадений нет. Попробуй отметить начало следующей строки.', true);
      return;
    }
    const nextLines = [...lines()];
    rememberDraft();
    for (const { index, start, end, rawSyllabi, adlibSyllabi, estimatedTiming } of applicable) {
      const i = offset + index;
      nextLines[i] = { ...nextLines[i], start, end, rawSyllabi, adlibSyllabi, estimatedTiming };
      edits.delete(i);
    }
    setDraftLines(nextLines);
    updateTimingDraft();
    const estimated = applicable.filter((item) => item.estimatedTiming).length;
    const confirmed = applicable.length - estimated;
    const missed = text.length - applicable.length;
    const message = `Уточнено строк: ${confirmed}.` + (estimated ? ` Примерных таймингов: ${estimated}.` : '')
      + (missed ? ` С прежними таймингами: ${missed}.` : '');
    showStatus('result-status', message + (hasChanges() ? ' Сохрани правки.' : ''));
  } catch (error) {
    showStatus('result-status', signal.aborted ? 'Перепроверка остановлена.' : error.message, !signal.aborted);
  } finally {
    recheckFromLine = undefined;
    busy = false;
    updateControls();
    endOperation(controller);
  }
});

function renderTapHint() {
  const hint = byId('tap-hint');
  hint.classList.toggle('is-marking', tapping);
  hint.textContent = tapping
    ? 'Строка ' + (activeLine + 1) + ' · Пробел — ' + (tappedStart === null ? 'начало' : 'конец')
    : 'Пробел — начало и конец выбранной строки. Shift + × очищает диапазон.';
}

function setTapMode(enabled) {
  tapping = enabled;
  tappedStart = null;
  renderTapHint();
  updateRecheckControl();
}

document.addEventListener('keydown', (event) => {
  if (studio.dataset.tool !== 'sync' || busy || result.hidden || helpDialog.open || stepDialog.open || !lyricsPanel.hidden || event.altKey || event.ctrlKey || event.metaKey
    || event.target.closest?.('.editor-sidebar, .result-bar')
    || event.target.matches?.('textarea, select, input:not(#seek), [contenteditable="true"]')) return;
  if (event.code === 'Escape' && tapping) {
    setTapMode(false);
    renderLineList();
    return;
  }
  if (event.code !== 'Space') return;
  event.preventDefault();
  if (event.repeat || !Number.isFinite(player.duration)) return;
  const time = player.currentTime;
  if (tappedStart === null) {
    setTapMode(true);
    tappedStart = time;
    renderLineList();
    renderTapHint();
    return;
  }
  const start = tappedStart.toFixed(3);
  const end = time.toFixed(3);
  if (!validRange(start, end)) {
    showStatus('result-status', 'Поставь конец после начала строки.', true);
    return;
  }
  tappedStart = null;
  setLineRange(activeLine, start, end);
  if (activeLine + 1 < lines().length && currentRows(activeLine + 1)[0].start === '') {
    selectLine(activeLine + 1, true);
  } else setTapMode(false);
});

async function loadWaveform(url) {
  peaks = [];
  seek.disabled = true;
  updatePlayhead();
  let context;
  try {
    const response = await fetch(url);
    if (!response.ok) return;
    context = new AudioContext();
    const audio = await context.decodeAudioData(await response.arrayBuffer());
    if (player.src !== url) return;
    const channel = audio.getChannelData(0);
    const count = Math.min(900, channel.length);
    peaks = Array.from({ length: count }, (_, index) => {
      const first = Math.floor(index * channel.length / count);
      const end = Math.floor((index + 1) * channel.length / count);
      const stride = Math.max(1, Math.ceil((end - first) / 60));
      let peak = 0;
      for (let i = first; i < end; i += stride) peak = Math.max(peak, Math.abs(channel[i]));
      return peak;
    });
    drawWaveform();
  } catch {
    // Keep the time slider usable if the browser cannot decode peaks.
  } finally {
    if (context) await context.close().catch(() => {});
  }
}

function drawWaveform() {
  if (result.hidden) return;
  const canvas = byId('wave');
  const ratio = window.devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth * ratio);
  const height = Math.round(canvas.clientHeight * ratio);
  if (!width || !height) return;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  const duration = player.duration;
  if (!Number.isFinite(duration) || duration <= 0) return;
  const colors = getComputedStyle(canvas);
  const playedColor = colors.getPropertyValue('--wave-played').trim();
  const idleColor = colors.getPropertyValue('--wave-idle').trim();
  const line = currentRows(activeLine)[0];
  if (validRange(line.start, line.end)) {
    ctx.fillStyle = colors.getPropertyValue('--wave-selection').trim();
    ctx.fillRect(Number(line.start) / duration * width, 0, (Number(line.end) - Number(line.start)) / duration * width, height);
  }
  const step = width / peaks.length;
  const played = player.currentTime / duration * width;
  for (const [index, peak] of peaks.entries()) {
    const x = index * step;
    const bar = Math.max(2 * ratio, peak * height * 0.94);
    ctx.fillStyle = x <= played ? playedColor : idleColor;
    ctx.fillRect(x, (height - bar) / 2, Math.max(1, step * .68), bar);
  }
}

function updatePlayhead() {
  const duration = Number.isFinite(player.duration) ? player.duration : 0;
  seek.max = duration;
  seek.value = player.currentTime;
  seek.disabled = !duration;
  seek.setAttribute('aria-valuetext', clock(player.currentTime));
  byId('play-time').textContent = clock(player.currentTime) + ' / ' + clock(duration);
  if (autoFollow.checked && project && !tapping && !player.paused) {
    const time = player.currentTime;
    const next = lines().findLastIndex((_, index) => {
      const { start, end } = currentRows(index)[0];
      return validRange(start, end) && time >= Number(start) && time < Number(end);
    });
    if (next >= 0 && next !== activeLine) {
      selectLine(next, true);
      return;
    }
  }
  drawWaveform();
}

seek.addEventListener('input', () => {
  player.currentTime = Number(seek.value);
  updatePlayhead();
});
for (const [id, amount] of [['back-five', -5], ['forward-five', 5]]) {
  byId(id).addEventListener('click', () => {
    const duration = audioDuration();
    if (!duration) return;
    player.currentTime = Math.max(0, Math.min(duration, player.currentTime + amount));
    updatePlayhead();
  });
}
const speed = byId('speed');
rememberSelection(speed, 'panda-playback-speed');
function updatePlaybackSpeed() {
  player.defaultPlaybackRate = player.playbackRate = Number(speed.value);
}
speed.addEventListener('change', updatePlaybackSpeed);
updatePlaybackSpeed();
const playButton = byId('play');
playButton.addEventListener('click', () => {
  if (player.paused) player.play().catch(() => {});
  else player.pause();
});
player.addEventListener('loadedmetadata', updatePlayhead);
player.addEventListener('loadedmetadata', updateControls);
player.addEventListener('timeupdate', updatePlayhead);
player.addEventListener('seeked', updatePlayhead);
function updatePlayButton() {
  const paused = player.paused;
  playButton.querySelector('use').setAttribute('href', paused ? '#icon-play' : '#icon-pause');
  playButton.querySelector('span').textContent = paused ? 'Слушать' : 'Пауза';
}
player.addEventListener('play', updatePlayButton);
player.addEventListener('pause', updatePlayButton);
new ResizeObserver(drawWaveform).observe(byId('wave'));

function readTimingRows(line) {
  const timed = line.end > line.start;
  return [
    { start: timed ? line.start.toFixed(3) : '', end: timed ? line.end.toFixed(3) : '' },
    ...syllableGroups(line).map((word) => ({
      start: (word.time / 1000).toFixed(3),
      end: ((word.time + word.duration) / 1000).toFixed(3),
    })),
  ];
}

function playLine(index) {
  if (busy) return;
  const start = currentRows(index)[0].start;
  if (start === '' || !Number.isFinite(Number(start))) {
    showStatus('result-status', 'Сначала отметь начало строки.', true);
    return;
  }
  if (!Number.isFinite(player.duration)) return;
  const from = Math.max(0, Number(start));
  if (from >= player.duration) return;
  player.currentTime = from;
  player.play().catch(() => {
    showStatus('result-status', 'Не удалось запустить воспроизведение.', true);
  });
}

saveTimes.addEventListener('click', async () => {
  if (!project || busy || !hasChanges()) return;
  const updated = structuredClone(project);
  const track = updated.tracks[0];
  track.lyrics.lines = structuredClone(lines());
  track.title = metadata.title.trim();
  track.artist = metadata.artist.trim();
  updated.language = metadata.language;
  if (track.title) updated.title = track.title;
  try {
    const invalidSyllables = validateTimeline().syllables;
    if (invalidSyllables.size) throw new Error('Исправь отметки слогов в строках ' + [...invalidSyllables].map((index) => index + 1).join(', ') + '.');
    for (const [index, rows] of edits) {
      const times = rows.map(({ start, end }) => [Math.round(Number(start) * 1000), Math.round(Number(end) * 1000)]);
      const [[first, last], ...syllables] = times;
      const duration = audioDuration();
      const line = track.lyrics.lines[index];
      if (!validRange(rows[0].start, rows[0].end) || first < 0 || (duration && last > Math.ceil(duration * 1000))) {
        throw new Error('Строка ' + (index + 1) + '. Проверь начало и конец в пределах трека.');
      }
      if (syllables.some(([a, b], i) => !validRange(rows[i + 1].start, rows[i + 1].end)
        || b <= a || a < first || b > last)) {
        throw new Error('Строка ' + (index + 1) + '. Слоги должны помещаться в строку.');
      }
      line.start = first / 1000;
      line.end = last / 1000;
      delete line.estimatedTiming;
      syllableGroups(line).forEach((word, i) => {
        word.time = syllables[i][0];
        word.duration = syllables[i][1] - syllables[i][0];
      });
    }
    const allTimed = track.lyrics.lines.every((line) => validRange(line.start, line.end));
    const hasSyllables = track.lyrics.lines.some((line) => syllableGroups(line).length > 0);
    track.status = allTimed ? (hasSyllables ? 'syllable_synced' : 'line_synced') : 'raw_lyrics';
    track.lyrics.meta = { ...track.lyrics.meta, timingType: hasSyllables ? 'Word' : 'Line' };
    busy = true;
    updateControls();
    await post('/api/project/save_project', updated);
    project = updated;
    draftLines = savedLines();
    edits.clear();
    metadata = savedMetadata();
    metadataEdit = null;
    showMetadata();
    renderLineList();
    showStatus('result-status', 'Правки сохранены.');
  } catch (error) {
    showStatus('result-status', error.message, true);
  } finally {
    busy = false;
    updateControls();
  }
});

async function exportTrack(format) {
  if ((format === 'ttml' ? downloadButtons[0] : downloadButtons[1]).disabled) return;
  const { lyrics, title, artist } = project.tracks[0];
  const segments = lyrics.lines.map((line) => ({ start: line.start, end: line.end, text: formatLineText(line) }));
  const profile = 'streaming';
  const data = format === 'ttml'
    ? { profile, lyrics: { meta: { language: project.language }, lines: segments }, title, artist }
    : { profile, segments, title, artist };
  busy = true;
  updateControls();
  try {
    const response = await post(format === 'ttml' ? '/api/export_ttml' : '/api/export', data);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = trackDownloadName({ title, artist }, 'караоке', format);
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (error) {
    showStatus('result-status', error.message, true);
  } finally {
    busy = false;
    updateControls();
  }
}

byId('export-ttml').addEventListener('click', () => exportTrack('ttml'));
byId('export-lrc').addEventListener('click', () => exportTrack('lrc'));
applyTheme(localStorage.getItem('panda-editor-theme') === 'dark');
updateStepDisplay();
updateControls();
findLastTrack();
