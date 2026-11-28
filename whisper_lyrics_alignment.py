"""Time supplied lyric tokens against audio in windows bounded by Whisper hints."""

from collections import Counter
from itertools import groupby
from statistics import median
import re
import math

import numpy as np

from faster_whisper.audio import pad_or_trim
from faster_whisper.tokenizer import Tokenizer


def _timed(line):
    return line["end"] > line["start"]


def audio_activity(audio):
    """Find non-muted parts in the 16 kHz decoded signal, retaining quiet vocals."""
    frame = 320
    signal = np.asarray(audio, dtype=np.float32)
    if not len(signal):
        return []
    padded = np.pad(signal, (0, -len(signal) % frame))
    rms = np.sqrt(np.mean(padded.reshape(-1, frame) ** 2, axis=1))
    threshold = max(.00001, min(.0003, float(np.percentile(rms, 90)) * .002))
    active = np.flatnonzero(rms >= threshold)
    if not active.size:
        return []
    # Bridge quiet consonants and short breaths, but keep a mute as a boundary.
    breaks = np.flatnonzero(np.diff(active) > 6) + 1
    return [(int(run[0]) * .02, min(len(signal) / 16000, (int(run[-1]) + 1) * .02))
            for run in np.split(active, breaks)]


def _audible_parts(activity, start, end):
    return [(max(start, left), min(end, right)) for left, right in activity
            if left < end and start < right]


def guard_acoustic_ranges(lines, activity):
    for line in lines:
        if not _timed(line):
            continue
        parts = _audible_parts(activity, line["start"], line["end"])
        if not parts:
            line.update(start=0.0, end=0.0, rawSyllabi=[], adlibSyllabi=[])
            continue
        first, last = parts[0][0], parts[-1][1]
        if first - line["start"] > .12:
            line["start"] = round(first, 3)
        if line["end"] - last > .12:
            line["end"] = round(last, 3)
        lower, upper = round(line["start"] * 1000), round(line["end"] * 1000)
        for field in ("rawSyllabi", "adlibSyllabi"):
            line[field] = [part for part in line.get(field, [])
                           if lower <= part["time"] and part["time"] + part["duration"] <= upper
                           and _audible_parts(activity, part["time"] / 1000, (part["time"] + part["duration"]) / 1000)]


def _anchor_limit(text):
    return max(12, 1.3 * len(text.split()))


def suspicious_anchors(lines):
    return [line for line in lines if line["end"] - line["start"] > _anchor_limit(line["text"])]


def estimate_remaining_times(lines, duration, activity=None):
    """Place unresolved lines between acoustic anchors and mark them for review."""
    durations_by_text = {}

    def text_key(line):
        return tuple(re.findall(r"\w+", line["text"].casefold()))

    confirmed = [line for line in lines if _timed(line)]
    if not confirmed:
        return 0
    for line in confirmed:
        durations_by_text.setdefault(text_key(line), []).append(line["end"] - line["start"])
    typical = median(line["end"] - line["start"] for line in confirmed)
    estimated = 0
    for missing, group in groupby(range(len(lines)), key=lambda i: not _timed(lines[i])):
        if not missing:
            continue
        indices = list(group)
        first, last = indices[0], indices[-1]
        lower = round(lines[first - 1]["end"] * 1000) if first else 0
        upper = round(lines[last + 1]["start"] * 1000) if last + 1 < len(lines) else math.floor(duration * 1000)
        if upper - lower < len(indices):
            continue
        weights = []
        for i in indices:
            key = text_key(lines[i])
            known = durations_by_text.get(key)
            weights.append(median(known) if known else typical * max(.5, min(1.5, len(key) / 6)))
        preferred = max(len(indices), round(sum(weights) * 1000))
        # Leave room for instrumental intros and outros when only one boundary is known.
        if not first:
            lower = max(lower, upper - preferred)
        if last + 1 == len(lines):
            upper = min(upper, lower + preferred)
        free = upper - lower - len(indices)
        start = lower
        elapsed = 0
        weight_total = sum(weights)
        for position, (index, weight) in enumerate(zip(indices, weights), 1):
            elapsed += weight
            end = upper if index == last else lower + position + round(free * elapsed / weight_total)
            # Keep instrumental space available between estimated lines.
            slot_start, start = start, end
            if activity is not None:
                available = _audible_parts(activity, slot_start / 1000, end / 1000)
                if not available:
                    continue
                left, right = max(available, key=lambda span: span[1] - span[0])
                slot_start, end = math.ceil(left * 1000), math.floor(right * 1000)
                if end - slot_start < 100:
                    continue
            length = min(end - slot_start, max(1, round(weight * 1600)))
            padding = (end - slot_start - length) // 2
            lines[index].update(start=(slot_start + padding) / 1000, end=(slot_start + padding + length) / 1000,
                                estimatedTiming=True)
            estimated += 1
    return estimated


def _fit_hints(lines, alternatives, lyrics):
    keys = [tuple(re.findall(r'\w+', line.casefold())) for line in lyrics]
    occurrences = Counter(keys)
    for index, hint in enumerate(alternatives):
        if _timed(lines[index]) or not _timed(hint):
            continue
        # An isolated hit inside a repeated phrase can belong to an earlier repeat.
        if index and keys[index] == keys[index - 1] and not _timed(lines[index - 1]):
            continue
        if hint['end'] - hint['start'] > max(4.0, len(lyrics[index].split()) * .8):
            continue
        lower = next((line["end"] for line in reversed(lines[:index]) if _timed(line)), 0)
        upper = next((line["start"] for line in lines[index + 1:] if _timed(line)), math.inf)
        if occurrences[keys[index]] > 1 and min(hint['start'] - lower, upper - hint['end']) > 2.5:
            continue
        if lower <= hint["start"] < hint["end"] <= upper:
            lines[index] = hint


def _time_tokens(model, tokenizer, audio, start, end, rows):
    features = model.feature_extractor(audio[round(start * 16000):round(end * 16000)])
    per_line = [tokenizer.encode(" " + row) for row in rows]
    tokens = [value for line in per_line for value in line]
    if not tokens or len(tokens) >= model.max_length - len(tokenizer.sot_sequence):
        return []
    result, = model.model.align(
        model.encode(pad_or_trim(features)), tokenizer.sot_sequence, [tokens], features.shape[-1],
    )
    jumps = {}
    for token, frame in result.alignments:
        jumps.setdefault(token, start + frame / model.tokens_per_second)
    offset = 0
    estimates = []
    for line_tokens in per_line:
        next_offset = offset + len(line_tokens)
        begin = jumps.get(offset)
        finish = jumps.get(next_offset)
        confidence = result.text_token_probs[offset:next_offset]
        estimates.append((begin, finish, median(confidence) if len(confidence) else 0))
        offset = next_offset
    return estimates


def _refine_recognized_lines(model, tokenizer, audio, duration, lyrics, lines):
    refined = 0
    for first in range(0, len(lines), 6):
        last = min(first + 6, len(lines))
        start = max(0.0, lines[first]["start"] - .6)
        end = min(duration, lines[last - 1]["end"] + .6)
        if not 0.12 <= end - start <= 29.8:
            continue
        estimates = _time_tokens(model, tokenizer, audio, start, end, lyrics[first:last])
        for index, (begin, finish, confidence) in enumerate(estimates, first):
            line = lines[index]
            if begin is None or finish is None or confidence < .35:
                continue
            lower = lines[index - 1]["end"] if index else 0
            upper = lines[index + 1]["start"] if index + 1 < len(lines) else duration
            begin, finish = max(begin, lower), min(finish, upper)
            if finish - begin < .10 or max(abs(line["start"] - begin), abs(line["end"] - finish)) > .25:
                continue
            parts = line["rawSyllabi"] + line["adlibSyllabi"]
            if any(part["time"] < round(begin * 1000) or part["time"] + part["duration"] > round(finish * 1000)
                   for part in parts):
                continue
            line.update(start=round(float(begin), 3), end=round(float(finish), 3))
            refined += 1
    return refined


def extend_reference_alignment(model, audio, lyrics, language, lines, alternate_hints, activity=None):
    """Keep the source order. Fill gaps using known-token alignment with acoustic context."""
    _fit_hints(lines, alternate_hints, lyrics)
    anchor_count = sum(1 for line in lines if _timed(line))
    if not anchor_count or (len(lines) >= 8 and anchor_count == 1):
        return 0, anchor_count
    tokenizer = Tokenizer(model.hf_tokenizer, model.model.is_multilingual, task="transcribe", language=language)
    duration = len(audio) / 16000
    if all(_timed(line) for line in lines):
        return _refine_recognized_lines(model, tokenizer, audio, duration, lyrics, lines), anchor_count
    filled = 0
    for is_missing, indices in groupby(range(len(lines)), key=lambda index: not _timed(lines[index])):
        gap = list(indices)
        if not is_missing:
            continue
        first, last = gap[0], gap[-1]
        left = lines[first - 1] if first else None
        right = lines[last + 1] if last + 1 < len(lines) else None
        lower = left["end"] if left else 0.0
        upper = right["start"] if right else duration
        # Include the adjacent known lines as context so the first repeated phrase does not hug the window edge.
        start = max(0.0, (left["start"] if left else lower) - 0.2)
        end = min(duration, (right["end"] if right else upper) + 0.2)
        if end - start > 29.8:
            if not left and right and upper < 33:
                # Reserve the recognized line at the end of the window as context for the intro.
                start = end - 29.7
            else:
                start, end = lower, upper
        if not 0.12 <= end - start <= 29.8:
            continue

        first_context = first - int(left is not None and start < lower)
        last_context = last + int(right is not None and end > upper)
        try:
            estimates = _time_tokens(model, tokenizer, audio, start, end, lyrics[first_context:last_context + 1])
        except (IndexError, RuntimeError, ValueError):
            continue
        if not estimates:
            continue

        # If the alignment stretches the first repeat into the silence before it, localize it again.
        first_estimate = first - first_context
        begin, finish, confidence = estimates[first_estimate]
        repeats = []
        for index in gap[1:]:
            if lyrics[index] != lyrics[first]:
                break
            a, b, score = estimates[index - first_context]
            if a is not None and b is not None and score >= .5 and b - a >= .6:
                repeats.append(b - a)
        if repeats and begin is not None and finish is not None and finish - max(begin, lower) > 1.5 * median(repeats):
            tighter_start = max(start, lower, finish - median(repeats) - .2)
            tighter_end = min(end, estimates[first_estimate + 1][1] or end)
            try:
                localized = _time_tokens(model, tokenizer, audio, tighter_start, tighter_end, lyrics[first:first + 2])
            except (IndexError, RuntimeError, ValueError):
                localized = []
            if localized and localized[0][0] is not None and localized[0][1] is not None:
                estimates[first_estimate] = localized[0]

        for index in gap:
            position = index - first_context
            begin, finish, confidence = estimates[position]
            if begin is None or finish is None:
                continue
            short_bridge = (
                len(lyrics[index].split()) <= 2 and finish - begin <= 1.4
                and position > 0 and position + 1 < len(estimates)
                and estimates[position - 1][2] >= .15 and estimates[position + 1][2] >= .05
            )
            if confidence < .05 and not short_bridge:
                continue
            begin = max(begin, lower)
            ceiling = upper
            # The start of the next recognized line may include the preceding interjection.
            if right and index == last and short_bridge and finish > upper and finish - upper <= 0.9 and right["end"] - finish >= 0.25:
                ceiling = finish
            finish = min(finish, ceiling)
            if not .10 <= finish - begin <= _anchor_limit(lyrics[index]):
                continue
            if activity is not None and not _audible_parts(activity, begin, finish):
                continue
            lines[index].update(start=round(float(begin), 3), end=round(float(finish), 3))
            if ceiling > upper:
                right.update(start=round(float(ceiling), 3), rawSyllabi=[], adlibSyllabi=[])
            lower = finish
            filled += 1
    return filled, anchor_count
