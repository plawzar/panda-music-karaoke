"""Regression tests and a timing comparator for the bundled synchronization reference."""
import json
import os
from pathlib import Path
from statistics import median
import sys
import unittest
from unittest.mock import AsyncMock, patch
import wave

import numpy as np

from app import _align_track_result, _extract_audio_metadata, _precise_alignment, _streaming_timing_error
from lyrics_parser import UniversalLyricsParser
from lyrics_tools import distribution_proofread, lyric_typography
from syllable_aligner import SyllableAligner, _crop_generated_spans
from whisper_lyrics_alignment import _fit_hints, audio_activity, estimate_remaining_times, guard_acoustic_ranges


FIXTURE = Path(__file__).resolve().parent / "resources" / "lyrics-sync" / "sindeiru-krov"


def fixture_file(extension):
    matches = list(FIXTURE.glob("*." + extension))
    if len(matches) != 1:
        raise FileNotFoundError(f"Expected one .{extension} reference file in {FIXTURE}")
    return matches[0]


def read_lines(path):
    return UniversalLyricsParser.parse(path.read_bytes(), filename=path.name)["lines"]


def lyrics(lines):
    return [(line["text"], line.get("adlib")) for line in lines]


def compare_candidate(path):
    reference = read_lines(fixture_file("ttml"))
    if path.suffix.lower() not in {".ttml", ".lrc"}:
        raise ValueError("Candidate must be a TTML or LRC file.")
    candidate = read_lines(path)
    if lyrics(reference) != lyrics(candidate):
        raise ValueError(f"Candidate lyrics or row order differ ({len(candidate)} vs {len(reference)} rows).")

    def report(boundary):
        distances = [abs(round((a[boundary] - b[boundary]) * 1000))
                     for a, b in zip(reference, candidate)]
        print(f"{boundary}: median {median(distances):.0f} ms, max {max(distances)} ms, "
              f"largest error on line {distances.index(max(distances)) + 1}")

    print(f"Compared {len(reference)} lines")
    report("start")
    if path.suffix.lower() == ".ttml":
        report("end")


class ReferenceEncodingTests(unittest.TestCase):
    def test_txt_with_bom(self):
        lyrics_sample = "Привет, друг\nВторая строка"
        expected = ["Привет, друг", "Вторая строка"]
        for encoding in ("utf-8-sig", "utf-16", "utf-32"):
            with self.subTest(encoding=encoding):
                parsed = UniversalLyricsParser.parse(lyrics_sample.encode(encoding), filename="test.txt")
                self.assertEqual([line["text"] for line in parsed["lines"]], expected)


    def test_plain_import_skips_section_headers_and_keeps_each_repeated_line(self):
        text = '[Текст песни Аномалия]\n[Куплет 1: Цветок]\nЯ слышу\n[Припев]\nТа же строка\n[Verse 2]\nЯ вижу\n[Chorus]\nТа же строка'
        rows = UniversalLyricsParser.parse_plain_text(text)['lines']
        self.assertEqual([row['text'] for row in rows], ['Я слышу', 'Та же строка', 'Я вижу', 'Та же строка'])

    def test_audio_duration_is_read_even_without_tags(self):
        class UntaggedAudio(dict):
            info = type('Info', (), {'length': 129.7763})()

        with patch('mutagen.File', return_value=UntaggedAudio()):
            self.assertEqual(_extract_audio_metadata('audio.mp3')['duration'], 129.776)


class StreamingTimingTests(unittest.TestCase):
    def test_out_of_order_disjoint_intervals_block_streaming_exports(self):
        marks = [(46.597, 47.556), (48.806, 50.860), (44.096, 46.597), (47.556, 48.806)]
        segments = [{'start': start, 'end': end, 'text': f'Строка {index}'}
                    for index, (start, end) in enumerate(marks, 1)]
        self.assertIn('строки 3', _streaming_timing_error(segments))
        self.assertIsNone(_streaming_timing_error(sorted(segments, key=lambda row: row['start'])))


class TextRecheckTests(unittest.IsolatedAsyncioTestCase):
    def test_common_typos_are_suggested_without_the_model(self):
        self.assertEqual(lyric_typography('Превет, СЕВОДНЯ вода из под крана'),
                         ('Привет, СЕГОДНЯ вода из-под крана', ['Орфография']))

    async def test_distribution_proofreading_targets_original_editor_line(self):
        text = "\n  Это - это строка  \n\nКуплет"
        request = AsyncMock()
        request.is_disconnected.return_value = False
        with patch("lyrics_tools.complete", new_callable=AsyncMock, return_value={"corrections": []}):
            result = await distribution_proofread(request, text)
        self.assertEqual(len(result["suggestions"]), 1)
        suggestion = result["suggestions"][0]
        self.assertEqual(suggestion["line"], 2)
        self.assertEqual(suggestion["before"], "  Это - это строка  ")
        self.assertEqual(suggestion["text"], "Это — это строка")


class HybridAlignmentTests(unittest.TestCase):
    def test_lyric_hint_pass_can_replace_a_match_stretched_across_repeats(self):
        raw = ['Начало припева', 'Следующая строка']
        plain = {'meta': {'matchedLineCount': 2, 'exactWordMatches': 3}, 'lines': [
            {'text': raw[0], 'start': 10, 'end': 65}, {'text': raw[1], 'start': 65, 'end': 67},
        ]}
        prompted = {'meta': {'matchedLineCount': 2, 'exactWordMatches': 4}, 'lines': [
            {'text': raw[0], 'start': 10, 'end': 12}, {'text': raw[1], 'start': 12, 'end': 14},
        ]}
        with (patch.object(SyllableAligner, '_run_mix_transcription', return_value=[]) as whisper,
              patch.object(SyllableAligner, 'align_raw_lines_to_audio', side_effect=[plain, prompted]),
              patch('faster_whisper.audio.decode_audio', return_value=np.full(80 * 16000, .002, dtype=np.float32)),
              patch('whisper_lyrics_alignment.extend_reference_alignment', return_value=(0, 2))):
            result = SyllableAligner.align_known_lyrics_to_mix('mix.wav', raw, 'ru', 'large-v3-turbo')
        self.assertEqual(whisper.call_count, 2)
        self.assertEqual([(line['start'], line['end']) for line in result['lines']], [(10, 12), (12, 14)])

    def test_stretched_anchor_is_not_used_when_both_passes_are_wrong(self):
        raw = ['Повтор припева']
        first = {'meta': {'matchedLineCount': 1, 'exactWordMatches': 2}, 'lines': [
            {'text': raw[0], 'start': 10, 'end': 65, 'rawSyllabi': [{'time': 10000, 'duration': 100}]},
        ]}
        second = {'meta': {'matchedLineCount': 1, 'exactWordMatches': 2}, 'lines': [
            {'text': raw[0], 'start': 12, 'end': 67, 'rawSyllabi': [{'time': 12000, 'duration': 100}]},
        ]}
        with (patch.object(SyllableAligner, '_run_mix_transcription', return_value=[]),
              patch.object(SyllableAligner, 'align_raw_lines_to_audio', side_effect=[first, second]),
              patch('faster_whisper.audio.decode_audio', return_value=np.full(80 * 16000, .002, dtype=np.float32))):
            result = SyllableAligner.align_known_lyrics_to_mix('mix.wav', raw, 'ru', 'large-v3-turbo')
        self.assertEqual(result['meta']['matchedLineCount'], 0)
        self.assertEqual(result['meta']['estimatedLineCount'], 0)
        self.assertEqual(result['lines'][0]['rawSyllabi'], [])

    def test_weak_estimate_does_not_stretch_across_a_long_pause(self):
        lines = [{'text': 'Припев', 'start': 2, 'end': 4},
                 {'text': 'Припев', 'start': 0, 'end': 0},
                 {'text': 'Куплет', 'start': 54, 'end': 56}]
        self.assertEqual(estimate_remaining_times(lines, 58), 1)
        self.assertLess(lines[1]['end'] - lines[1]['start'], 4)
        self.assertTrue(lines[1]['estimatedTiming'])
        self.assertEqual(lines[2]['start'], 54)

    def test_one_anchor_cannot_produce_estimates_for_a_whole_lyric(self):
        raw = [f'Строка {index}' for index in range(10)]
        lines = [{'text': line, 'start': 0, 'end': 0, 'rawSyllabi': [], 'adlibSyllabi': []} for line in raw]
        lines[4].update(start=np.float64(12), end=np.float64(14))
        candidate = {'meta': {'matchedLineCount': 1, 'exactWordMatches': 2}, 'lines': lines}
        with (patch.object(SyllableAligner, '_run_mix_transcription', return_value=[]),
              patch.object(SyllableAligner, 'align_raw_lines_to_audio', return_value=candidate),
              patch('faster_whisper.audio.decode_audio', return_value=np.full(80 * 16000, .002, dtype=np.float32))):
            result = SyllableAligner.align_known_lyrics_to_mix('mix.wav', raw, 'ru', 'large-v3-turbo')
        self.assertTrue(result['meta']['insufficientAudioMatches'])
        json.dumps(result)
        self.assertEqual(result['meta']['matchedLineCount'], 0)
        self.assertEqual(result['meta']['estimatedLineCount'], 0)

    def test_mute_rejects_estimates_and_syllables_but_keeps_quiet_audio(self):
        audio = np.zeros(5 * 16000, np.float32)
        audio[:16000] = .0001
        audio[4*16000:] = .0001
        activity = audio_activity(audio)
        matched = [
            {'text': 'Первая', 'start': 0, 'end': 2,
             'rawSyllabi': [{'time': 200, 'duration': 200}, {'time': 1400, 'duration': 200}]},
            {'text': 'Пауза', 'start': 2, 'end': 3},
            {'text': 'Последняя', 'start': 4, 'end': 5},
        ]
        guard_acoustic_ranges(matched, activity)
        self.assertEqual(matched[0]['end'], 1)
        self.assertEqual(matched[0]['rawSyllabi'], [{'time': 200, 'duration': 200}])
        self.assertEqual(estimate_remaining_times(matched, 5, activity), 0)
        self.assertEqual((matched[1]['start'], matched[1]['end']), (0, 0))

    def test_complex_mode_selects_full_whisper_except_on_low_memory_profiles(self):
        payload = {'meta': {'matchedLineCount': 1}, 'lines': [{'start': 1, 'end': 2}]}
        for low_memory, expected in [('0', 'large-v3'), ('1', 'base')]:
            with self.subTest(low_memory=low_memory):
                with (patch.dict(os.environ, {'PANDA_LOW_MEMORY': low_memory, 'PANDA_LIGHTWEIGHT': '1'}),
                      patch('app._precise_alignment', return_value=(payload, 'mix.wav')) as align):
                    _align_track_result({}, 'mix.wav', False, ['line'], 'ru', True, 'base', 'UVR-MDX-NET-Inst_HQ_3', quality=True)
                self.assertEqual(align.call_args.args[-1], expected)

    def test_complex_mode_compares_mix_and_vocals(self):
        mix = {'meta': {'matchedLineCount': 3, 'whisperAnchorCount': 2}}
        vocals = {'meta': {'matchedLineCount': 4, 'whisperAnchorCount': 1}}
        with patch.object(SyllableAligner, 'align_known_lyrics_to_mix', side_effect=[mix, vocals]) as align:
            result, source = _precise_alignment('mix.wav', 'vocals.wav', ['line'], 'ru', 'base')
        self.assertEqual([call.args[0] for call in align.call_args_list], ['mix.wav', 'vocals.wav'])
        self.assertEqual(source, 'vocals.wav')
        self.assertEqual(result['meta']['comparedAudioSources'], 2)

    def test_complex_mode_uses_mix_once_when_no_vocal_stem_exists(self):
        mix = {'meta': {'matchedLineCount': 3, 'whisperAnchorCount': 2}}
        with patch.object(SyllableAligner, 'align_known_lyrics_to_mix', return_value=mix) as align:
            result, source = _precise_alignment('mix.wav', 'mix.wav', ['line'], 'ru', 'base')
        self.assertEqual(align.call_count, 1)
        self.assertEqual(source, 'mix.wav')
        self.assertEqual(result['meta']['comparedAudioSources'], 1)

    def test_does_not_assign_an_isolated_whisper_hint_to_a_later_repeat(self):
        lines = [{"start": 0, "end": 0} for _ in range(3)]
        hints = [{"start": 0, "end": 0}, {"start": 3, "end": 5}, {"start": 8, "end": 10}]
        _fit_hints(lines, hints, ["Припев", "Припев", "Куплет"])
        self.assertEqual(lines[1], {"start": 0, "end": 0})
        self.assertEqual(lines[2], hints[2])

    def test_estimates_fill_bounded_missing_lines_without_moving_anchors(self):
        first = {"text": "Припев", "start": 2, "end": 4}
        last = {"text": "Куплет", "start": 8, "end": 10}
        lines = [first.copy(), {"text": "Припев!", "start": 0, "end": 0},
                 {"text": "Припев", "start": 0, "end": 0}, last.copy()]
        self.assertEqual(estimate_remaining_times(lines, 12), 2)
        self.assertEqual((lines[0], lines[-1]), (first, last))
        self.assertEqual([(row["start"], row["end"], row["estimatedTiming"]) for row in lines[1:3]],
                         [(4, 6, True), (6, 8, True)])

    def test_estimates_require_an_acoustic_anchor(self):
        lines = [{"text": "Припев", "start": 0, "end": 0}]
        self.assertEqual(estimate_remaining_times(lines, 120), 0)
        self.assertFalse(lines[0].get("estimatedTiming"))

    def test_isolated_chorus_hint_far_from_the_neighboring_lines_is_ignored(self):
        lyrics = ["Начало", "Повтор припева", "Связь", "Повтор припева"]
        lines = [{"start": 1, "end": 3}, {"start": 0, "end": 0},
                 {"start": 40, "end": 42}, {"start": 43, "end": 45}]
        hints = [lines[0], {"start": 24, "end": 26}, lines[2], lines[3]]
        _fit_hints(lines, hints, lyrics)
        self.assertEqual(lines[1], {"start": 0, "end": 0})

    def test_generated_syllables_cannot_extend_past_the_end(self):
        self.assertEqual(_crop_generated_spans([{"time": 35580, "duration": 120}], 34240, 35600),
                         [{"time": 35580, "duration": 20}])


class SyncReferenceTests(unittest.TestCase):
    def test_full_mix_bypasses_whisperx_voice_detection(self):
        audio = str(fixture_file("wav"))
        with patch.object(SyllableAligner, "_run_mix_transcription", return_value=[]) as full_mix, \
                patch.object(SyllableAligner, "_run_whisperx_pipeline") as filtered:
            SyllableAligner.align_raw_lines_to_audio(audio, ["Тест"], language="ru",
                                                     whisper_model="large-v3-turbo", full_mix=True)
        full_mix.assert_called_once_with(audio, "ru", "large-v3-turbo")
        filtered.assert_not_called()

    def test_source_text_matches_the_timed_exports(self):
        plain, ttml, lrc = (read_lines(fixture_file(ext)) for ext in ("txt", "ttml", "lrc"))
        self.assertEqual(len(ttml), 22)
        self.assertEqual(lyrics(plain), lyrics(ttml))
        self.assertEqual(lyrics(lrc), lyrics(ttml))

    def test_reference_timings_are_consistent_with_audio(self):
        ttml, lrc = (read_lines(fixture_file(ext)) for ext in ("ttml", "lrc"))
        with wave.open(str(fixture_file("wav")), "rb") as wav:
            duration = wav.getnframes() / wav.getframerate()
        for index, (line, lrc_line) in enumerate(zip(ttml, lrc)):
            with self.subTest(index=index):
                self.assertAlmostEqual(line["start"], lrc_line["start"], places=3)
                self.assertGreaterEqual(line["start"], 0)
                self.assertGreater(line["end"], line["start"])
                self.assertLessEqual(line["end"], duration)
                if index:
                    self.assertGreaterEqual(line["start"], ttml[index - 1]["end"])


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--candidate":
        try:
            compare_candidate(Path(sys.argv[2]))
        except (OSError, ValueError) as error:
            sys.exit(str(error))
    else:
        unittest.main()
