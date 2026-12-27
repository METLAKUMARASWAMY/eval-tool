"""Decides what kind of file each path is. Rules only, always the same answer."""

from enum import StrEnum
from posixpath import splitext


class Kind(StrEnum):
    SOURCE = "source"
    TEST = "test"
    CONFIG = "config"
    DOCS = "docs"
    MANIFEST = "manifest"
    DATA = "data"
    REMOVED = "removed"


JUNK_DIRS = {
    "node_modules",
    "bower_components",
    "venv",
    ".venv",
    "env",
    "site-packages",
    "vendor",
    "dist",
    "build",
    "out",
    "target",
    ".next",
    ".nuxt",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    ".git",
    ".svn",
    ".hg",
    ".idea",
    ".vscode",
    "coverage",
    ".gradle",
    ".cache",
    ".terraform",
    "__macosx",
}
TEST_DIRS = {"test", "tests", "__tests__", "spec", "specs", "e2e"}
DOCS_DIRS = {"docs", "doc", "documentation"}
DATA_DIRS = {"data", "datasets", "fixtures", "seeds"}
MANIFESTS = {
    "package.json",
    "requirements.txt",
    "pyproject.toml",
    "setup.py",
    "setup.cfg",
    "pipfile",
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
    "cargo.toml",
    "go.mod",
    "gemfile",
    "composer.json",
    "pubspec.yaml",
}
LOCK_FILES = {
    "package-lock.json",
    "npm-shrinkwrap.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lock",
    "poetry.lock",
    "pipfile.lock",
    "cargo.lock",
    "gemfile.lock",
    "composer.lock",
    "uv.lock",
    "go.sum",
}
ENV_TEMPLATES = {".env.example", ".env.sample", ".env.template"}
SECRET_NAMES = {
    "id_rsa",
    "id_dsa",
    "id_ecdsa",
    "id_ed25519",
    "credentials.json",
    ".npmrc",
    ".netrc",
}
SECRET_EXT = {".pem", ".key", ".p12", ".pfx", ".jks", ".keystore"}
CONFIG_NAMES = {
    ".dockerignore",
    ".gitignore",
    "makefile",
    "procfile",
    "jsconfig.json",
    "config.json",
}
CONFIG_PREFIXES = (
    "dockerfile", "docker-compose", ".eslintrc", ".prettierrc", "vite.config.", "tailwind.config.",
    "tsconfig", "eslint.config.", "next.config.",
)  # fmt: skip
SOURCE_EXT = {
    ".py",
    ".ipynb",
    ".js",
    ".jsx",
    ".ts",
    ".tsx",
    ".mjs",
    ".cjs",
    ".java",
    ".kt",
    ".kts",
    ".go",
    ".rs",
    ".c",
    ".cpp",
    ".cc",
    ".h",
    ".hpp",
    ".cs",
    ".rb",
    ".php",
    ".swift",
    ".scala",
    ".sh",
    ".bash",
    ".html",
    ".css",
    ".scss",
    ".sass",
    ".less",
    ".vue",
    ".svelte",
    ".dart",
    ".r",
    ".sol",
    ".lua",
    ".ex",
    ".exs",
    ".graphql",
    ".prisma",
    ".proto",
}
DOCS_EXT = {".md", ".markdown", ".rst", ".txt", ".adoc"}
CONFIG_EXT = {".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf", ".properties"}
DATA_EXT = {".csv", ".tsv", ".json", ".jsonl", ".ndjson", ".sql", ".xml"}
ARCHIVE_EXT = {".zip", ".tar", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar", ".jar", ".war", ".whl"}


def _is_test(name: str) -> bool:
    return (
        name.startswith("test_")
        or any(mark in name for mark in ("_test.", ".test.", ".spec."))
        or name.endswith(("test.java", "tests.py"))
    )


def classify(path: str) -> tuple[Kind, str]:
    """Return the kind and, for a removed file, the reason."""
    *folders, name = path.lower().split("/")
    ext = splitext(name)[1]
    if name in ENV_TEMPLATES:
        return Kind.CONFIG, ""
    if name == ".env" or name.startswith(".env.") or name in SECRET_NAMES or ext in SECRET_EXT:
        return Kind.REMOVED, "secret_file"
    if (
        any(folder in JUNK_DIRS for folder in folders)
        or name.startswith("._")
        or name == ".ds_store"
    ):
        return Kind.REMOVED, "dependency_or_generated"
    if name in LOCK_FILES:
        return Kind.REMOVED, "lock_file"
    if ".min." in name or ".bundle." in name or ext == ".map":
        return Kind.REMOVED, "minified"
    if ext in ARCHIVE_EXT:
        return Kind.REMOVED, "nested_archive_not_opened"
    if name in MANIFESTS:
        return Kind.MANIFEST, ""
    if ext in SOURCE_EXT and (any(f in TEST_DIRS for f in folders) or _is_test(name)):
        return Kind.TEST, ""
    if name.startswith(("readme", "license", "changelog")) or ext in DOCS_EXT:
        return (Kind.DOCS, "") if ext in DOCS_EXT | {""} else (Kind.REMOVED, "binary_or_media")
    if name in CONFIG_NAMES or name.startswith(CONFIG_PREFIXES) or ext in CONFIG_EXT:
        return Kind.CONFIG, ""
    if ext in SOURCE_EXT:
        return Kind.SOURCE, ""
    if ext in DATA_EXT:
        return Kind.DATA, ""
    return Kind.REMOVED, "binary_or_unknown_type"
