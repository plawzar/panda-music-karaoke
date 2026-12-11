"""Regression tests for the boundaries of the lyric review marks."""

from base64 import b64decode
from io import BytesIO
import unittest
from zipfile import ZipFile

from drug_review import _merge_marks, screen_lyrics
from lyrics_tools import read_standard_memo, review_result


class DrugReviewTests(unittest.TestCase):
    def test_bundled_memo_rules_distinguish_direct_neighbouring_and_literal_context(self):
        memo = read_standard_memo()
        self.assertIn("В Clean остаётся «курю»", memo)
        cases = [
            (["Меня мажет в мaлли"], 0, "мaлли", "red"),
            (["Трамал имба"], 0, "Трамал", "red"),
            (["Я курю ща critical"], 0, "critical", "red"),
            (["После концерта случился передоз", "Малли"], 1, "Малли", "yellow"),
            (["В кармане диски", "После этого случился передоз"], 0, "диски", "yellow"),
            (["В кармане диски", "", "После этого случился передоз"], 0, "диски", None),
            (["В кармане диски", "[Куплет]", "После этого случился передоз"], 0, "диски", None),
            (["Два колеса, кручу педали", "Со мною наркота"], 0, "колеса", None),
            (["Я закинул ключи и увидел Малли"], 0, "Малли", "yellow"),
            (["Малли позвонила"], 0, "Малли", None),
            (["Купил жёсткий диск", "Молли"], 0, "диск", None),
            (["Мой тег @xanax"], 0, "xanax", None),
            (["Xan petersburg"], 0, "Xan", None),
            (["Давай зайдём в аптеку"], 0, "аптеку", None),
        ]
        for rows, index, term, expected in cases:
            with self.subTest(rows=rows, term=term):
                marks, _ = screen_lyrics(rows, memo)
                colors = {rows[index][start:end]: color for start, end, color in marks[index]}
                self.assertEqual(colors.get(term), expected)

    def test_memo_rules_are_loaded_as_literal_data_and_only_from_the_approved_source(self):
        line = "Мне толкнуло зарт"
        prose = "Зарт — пример из переписки."
        rule = "Правило проверки | Пример | зарт; zart | красный | толкнуло | — | нет"
        self.assertEqual(screen_lyrics([line], prose), ([[]], []))
        self.assertEqual(screen_lyrics([line], rule, rule_memo=""), ([[]], []))
        marks, _ = screen_lyrics([line], prose + "\n" + rule)
        self.assertEqual([(line[start:end], color) for start, end, color in marks[0]], [("зарт", "red")])

    def test_neighbour_only_memo_signals_stay_in_clean(self):
        rule = "Правило проверки | Вариант | диски | красный | передоз | — | нет"
        rows = ["В кармане диски", "Привет, передоз"]
        result = review_result(rows, rule, "Проверка")
        original, clean = result["documents"]
        self.assertIn(("диски", "yellow"), original["lines"][0])
        self.assertEqual("".join(text for text, _ in clean["lines"][0]), rows[0])
        self.assertEqual(result["suggestions"][0]["line"], 1)
        with ZipFile(BytesIO(b64decode(clean["data"]))) as docx:
            self.assertNotIn(b"<w:shd", docx.read("word/document.xml"))

    def test_percocet_aliases_use_word_boundaries_and_context(self):
        cases = {
            "Я давно не хавал — воняет перком из-за рта": [("перком", "red")],
            "Мои перки, перкосеты и Percs": [("перки", "red"), ("перкосеты", "red"), ("Percs", "red")],
            "Я закинул перк": [("закинул", "red"), ("перк", "red")],
            "Врач назначил перкоцет": [("перкоцет", "red")],
            "Открыл перк персонажа в игре": [],
            "Перкаль и перкуссия": [],
            "Перк": [("Перк", "yellow")],
            "Глотаю перки, открыл игровой перк": [("Глотаю", "red"), ("перки", "red")],
            "Я закинул пepки": [("закинул", "red"), ("пepки", "red")],
            "Popped some perkies": [("Popped", "red"), ("perkies", "red")],
        }
        for line, expected in cases.items():
            with self.subTest(line=line):
                marks, suggestions = screen_lyrics([line], "")
                self.assertEqual([(line[start:end], color) for start, end, color in marks[0]], expected)
                self.assertEqual([item["text"] for item in suggestions],
                                 [term for term, color in expected if color == "yellow"])

    def test_brand_and_short_forms_use_the_bundled_memo(self):
        memo = read_standard_memo()
        cases = {
            "Оксимирон и Oxxxymiron": [],
            "Слушаю Окси": [],
            "Слушаю «Окси»": [],
            "Окси читает рэп": [],
            "Фит Окси": [],
            "Окси": [("Окси", "yellow")],
            "Слушаю Окси и глотаю окси": [("окси", "red")],
            "Popped an oxy": [("oxy", "red")],
            "I popped oxy and listened to Oxy": [("oxy", "red")],
            "Мам, я купил окси": [("окси", "red")],
            "Оксикодон и Oxycodone": [("Оксикодон", "red"), ("Oxycodone", "red")],
            "Oxicodonă și oxicodona": [("Oxicodonă", "red"), ("oxicodona", "red")],
            "Лирично читаю, написал лирику": [],
            "Лирика — моя таблетка": [("Лирика", "red"), ("таблетка", "yellow")],
            "Я выпил Лирику": [("Лирику", "red")],
            "Врач назначил мне Лирику": [("Лирику", "yellow")],
            "Prescribed Lyrica": [("Lyrica", "yellow")],
            "Лирику по рецепту": [("Лирику", "yellow")],
            "Под лирой и пивом": [("лирой", "red")],
            "Налоксон и Налаксон": [("Налоксон", "yellow"), ("Налаксон", "yellow")],
            "Naloxone, naloxona, Narcan": [("Naloxone", "yellow"), ("naloxona", "yellow"), ("Narcan", "yellow")],
        }
        for line, expected in cases.items():
            with self.subTest(line=line):
                marks, _ = screen_lyrics([line], memo)
                self.assertEqual([(line[start:end], color) for start, end, color in marks[0]], expected)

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

    def test_romanian_heroin_spellings_respect_literary_and_drug_context(self):
        cases = {
            "Op, eroină": [("eroină", "yellow")],
            "Op, eroina mea": [("eroina", "yellow")],
            "Am consumat heroină": [("heroină", "red")],
            "Am consumat heroina\u0306": [("heroina\u0306", "red")],
            "Am prizat eroină": [("eroină", "red")],
            "Eroina romanului este o actriță": [],
            "She is my heroine": [],
            "Мой тег @eroina": [],
        }
        for line, expected in cases.items():
            with self.subTest(line=line):
                marks, _ = screen_lyrics([line], "")
                self.assertEqual([(line[start:end], color) for start, end, color in marks[0]], expected)

        rows = ["Am consumat heroină", "Op, eroina mea"]
        result = review_result(rows, "", "Проверка")
        original, clean = result["documents"]
        self.assertIn(("eroina", "yellow"), original["lines"][1])
        self.assertEqual("".join(text for text, _ in clean["lines"][1]), rows[1])
        self.assertIn("соседней строкой", result["suggestions"][0]["reason"])

    def test_review_keeps_section_headers_casing_and_punctuation(self):
        rows = ["[Куплет: Мария]", "я не меняю слова.", "я не употребляю кокаин!", "это мой дом..."]
        original, clean = review_result(rows, "", "Проверка")["documents"]
        self.assertEqual(["".join(text for text, _ in line) for line in original["lines"]], rows)
        self.assertIn(("кокаин", "red"), original["lines"][2])
        self.assertEqual(["".join(text for text, _ in line) for line in clean["lines"]],
                         [rows[0], rows[1], "я не употребляю!", rows[3]])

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

    def test_smoke_slang_directly_linked_to_an_object_is_removed_from_clean(self):
        rows = [
            "Курю дерьмо",
            "Дерьмо я снова курю",
            "Всю ночь курю дерьмо, потом иду домой",
            "Я не курю дерьмо",
            "Курю дерьмо — дешёвые сигареты",
            "Название трека «Курю дерьмо»",
            "Курю, дерьмо случается",
            "Дерьмо случается",
            "Я курю говно",
            "Из-за тебя гавно курю",
            "Курю траву",
            "Траву курю",
        ]
        result = review_result(rows, "", "Проверка")
        original, clean = result["documents"]
        self.assertEqual(result["suggestions"], [])
        self.assertEqual(
            [[text for text, color in line if color == "red"] for line in original["lines"]],
            [["дерьмо"], ["Дерьмо"], ["дерьмо"], [], [], [], [], [], ["говно"], ["гавно"], ["траву"], ["Траву"]],
        )
        self.assertEqual(["".join(text for text, _ in line) for line in clean["lines"]],
                         ["Курю", "я снова курю", "Всю ночь курю, потом иду домой", *rows[3:8],
                          "Я курю", "Из-за тебя курю", "Курю", "курю"])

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
                [("Купил", "red"), ("кокаин", "red")], [("траву", "red")],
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
