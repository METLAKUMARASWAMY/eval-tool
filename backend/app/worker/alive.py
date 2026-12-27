from pathlib import Path

# The container health check looks at the age of this empty file.
ALIVE = Path("/tmp/worker-alive")  # noqa: S108  # nosec B108
