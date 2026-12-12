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
const workspaceTab = byId('workspace-tab');
const syncLayout = byId('studio-sync');
const syncTabs = uploadTab.parentElement;
const narrowSync = matchMedia('(max-width: 900px)');
const touchMarking = matchMedia('(pointer: coarse)');
const shortEditor = matchMedia('(min-width: 1001px) and (max-height: 680px)');
const player = byId('player');
const seek = byId('seek');
const lineList = byId('line-list');
const defaultBoundaryStepMs = 50;
const stepPreference = 'panda-timing-step-ms';
const stepInput = byId('timing-step');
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
  const effective = byId('effective-step');
  effective.hidden = !shiftHeld;
  effective.textContent = shiftHeld ? `×3 · ${boundaryStepMs * 3} мс` : '';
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

function bindNumericInput(input, applyValue) {
  input.addEventListener('focus', () => input.select());
  input.addEventListener('change', () => { input.value = applyValue(input.value.trim()); });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') input.blur();
  });
}

stepInput.value = boundaryStepMs;
bindNumericInput(stepInput, (text) => {
  const value = text === '' ? defaultBoundaryStepMs : Number(text);
  if ((text === '' || /^\d+$/.test(text)) && isValidStep(value)) {
    boundaryStepMs = value;
    if (value === defaultBoundaryStepMs) localStorage.removeItem(stepPreference);
    else localStorage.setItem(stepPreference, String(value));
    updateStepDisplay();
  }
  return boundaryStepMs;
});
const resume = byId('resume');
const timingDownloads = { ttml: byId('export-ttml'), lrc: byId('export-lrc') };
const exportDocx = byId('export-docx');
const exportEditedLyrics = byId('download-edited-lyrics');
const sendSyncToApple = byId('sync-send-to-apple');
const edits = new Map();
const autoShift = byId('auto-shift');
const autoFollow = byId('auto-follow');
const back = byId('undo');
const forward = byId('redo');
const reset = byId('reset-edits');
const helpDialog = byId('help-dialog');
const lyricsPanel = byId('lyrics-panel');
const editLyrics = byId('edit-lyrics');
const tapStamp = byId('tap-stamp');
const recheckTiming = byId('recheck-timing');
const clearTimings = byId('clear-timings');
const repairTimings = byId('repair-timings');
const lyricsEditor = byId('lyrics-editor');
const themeToggle = byId('theme-toggle');
const metadataFields = {
  title: byId('track-title'), artist: byId('track-artist'), number: byId('track-number'), language,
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
let recheckOnlyLines;
let repairingFromAudio = false;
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
  marking: ['Разметка таймингов', [
    'Шаг задаёт, на сколько миллисекунд кнопки − и + меняют отметку. Очисти поле, чтобы вернуть 50 мс. Shift утраивает шаг.',
    'Автосдвиг переносит следующие строки и их слоги на ту же величину при изменении границы.',
    'Автосмена ведёт выделение за воспроизведением. В ручной разметке пробелом строка меняется после отметки конца.',
  ]],
  keyboard: ['Горячие клавиши', [
    'Пробел — начало выбранной строки, второй пробел — конец. Esc — прервать разметку.',
    'Клик по строке запускает трек с её начала. Карандаш открывает текст на этой строке. Ctrl/⌘ + Enter применяет правки.',
    'Shift + × очищает тайминги от выбранной строки до той, где нажали ×.',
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

byId('text-help').addEventListener('click', () => {
  const template = byId('help-' + studio.dataset.tool);
  if (!template) return;
  byId('help-title').textContent = template.dataset.title;
  byId('help-content').replaceChildren(template.content.cloneNode(true));
  helpDialog.showModal();
});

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
autoFollow.addEventListener('change', updatePlayhead);

document.addEventListener('keydown', (event) => {
  if (studio.dataset.tool !== 'sync' || busy || !project || helpDialog.open || !lyricsPanel.hidden || event.altKey || !(event.ctrlKey || event.metaKey)
    || event.target.matches?.('textarea, select, input[type="text"], [contenteditable="true"]')) return;
  if (event.code === 'KeyZ' || event.code === 'KeyY') {
    event.preventDefault();
    if (event.shiftKey || event.code === 'KeyY') moveHistory(redoStack, undoStack);
    else moveHistory(undoStack, redoStack);
  }
});

const savedMetadata = () => {
  const track = project.tracks[0];
  const filename = track.filename || '';
  const parsed = parseTrackFilename(filename);
  const oldStem = cleanMetadata(filename.replace(/\.[^.]+$/, '')).replace(/^\d+[\s._-]+/, '');
  const oldName = oldStem.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  const oldTitle = oldName?.[2] ?? oldStem;
  const title = !track.title || cleanMetadata(track.title) === oldTitle ? parsed.title : track.title;
  return {
    title: normaliseTrackTitle(title),
    artist: cleanMetadata(!track.artist || cleanMetadata(track.artist) === oldName?.[1] ? parsed.artist : track.artist),
    number: track.exportTrackNumber ?? parsed.number,
    language: project.language || 'ru',
    trackId: track.lyricsTrackId || track.fileId || project.id,
    sourceRevision: track.lyricsSourceRevision || null,
  };
};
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
  if (lyricsText.value === formatLyrics(lines())) lyricsText.value = formatLyrics(snapshot.lines);
  setDraftLines(snapshot.lines);
  snapshot.rows.forEach((rows, index) => setTimingDraft(index, rows));
  metadata = { ...savedMetadata(), ...snapshot.metadata };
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
  showStatus('result-status', 'Восстановлена исходная версия трека.');
});

for (const [key, field] of Object.entries(metadataFields)) {
  field.addEventListener('focus', () => { metadataEdit = null; });
  field.addEventListener('input', () => {
    if (!project || busy || field.value === metadata[key]) return;
    if (metadataEdit !== field) rememberDraft();
    metadataEdit = field;
    metadata[key] = field.value;
    byId('result-title').textContent = metadata.title.trim() || 'Тайминги';
    showStatus('result-status', '');
    updateControls();
  });
}

function validateTimeline() {
  const counts = { missing: new Set(), invalid: new Set(), outOfOrder: new Set(), syllables: new Set(), overlaps: new Set(), timed: [], hasMarks: false };
  const duration = audioDuration();
  let latestStart = -Infinity;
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
    const startMs = Math.round(start * 1000);
    if (startMs < latestStart) counts.outOfOrder.add(index);
    latestStart = Math.max(latestStart, startMs);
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
  const timeline = validation.timed.filter(({ index }) => !validation.outOfOrder.has(index));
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

function repairIncompleteTimings(validation, historySaved = false) {
  const targets = new Set([...validation.missing, ...validation.outOfOrder]);
  const first = Math.min(...targets);
  const duration = audioDuration();
  // Give the recogniser a confirmed lyric and boundary to distinguish repeated passages.
  for (let index = first; index >= 0; index--) {
    if (validation.outOfOrder.has(index)) continue;
    const { start, end } = currentRows(index)[0];
    if (start !== '' && Number(start) >= 0 && Number(start) < duration
        && (index === first || validRange(start, end))) {
      return recheckTimeline(repairTimings, { fromStart: true, anchor: Number(start), offset: index }, targets, historySaved);
    }
  }
  return recheckTimeline(repairTimings, { fromStart: false, anchor: 0, offset: 0 }, targets, historySaved);
}

repairTimings.addEventListener('click', () => {
  if (busy || !project) return;
  const validation = validateTimeline();
  const fixes = planTimingRepair(validation);
  if (!fixes.size) {
    if (validation.missing.size || validation.outOfOrder.size) return repairIncompleteTimings(validation);
    const firstIssue = firstTimingIssue(validation);
    if (Number.isFinite(firstIssue)) jumpToTimingIssue(firstIssue);
    return;
  }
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
  if (remaining.missing.size || remaining.outOfOrder.size) return repairIncompleteTimings(remaining, true);
  const needsListening = hasTimingIssues(remaining);
  showStatus('timing-repair-status', 'Исправлено строк: ' + fixes.size + '. Проверь результат на слух.'
    + (removedSyllables ? ' Оставлены только тайминги строк, где отметки слогов нельзя было совместить с границами (' + removedSyllables + ').' : '')
    + (needsListening ? ' Оставшиеся предупреждения можно проверить вручную.' : ''));
});

function firstTimingIssue(counts) {
  return Math.min(...counts.missing, ...counts.invalid, ...counts.outOfOrder, ...counts.syllables, ...counts.overlaps);
}

function hasTimingIssues(counts) {
  return counts.missing.size || counts.invalid.size || counts.outOfOrder.size || counts.syllables.size || counts.overlaps.size;
}

function showValidation(counts) {
  const box = byId('validation');
  if (!counts.hasMarks) {
    box.dataset.state = 'empty';
    box.textContent = 'Таймингов пока нет. Отметь начало и конец первой строки.';
    return;
  }
  const blocked = hasTimingIssues(counts);
  box.textContent = blocked ? '' : 'Тайминги проверены';
  const groups = [
    ['Отметь начало или конец', counts.missing],
    ['Проверь начало и конец', counts.invalid],
    ['Верни тайминги в порядок строк', counts.outOfOrder],
    ['Проверь границы слов и слогов', counts.syllables],
    ['Устрани пересечение строк', counts.overlaps],
  ];
  for (const [label, indices] of groups) {
    if (!indices.size) continue;
    const group = document.createElement('div');
    group.className = 'timing-issue-group';
    const heading = document.createElement('span');
    heading.className = 'timing-issue-label';
    heading.textContent = label;
    const links = document.createElement('div');
    links.className = 'timing-issue-links';
    for (const index of [...indices].sort((a, b) => a - b)) {
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.textContent = String(index + 1);
      jump.setAttribute('aria-label', 'Перейти к строке ' + (index + 1) + '. ' + label);
      jump.disabled = busy;
      jump.addEventListener('click', () => jumpToTimingIssue(index));
      links.append(jump);
    }
    group.append(heading, links);
    box.append(group);
  }
  if (blocked) {
    const hint = document.createElement('p');
    hint.className = 'form-hint timing-jump-hint';
    hint.textContent = 'Номер открывает нужную строку.';
    box.append(hint);
  }
  box.dataset.state = blocked ? 'blocked' : 'ok';
}

function jumpToTimingIssue(index) {
  if (!lineList.children[index] || busy) return;
  if (narrowSync.matches && workspaceTab.getAttribute('aria-selected') !== 'true') selectSidebarTab(workspaceTab);
  player.pause();
  selectLine(index);
  const row = lineList.children[index];
  const { start, end } = currentRows(index)[0];
  const duration = audioDuration();
  const playable = (value) => value !== '' && Number(value) >= 0 && Number(value) < duration;
  let time = playable(start) ? Number(start) : 0;
  if (!playable(start)) {
    const limit = playable(end) ? Number(end) : duration;
    for (let previous = index - 1; previous >= 0; previous--) {
      const rowTimes = currentRows(previous)[0];
      const position = [rowTimes.end, rowTimes.start].find(value => playable(value) && Number(value) < limit);
      if (position !== undefined) {
        time = Number(position);
        break;
      }
    }
  }
  if (Number.isFinite(player.duration) && duration > 0) player.currentTime = time;
  const boundary = start === '' ? 'start' : end === '' ? 'end' : null;
  const control = boundary ? row.querySelector(`.target[data-boundary="${boundary}"]`) : row.querySelector('.line-text');
  const instruction = start === '' && end === '' ? 'отметь начало и конец по аудио'
    : start === '' ? 'отметь начало по аудио' : end === '' ? 'отметь конец по аудио'
    : 'проверь границы по аудио';
  showStatus('result-status', `Строка ${index + 1} · ${instruction}.`);
  control.focus({ preventScroll: true });
  row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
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
  recheckTiming.disabled = busy || !point;
  const message = point ? `Со строки ${point.offset + 1} · ${clock(point.anchor)}`
    : 'Нужна строка с отметкой начала.';
  recheckTiming.title = message;
  const hint = byId('recheck-timing-hint');
  if (hint.textContent !== message) hint.textContent = message;
}

function updateSourceSummary(field) {
  const filename = field.querySelector('input[type="file"]').files[0]?.name;
  const summary = field.closest('.source-disclosure').querySelector('[data-source-summary]');
  const source = filename || (field.querySelector('textarea').value.trim() ? 'Текст добавлен' : '');
  summary.textContent = summary.title = source;
  summary.hidden = !source;
}

function updateControls() {
  const changes = hasChanges();
  const validation = project && validateTimeline();
  const timingBlocked = validation && hasTimingIssues(validation);
  const issuesSummary = byId('timing-issues-summary');
  const issueCount = validation?.hasMarks
    ? new Set([...validation.missing, ...validation.invalid, ...validation.outOfOrder, ...validation.syllables, ...validation.overlaps]).size : 0;
  issuesSummary.textContent = issueCount ? 'Проверка таймингов · ' + issueCount : '';
  issuesSummary.hidden = !issueCount;
  const audioName = audioFile.files[0]?.name || reusableAudio?.filename;
  const audioFilename = byId('track-file-name');
  audioFilename.textContent = audioName || 'Выбрать';
  audioFilename.title = audioName || '';
  audioFile.closest('.file-picker').classList.toggle('picked', Boolean(audioName));
  clearAudio.hidden = !audioName;
  for (const input of [audioFile, lyricsText, lyricsFile, language, syncMode, clearAudio]) input.disabled = busy;
  const hasLyrics = Boolean(lyricsFile.files.length || lyricsText.value.trim());
  updateSourceSummary(lyricsText.closest('.text-source-field'));
  sync.disabled = busy || !audioName || !hasLyrics;
  manual.disabled = sync.disabled;
  const importHint = byId('sync-next');
  const sameAudio = project && !audioFile.files.length && reusableAudio?.fileId === project.tracks[0].fileId;
  const replacingText = sameAudio && (lyricsFile.files.length || lyricsText.value !== formatLyrics(lines()));
  sync.textContent = replacingText ? 'Применить новый текст' : sameAudio ? 'Синхронизировать заново' : 'Синхронизировать';
  manual.hidden = Boolean(sameAudio);
  const nextImport = busy ? 'Обработка уже запущена.'
    : !audioName && !hasLyrics ? 'Добавь аудио и текст, чтобы начать.'
    : !audioName ? 'Добавь аудиофайл.'
    : !hasLyrics ? 'Вставь текст песни или прикрепи файл.'
    : replacingText ? 'Студия сопоставит новый текст с текущими таймингами.'
    : '';
  if (importHint.textContent !== nextImport) importHint.textContent = nextImport;
  importHint.hidden = !nextImport;

  const exportHint = byId('sync-export-hint');
  const nextExport = busy ? 'Подожди, пока завершится операция.'
    : timingBlocked ? 'Исправь отмеченные строки, чтобы скачать TTML и LRC.'
    : '';
  if (exportHint.textContent !== nextExport) exportHint.textContent = nextExport;
  exportHint.hidden = !nextExport;
  exportHint.classList.toggle('export-blocked', !busy && Boolean(timingBlocked));
  if (project) {
    const preview = byId('timing-filename-preview');
    preview.textContent = trackDownloadStem(metadata) + '.ttml / .lrc';
  }
  for (const button of Object.values(timingDownloads)) {
    button.disabled = busy || !validation || Boolean(timingBlocked);
    button.setAttribute('aria-describedby', timingBlocked ? 'sync-export-hint validation' : 'sync-export-hint');
  }
  exportDocx.disabled = busy || !project || !lines().length;
  if (sendSyncToApple) sendSyncToApple.disabled = exportDocx.disabled;
  for (const [index, row] of [...lineList.children].entries()) {
    row.classList.toggle('is-rechecking', recheckOnlyLines ? recheckOnlyLines.has(index) : recheckFromLine !== undefined && index >= recheckFromLine);
    row.classList.toggle('timing-error', Boolean(validation?.hasMarks
      && [validation.missing, validation.invalid, validation.outOfOrder, validation.syllables, validation.overlaps].some((group) => group.has(index))));
  }
  for (const button of lineList.querySelectorAll('button')) button.disabled = busy || button.dataset.unset === 'true';
  for (const input of [...Object.values(metadataFields), autoShift, autoFollow]) input.disabled = busy;
  if (studio.dataset.tool === 'sync') {
    back.disabled = busy || !undoStack.length;
    forward.disabled = busy || !redoStack.length;
  }
  reset.disabled = busy || !changes;
  editLyrics.disabled = busy || !project;
  tapStamp.disabled = busy || !Number.isFinite(player.duration);
  lyricsEditor.disabled = busy;
  exportEditedLyrics.disabled = busy;
  updateRecheckControl();
  clearTimings.disabled = busy || !project || !lines().some((_, index) => {
    const [{ start, end }] = currentRows(index);
    return start !== '' || end !== '';
  });
  resume.disabled = busy;
  if (validation) showValidation(validation);
  if (timingBlocked) {
    const canRepair = (validation.syllables.size || validation.overlaps.size) && planTimingRepair(validation).size > 0;
    repairTimings.textContent = validation.outOfOrder.size ? 'Восстановить порядок по аудио'
      : validation.missing.size ? 'Восстановить пропуски по аудио'
      : canRepair ? 'Автоисправить тайминги' : 'Перейти к строке ' + (firstTimingIssue(validation) + 1);
  }
  repairTimings.hidden = !timingBlocked || repairingFromAudio;
  repairTimings.disabled = busy || !timingBlocked;
  studioDraft.save('sync');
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
  if (selections.size === 2 && !sync.disabled) form.requestSubmit(sync);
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

audioFile.addEventListener('change', () => {
  if (audioFile.files.length) reusableAudio = undefined;
  showStatus('file-drop-status', '');
  updateControls();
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
});
function rememberSelection(select, key) {
  const saved = localStorage.getItem(key);
  if ([...select.options].some(option => option.value === saved)) select.value = saved;
  select.addEventListener('change', () => localStorage.setItem(key, select.value));
}
rememberSelection(language, 'panda-track-language');
rememberSelection(syncMode, 'panda-sync-mode');

function finishImport(imported) {
  audioFile.value = lyricsFile.value = '';
  lyricsFile.dispatchEvent(new Event('change'));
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

function syncDocumentData(path, file, signal) {
  const data = new FormData();
  data.set('file', file);
  return post('/api/lyrics-tools/' + path, data, signal).then(response => response.json());
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const manualOnly = event.submitter === manual;
  if (sync.disabled) return;
  const document = lyricsFile.files[0];
  const selectedAudio = audioFile.files[0];
  const audioName = selectedAudio?.name || reusableAudio.filename;
  const sameAudio = !selectedAudio && reusableAudio.fileId === project?.tracks[0].fileId;
  if (sameAudio && (document || lyricsText.value !== formatLyrics(lines()))) {
    const controller = beginOperation(event.submitter || sync, 'Сопоставляю текст с таймингами…');
    busy = true;
    updateControls();
    try {
      let text = lyricsText.value;
      let nextMetadata = metadata;
      if (document) {
        const source = await syncDocumentData('source-text', document, controller.signal);
        const linked = source.metadata;
        if (linked?.trackId && linked.trackId !== metadata.trackId
            && !confirm('Документ относится к другому треку. Применить только его текст к текущей синхронизации?')) return;
        text = source.text;
        nextMetadata = linked?.trackId === metadata.trackId
          ? linkedSyncMetadata({ ...linked, sourceRevision: linked.revision })
          : { ...metadata, sourceRevision: null };
      }
      controller.signal.throwIfAborted();
      applyLyricsText(text, nextMetadata);
      lyricsFile.value = '';
      lyricsFile.dispatchEvent(new Event('change'));
      selectSidebarTab(narrowSync.matches ? workspaceTab : projectTab);
    } catch (error) {
      showStatus('sync-status', controller.signal.aborted ? 'Загрузка остановлена.' : error.message, !controller.signal.aborted);
    } finally {
      busy = false;
      endOperation(controller);
      updateControls();
    }
    return;
  }

  const warning = manualOnly
    ? 'Импортировать этот текст и аудио без таймингов? Таймкоды в редакторе сбросятся.'
    : 'Запустить новую синхронизацию? Таймкоды в редакторе сбросятся, и студия рассчитает их заново по выбранным тексту и аудио.';
  if (project && !confirm(warning)) return;
  const fromFile = document || new Blob([lyricsText.value], { type: 'text/plain' });
  const extension = document?.name.match(/\.[^.]+$/)?.[0] || '.txt';
  const audio = new FormData();
  let pending;
  let alignmentStarted = false;
  const controller = beginOperation(manualOnly ? manual : sync, 'Загружаю файлы…');
  const { signal } = controller;
  busy = true;
  updateControls();
  try {
    showStatus('sync-status', '');
    const linked = !sameAudio && /\.docx$/i.test(document?.name || '')
      ? (await syncDocumentData('document-metadata', document, signal).catch(() => {
        signal.throwIfAborted();
        return null;
      }))?.metadata
      : null;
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
      track.exportTrackNumber = metadata.number;
      track.lyricsTrackId = metadata.trackId;
      track.lyricsSourceRevision = metadata.sourceRevision;
      if (track.title) pending.title = track.title;
    } else if (linked?.trackId) {
      const track = pending.tracks[0];
      track.lyricsTrackId = linked.trackId;
      track.lyricsSourceRevision = linked.revision;
      if (linked.title) track.title = linked.title;
      if (linked.artist) track.artist = linked.artist;
      if (linked.number) track.exportTrackNumber = cleanTrackNumber(linked.number);
      if (track.title) pending.title = track.title;
    }
    placeUntimedLines(pending.tracks[0]);
    await post('/api/project/save_project', pending, signal);
    signal.throwIfAborted();
    if (manualOnly) {
      finishImport(pending);
      setTapMode(true);
      lineList.focus({ preventScroll: true });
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
    if (!narrowSync.matches) result.scrollIntoView({ block: 'nearest' });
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
    endOperation(controller);
    updateControls();
  }
});

function showProject(saved) {
  showStatus('timing-repair-status', '');
  project = saved;
  draftLines = savedLines();
  lyricsText.value = formatLyrics(draftLines);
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
  selectSidebarTab(narrowSync.matches ? workspaceTab : projectTab);
  resume.hidden = true;
  showStatus('result-status', '');
}

function selectSidebarTab(tab) {
  workspaceTab.hidden = !narrowSync.matches || !project;
  if (tab.hidden || tab.disabled) tab = project ? projectTab : uploadTab;
  const focused = document.activeElement;
  for (const button of [uploadTab, workspaceTab, projectTab]) {
    const active = button === tab;
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  }
  syncLayout.dataset.mobilePane = tab === workspaceTab ? 'workspace' : tab === uploadTab ? 'import' : 'track';
  importPanel.hidden = tab !== uploadTab;
  inspector.hidden = tab === uploadTab;
  byId('project-downloads').hidden = inspector.hidden;
  importPanel.parentElement.scrollTop = 0;
  byId('sync-sidebar').scrollTop = 0;
  if (narrowSync.matches) syncLayout.scrollTop = 0;
  if (syncLayout.contains(focused) && !focused.getClientRects().length) tab.focus({ preventScroll: true });
  if (tab === workspaceTab) requestAnimationFrame(drawWaveform);
  studioDraft.save('sync');
}

function positionSyncTabs() {
  const active = syncTabs.querySelector('[aria-selected="true"]');
  if (narrowSync.matches) syncLayout.prepend(syncTabs);
  else byId('sync-sidebar').prepend(syncTabs);
  selectSidebarTab(active);
}
narrowSync.addEventListener('change', positionSyncTabs);
positionSyncTabs();
byId('timing-issues-summary').addEventListener('click', () => {
  selectSidebarTab(projectTab);
  projectTab.focus({ preventScroll: true });
});

for (const tab of [uploadTab, workspaceTab, projectTab]) {
  tab.addEventListener('click', () => selectSidebarTab(tab));
  tab.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const available = [uploadTab, workspaceTab, projectTab].filter(button => !button.hidden && !button.disabled);
    if (available.length < 2) return;
    event.preventDefault();
    const step = event.key === 'ArrowLeft' ? -1 : 1;
    const target = event.key === 'Home' ? available[0] : event.key === 'End' ? available.at(-1)
      : available[(available.indexOf(tab) + step + available.length) % available.length];
    selectSidebarTab(target);
    target.focus();
  });
}

function cleanMetadata(value = '') {
  return String(value ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();
}

function cleanTrackNumber(value) {
  const match = cleanMetadata(value).match(/^(\d{1,4})\.?$/);
  return match && Number(match[1]) > 0 ? String(Number(match[1])) : '';
}

function normaliseTrackTitle(value) {
  const title = cleanMetadata(value);
  const wrapped = title.match(/^(?:«(.+)»|"(.+)")\s*(\([^()]+\))?$/);
  const unquoted = wrapped ? [wrapped[1] || wrapped[2], wrapped[3]].filter(Boolean).join(' ') : title;
  const version = unquoted.match(/^(.+?)(?:\s*[-–—]\s*|\s+)(radio (?:edit|mix)|original mix|club mix|extended (?:edit|mix)|remix|mix|instrumental|acoustic(?: version)?|sped up|slowed(?: down)?|remaster(?:ed)?(?: \d{4})?)$/i);
  return version ? version[1].trim() + ' (' + version[2] + ')' : unquoted;
}

function parseTrackFilename(filename) {
  const trimExportSuffix = /\s+[-–—]\s+(?:караоке|текст (?:для (?:синхронизации|релиза|Genius)|(?:для )?Apple Music)|текст · (?:вне РФ · оригинал|RU · Clean))$/iu;
  const noExtension = cleanMetadata(filename).replace(/(?:\.(?:wav|wave|mp3|flac|m4a|aac|ogg|opus|aiff?|docx|txt|ttml|lrc|zip))+$/i, '');
  const stem = noExtension.replace(trimExportSuffix, '')
    .replace(/(?:\s*[-–—]\s*|\s+)(?:WAV|WAVE|MP3|FLAC|M4A|AAC|OGG|OPUS|AIFF)$/i, '');
  const numbered = stem.match(/^(\d{1,4})(?:[._]\s*|\s+[-–—]\s+)(.+)$/);
  const name = (numbered?.[2] ?? stem).replace(/^текст(?:\s+(?:песни|трека))?\s*[:–—-]\s*/iu, '');
  const match = name.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  return { artist: cleanMetadata(match?.[1]), title: normaliseTrackTitle(match?.[2] ?? name), number: cleanTrackNumber(numbered?.[1]) };
}

function trackDownloadStem({ artist, title, number }) {
  const safe = (value) => cleanMetadata(value).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
  const normalTitle = normaliseTrackTitle(title);
  const version = normalTitle.match(/^(.+?)\s+(\([^()]+\))$/);
  const formattedTitle = '«' + (safe(version?.[1] ?? normalTitle) || 'Без названия') + '»';
  const stem = [safe(artist), formattedTitle + (version ? ' ' + safe(version[2]) : '')].filter(Boolean).join(' - ');
  const prefix = cleanTrackNumber(number);
  return prefix ? prefix + '. ' + stem : stem;
}

function trackDownloadName(metadata, purpose, extension) {
  return [trackDownloadStem(metadata), purpose].filter(Boolean).join(' - ') + '.' + extension;
}

function currentStudioText() {
  return project ? { ...metadata, text: formatLyrics(lines()) } : null;
}

function linkedSyncMetadata(track) {
  return {
    ...metadata,
    title: track.title === undefined ? metadata.title : normaliseTrackTitle(track.title),
    artist: track.artist === undefined ? metadata.artist : cleanMetadata(track.artist),
    number: track.number === undefined ? metadata.number : cleanTrackNumber(track.number),
    sourceRevision: track.sourceRevision === undefined ? metadata.sourceRevision : track.sourceRevision,
  };
}

function applyLinkedSyncText(track) {
  if (busy || !project || typeof track?.text !== 'string' || !track.text.trim() || metadata.trackId !== track.trackId) return false;
  if (!lyricsPanel.hidden && lyricsEditor.value !== formatLyrics(lines())) return false;
  applyLyricsText(track.text, linkedSyncMetadata(track));
  if (!lyricsPanel.hidden) setLyricsPanel(false);
  return true;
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
      lyricsText.value = formatLyrics(saved.tracks[0].lyrics.lines);
      showProject(saved);
      if (!narrowSync.matches) result.scrollIntoView({ block: 'start' });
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
  lineList.focus({ preventScroll: true });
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
  lineList.focus({ preventScroll: true });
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
  studioDraft.save('sync');
}

let lyricsOpenedFromRow = false;

function openLyricsEditor(index) {
  if (busy || !project) return;
  if (!lyricsPanel.hidden) {
    lyricsEditor.focus();
    return;
  }
  if (index !== undefined) selectLine(index, true);
  lyricsOpenedFromRow = index !== undefined;
  const rows = lines();
  const current = rows[activeLine];
  const prefix = formatLyrics(rows.slice(0, activeLine));
  const start = prefix.length + Number(activeLine > 0) + (current.blankBefore || 0);
  lyricsEditor.value = formatLyrics(rows);
  showStatus('lyrics-edit-error', '');
  setLyricsPanel(true);
  lyricsEditor.focus();
  lyricsEditor.setSelectionRange(start, start + formatLineText(current).length);
  if (start > 0) {
    // WebKit can select text without scrolling the selection inside the textarea.
    const measure = lyricsEditor.cloneNode();
    measure.removeAttribute('id');
    measure.setAttribute('aria-hidden', 'true');
    Object.assign(measure.style, {
      position: 'absolute', visibility: 'hidden', overflow: 'hidden',
      boxSizing: 'border-box', width: lyricsEditor.clientWidth + 'px',
      borderWidth: '0', minHeight: '0', height: '0',
    });
    measure.value = lyricsEditor.value.slice(0, start) + formatLineText(current);
    lyricsEditor.after(measure);
    lyricsEditor.scrollTop = Math.max(0, measure.scrollHeight - lyricsEditor.clientHeight / 2);
    measure.remove();
  }
}

function closeLyricsEditor(discard = false) {
  if (discard && lyricsEditor.value !== formatLyrics(lines()) && !confirm('Закрыть редактор без применения правок?')) return;
  setLyricsPanel(false);
  if (lyricsOpenedFromRow) selectLine(activeLine, true);
  const control = lyricsOpenedFromRow ? lineList.children[activeLine]?.querySelector('.row-edit') : editLyrics;
  (control || editLyrics).focus({ preventScroll: true });
}

editLyrics.addEventListener('click', () => {
  if (lyricsPanel.hidden) openLyricsEditor();
  else closeLyricsEditor(true);
});
byId('cancel-lyrics-edit').addEventListener('click', () => closeLyricsEditor(true));
lyricsPanel.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeLyricsEditor(true);
  } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    lyricsEditor.form.requestSubmit();
  }
});

function formatLyrics(rows) {
  return rows.map(line => '\n'.repeat(line.blankBefore || 0) + formatLineText(line)
    + '\n'.repeat(line.blankAfter || 0)).join('\n');
}

function parseLyricsLayout(text) {
  const result = [];
  let blankBefore = 0;
  for (const row of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (!row.trim()) {
      blankBefore++;
      continue;
    }
    result.push({ ...parseEditedLine(row), blankBefore });
    blankBefore = 0;
  }
  if (!result.length) throw new Error('Введи или прикрепи текст песни.');
  result.at(-1).blankAfter = blankBefore;
  return result;
}

const lyricWords = (text) => (text || '').normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const lyricKey = (line) => [lyricWords(line.text).join(' '), lyricWords(line.adlib).join(' ')].join('|');

function matchInOrder(before, after) {
  const matches = new Map();
  // Keep repeated items in order. Insertions and deletions stay between the same anchors.
  if (before.length * after.length <= 4_000_000) {
    const scores = Array.from({ length: before.length + 1 }, () => new Uint32Array(after.length + 1));
    for (let i = before.length - 1; i >= 0; i--) {
      for (let j = after.length - 1; j >= 0; j--) {
        scores[i][j] = before[i] === after[j] ? scores[i + 1][j + 1] + 1
          : Math.max(scores[i + 1][j], scores[i][j + 1]);
      }
    }
    for (let i = 0, j = 0; i < before.length && j < after.length;) {
      if (before[i] === after[j]) matches.set(j++, i++);
      else if (scores[i + 1][j] >= scores[i][j + 1]) i++;
      else j++;
    }
  } else {
    // Limit memory on abnormally long input by matching unique lines in order.
    const positions = new Map();
    before.forEach((key, index) => positions.set(key, positions.has(key) ? -1 : index));
    let last = -1;
    after.forEach((key, index) => {
      const match = positions.get(key);
      if (match > last) {
        matches.set(index, match);
        last = match;
      }
    });
  }

  return matches;
}

function matchLyricLines(previous, next) {
  const before = previous.map(lyricKey);
  const after = next.map(lyricKey);
  const matches = matchInOrder(before, after);
  let previousOld = -1;
  let previousNew = -1;
  for (const [newIndex, oldIndex] of [...matches, [after.length, before.length]]) {
    if (newIndex - previousNew === oldIndex - previousOld) {
      for (let offset = 1; offset < newIndex - previousNew; offset++) {
        const i = previousOld + offset;
        const j = previousNew + offset;
        const words = new Set(lyricWords(formatLineText(previous[i])));
        if (lyricWords(formatLineText(next[j])).some(word => words.has(word))) matches.set(j, i);
      }
    }
    previousOld = oldIndex;
    previousNew = newIndex;
  }
  return matches;
}

function retainedWordTimes(beforeText, afterText, syllables, timings) {
  const before = lyricWords(beforeText);
  const after = lyricWords(afterText);
  if (before.join(' ') === after.join(' ')) return { syllables, timings };

  const groups = [[]];
  syllables.forEach((syllable, index) => {
    groups.at(-1).push(index);
    if (/\s$/u.test(syllable.text || '')) groups.push([]);
  });
  const words = groups.map(indices => ({
    indices,
    tokens: lyricWords(indices.map(index => syllables[index].text).join('')),
  })).filter(group => group.tokens.length);
  if (words.some(group => group.tokens.length !== 1)
      || words.map(group => group.tokens[0]).join(' ') !== before.join(' ')) {
    return { syllables: [], timings: [] };
  }

  const matched = new Set(matchInOrder(before, after).values());
  const kept = words.filter((_, index) => matched.has(index)).flatMap(group => group.indices);
  return { syllables: kept.map(index => syllables[index]), timings: kept.map(index => timings[index]) };
}

function applyLyricsText(text, nextMetadata = metadata) {
  if (text === formatLyrics(lines())) {
    lyricsText.value = text;
    if (JSON.stringify(metadata) !== JSON.stringify(nextMetadata)) {
      rememberDraft();
      metadata = nextMetadata;
      metadataEdit = null;
      showMetadata();
      updateControls();
      showStatus('result-status', 'Данные трека обновлены.');
    }
    return;
  }
  const next = parseLyricsLayout(text);
  const previous = lines();
  const matches = matchLyricLines(previous, next);
  const matchedOld = new Set(matches.values());
  const sourceRows = previous.map((_, index) => currentRows(index));
  const pendingRows = [];
  const untimed = [];
  const changedWords = [];
  const removed = previous.flatMap((_, index) =>
    !matchedOld.has(index) && Object.values(sourceRows[index][0]).some(Boolean) ? [index + 1] : []);

  const resultLines = next.map((line, index) => {
    const matched = matches.get(index);
    const old = previous[matched];
    const [range, ...parts] = sourceRows[matched] || [{ start: '', end: '' }];
    if (!validRange(range.start, range.end)) untimed.push(index + 1);
    const unchanged = old && lyricKey(old) === lyricKey(line);
    const raw = old?.rawSyllabi || [];
    const adlib = old?.adlibSyllabi || [];
    const mainTimes = retainedWordTimes(old?.text, line.text, raw, parts.slice(0, raw.length));
    const adlibTimes = retainedWordTimes(old?.adlib, line.adlib, adlib, parts.slice(raw.length));
    let needsWordTiming = Boolean(old?.needsWordTiming);
    if (!unchanged) {
      const oldWords = new Set(lyricWords(old && formatLineText(old)));
      const words = lyricWords(formatLineText(line)).filter(word => !oldWords.has(word));
      needsWordTiming = true;
      changedWords.push(`${index + 1} (${[...new Set(words)].join(', ') || 'проверь слоги'})`);
    }
    const reconciled = old ? {
      ...old, ...line,
      blankAfter: line.blankAfter || 0,
      rawSyllabi: mainTimes.syllables,
      adlibSyllabi: adlibTimes.syllables,
      estimatedTiming: unchanged && old.estimatedTiming,
      needsWordTiming,
    } : withoutTimings({ id: 'draft-' + crypto.getRandomValues(new Uint32Array(2)).join('-'), agent: 'v1', ...line, needsWordTiming });
    pendingRows.push([range, ...mainTimes.timings, ...adlibTimes.timings]);
    return reconciled;
  });

  rememberDraft();
  metadata = nextMetadata;
  metadataEdit = null;
  showMetadata();
  const previousActive = activeLine;
  edits.clear();
  setDraftLines(resultLines);
  pendingRows.forEach((rows, index) => setTimingDraft(index, rows));
  activeLine = [...matches].find(([, oldIndex]) => oldIndex === previousActive)?.[0]
    ?? Math.min(previousActive, resultLines.length - 1);
  recheckAnchor = undefined;
  setTapMode(false);
  lyricsText.value = formatLyrics(lines());
  updateTimingDraft();
  selectLine(activeLine, true);
  const warnings = [
    untimed.length && 'Без полного тайминга строки: ' + untimed.join(', ') + '.',
    changedWords.length && 'Проверь слова и слоги в строках: ' + changedWords.join('; ') + '.',
    removed.length && 'Тайминги исключённых строк прежнего текста: ' + removed.join(', ') + '.',
  ].filter(Boolean);
  showStatus('result-status', ['Текст обновлён.', ...warnings].join(' '));
}

async function exportLyricsDocument(text, statusId) {
  if (busy || !text.trim()) return;
  let failure;
  busy = true;
  updateControls();
  try {
    await exportLyricDocx({ text }, { ...metadata, stage: 'sync' }, 'текст для синхронизации');
  } catch (error) {
    failure = error.message;
  } finally {
    busy = false;
    updateControls();
    if (failure) {
      showStatus(statusId, failure, true);
      if (statusId === 'sync-export-hint') byId(statusId).classList.add('export-blocked');
    } else if (statusId === 'lyrics-edit-error') showStatus(statusId, '');
  }
}

exportEditedLyrics.addEventListener('click', () => exportLyricsDocument(lyricsEditor.value, 'lyrics-edit-error'));
exportDocx.addEventListener('click', () => exportLyricsDocument(formatLyrics(lines()), 'sync-export-hint'));

byId('lyrics-edit-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (busy || !project) return;
  try {
    applyLyricsText(lyricsEditor.value);
    closeLyricsEditor();
  } catch (error) {
    showStatus('lyrics-edit-error', error.message, true);
  }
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
  if (scroll && (shortEditor.matches || (narrowSync.matches && syncLayout.dataset.mobilePane === 'workspace'))) {
    row.scrollIntoView({ block: 'nearest' });
  } else if (scroll) {
    const listRect = lineList.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (rowRect.bottom > listRect.bottom) lineList.scrollTop += rowRect.bottom - listRect.bottom;
    if (rowRect.top < listRect.top) lineList.scrollTop -= listRect.top - rowRect.top;
  }
  renderTapHint();
  updateRecheckControl();
  drawWaveform();
  studioDraft.save('sync');
}

function renderLineList() {
  byId('line-count').textContent = '(' + lines().length + ')';
  const position = lineList.scrollTop;
  lineList.replaceChildren(...lines().map((line, index) => {
    const row = document.createElement('div');
    row.className = 'line-row' + (index === activeLine ? ' selected' : '');
    if (line.blankBefore) {
      row.style.setProperty('--blank-line-gap', line.blankBefore + 'lh');
      row.classList.toggle('starts-stanza', index > 0);
    }
    if (line.blankAfter) row.style.marginBlockEnd = line.blankAfter + 'lh';
    const number = document.createElement('span');
    number.className = 'line-number';
    number.textContent = String(index + 1).padStart(2, '0');
    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'row-play';
    play.setAttribute('aria-label', 'Играть со строки ' + (index + 1));
    play.title = play.getAttribute('aria-label');
    play.append(studioIcon('skip-forward'));
    play.addEventListener('click', (event) => {
      selectLine(index);
      playLine(index);
      if (tapping || event.detail > 0) lineList.focus({ preventScroll: true });
    });
    const label = document.createElement('button');
    label.type = 'button';
    label.className = 'line-text';
    label.textContent = formatLineText(line) || 'Строка ' + (index + 1);
    label.title = 'Играть с начала строки';
    if (line.needsWordTiming) {
      const marker = document.createElement('span');
      marker.className = 'estimated-timing';
      marker.textContent = 'Проверь слова';
      label.append(marker);
    }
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
    const actions = document.createElement('div');
    actions.className = 'row-actions';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'row-edit';
    edit.append(studioIcon('pencil'));
    edit.title = 'Редактировать строку ' + (index + 1);
    edit.setAttribute('aria-label', edit.title);
    edit.addEventListener('click', () => openLyricsEditor(index));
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
    actions.append(edit, clear);
    row.append(number, play, options, label, actions);
    row.addEventListener('click', (event) => {
      if (busy || event.detail > 1 || event.target.closest('.target, .row-play, .nudge, .row-actions')) return;
      selectLine(index);
      playLine(index);
      if (tapping || event.detail > 0) lineList.focus({ preventScroll: true });
    });
    return row;
  }));
  lineList.scrollTop = position;
}

function updateTimingDraft() {
  showStatus('timing-repair-status', '');
  renderLineList();
  drawWaveform();
  showStatus('result-status', '');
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
  if (changeBoundary(index, key, Math.round(player.currentTime * 1000))) {
    lineList.children[index].querySelector(`.target[data-boundary="${key}"]`).focus({ preventScroll: true });
  }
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
  return recheckTimeline(recheckTiming, getRecheckAnchor());
});

function planRecheckSuggestions(suggestions, { fromStart, anchor, offset }, targets) {
  const { outOfOrder, timed } = validateTimeline();
  const duration = audioDuration();
  const anchorMs = Math.round(anchor * 1000);
  const cleared = new Set(timed.filter(({ index, start, end }) => !targets && index >= offset + Number(fromStart)
    && Math.round(start * 1000) < anchorMs && (outOfOrder.has(index) || Math.round(end * 1000) <= anchorMs))
    .map(({ index }) => index));
  const original = new Map(timed.filter(({ index }) => !outOfOrder.has(index) && !cleared.has(index))
    .map((range) => [range.index, range]));
  const proposals = new Map();
  for (const suggestion of suggestions) {
    const rowIndex = offset + suggestion.index;
    if (!Number.isInteger(suggestion.index) || rowIndex < offset || rowIndex >= lines().length) continue;
    if (targets && !targets.has(rowIndex)) continue;
    const existing = currentRows(rowIndex)[0];
    if (!targets && suggestion.estimatedTiming && original.has(rowIndex) && !lines()[rowIndex].estimatedTiming) continue;
    const keepPartial = targets && !outOfOrder.has(rowIndex);
    const start = keepPartial && existing.start !== '' ? Number(existing.start) : suggestion.start;
    const end = keepPartial && existing.end !== '' ? Number(existing.end) : suggestion.end;
    if (!validRange(start, end) || Math.round(start * 1000) < anchorMs || (duration && end > duration + 0.001)) continue;
    const keepParts = start === suggestion.start && end === suggestion.end
      && syllableGroups(suggestion).every(({ time, duration }) => Number.isFinite(time) && duration > 0
        && time >= Math.round(start * 1000) && time + duration <= Math.round(end * 1000));
    proposals.set(rowIndex, { ...suggestion, start, end, rawSyllabi: keepParts ? suggestion.rawSyllabi : [],
      adlibSyllabi: keepParts ? suggestion.adlibSyllabi : [] });
  }

  // Keep the original in-order rows if a proposed match collides with them.
  // Retry after each rejection because the row may fall back to its original range.
  while (proposals.size) {
    let previous;
    let rejected;
    for (let index = 0; index < lines().length; index++) {
      const proposal = proposals.get(index);
      const range = proposal || original.get(index);
      if (!range) continue;
      if (previous && Math.round(range.start * 1000) < Math.round(previous.end * 1000) && (proposal || previous.proposal)) {
        rejected = proposal && (!previous.proposal || !previous.proposal.estimatedTiming || proposal.estimatedTiming)
          ? index : previous.index;
        break;
      }
      if (!previous || range.end > previous.end) previous = { index, end: range.end, proposal };
    }
    if (rejected === undefined) break;
    proposals.delete(rejected);
  }
  for (const index of proposals.keys()) cleared.delete(index);
  return { applicable: Array.from(proposals.values()), cleared };
}

async function recheckTimeline(button, { fromStart, anchor, offset }, targets, historySaved = false) {
  setTapMode(false);
  repairingFromAudio = button === repairTimings;
  const fromInspector = repairingFromAudio;
  const text = lines().slice(offset).map(formatLineText);
  const controller = beginOperation(button, targets ? 'Восстанавливаю отметки по аудио…'
    : 'Сверяю с аудио строки ' + (offset + 1) + '–' + lines().length + '…');
  if (fromInspector) {
    const { container, stop } = activeOperations.get(controller);
    recheckTiming.hidden = true;
    recheckTiming.after(container);
    if (narrowSync.matches) selectSidebarTab(workspaceTab);
    container.scrollIntoView({ block: 'nearest' });
    stop.focus({ preventScroll: true });
    showStatus('timing-repair-status', '');
  }
  const { signal } = controller;
  busy = true;
  recheckFromLine = offset;
  recheckOnlyLines = targets;
  updateControls();
  showStatus('result-status', '');
  try {
    const { suggestions } = await (await post('/api/project/' + project.id + '/recheck_timeline', {
      track_id: project.tracks[0].id, anchor, from_start: fromStart, language: metadata.language, lines: text,
    }, signal)).json();
    signal.throwIfAborted();
    const { applicable, cleared } = planRecheckSuggestions(suggestions, { fromStart, anchor, offset }, targets);
    if (!applicable.length && !cleared.size) {
      showStatus('result-status', targets ? 'По аудио не удалось восстановить отметки. Нажми номер строки, чтобы проверить её вручную.'
        : 'По аудио нет уверенных совпадений. Попробуй выбрать другую начальную отметку.');
      return;
    }
    const nextLines = [...lines()];
    if (!historySaved) rememberDraft();
    for (const i of cleared) {
      nextLines[i] = withoutTimings(nextLines[i]);
      edits.delete(i);
    }
    for (const { index, start, end, rawSyllabi, adlibSyllabi, estimatedTiming } of applicable) {
      const i = offset + index;
      nextLines[i] = { ...nextLines[i], start, end, rawSyllabi, adlibSyllabi, estimatedTiming,
        needsWordTiming: nextLines[i].needsWordTiming && (estimatedTiming || !(rawSyllabi?.length || adlibSyllabi?.length)) };
      edits.delete(i);
    }
    setDraftLines(nextLines);
    updateTimingDraft();
    const estimated = applicable.filter((item) => item.estimatedTiming).length;
    const confirmed = applicable.length - estimated;
    const missed = (targets?.size ?? text.length) - applicable.length - cleared.size;
    const message = (targets ? `Восстановлено по аудио строк: ${applicable.length}.` : `Уточнено по аудио строк: ${confirmed}.`)
      + (estimated ? ` Примерных таймингов: ${estimated}.` : '')
      + (cleared.size ? ` Убраны отметки до выбранной позиции у строк: ${[...cleared].map(index => index + 1).join(', ')}.` : '')
      + (missed ? (targets ? ` Осталось проверить: ${missed}.` : ` Без изменений: ${missed}.`) : '');
    showStatus('result-status', message);
  } catch (error) {
    showStatus('result-status', signal.aborted ? 'Перепроверка остановлена.' : error.message, !signal.aborted);
  } finally {
    recheckFromLine = recheckOnlyLines = undefined;
    repairingFromAudio = false;
    busy = false;
    endOperation(controller);
    if (fromInspector) {
      recheckTiming.hidden = false;
      const status = byId('result-status');
      showStatus('timing-repair-status', status.textContent, status.classList.contains('error'));
      if (studio.dataset.tool === 'sync' && (!narrowSync.matches || syncLayout.dataset.mobilePane === 'workspace')) {
        status.scrollIntoView({ block: 'nearest' });
      }
    }
    updateControls();
  }
}

function renderTapHint() {
  const hint = byId('tap-hint');
  hint.classList.toggle('is-marking', tapping);
  tapStamp.hidden = !touchMarking.matches;
  tapStamp.textContent = tappedStart === null ? 'Отметить начало' : 'Отметить конец';
  const row = project && lines()[activeLine] ? currentRows(activeLine)[0] : null;
  const missing = row
    ? row.start === '' && row.end === '' ? 'начало и конец' : row.start === '' ? 'начало' : row.end === '' ? 'конец' : ''
    : '';
  hint.textContent = tapping
    ? 'Строка ' + (activeLine + 1) + (touchMarking.matches ? ' · ' + formatLineText(lines()[activeLine])
      : tappedStart === null ? ' · Пробел — начало' : ' · Пробел — конец · Esc — отменить отметку')
    : missing ? `Строка ${activeLine + 1} · Отметь ${missing} кнопкой ⦿.`
    : touchMarking.matches ? 'Отметь границы выбранной строки при разметке.' : 'Пробел — начало и конец строки.';
}

function setTapMode(enabled) {
  tapping = enabled;
  result.classList.toggle('is-manual-marking', enabled);
  tappedStart = null;
  renderTapHint();
  updateRecheckControl();
  studioDraft.save('sync');
}

touchMarking.addEventListener('change', renderTapHint);
tapStamp.addEventListener('click', markAtPlayhead);

document.addEventListener('keydown', (event) => {
  if (studio.dataset.tool !== 'sync' || busy || result.hidden
    || (narrowSync.matches && syncLayout.dataset.mobilePane !== 'workspace') || helpDialog.open || !lyricsPanel.hidden || event.altKey || event.ctrlKey || event.metaKey
    || event.target.closest?.('.editor-sidebar, .result-bar')
    || event.target.matches?.('textarea, select, input:not(#seek), [contenteditable="true"]')) return;
  if (event.code === 'Escape' && tapping) {
    setTapMode(false);
    renderLineList();
    updateControls();
    return;
  }
  if (event.code !== 'Space' || event.target.closest?.('button')) return;
  event.preventDefault();
  if (!event.repeat) markAtPlayhead();
});

function markAtPlayhead() {
  if (busy || !Number.isFinite(player.duration)) return;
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
    selectLine(activeLine + 1, document.activeElement !== tapStamp);
  } else {
    setTapMode(false);
  }
}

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
  const idleColor = colors.getPropertyValue('--wave-idle').trim();
  const line = currentRows(activeLine)[0];
  if (validRange(line.start, line.end)) {
    ctx.fillStyle = colors.getPropertyValue('--wave-selection').trim();
    ctx.fillRect(Number(line.start) / duration * width, 0, (Number(line.end) - Number(line.start)) / duration * width, height);
  }
  const step = width / peaks.length;
  const played = Math.min(width, Math.max(0, player.currentTime / duration * width));
  const playedGradient = ctx.createLinearGradient(0, 0, Math.max(1, played), 0);
  playedGradient.addColorStop(0, colors.getPropertyValue('--wave-played-from').trim());
  playedGradient.addColorStop(1, colors.getPropertyValue('--wave-played-to').trim());
  for (const [index, peak] of peaks.entries()) {
    const x = index * step;
    const bar = Math.max(2 * ratio, peak * height * 0.94);
    ctx.fillStyle = played > 0 && x <= played ? playedGradient : idleColor;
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
  if (autoFollow.checked && project && !busy && tappedStart === null && !player.paused) {
    const { start, end } = currentRows(activeLine)[0];
    const next = lineAtPlayhead(Math.round(player.currentTime * 1000), !tapping || validRange(start, end));
    if (next >= 0) {
      if (tapping) setTapMode(false);
      if (next !== activeLine) {
        selectLine(next, true);
        return;
      }
    }
  }
  drawWaveform();
}

function lineAtPlayhead(timeMs, includeGaps) {
  let current = -1;
  let previous = -1;
  let currentStart = -Infinity;
  let previousStart = -Infinity;
  lines().forEach((_, index) => {
    const { start, end } = currentRows(index)[0];
    const startMs = Math.round(Number(start) * 1000);
    if (!validRange(start, end) || startMs < 0 || startMs > timeMs) return;
    if (startMs >= previousStart) {
      previousStart = startMs;
      previous = index;
    }
    if (timeMs < Math.round(Number(end) * 1000) && startMs >= currentStart) {
      currentStart = startMs;
      current = index;
    }
  });
  return includeGaps && current < 0 ? previous : current;
}

seek.addEventListener('input', () => {
  player.currentTime = Number(seek.value);
  updatePlayhead();
});
for (const [id, amount] of [['back-five', -5], ['forward-five', 5]]) {
  byId(id).addEventListener('click', (event) => {
    const duration = audioDuration();
    if (!duration) return;
    player.currentTime = Math.max(0, Math.min(duration, player.currentTime + amount));
    updatePlayhead();
    if (tapping || event.detail > 0) lineList.focus({ preventScroll: true });
  });
}
const speed = byId('speed');
const speedPreference = 'panda-playback-speed';
let appliedSpeed = '1';
speed.value = localStorage.getItem(speedPreference) || appliedSpeed;
function updatePlaybackSpeed() {
  const value = Number(speed.value.trim().replace(',', '.'));
  try {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError();
    player.playbackRate = value;
    player.defaultPlaybackRate = value;
    appliedSpeed = String(value);
    localStorage.setItem(speedPreference, appliedSpeed);
    speed.setCustomValidity('');
  } catch {
    speed.setCustomValidity('Введи положительную скорость, которую поддерживает браузер.');
  }
}
bindNumericInput(speed, () => {
  updatePlaybackSpeed();
  speed.setCustomValidity('');
  return appliedSpeed;
});
updatePlaybackSpeed();
if (!speed.validity.valid) {
  speed.value = appliedSpeed;
  updatePlaybackSpeed();
}
const playButton = byId('play');
playButton.addEventListener('click', (event) => {
  if (player.paused) player.play().catch(() => {});
  else player.pause();
  if (tapping || event.detail > 0) lineList.focus({ preventScroll: true });
});
player.addEventListener('loadedmetadata', updatePlayhead);
player.addEventListener('loadedmetadata', updateControls);
player.addEventListener('timeupdate', updatePlayhead);
player.addEventListener('seeked', updatePlayhead);
player.addEventListener('seeked', () => studioDraft.save('sync'));
player.addEventListener('pause', () => studioDraft.save('sync'));
function updatePlayButton() {
  const paused = player.paused;
  playButton.querySelector('use').setAttribute('href', paused ? '#icon-play' : '#icon-pause');
  playButton.querySelector('span').textContent = paused ? 'Слушать' : 'Пауза';
}
player.addEventListener('play', updatePlayButton);
player.addEventListener('play', updatePlayhead);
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
    showStatus('result-status', 'Сначала отметь начало строки.');
    return;
  }
  if (!Number.isFinite(player.duration)) return;
  const from = Math.max(0, Number(start));
  if (from >= player.duration) return;
  if (tapping) {
    setTapMode(false);
    renderLineList();
  }
  player.currentTime = from;
  player.play().catch(() => {
    showStatus('result-status', 'Не удалось запустить воспроизведение.', true);
  });
}

async function exportTimingFile(format) {
  if (timingDownloads[format].disabled) return;
  const { language } = metadata;
  const title = normaliseTrackTitle(metadata.title);
  const artist = cleanMetadata(metadata.artist);
  const segments = lines().map((line, index) => {
    const [{ start, end }] = currentRows(index);
    return { start: Number(start), end: Number(end), text: formatLineText(line) };
  });
  const filename = trackDownloadName(metadata, '', format);
  const isTTML = format === 'ttml';
  const data = isTTML ? { lyrics: { meta: { language }, lines: segments } } : { segments };
  let failure;
  busy = true;
  updateControls();
  try {
    const response = await post(isTTML ? '/api/export_ttml' : '/api/export', { ...data, title, artist, profile: 'streaming' });
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (error) {
    failure = error.message;
  } finally {
    busy = false;
    updateControls();
    if (failure) {
      const hint = byId('sync-export-hint');
      hint.textContent = failure;
      hint.hidden = false;
      hint.classList.add('export-blocked');
    }
  }
}

for (const [format, button] of Object.entries(timingDownloads)) {
  button.addEventListener('click', () => exportTimingFile(format));
}
applyTheme(localStorage.getItem('panda-editor-theme') === 'dark');
updateStepDisplay();
updateControls();

function captureSyncWorkspace() {
  const audio = studioDraft.captureFile(audioFile.files[0]);
  const lyrics = studioDraft.captureFile(lyricsFile.files[0]);
  const state = {
    project: project?.id,
    draft: project && hasChanges() ? captureDraft() : null,
    line: activeLine,
    tapStart: tappedStart,
    tapMode: tapping,
    recheckAnchor,
    position: player.currentTime,
    sidebar: syncLayout.dataset.mobilePane,
    reuseAudio: Boolean(reusableAudio),
    text: lyricsText.value,
    language: language.value,
    mode: syncMode.value,
    editor: lyricsPanel.hidden ? null : lyricsEditor.value,
  };
  return studioDraft.attachFiles(state, { audio, lyrics });
}

async function restoreSyncWorkspace(state) {
  if (!state) return findLastTrack();
  if (state.project) {
    try {
      const response = await fetch('/api/project/' + encodeURIComponent(state.project));
      if (!response.ok) throw new Error('Project unavailable');
      const saved = await response.json();
      reusableAudio = state.reuseAudio ? saved.tracks[0] : undefined;
      showProject(saved);
      if (state.draft) restoreDraft(state.draft);
      if (state.position > 0) {
        const audio = player.src;
        const restorePosition = () => {
          if (player.src === audio) player.currentTime = Math.min(state.position, audioDuration() || state.position);
        };
        if (player.readyState >= 1) restorePosition();
        else player.addEventListener('loadedmetadata', restorePosition, { once: true });
      }
      setTapMode(state.tapMode);
      recheckAnchor = state.recheckAnchor;
      selectLine(Math.max(0, Math.min(state.line, lines().length - 1)), true);
      tappedStart = state.tapStart ?? null;
      if (tappedStart !== null) renderLineList();
      renderTapHint();
      if (state.editor !== null) {
        lyricsEditor.value = state.editor;
        setLyricsPanel(true);
      }
      if (state.sidebar === 'import') selectSidebarTab(uploadTab);
      else if (state.sidebar === 'track') selectSidebarTab(projectTab);
    } catch {
      showStatus('file-drop-status', 'Не удалось открыть сохранённый трек. Исходный текст восстановлен.', true);
    }
  } else {
    await findLastTrack();
  }
  studioDraft.restoreFile(audioFile, state.audio);
  studioDraft.restoreFile(lyricsFile, state.lyrics);
  lyricsText.value = state.text;
  if (!project && [...language.options].some(option => option.value === state.language)) language.value = state.language;
  syncMode.value = state.mode;
  restoreTextAttachment(lyricsFile);
  updateControls();
}

studioDraft.register('sync', captureSyncWorkspace, restoreSyncWorkspace);
lyricsEditor.addEventListener('input', () => studioDraft.save('sync'));

fetch('/api/studio/native').then(response => response.ok ? response.json() : null).then(info => {
  if (!info?.can_stop) return;
  let socket;
  let retry;
  let leaving = false;

  function connect() {
    if (leaving || socket) return;
    socket = new WebSocket('ws://' + location.host + '/api/studio/session');
    socket.addEventListener('close', () => {
      socket = null;
      if (!leaving) retry = setTimeout(connect, 1000);
    });
  }

  window.addEventListener('pagehide', () => {
    leaving = true;
    clearTimeout(retry);
    socket?.close();
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    leaving = false;
    connect();
  });
  connect();
}).catch(() => {});
