"""Match the signed Windows NSIS payload to the local Tauri build without installing."""
import lzma
from pathlib import Path
import sys


def check_bundle(installer: bytes, app: bytes) -> None:
    start = installer.index(b"\xef\xbe\xad\xdeNullsoftInst") - 4
    size = int.from_bytes(installer[start + 24:start + 28], "little")
    if start <= 0 or start + size != len(installer):
        raise ValueError("Unexpected NSIS header")
    stream = installer[start + 28:]
    props = stream[0]
    dictionary = int.from_bytes(stream[1:5], "little")
    if not 4096 <= dictionary <= 64 * 1024 * 1024:
        raise ValueError("Expected a solid LZMA installer")
    decoder = lzma.LZMADecompressor(format=lzma.FORMAT_RAW, filters=[{
        "id": lzma.FILTER_LZMA1, "dict_size": dictionary,
        "lc": props % 9, "lp": props // 9 % 5, "pb": props // 45,
    }])
    content = decoder.decompress(stream[5:], max_length=128 * 1024 * 1024)
    # The Tauri bundler temporarily patches this field before packing the executable.
    marker = b"__TAURI_BUNDLE_TYPE_VAR_"
    if not app.startswith(b"MZ") or app.count(marker + b"UNK") != 1:
        raise ValueError("Unexpected Tauri bundle marker")
    expected = app.replace(marker + b"UNK", marker + b"NSS", 1)
    record = len(expected).to_bytes(4, "little") + expected
    if content.count(record) != 1:
        raise ValueError("The installer does not contain the current Tauri executable")


if __name__ == "__main__":
    check_bundle(Path(sys.argv[1]).read_bytes(), Path(sys.argv[2]).read_bytes())
    print("PASS NSIS payload matches the local Tauri build")
