"""Build the release ZIP from a Git revision, including legacy-compatible fixtures."""

from base64 import b64encode
from io import BytesIO
from pathlib import Path
import subprocess
import sys
from zipfile import ZIP_DEFLATED, ZipFile

from update_release import ARCHIVE_PREFIX, SYNC_REFERENCE_FILES, SYNC_REFERENCE_PACK


def build_release(commit, output):
    source = subprocess.check_output(
        ["git", "archive", "--format=zip", f"--prefix={ARCHIVE_PREFIX}", commit]
    )
    fixtures = BytesIO()
    reference_paths = {ARCHIVE_PREFIX + path.as_posix(): path for path in SYNC_REFERENCE_FILES}
    with ZipFile(BytesIO(source)) as original:
        with ZipFile(fixtures, "w", ZIP_DEFLATED) as pack:
            for path, relative in sorted(reference_paths.items()):
                pack.writestr(relative.as_posix(), original.read(path))
        with ZipFile(output, "w", ZIP_DEFLATED) as release:
            for entry in original.infolist():
                if (entry.filename not in reference_paths
                        and not entry.filename.startswith((ARCHIVE_PREFIX + "launcher/", ARCHIVE_PREFIX + ".github/"))
                        and entry.filename != ARCHIVE_PREFIX + "build_launchers.py"):
                    release.writestr(entry, original.read(entry))
            release.writestr(ARCHIVE_PREFIX + SYNC_REFERENCE_PACK.as_posix(),
                             b64encode(fixtures.getvalue()) + b"\n")


if __name__ == "__main__":
    build_release(sys.argv[1], Path(sys.argv[2]))
