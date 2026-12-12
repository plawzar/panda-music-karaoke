"""Build the standalone desktop launchers from a legacy-compatible update ZIP."""

import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parent
NAME = "PANDA MUSIC Karaoke Studio"
PREFIX = "PANDA-MUSIC-Karaoke-Studio"


def compile_launcher(source, output, platform, architecture, flags="-s -w"):
    env = {**os.environ, "GOOS": platform, "GOARCH": architecture, "CGO_ENABLED": "0"}
    subprocess.run(
        ["go", "build", "-trimpath", "-ldflags", flags, "-o", str(output),
         "main.go", f"platform_{platform}.go"],
        cwd=source, env=env, check=True,
    )


def build_launchers(core, destination):
    with ZipFile(core) as package:
        version = package.read(f"{NAME}/VERSION").decode("ascii").strip()
    destination.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as temporary:
        temp = Path(temporary)
        source = temp / "launcher"
        shutil.copytree(ROOT / "launcher", source, ignore=shutil.ignore_patterns("studio.zip"))
        shutil.copyfile(core, source / "studio.zip")

        windows = destination / f"{PREFIX}-Windows-{version}.exe"
        compile_launcher(source, windows, "windows", "amd64", "-s -w -H windowsgui")

        bundle = temp / f"{NAME}.app"
        contents = bundle / "Contents"
        binary = contents / "MacOS" / "PandaKaraoke"
        binary.parent.mkdir(parents=True)
        for architecture in ("amd64", "arm64"):
            compile_launcher(source, temp / architecture, "darwin", architecture)
        subprocess.run(["lipo", "-create", str(temp / "amd64"), str(temp / "arm64"),
                        "-output", str(binary)], check=True)
        binary.chmod(0o755)
        with (contents / "Info.plist").open("wb") as stream:
            plistlib.dump({
                "CFBundleIdentifier": "com.panda-mus.karaoke-studio",
                "CFBundleName": NAME,
                "CFBundleExecutable": binary.name,
                "CFBundlePackageType": "APPL",
                "CFBundleShortVersionString": version.lstrip("v").split("-", 1)[0],
                "CFBundleVersion": version.lstrip("v").split("beta.", 1)[-1],
                "LSMinimumSystemVersion": "13.3",
                "LSUIElement": True,
            }, stream)
        subprocess.run(["codesign", "--force", "--sign", "-", str(bundle)], check=True)
        subprocess.run(["ditto", "-c", "-k", "--keepParent", str(bundle),
                        str(destination / f"{PREFIX}-macOS-{version}.zip")], check=True)


if __name__ == "__main__":
    build_launchers(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve())
