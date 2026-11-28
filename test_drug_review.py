"""Regression tests for the boundaries of the lyric review marks."""

import unittest

from drug_review import _merge_marks, screen_lyrics
from lyrics_tools import review_result


class DrugReviewTests(unittest.TestCase):
    def test_percocet_aliases_use_word_boundaries_and_context(self):
        cases = {
            "Я давно не хавал — воняет перком из-за рта": [("перком", "red")],
            "Мои перки, перкосеты и Percs": [("перки", "red"), ("перкосеты", "red"), ("Percs", "red")],
            "Я закинул перк": [("закинул", "red"), ("перк", "red")],
            "Врач назначил перкоцет": [("перкоцет", "red")],
            "Открыл перк персонажа в игре": [],
            "Перкаль и перкуссия": [],
        }
        for line, expected in cases.items():
            with self.subTest(line=line):
                marks, suggestions = screen_lyrics([line], "")
                self.assertEqual([(line[start:end], color) for start, end, color in marks[0]], expected)
                self.assertEqual([item["text"] for item in suggestions],
                                 [term for term, color in expected if color == "yellow"])

    def test_editorial_signals_apply_strict_policy_to_medical_and_negative_mentions(self):
        lyrics = [
            "Я не употребляю кокаин",
            "Врач назначил морфин",
            "Как употреблять кокаин",
            "Кокаин стоит попробовать",
            "Я нашёл, где купить перк",
            "Как приготовить кашу",
            "Герой прокачал перк в игре",
            "Купил кокаин в аптеке",
            "Я не курю траву",
        ]
        marks, suggestions = screen_lyrics(lyrics, "")
        self.assertEqual(
            [[(line[a:b], color) for a, b, color in spans] for line, spans in zip(lyrics, marks)],
            [[("кокаин", "red")], [("морфин", "red")],
             [("Как употреблять", "red"), ("кокаин", "red")],
             [("Кокаин", "red"), ("стоит попробовать", "red")],
             [("где купить", "red"), ("перк", "red")],
             [], [], [("кокаин", "red")], [("траву", "red")]],
        )
        self.assertIn("приобретения", next(item["reason"] for item in suggestions if item["text"] == "где купить"))
        self.assertIn("Как употреблять", [item["text"] for item in suggestions])
        result = review_result(lyrics, "", "Перком")
        self.assertEqual(result["title_mentions"], ["Перком"])
        self.assertEqual("".join(text for text, _ in result["documents"][1]["lines"][0]), "Я не употребляю")

    def test_strict_dictionary_recognizes_obfuscation_and_preserves_lookalikes(self):
        cases = [
            ("к.о.к.а.и.н и кoкаин", [("к.о.к.а.и.н", "red"), ("кoкаин", "red")]),
            ("Врач прописал Ксанакс", [("Ксанакс", "red")]),
            ("Героиня и герои, морфинг", []),
            ("Меф", [("Меф", "yellow")]),
            ("Я закинул меф", [("закинул", "red"), ("меф", "red")]),
            ("Купил перец, поменял колёса, открыл игровой перк", []),
        ]
        for line, expected in cases:
            with self.subTest(line=line):
                marks, _ = screen_lyrics([line], "")
                self.assertEqual([(line[start:end], color) for start, end, color in marks[0]], expected)

    def test_administration_context_marks_only_the_term(self):
        rows = [
            "Этим типам рано подниматься, нужен драг под десна",
            "Драга за дёсну",
            "Врач посмотрел под десну",
        ]
        marks, _ = screen_lyrics(rows, "")
        self.assertEqual(
            [[(line[start:end], color) for start, end, color in spans] for line, spans in zip(rows, marks)],
            [[("драг", "red")], [("Драга", "red")], []],
        )

    def test_other_review_rules_still_use_their_own_context(self):
        rows = [
            "Курю сигарету",
            "Поменял колёса на машине",
            "Я глотал таблетки ночью",
            "Закинул колёса и меня торкнуло",
            "Кокаин",
        ]
        marks, _ = screen_lyrics(rows, "")
        self.assertEqual(
            [[(line[start:end], color) for start, end, color in spans] for line, spans in zip(rows, marks)],
            [
                [], [], [("таблетки", "yellow")],
                [("Закинул", "red"), ("колёса", "red"), ("торкнуло", "red")],
                [("Кокаин", "red")],
            ],
        )

    def test_ambiguous_context_does_not_delete_other_words(self):
        rows = [
            "Пора взять себе колёса",
            "Нужен драг под десна",
            "Купил хлеб и кокаин",
            "Закинул ключи возле героина",
            "Пью воду и думаю про лин",
            "На ярлыке кокаин. Меня торкнуло",
            "Купил вчера кокаин",
            "Курю траву",
            "Пью лин",
            "У меня фен и кокаин",
        ]
        marks, suggestions = screen_lyrics(rows, "")
        self.assertEqual(
            [[(line[start:end], color) for start, end, color in spans] for line, spans in zip(rows, marks)],
            [
                [("колёса", "yellow")], [("драг", "red")], [("кокаин", "red")], [("героина", "red")],
                [("лин", "yellow")], [("кокаин", "red"), ("торкнуло", "yellow")],
                [("Купил", "red"), ("кокаин", "red")], [("Курю", "red"), ("траву", "red")],
                [("Пью", "red"), ("лин", "red")], [("фен", "yellow"), ("кокаин", "red")],
            ],
        )
        self.assertIn((1, "колёса"), {(item["line"], item["text"]) for item in suggestions})

    def test_overlapping_marks_keep_their_own_boundaries(self):
        self.assertEqual(
            _merge_marks([(0, 10, "yellow"), (3, 6, "red"), (4, 8, "red")]),
            [(0, 3, "yellow"), (3, 8, "red"), (8, 10, "yellow")],
        )

    def test_clean_removes_only_red_marked_words(self):
        ambiguous = "Что-то мешаю, ведь они пиздят, дают обещания"
        result = review_result(["Нужен драг под десна", "Я глотал таблетки ночью", ambiguous], "", "Проверка")
        original, clean = result["documents"]
        self.assertEqual(original["lines"][0], [("Нужен ", False), ("драг", "red"), (" под десна", False)])
        self.assertIn(("мешаю", "yellow"), original["lines"][2])
        self.assertIn(("пиздят", "gray"), original["lines"][2])
        self.assertIn(("пиздят", "gray"), clean["lines"][2])
        self.assertEqual(["".join(text for text, _ in line) for line in clean["lines"]],
                         ["Нужен под десна", "Я глотал таблетки ночью", ambiguous])

    def test_gray_profanity_does_not_mark_ordinary_words(self):
        result = review_result(["Хулиган сказал, какого хуя"], "", "Проверка")
        self.assertEqual(result["marked"], [{"text": "хуя", "count": 1, "color": "gray"}])

    def test_uncertain_preparation_and_use_require_a_suspicious_context(self):
        cases = {
            "Мешаю что-то вечером": [("Мешаю", "yellow")],
            "Что-то варю": [("варю", "yellow")],
            "Фасую какую-то смесь": [("Фасую", "yellow")],
            "Подмешал кое-что": [("Подмешал", "yellow")],
            "Чем-то закинулся": [("закинулся", "yellow")],
            "Мне нужен кокаен": [("кокаен", "yellow")],
            "Что-то мешаю на кухне, варю суп": [],
            "Варю кашу": [],
            "Смешиваю краску": [],
            "Мне что-то мешает уснуть": [],
            "Мне что-то мешает": [],
            "Мешаю кокаин": [("Мешаю", "red"), ("кокаин", "red")],
        }
        for line, expected in cases.items():
            with self.subTest(line=line):
                marks, suggestions = screen_lyrics([line], "")
                self.assertEqual([(line[start:end], color) for start, end, color in marks[0]], expected)
                self.assertEqual([item["text"] for item in suggestions], [text for text, color in expected if color == "yellow"])
