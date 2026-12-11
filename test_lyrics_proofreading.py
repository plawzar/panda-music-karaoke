from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

from fastapi import HTTPException

from lyrics_tools import proofread_distribution


class DistributionProofreadingTests(IsolatedAsyncioTestCase):
    async def test_model_can_correct_punctuation_but_cannot_rewrite_lyrics(self):
        rows = [
            "Я реально не видал других, на тебя похожих",
            "Я видел тебя вчера",
            "Мне нужен кот",
            "Она идеальна ей не нужен make up",
            "Она идеальна ей не нужен make up",
            "У меня 1,5 часа",
            "Превет мама",
            "В этом клубе ты одна из сотни - выделяешься",
            "она идеальна ей не нужен make up?",
            "Она уверена ей не нужен make up",
        ]
        replies = [
            "Я никогда не видал таких как ты реально",
            "Я вчера видел тебя",
            "Мне нужен кит",
            "Она идеальна, ей не нужен make up",
            "Она идеальн&#x430;, ей не нужен make up",
            "У меня 1 5 часа",
            "Привет, мама",
            "В этом клубе ты одна из сотни — выделяешься",
            "она идеальна, ей не нужен make up.",
            "Она уверен&#x430;, ей не нужен make up",
        ]
        corrections = [
            {"line": line, "text": text, "reason": "Недостоверное объяснение модели"}
            for line, text in enumerate(replies, 1)
        ]
        with patch("lyrics_tools.complete", return_value={"corrections": corrections}) as complete:
            result = await proofread_distribution(rows)

        payload = complete.await_args.args[2]
        self.assertIn([4, rows[2], rows[4]], payload["neighbors"])
        self.assertIn([10, rows[8], ""], payload["neighbors"])

        self.assertEqual(
            [(item["line"], item["text"], item["reason"]) for item in result["suggestions"]],
            [
                (4, "Она идеальна, ей не нужен make up", "Пунктуация"),
                (5, "Она идеальна, ей не нужен make up", "Пунктуация"),
                (7, "Привет, мама", "Орфография. Пунктуация"),
                (8, "В этом клубе ты одна из сотни — выделяешься", "Оформление тире и пробелов"),
                (9, "она идеальна, ей не нужен make up?", "Пунктуация"),
            ],
        )

    async def test_russian_punctuation_and_hyphenation_work_without_the_model(self):
        rows = [
            "Можешь позвонить, я возьму если я живой",
            "Конечно, он по лучше чем я, но кто его блять, найдёт",
            "Я ушёл только если ты уйдёшь",
            "Я вижу что — то странное",
            "Кому нибудь достанется свет",
            "Иду куда то далеко",
            "Что то слово значит?",
            "Я знаю, что то самое слово",
            "И если ты уйдёшь",
            "Кто видел блядь на улице?",
            "Он ушёл, если смог",
            "Он вышел по лучше освещённой улице",
            "Он блядь не понял",
            "Блядь ты зачем пришёл",
            "Он сказал блядь",
            "Мне блядь холодно",
            "Если ты предашь меня вспорю тебе живот",
            "Если ты знаешь где я живу",
            "Если ты знаешь, я больше не жду",
        ]
        with patch("lyrics_tools.complete", side_effect=HTTPException(503)):
            result = await proofread_distribution(rows)

        self.assertFalse(result["model_checked"])
        self.assertEqual(
            [(item["line"], item["text"]) for item in result["suggestions"]],
            [
                (1, "Можешь позвонить, я возьму, если я живой"),
                (2, "Конечно, он получше, чем я, но кто его, блять, найдёт"),
                (3, "Я ушёл, только если ты уйдёшь"),
                (4, "Я вижу что-то странное"),
                (5, "Кому-нибудь достанется свет"),
                (6, "Иду куда-то далеко"),
                (13, "Он, блядь, не понял"),
                (14, "Блядь, ты зачем пришёл"),
                (16, "Мне, блядь, холодно"),
                (17, "Если ты предашь меня, вспорю тебе живот"),
            ],
        )

    async def test_model_spelling_guard_retains_lyrics_and_names(self):
        rows = [
            "Я неправельно понял",
            "Я вижу караван",
            "Я встретил Олесю",
            "Всё было по-другому",
        ]
        corrections = [
            {"line": 1, "text": "Я неправильно понял."},
            {"line": 2, "text": "Я вижу караван?"},
            {"line": 3, "text": "Я встретил Алесю"},
            {"line": 4, "text": "Всё было иначе"},
        ]
        with patch("lyrics_tools.complete", return_value={"corrections": corrections}) as complete:
            result = await proofread_distribution(rows)

        self.assertEqual(complete.await_args.args[2]["spelling_candidates"], [[1, ["неправельно"]]])
        self.assertEqual(result["suggestions"], [
            {"line": 1, "before": rows[0], "text": "Я неправильно понял", "reason": "Орфография"},
        ])
