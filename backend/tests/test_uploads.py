import struct
import zipfile
import zlib

import pytest

from app.core.config import get_core_settings, get_settings
from app.models import Role
from tests.conftest import make_zip, project, sample, uploads_folder


def saved_files() -> int:
    folder = uploads_folder()
    return len(list(folder.iterdir())) if folder.exists() else 0


def patched(data: bytes, offset_local: int, offset_central: int, value: bytes) -> bytes:
    """Change one header field in every entry, as a crafted ZIP would."""
    out = bytearray(data)
    for magic, offset in ((b"PK\x03\x04", offset_local), (b"PK\x01\x02", offset_central)):
        at = out.find(magic)
        while at >= 0:
            out[at + offset : at + offset + len(value)] = value
            at = out.find(magic, at + 4)
    return bytes(out)


def many_files(count: int) -> bytes:
    return make_zip({f"f{n}.txt": "" for n in range(count)})


BAD = {
    "zip bomb by ratio": (make_zip({"a.txt": b"0" * 30_000_000}), "zip bomb"),
    "nested path up": (make_zip({"ok.py": "1", "a/../../b.py": "1"}), "outside its own folder"),
    "windows path up": (make_zip({"..\\b.py": "1"}), "outside its own folder"),
    "absolute path": (make_zip({"/etc/passwd": "1"}), "absolute file path"),
    "windows drive": (make_zip({"C:\\x.py": "1"}), "absolute file path"),
    "hidden characters": (make_zip({"a\nb.py": "1"}), "hidden characters"),
    "too many files": (many_files(20_001), "more than 20,000 files"),
    "password": (patched(make_zip({"a.py": "1"}), 6, 8, b"\x01\x00"), "password"),
    "not a zip": (b"<html>hello</html>", "not a ZIP file"),
    "damaged": (make_zip({"a.py": "1" * 500})[:-30], "damaged"),
    "empty": (b"", "not a ZIP file"),
}


@pytest.mark.parametrize("case", BAD)
def test_unsafe_zip_is_rejected_and_nothing_is_kept(ready, case):
    admin, hackathon = ready()
    data, words = BAD[case]
    answer = admin.upload(hackathon, "Team", data)
    assert answer.status_code == 422, answer.text
    assert answer.json()["error"]["code"] == "ZIP_REJECTED"
    assert words in answer.json()["error"]["message"]
    assert saved_files() == 0
    assert admin.get(f"/hackathons/{hackathon}/submissions").json()["total"] == 0
    newest = admin.get("/audit").json()["items"][0]
    assert newest["action"] == "UPLOAD_REJECTED" and words in newest["reason"]


def test_total_size_limit(ready, monkeypatch):
    admin, hackathon = ready()
    monkeypatch.setattr(get_settings(), "max_unpacked_mb", 1)
    monkeypatch.setattr(get_settings(), "max_zip_ratio", 100_000)
    answer = admin.upload(hackathon, "Team", make_zip({"a.txt": b"0" * 1_100_000}))
    assert answer.status_code == 422 and "unpacks to more than 1 MB" in answer.text


def test_a_zip_that_lies_about_its_size_is_stopped(ready, work):
    """The header says 10 bytes, the content is 50 MB. Real bytes are counted."""
    content = b"0" * 50_000_000
    packed = zlib.compressobj(9, zlib.DEFLATED, -15)
    data = packed.compress(content) + packed.flush()
    name, crc = b"main.py", zlib.crc32(content)
    fields = struct.pack("<HHHHHIIIHH", 20, 0, 8, 0, 33, crc, len(data), 10, len(name), 0)
    local = b"PK\x03\x04" + fields + name + data
    central = b"PK\x01\x02" + struct.pack("<H", 20) + fields + struct.pack("<HHHII", 0, 0, 0, 0, 0)
    central += name
    end = b"PK\x05\x06" + struct.pack("<HHHHIIH", 0, 0, 1, 1, len(central), len(local), 0)
    admin, hackathon = ready()
    own = admin.upload(hackathon, "Team", local + central + end)
    assert own.status_code == 201, own.text  # The list looks harmless.
    work()
    found = admin.get(f"/hackathons/{hackathon}/submissions/{own.json()['id']}").json()
    assert found["status"] == "NEEDS_REVIEW" and found["flags"] == ["UNSUPPORTED_SUBMISSION"]
    assert found["problem"]


def test_unsafe_sample_file_writes_nothing_outside(ready):
    admin, hackathon = ready()
    answer = admin.upload(hackathon, "Team", sample("unsafe-path"), name="unsafe-path.zip")
    assert answer.status_code == 422 and "outside its own folder" in answer.text
    data_dir = get_core_settings().data_dir
    assert [p for p in data_dir.rglob("*") if p.is_file()] == []
    assert not (data_dir.parent / "outside.txt").exists()


def test_one_bad_zip_does_not_stop_the_others(ready, work):
    admin, hackathon = ready()
    batch = [
        ("Ant", project("ant")),
        ("Bad path", sample("unsafe-path")),
        ("Bee", project("bee")),
        ("Bomb", BAD["zip bomb by ratio"][0]),
        ("Pictures only", make_zip({"logo.png": b"\x89PNG", "photo.jpg": b"\xff\xd8"})),
        ("Cat", project("cat")),
    ]
    codes = {team: admin.upload(hackathon, team, data).status_code for team, data in batch}
    assert codes == {
        "Ant": 201, "Bad path": 422, "Bee": 201, "Bomb": 422, "Pictures only": 201, "Cat": 201,
    }  # fmt: skip
    work()
    admin.post(f"/hackathons/{hackathon}/close")
    work()
    items = admin.get(f"/hackathons/{hackathon}/submissions").json()["items"]
    assert {i["team_name"]: i["status"] for i in items} == {
        "Ant": "QUEUED",
        "Bee": "QUEUED",
        "Cat": "QUEUED",
        "Pictures only": "NEEDS_REVIEW",
    }


def test_links_in_a_zip_are_never_followed(ready, work):
    import io

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("main.py", "print('hello')")
        link = zipfile.ZipInfo("passwords.txt")
        link.external_attr = 0o120777 << 16
        archive.writestr(link, "/etc/passwd")
    admin, hackathon = ready()
    own = admin.upload(hackathon, "Team", buffer.getvalue()).json()["id"]
    work()
    path = f"/hackathons/{hackathon}/submissions/{own}"
    assert "/etc/passwd" not in admin.get(f"{path}/packed").text
    assert "link_or_special_file" in str(admin.get(path).json()["details"]["removed"])


def test_upload_is_stored_under_a_random_name(ready):
    admin, hackathon = ready()
    answer = admin.upload(hackathon, "Tëam ✓", project("ant"), name="../../evil name.zip")
    assert answer.status_code == 201
    assert answer.json()["team_name"] == "Tëam ✓"
    files = list(uploads_folder().iterdir())
    assert len(files) == 1 and files[0].stem.isalnum() and "evil" not in files[0].name
    assert files[0].stat().st_mode & 0o777 == 0o600


@pytest.mark.parametrize("team", ["", " ", "x" * 121, "a\nb", "a\x00b"])
def test_team_name_is_checked(ready, team):
    admin, hackathon = ready()
    assert admin.upload(hackathon, team, project("ant")).status_code == 422
    assert saved_files() == 0


def test_size_limit_counts_real_bytes(ready, monkeypatch):
    from app.core import middleware

    admin, hackathon = ready()
    monkeypatch.setattr(middleware.get_settings(), "max_zip_mb", 1)
    headers = {"x-team-name": "Team", "x-file-name": "a.zip"}
    path = f"/hackathons/{hackathon}/submissions"
    data = make_zip({"a.py": "1"}) + b"x" * 1_100_000
    with_length = admin.request("POST", path, content=data, headers=headers)
    pieces = (data[i : i + 50_000] for i in range(0, len(data), 50_000))
    without_length = admin.request("POST", path, content=pieces, headers=headers)
    assert with_length.status_code == without_length.status_code == 413
    assert "larger than 1 MB" in without_length.text
    assert saved_files() == 0


def test_uploads_only_while_open(ready, as_role):
    admin, hackathon = ready()
    body = {"name": "Later", "problem_statement": "Not open yet", "confirmed": True}
    draft = admin.post("/hackathons", body).json()["id"]
    assert admin.upload(draft, "Team", project("ant")).json()["error"]["code"] == "NOT_OPEN"
    assert admin.post(f"/hackathons/{hackathon}/close").json()["error"]["code"] == "NO_PROJECTS"
    admin.upload(hackathon, "Team", project("ant"))
    assert admin.post(f"/hackathons/{hackathon}/close").status_code == 200
    assert admin.upload(hackathon, "Late", project("bee")).json()["error"]["code"] == "CLOSED"
    assert admin.post(f"/hackathons/{hackathon}/open").status_code == 409
    assert saved_files() == 1


def test_upload_rate_limit(ready, monkeypatch):
    admin, hackathon = ready()
    monkeypatch.setattr(get_settings(), "rate_limit_upload_per_hour", 2)
    codes = [admin.upload(hackathon, w, project(w)).status_code for w in ("ant", "bee", "cat")]
    assert codes == [201, 201, 429]
    assert admin.get(f"/hackathons/{hackathon}").status_code == 200


def test_hackathon_changes_and_members(ready, as_role):

    admin, hackathon = ready()
    base = f"/hackathons/{hackathon}"
    other = {"name": " open DAY", "problem_statement": "x", "confirmed": True}
    assert admin.post("/hackathons", other).status_code in (409, 422)
    assert admin.post("/hackathons", {**other, "name": "open DAY"}).status_code == 409
    assert admin.patch(base, {"similarity_threshold": 5}).status_code == 422
    assert admin.patch(base, {"similarity_threshold": 60}).json()["similarity_threshold"] == 60
    viewer, viewer_id = as_role(Role.VIEWER)
    assert viewer.get(base).status_code == 404
    assert admin.put(f"{base}/members/{viewer_id}").status_code == 204
    assert viewer.get(base).status_code == 200
    assert "similarity_threshold" not in viewer.get(base).json()
    assert admin.delete(f"{base}/members/{viewer_id}").status_code == 204
    assert viewer.get(base).status_code == 404


def test_the_accounts_list_shows_what_each_person_can_open(ready, as_role):
    admin, first = ready()
    second = admin.post(
        "/hackathons", {"name": "Autumn", "problem_statement": "X", "confirmed": True}
    ).json()["id"]
    reviewer, own = as_role(Role.REVIEWER)

    def seen() -> list[str]:
        rows = {u["id"]: u for u in admin.get("/users?page_size=100").json()["items"]}
        assert all(u["hackathons"] == [] for u in rows.values() if u["role"] == "ADMIN")
        return [h["id"] for h in rows[str(own)]["hackathons"]]

    assert seen() == []
    for hackathon in (first, second):
        assert reviewer.get(f"/hackathons/{hackathon}").status_code == 404
        admin.put(f"/hackathons/{hackathon}/members/{own}")
        assert reviewer.get(f"/hackathons/{hackathon}").status_code == 200
    assert set(seen()) == {first, second}
    admin.delete(f"/hackathons/{first}/members/{own}")
    assert seen() == [second]
    changed = admin.patch(f"/users/{own}", {"name": "New Name"}).json()
    assert [h["name"] for h in changed["hackathons"]] == ["Autumn"]
    # What a person sees about themselves has no such list, and nobody else can read accounts.
    assert reviewer.get("/users").status_code in (401, 403)


def test_accounts_can_be_searched_by_name_and_email(as_role, make_user):
    admin, _ = as_role(Role.ADMIN)
    for number in range(30):
        make_user(Role.VIEWER, f"person{number:02}@example.com")
    assert admin.get("/users").json()["total"] == 31
    found = admin.get("/users?search=PERSON07").json()
    assert [u["email"] for u in found["items"]] == ["person07@example.com"] and found["total"] == 1
    assert admin.get("/users?search=admin%20per").json()["total"] == 1
    assert admin.get("/users?search=%25").json()["total"] == 0
