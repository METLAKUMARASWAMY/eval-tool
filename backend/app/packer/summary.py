"""Describes a project from its files: folder tree, tech stack, entry points and links between files."""

import ast
import json
import re
from collections import Counter
from posixpath import dirname, join, normpath, splitext

ENTRY_NAMES = {
    "main.py",
    "app.py",
    "server.py",
    "wsgi.py",
    "asgi.py",
    "manage.py",
    "index.js",
    "index.ts",
    "index.jsx",
    "index.tsx",
    "server.js",
    "server.ts",
    "main.js",
    "main.ts",
    "main.jsx",
    "main.tsx",
    "app.js",
    "app.jsx",
    "app.tsx",
    "main.java",
    "application.java",
    "main.go",
    "main.rs",
    "program.cs",
    "index.php",
    "index.html",
}
_MANIFEST_STACK = {
    "requirements.txt": "Python", "pyproject.toml": "Python", "setup.py": "Python", "pipfile": "Python",
    "pom.xml": "Java (Maven)", "build.gradle": "Java or Kotlin (Gradle)",
    "build.gradle.kts": "Java or Kotlin (Gradle)", "go.mod": "Go", "cargo.toml": "Rust",
    "gemfile": "Ruby", "composer.json": "PHP", "pubspec.yaml": "Dart",
}  # fmt: skip
_EXT_STACK = {
    ".py": "Python", ".ts": "TypeScript", ".tsx": "TypeScript", ".js": "JavaScript", ".jsx": "JavaScript",
    ".java": "Java", ".kt": "Kotlin", ".go": "Go", ".rs": "Rust", ".cs": "C#", ".rb": "Ruby", ".php": "PHP",
    ".c": "C", ".cpp": "C++", ".swift": "Swift", ".dart": "Dart",
}  # fmt: skip
_FRAMEWORKS = {
    "react": "React", "next": "Next.js", "vue": "Vue", "svelte": "Svelte", "express": "Express",
    "@angular/core": "Angular", "django": "Django", "flask": "Flask", "fastapi": "FastAPI",
}  # fmt: skip
_JS_EXT = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".svelte")
_JS_IMPORT = re.compile(r"(?:\bfrom|\bimport|\brequire\s?\()\s{0,8}['\"]([^'\"\n]{1,300})['\"]")
_JAVA_IMPORT = re.compile(r"^\s*import\s+(?:static\s+)?([\w.]+)\s*;", re.M)
MAX_TREE_LINES = 2_000


def tree(paths: list[str]) -> str:
    root: dict[str, dict] = {}  # type: ignore[type-arg]
    for path in sorted(paths):
        node = root
        for part in path.split("/"):
            node = node.setdefault(part, {})
    lines: list[str] = []
    stack = [(name, root[name], 0) for name in sorted(root, reverse=True)]
    while stack:
        name, children, depth = stack.pop()
        lines.append("  " * min(depth, 40) + name + ("/" if children else ""))
        stack.extend((n, children[n], depth + 1) for n in sorted(children, reverse=True))
    if len(lines) > MAX_TREE_LINES:
        lines[MAX_TREE_LINES:] = [f"... and {len(lines) - MAX_TREE_LINES} more"]
    return "\n".join(lines)


def _json(text: str) -> dict[str, object]:
    try:
        data = json.loads(text)
    except (ValueError, RecursionError):
        return {}
    return data if isinstance(data, dict) else {}


def stack(texts: dict[str, str]) -> tuple[list[str], list[str]]:
    found: list[str] = []
    packages: set[str] = set()
    for path, text in sorted(texts.items()):
        name = path.rsplit("/", 1)[-1].lower()
        if name in _MANIFEST_STACK:
            found.append(_MANIFEST_STACK[name])
        if name == "package.json":
            data = _json(text)
            for key in ("dependencies", "devDependencies"):
                section = data.get(key)
                if isinstance(section, dict):
                    packages.update(str(name)[:80] for name in section)
        elif name == "requirements.txt":
            for line in text.splitlines():
                if match := re.match(r"\s*([A-Za-z0-9][\w.-]{0,79})", line):
                    packages.add(match[1])
    languages = Counter(_EXT_STACK.get(splitext(p.lower())[1], "") for p in texts)
    found += [name for name, _ in sorted(languages.items(), key=lambda i: (-i[1], i[0])) if name]
    found += [label for key, label in _FRAMEWORKS.items() if key in {p.lower() for p in packages}]
    return list(dict.fromkeys(found)), sorted(packages)


def entry_points(texts: dict[str, str]) -> list[str]:
    found = {p for p in texts if p.rsplit("/", 1)[-1].lower() in ENTRY_NAMES}
    for path, text in texts.items():
        if path.endswith("package.json"):
            data = _json(text)
            scripts = data.get("scripts")
            words = [str(data.get("main", ""))]
            for command in scripts.values() if isinstance(scripts, dict) else ():
                words += str(command).split()
            for word in words:
                target = normpath(join(dirname(path), word)) if word else ""
                if target in texts and target.endswith((*_JS_EXT, ".py")):
                    found.add(target)
    return sorted(found)


def _python_targets(path: str, text: str, modules: dict[str, str]) -> set[str]:
    try:
        parsed = ast.parse(text)  # Reads the code. Never runs it.
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        return set()
    package = dirname(path).split("/") if "/" in path else []
    names: list[str] = []
    for node in ast.walk(parsed):
        if isinstance(node, ast.Import):
            names += [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom):
            base = package[: len(package) - node.level + 1] if node.level else []
            module = ".".join([*base, *([node.module] if node.module else [])])
            names += [module, *(f"{module}.{a.name}" if module else a.name for a in node.names)]
    return {modules[name] for name in names if name in modules}


def links(texts: dict[str, str]) -> list[tuple[str, str]]:
    """Which file uses which other file of the project."""
    python: dict[str, str] = {}
    java: dict[str, str] = {}
    for path in sorted(texts):
        if path.endswith(".py"):
            parts = path[:-3].removesuffix("/__init__").split("/")
            for start in range(len(parts)):
                python.setdefault(".".join(parts[start:]), path)
        elif path.endswith(".java"):
            java.setdefault(path[:-5].rsplit("/", 1)[-1], path)
    edges: set[tuple[str, str]] = set()
    for path, text in texts.items():
        targets: set[str] = set()
        if path.endswith(".py"):
            targets = _python_targets(path, text, python)
        elif path.endswith(_JS_EXT):
            for match in _JS_IMPORT.finditer(text):
                if match[1].startswith("."):
                    base = normpath(join(dirname(path), match[1]))
                    options = [
                        base,
                        *(base + e for e in _JS_EXT),
                        *(f"{base}/index{e}" for e in _JS_EXT),
                    ]
                    targets.update([next((o for o in options if o in texts), "")])
        elif path.endswith(".java"):
            targets = {java.get(m[1].rsplit(".", 1)[-1], "") for m in _JAVA_IMPORT.finditer(text)}
        edges.update((path, target) for target in targets if target and target != path)
    return sorted(edges)


def core_files(sources: set[str], entries: list[str], edges: list[tuple[str, str]]) -> set[str]:
    """Entry points and everything they use. Without entry points, every source file is core."""
    uses: dict[str, list[str]] = {}
    for source, target in edges:
        uses.setdefault(source, []).append(target)
    reached: set[str] = set()
    waiting = [e for e in entries if e in sources]
    while waiting:
        path = waiting.pop()
        if path not in reached:
            reached.add(path)
            waiting += uses.get(path, [])
    return reached & sources or sources
