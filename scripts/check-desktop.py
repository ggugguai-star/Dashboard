"""Run the project's static gates on the active desktop sources, excluding generated dependencies and archives."""
import os
from pathlib import Path
from shutil import copytree, copyfile, ignore_patterns
from tempfile import TemporaryDirectory

root = Path(__file__).resolve().parents[1]
with TemporaryDirectory(prefix="dashboard-static-") as scratch:
    work = Path(scratch)
    copytree(root / "src", work / "src", ignore=ignore_patterns("vendor", "*.woff2"))
    copytree(root / "src-tauri/src", work / "src-tauri/src")
    for name in ["tauri.conf.json", "Cargo.toml"]:
        copyfile(root / "src-tauri" / name, work / "src-tauri" / name)
    os.chdir(work)
    try:
        import static_check as checks

        checks.check_tauri_wiring(checks.find_files({".rs"}))
        checks.check_placeholders()
        checks.check_file_split()
        if any(result[1] == "FAIL" for result in checks.results):
            raise SystemExit(1)
    finally:
        os.chdir(root)
