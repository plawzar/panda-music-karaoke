from hashlib import sha256
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlsplit

import update_release as updater


class PublicReleaseTests(TestCase):
    def test_finds_latest_archive_after_a_rate_limit(self):
        tag = "v0.1.0-beta.9"
        filename, url = updater.release_archive(tag)
        digest = "a" * 64
        releases = (
            '<section data-release-anchor="release-v0.1.0-beta.8"></section>'
            '<section data-release-anchor="release-v0.1.0-beta.9"></section>'
        )
        assets = (
            f'<li><a href="{urlsplit(url).path}">ZIP</a>'
            f'<clipboard-copy aria-label="Copy to clipboard digest for {filename}" '
            f'value="sha256:{digest}"></clipboard-copy></li>'
        )
        for code in (403, 429):
            with self.subTest(code=code), patch.object(
                updater, "get_bytes", side_effect=[
                    HTTPError(updater.RELEASES, code, "rate limit", None, None),
                    releases.encode(), assets.encode(),
                ],
            ) as fetch:
                candidate = updater.check_release("v0.1.0-beta.6")
                self.assertEqual(candidate, (updater.version_key(tag), tag, url, digest, None))
                self.assertEqual(
                    [call.args[0] for call in fetch.call_args_list],
                    [updater.RELEASES, updater.PUBLIC_RELEASES, f"{updater.PUBLIC_RELEASES}/expanded_assets/{tag}"],
                )

    def test_never_uses_a_digest_from_a_different_asset_row(self):
        tag = "v0.1.0-beta.9"
        filename, url = updater.release_archive(tag)
        assets = (
            f'<li><a href="{urlsplit(url).path}">ZIP</a></li>'
            f'<li><clipboard-copy aria-label="Copy to clipboard digest for {filename}" '
            f'value="sha256:{"a" * 64}"></clipboard-copy></li>'
        )
        self.assertIsNone(updater.public_archive_digest(tag, assets))


class LauncherUpdateTests(TestCase):
    def test_noninteractive_launcher_updates_only_with_auto_update_enabled(self):
        tag = "v0.1.0-beta.12"
        payload = b"release archive"
        _, url = updater.release_archive(tag)
        candidate = updater.version_key(tag), tag, url, sha256(payload).hexdigest(), len(payload)

        for flag, expected in (("0", 0), ("1", updater.RESTART)):
            with self.subTest(flag=flag), TemporaryDirectory() as directory:
                root = Path(directory)
                (root / "VERSION").write_text("v0.1.0-beta.11")
                with (
                    patch.dict(os.environ, {"PANDA_STUDIO_AUTO_UPDATE": flag}),
                    patch.object(updater.sys.stdin, "isatty", return_value=False),
                    patch.object(updater, "studio_running", return_value=False),
                    patch.object(updater, "check_release", return_value=candidate) as check,
                    patch.object(updater, "get_bytes", return_value=payload) as download,
                    patch.object(updater, "install_update") as install,
                    patch("builtins.input", side_effect=AssertionError("unexpected prompt")),
                ):
                    self.assertEqual(updater.main(root), expected)
                    if flag == "1":
                        check.assert_called_once_with("v0.1.0-beta.11")
                        download.assert_called_once_with(url, len(payload))
                        install.assert_called_once_with(root, root / ".runtime/release-update", payload, tag)
                    else:
                        check.assert_not_called()
                        download.assert_not_called()
                        install.assert_not_called()
