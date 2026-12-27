#!/usr/bin/env python3
"""Makes the sample ZIP files in samples/. The same input always gives the same files.

team-river.zip                  a normal project
team-maple.zip                  another normal project
team-cedar-renamed-copy.zip     team-river with new file, function and variable names
team-birch-exact-duplicate.zip  the same file as team-river.zip
unsafe-path.zip                 harmless text file whose path tries to leave its folder
"""

import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "samples"

# What a team might do to hide a copy. Library names stay, because the code must still run.
RENAMED = {
    "PickupStore": "DonationDatabase", "pickups": "donations", "pickup_id": "donation_key",
    "pickup": "donation", "best_shelter": "choose_centre", "score_shelter": "rate_centre",
    "split_large_pickup": "divide_donation", "shelters": "centres", "shelter_id": "centre_key",
    "shelter": "centre", "store": "database", "create_pickup": "new_donation",
    "claim_pickup": "take_donation", "list_pickups": "show_donations", "shop_name": "giver",
    "portions": "servings", "volunteer": "driver", "body": "payload", "waiting": "free_items",
    "row": "record", "free_space": "room_left", "need": "demand", "distance_penalty": "travel_cost",
    "ranked": "options", "score": "rating", "plan": "schedule", "remaining": "rest",
    "amount": "part", "connection": "link", "cursor": "result", "file_name": "location",
    "connect": "open_link", "find": "lookup", "claim": "assign", "matching": "chooser",
    "expires_at": "best_before", "shop": "giver_name",
}  # fmt: skip


def read(folder: str) -> dict[str, str]:
    base = ROOT / "src" / folder
    return {p.relative_to(base).as_posix(): p.read_text() for p in sorted(base.rglob("*")) if p.is_file()}


def rename(files: dict[str, str]) -> dict[str, str]:
    words = re.compile(r"\b(" + "|".join(sorted(map(re.escape, RENAMED), key=len, reverse=True)) + r")\b")

    def swap(text: str) -> str:
        return words.sub(lambda m: RENAMED[m[1]], text)

    result = {}
    for path, text in files.items():
        new_path = "/".join(swap(part.replace("test_", "test_ ")).replace("test_ ", "test_") for part in path.split("/"))
        result[new_path] = swap(text)
    result["README.md"] = "# Meal Bridge\n\nConnects restaurants that have extra meals with community centres.\n"
    return result


def write(name: str, files: dict[str, str]) -> None:
    with zipfile.ZipFile(ROOT / name, "w", zipfile.ZIP_DEFLATED) as archive:
        for path, text in files.items():
            info = zipfile.ZipInfo(path, (2026, 1, 1, 0, 0, 0))
            info.compress_type, info.external_attr = zipfile.ZIP_DEFLATED, 0o644 << 16
            archive.writestr(info, text)
    print("made", name)


def main() -> int:
    river, maple = read("river"), read("maple")
    write("team-river.zip", river)
    write("team-maple.zip", maple)
    write("team-cedar-renamed-copy.zip", rename(river))
    (ROOT / "team-birch-exact-duplicate.zip").write_bytes((ROOT / "team-river.zip").read_bytes())
    print("made team-birch-exact-duplicate.zip")
    write("unsafe-path.zip", {"app/main.py": "print('hello')\n", "../outside.txt": "This file is harmless.\n"})
    return 0


if __name__ == "__main__":
    sys.exit(main())
