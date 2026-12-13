"""Package source and web setup without user data or compiled files."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
files = [root / f for f in ("app.py", "Install.cmd", ".gitignore", "requirements.txt", "README.md")]
for folder in ("backend", "frontend", "packaging", "tests", "windows"):
    files.extend(p for p in (root / folder).rglob("*") if p.is_file() and
                 p.suffix in {".py", ".html", ".css", ".js", ".svg", ".ico", ".cs", ".ps1", ".nsi"})
archive = root / "Reelroom.new.zip"
with ZipFile(archive, "w", ZIP_DEFLATED) as package:
    for path in sorted(files):
        package.write(path, path.relative_to(root))
with ZipFile(archive) as package:
    assert package.testzip() is None
    for path in files:
        assert package.read(path.relative_to(root).as_posix()) == path.read_bytes()
archive.replace(root / "Reelroom.zip")
print("Verified source archive:", len(files), "files")
