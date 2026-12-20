"""Jinja placeholder rendering through docxtpl: sandboxed, capped, with a deadline.

A template is untrusted input. Three defenses apply while it renders:

* `SandboxedEnvironment` - attribute traversal into Python internals
  (`cycler.__init__.__globals__…`) is refused by the sandbox, not by a blocklist;
* a capped `concat` - the output is joined lazily and stops at
  `MAX_OUTPUT_BYTES`, so a loop cannot grow the document past the limit;
* a line tracer - Jinja cannot be preempted, but every Python line of the
  render passes through it and it aborts at `RENDER_TIMEOUT_SECONDS`.
"""

from __future__ import annotations

import io
import sys
import time
from typing import Callable

from .errors import DocumentError
from .limits import MAX_OUTPUT_BYTES, RENDER_TIMEOUT_SECONDS
from .ooxml import normalise

Renderer = Callable[[bytes, dict], bytes]


def _deadline(deadline: float):
    """A trace function that raises once the deadline has passed.

    Installed for the current thread only (`sys.settrace`). Returning itself
    enables line events in every frame it is called for, so even a loop that
    emits nothing is interrupted at the next line.
    """

    def trace(frame, event, arg):
        if time.monotonic() > deadline:
            raise DocumentError("timeout")
        return trace

    return trace


def _capped_concat(limit: int) -> Callable[[object], str]:
    """`Environment.concat`: join lazily and stop at the cap.

    Jinja hands the top-level output generator here, so the cap applies while
    rendering - a loop that keeps emitting is stopped at the limit instead of
    being materialized first and checked afterwards.
    """
    remaining = limit

    def concat(chunks) -> str:
        nonlocal remaining
        parts: list[str] = []
        for chunk in chunks:
            remaining -= len(chunk)
            if remaining < 0:
                raise DocumentError("too_large")
            parts.append(chunk)
        return "".join(parts)

    return concat


def _sandboxed_environment():
    """Strict, sandboxed, and capped. Imported here so the module loads without jinja2."""
    from jinja2 import StrictUndefined
    from jinja2.sandbox import SandboxedEnvironment

    environment = SandboxedEnvironment(undefined=StrictUndefined, autoescape=False)
    # An instance attribute: jinja calls concat as a plain function, never bound.
    environment.concat = _capped_concat(MAX_OUTPUT_BYTES)
    return environment


def render_template(
    data: bytes,
    values: dict,
    renderer: Renderer | None = None,
    timeout: float = RENDER_TIMEOUT_SECONDS,
) -> bytes:
    """Return the filled DOCX bytes. No macro template reaches the renderer."""
    document = normalise(data)
    deadline = time.monotonic() + timeout
    previous = sys.gettrace()
    sys.settrace(_deadline(deadline))
    try:
        if renderer is not None:
            try:
                result = renderer(document, values)
            except DocumentError:
                raise
            except Exception:
                raise DocumentError("render_failed")
        else:
            try:
                from docxtpl import DocxTemplate

                environment = _sandboxed_environment()
                template = DocxTemplate(io.BytesIO(document))
                template.render(values, jinja_env=environment)
                buffer = io.BytesIO()
                template.save(buffer)
                result = buffer.getvalue()
            except DocumentError:
                raise
            except Exception as error:
                # A missing {{placeholder}} or loop variable is one stable code;
                # no jinja/library text is passed on.
                if type(error).__name__ == "UndefinedError":
                    raise DocumentError("unknown_placeholder")
                raise DocumentError("render_failed")
    finally:
        sys.settrace(previous)
    if not isinstance(result, (bytes, bytearray)) or len(result) == 0:
        raise DocumentError("render_failed")
    if len(result) > MAX_OUTPUT_BYTES:
        raise DocumentError("too_large")
    return bytes(result)
