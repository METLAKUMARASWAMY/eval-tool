"""Downloads the fonts for PDF reports and checks their hashes.

All are open fonts (SIL Open Font License) from one fixed version of github.com/google/fonts.
Each font file holds all weights. This makes small files with one weight, because reading the
large ones for every report takes too much memory.

Usage: get_fonts.py FOLDER
"""

import hashlib
import io
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

SOURCE = (
    "https://raw.githubusercontent.com/google/fonts/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/"
)
# Chinese, Korean and emoji have one weight only, because each weight is 1 to 10 MB.
ONE_WEIGHT = {"sc", "kr", "emoji"}
FONTS = {
    "inter": (
        "inter/Inter[opsz,wght].ttf",
        "29160a80ff49ddcab2c97711247e08b1fab27a484a329ce8b813d820dc559031",
    ),
    "devanagari": (
        "notosansdevanagari/NotoSansDevanagari[wdth,wght].ttf",
        "14ec4af41f27482216d1c2229f417ff9b1425e1babb014e57d1d40d03229853e",
    ),
    "bengali": (
        "notosansbengali/NotoSansBengali[wdth,wght].ttf",
        "dcd42978094e584a849c84a51450eeac40c8826057d566ea6d4b9627a403a05a",
    ),
    "tamil": (
        "notosanstamil/NotoSansTamil[wdth,wght].ttf",
        "aa3a9b321f4b0bb2c40203ffbde9af89713227866e0e13f76e5b9eeea727cf88",
    ),
    "telugu": (
        "notosanstelugu/NotoSansTelugu[wdth,wght].ttf",
        "e618af7bf999df192ed4f388eba2e563f2b5015034e9cbb317b5bd793bd7334d",
    ),
    "kannada": (
        "notosanskannada/NotoSansKannada[wdth,wght].ttf",
        "cca4f3b3a8cb12fb261f1b43baf5d2f7f59d90fe123d41f0065ed3a183997ec9",
    ),
    "malayalam": (
        "notosansmalayalam/NotoSansMalayalam[wdth,wght].ttf",
        "312e0e7c3cc15fa09eb42a8f749eeb246b593ed420e3c81aafe8d910c3a6fb56",
    ),
    "gujarati": (
        "notosansgujarati/NotoSansGujarati[wdth,wght].ttf",
        "9901d8552f1dd5d2c50dbd4caa6f6e174e74e8264f06594ab259ae6e7b1ac428",
    ),
    "gurmukhi": (
        "notosansgurmukhi/NotoSansGurmukhi[wdth,wght].ttf",
        "1e6f728fa620e566f842d81e220265813faa12771214765d289c98e035adc5f2",
    ),
    "oriya": (
        "notosansoriya/NotoSansOriya[wdth,wght].ttf",
        "910342275d619081b896b4ed25fd9ad6ff320c25591b810de1fcc4beb153ba82",
    ),
    "arabic": (
        "notosansarabic/NotoSansArabic[wdth,wght].ttf",
        "63111b5b2e074dd48cc67692e0a2726d86ee94c1c37fe8598257b7b4e87e869e",
    ),
    "hebrew": (
        "notosanshebrew/NotoSansHebrew[wdth,wght].ttf",
        "7ef36a2c3593758cdb622e1bdef4f84523e92fbc3ccc667438dd80ff54c2de88",
    ),
    "thai": (
        "notosansthai/NotoSansThai[wdth,wght].ttf",
        "5a1c559bb539583c8a1fd99d1c5b9491e5e14478c9cd2bd0970d5c3096cc9ef8",
    ),
    "sc": (
        "notosanssc/NotoSansSC[wght].ttf",
        "a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da",
    ),
    "kr": (
        "notosanskr/NotoSansKR[wght].ttf",
        "194018e6b2b293a7964f037b25c0249ce1418bc9ab3c971060a03aa57861e252",
    ),
    "emoji": (
        "notoemoji/NotoEmoji[wght].ttf",
        "de6c18832938afc99caf132b39d6a30a19bac7f2e812e28db2535b4608d27551",
    ),
}


def download(path: str) -> bytes:
    """Tries again when a connection fails, goes silent or gets very slow."""
    for attempt in range(1, 6):
        try:
            end = time.monotonic() + 90
            data = bytearray()
            with urllib.request.urlopen(SOURCE + urllib.parse.quote(path), timeout=15) as reply:
                while part := reply.read1(1 << 16):
                    data += part
                    if time.monotonic() > end:
                        raise TimeoutError("too slow")
            return bytes(data)
        except OSError as error:
            print(f"{path}: try {attempt} failed ({error})", flush=True)
            time.sleep(attempt * 2)
    sys.exit(f"{path} could not be downloaded. Check the internet connection and try again.")


def main(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    for name, (path, expected) in FONTS.items():
        weights = (400,) if name in ONE_WEIGHT else (400, 600)
        files = {weight: folder / f"{name}-{weight}.ttf" for weight in weights}
        if all(file.exists() for file in files.values()):
            continue
        print(f"Font {name}", flush=True)
        data = download(path)
        if hashlib.sha256(data).hexdigest() != expected:
            sys.exit(f"{path} does not match its known hash")
        for weight, file in files.items():
            font = TTFont(io.BytesIO(data), recalcTimestamp=False)
            place = {axis.axisTag: axis.defaultValue for axis in font["fvar"].axes}
            place["wght"] = weight
            if "opsz" in place:
                place["opsz"] = 14
            instantiateVariableFont(font, place, inplace=True)
            part = file.with_suffix(".part")
            font.save(part)
            part.chmod(0o444)
            part.rename(file)
    print("Fonts are ready.")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
