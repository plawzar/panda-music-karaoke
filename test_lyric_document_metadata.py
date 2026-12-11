import base64
from io import BytesIO
import unittest
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from fastapi import FastAPI
from fastapi.testclient import TestClient

from lyrics_parser import UniversalLyricsParser
from lyrics_tools import DOCX_DC, W, lyric_docx, router


class LyricDocumentMetadataTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(router)
        self.client = TestClient(app)
        self.identity = {
            "trackId": "project-42",
            "stage": "explicit-original",
            "title": "Свет & звук",
            "artist": "PANDA MUSIC",
            "number": "02",
            "sourceRevision": "b" * 64,
        }

    def export(self, **content):
        identity = content.pop("metadata", self.identity)
        response = self.client.post("/api/lyrics-tools/export-document", json={
            "metadata": identity, **content,
        })
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def upload(self, endpoint, data, filename="lyrics.docx"):
        response = self.client.post("/api/lyrics-tools/" + endpoint, files={"file": (filename, data)})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_round_trip_metadata_and_word_body(self):
        rows = [[["Красный", "red"], [" текст", False]], [], [["Строка", None]]]
        exported = self.export(rows=rows)
        computed = self.client.post("/api/lyrics-tools/document-revision", json={
            "metadata": self.identity, "rows": rows,
        })
        self.assertEqual(computed.status_code, 200, computed.text)
        self.assertEqual(computed.json(), {"metadata": exported["metadata"]})
        docx = base64.b64decode(exported["data"])
        self.assertEqual(UniversalLyricsParser.read_docx_text(docx), "Красный текст\n\nСтрока")
        self.assertEqual(self.upload("document-metadata", docx), {"metadata": exported["metadata"]})
        self.assertEqual(self.upload("source-text", docx), {
            "text": "Красный текст\n\nСтрока", "metadata": exported["metadata"],
        })
        self.assertEqual({key: exported["metadata"][key] for key in self.identity}, self.identity)
        self.assertRegex(exported["metadata"]["revision"], r"^[0-9a-f]{64}$")
        with ZipFile(BytesIO(docx)) as package:
            core = ET.fromstring(package.read("docProps/core.xml"))
            self.assertEqual(core.findtext(DOCX_DC + "title"), self.identity["title"])
            self.assertEqual(core.findtext(DOCX_DC + "creator"), self.identity["artist"])
            document = ET.fromstring(package.read("word/document.xml"))
            self.assertEqual(document.find(".//" + W + "shd").get(W + "fill"), "FF0000")
            self.assertIn(b"docProps/custom.xml", package.read("_rels/.rels"))

    def test_revision_tracks_visible_word_changes_and_source_changes(self):
        def revision(rows=None, **changes):
            exported = self.export(
                rows=rows if rows is not None else [[["Свет", None], ["!", None]]],
                metadata={**self.identity, **changes},
            )
            return exported["metadata"]["revision"]

        original = revision()
        self.assertEqual(original, revision([[["Свет!", False]]]))
        self.assertNotEqual(original, revision([[["Звук!", None]]]))
        self.assertNotEqual(original, revision([[["Свет!", "red"]]]))
        self.assertNotEqual(original, revision(title="Новый свет"))
        self.assertNotEqual(original, revision(sourceRevision="c" * 64))
        self.assertNotEqual(original, revision(stage="explicit-clean"))

    def test_clean_export_removes_markup_but_preserves_text_and_empty_rows(self):
        exported = self.export(
            rows=[[], [["Строка", "yellow"]]],
            metadata={**self.identity, "stage": "explicit-clean"},
        )
        docx = base64.b64decode(exported["data"])
        self.assertEqual(UniversalLyricsParser.read_docx_text(docx), "\nСтрока")
        with ZipFile(BytesIO(docx)) as package:
            self.assertNotIn(b"<w:shd", package.read("word/document.xml"))

    def test_legacy_sources_still_open_without_export_metadata(self):
        legacy = base64.b64decode(lyric_docx([[("Строка", False)]]))
        self.assertEqual(self.upload("document-metadata", legacy), {"metadata": None})
        self.assertEqual(self.upload("source-text", legacy), {"text": "Строка", "metadata": None})
        self.assertEqual(self.upload("source-text", b"words", "lyrics.txt"), {"text": "words", "metadata": None})


if __name__ == "__main__":
    unittest.main()
