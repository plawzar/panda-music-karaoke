from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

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
