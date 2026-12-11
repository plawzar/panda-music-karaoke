import unittest

from drug_review_language import language_marks


class DrugReviewLanguageTests(unittest.TestCase):
    def test_exact_names_in_mixed_language_text_keep_original_offsets(self):
        line = "Слышал cocai\u0301na, cocaïne, Kokain, oxicodona y Haschisch"
        marks = [(line[start:end], color) for start, end, color, _ in language_marks([line], 0)]
        self.assertEqual(
            marks,
            [(term, "red") for term in ("cocai\u0301na", "cocaïne", "Kokain", "oxicodona", "Haschisch")],
        )

    def test_linked_context_marks_the_term_and_keeps_the_verb(self):
        for line, term in (
            ("Me fumé un porro", "porro"),
            ("Esnifé una raya de farlopa", "farlopa"),
            ("Pastilla de éxtasis", "éxtasis"),
            ("Consumí cocaína, puis j’ai sniffé de l’héroïne", "héroïne"),
            ("Je fume de l’herbe", "herbe"),
            ("Je fume du shit", "shit"),
            ("Ich rauche Gras", "Gras"),
            ("Ich schnupfe Koks", "Koks"),
        ):
            with self.subTest(line=line):
                matches = [(line[start:end], color) for start, end, color, _ in language_marks([line], 0)]
                self.assertIn((term, "red"), matches)
                self.assertTrue(all(word in (term, "cocaína") for word, _ in matches))

    def test_literary_and_everyday_contexts_cancel_overlapping_dictionary_matches(self):
        for line, term in (
            ("La heroína de la novela caminó", "heroína"),
            ("Porro con patatas", "Porro"),
            ("Estaba en éxtasis religioso", "éxtasis"),
            ("L’héroïne du roman", "héroïne"),
            ("Je tonds la pelouse et coupe l’herbe", "herbe"),
            ("Ich mähe das Gras", "Gras"),
            ("Foie gras et fentanyl", "gras"),
            ("Koks für den Hochofen", "Koks"),
            ("Mon profil @farlopa", "farlopa"),
        ):
            with self.subTest(line=line):
                matches = [(line[start:end], color) for start, end, color, _ in language_marks([line], 0)]
                self.assertEqual(matches, [(term, "skip")])

    def test_neighbor_context_is_advisory_and_blank_lines_or_section_titles_break_it(self):
        rows = ["Sobredosis", "Heroína"]
        self.assertEqual(
            [(rows[1][start:end], color) for start, end, color, _ in language_marks(rows, 1)],
            [("Heroína", "yellow")],
        )
        for boundary in ("", "[Estribillo]"):
            self.assertEqual(list(language_marks([rows[0], boundary, rows[1]], 2)), [])

    def test_unrelated_terms_joined_by_a_conjunction_do_not_trigger_red(self):
        self.assertEqual(list(language_marks(["Fumé un cigarrillo y corté el porro"], 0)), [])
        self.assertEqual(list(language_marks(["The room is a mess, this shit again"], 0)), [])
        self.assertEqual(list(language_marks(["Fentanyl is shit"], 0)), [])
        self.assertEqual(list(language_marks(["Fentanyl", "This shit again"], 1)), [])


if __name__ == "__main__":
    unittest.main()
