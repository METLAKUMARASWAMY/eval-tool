"""Runs work on untrusted files in a separate process that is stopped when it takes too long."""

import multiprocessing
import resource
import sys
from collections.abc import Callable
from multiprocessing.connection import Connection
from typing import Any

from app.packer.unzip import UnsafeZip

_context = multiprocessing.get_context("spawn")


class TooHeavy(Exception):
    """The project used too much time or memory."""


def _child(
    pipe: Connection, work: Callable[..., Any], args: tuple[Any, ...], memory: int | None
) -> None:
    if memory and sys.platform == "linux":  # The server. macOS does not support this limit.
        resource.setrlimit(resource.RLIMIT_AS, (memory, memory))
    try:
        pipe.send((True, work(*args)))
    except UnsafeZip as error:
        pipe.send((False, error))
    except MemoryError:
        pipe.send((False, TooHeavy("It needed too much memory.")))
    # Any other error ends the process with its traceback in the worker's log.


def run_limited(
    work: Callable[..., Any], *args: Any, seconds: float, memory: int | None = None
) -> Any:
    receiver, sender = _context.Pipe(duplex=False)
    process = _context.Process(target=_child, args=(sender, work, args, memory), daemon=True)
    process.start()
    sender.close()
    try:
        if not receiver.poll(seconds):
            raise TooHeavy(f"It took more than {seconds:.0f} seconds.")
        try:
            worked, value = receiver.recv()
        except EOFError:
            process.join(5)
            if process.exitcode is not None and process.exitcode < 0:
                raise TooHeavy("It needed too much memory.") from None
            raise RuntimeError("Processing stopped with an error.") from None
    finally:
        process.kill()
        process.join()
        receiver.close()
    if not worked:
        raise value
    return value
