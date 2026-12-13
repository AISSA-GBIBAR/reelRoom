"""Build the Windows x64 desktop host, self-contained service and installer."""
from pathlib import Path
import hashlib
import os
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[2]
tools = root / "build/tools"
desktop = root / "build/desktop"
desktop.mkdir(parents=True, exist_ok=True)
(root / "dist").mkdir(exist_ok=True)


def run(*args):
    subprocess.run(args, cwd=root, check=True)


def extract(name, url, digest):
    directory = tools / name.split(".")[0]
    directory.mkdir(parents=True, exist_ok=True)
    archive = tools / name
    if not archive.exists():
        run("curl.exe", "-fsSL", "--retry", "2", url, "-o", archive)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
        raise ValueError("Checksum mismatch for " + name)
    run("tar.exe", "-xf", archive, "-C", directory)
    return directory


webview = extract("webview.zip",
    "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4370.26/microsoft.web.webview2.1.0.4370.26.nupkg",
    "1c0dacac84b70109b3fd42f90c53a0ba942abc3a87590d7a4e0ccd86e4a06cf4")
nsis = extract("nsis.7z",
    "https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis-3.0.4.1/nsis-3.0.4.1.7z",
    "9877df902530f96357d13a7a31ae2b9df67f48b11ffc9a1700a7c961574ec5fa")
refs = []
for dll in ["Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll"]:
    shutil.copy2(webview / "lib/net462" / dll, desktop)
    refs.append("/reference:" + str(desktop / dll))
shutil.copy2(webview / "runtimes/win-x64/native/WebView2Loader.dll", desktop)
run(Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe",
    "/nologo", "/target:winexe", "/platform:x64", "/optimize+",
    r"/out:build\desktop\Reelroom.exe", r"/win32icon:frontend\assets\Reelroom.ico",
    *refs, root / "windows/Reelroom.cs")
run(sys.executable, "-m", "PyInstaller", "--noconfirm", "--onefile", "--console",
    "--name", "ReelroomService", "--distpath", desktop, "--specpath", root / "build",
    "--workpath", root / "build/work", "--collect-all", "imageio_ffmpeg",
    "--add-data", str(root / "frontend") + ";frontend", "--icon", root / "frontend/assets/Reelroom.ico",
    "--log-level", "WARN", "app.py")
run(nsis / "Bin/makensis.exe", "/V2", root / "packaging/windows/installer.nsi")
