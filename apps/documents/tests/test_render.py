"""Render defenses: the sandbox, the output cap and the deadline.

The sandbox tests need jinja2 (and the normal-template test docxtpl); both are
installed in the documents container and skipped on a machine without them.
The deadline and cap tests use an injected renderer and run everywhere.
"""

from __future__ import annotations

import io
import time
import unittest
import zipfile

from documents.errors import DocumentError
from documents.limits import MAX_OUTPUT_BYTES
from documents.render import _capped_concat, render_template

try:
    import jinja2  # noqa: F401

    HAVE_JINJA = True
except ImportError:
    HAVE_JINJA = False

try:
    import docxtpl  # noqa: F401

    HAVE_DOCXTPL = True
except ImportError:
    HAVE_DOCXTPL = False

WORD_MAIN = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"

TRAVERSALS = [
    "{{ cycler.__init__.__globals__.os.popen('id').read() }}",
    "{{ ''.__class__.__mro__[1].__subclasses__() }}",
    "{{ lipsum.__globals__['os'].popen('id').read() }}",
    "{{ self.__init__.__globals__ }}",
]


def template_docx(paragraph: str | None = None) -> bytes:
    """A minimal DOCX; with a paragraph it goes through python-docx instead."""
    if paragraph is not None:
        from docx import Document

        document = Document()
        document.add_paragraph(paragraph)
        buffer = io.BytesIO()
        document.save(buffer)
        return buffer.getvalue()
    types = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        f'<Override PartName="/word/document.xml" ContentType="{WORD_MAIN}"/>'
        "</Types>"
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("[Content_Types].xml", types)
        archive.writestr("word/document.xml", "<w:document/>")
    return buffer.getvalue()


class TestRenderDeadline(unittest.TestCase):
    def test_a_runaway_render_is_aborted_at_the_deadline(self) -> None:
        def runaway(data, values):
            while True:
                pass

        started = time.monotonic()
        with self.assertRaises(DocumentError) as caught:
            render_template(template_docx(), {}, renderer=runaway, timeout=0.2)
        self.assertEqual(caught.exception.code, "timeout")
        self.assertLess(time.monotonic() - started, 5)

    def test_the_result_is_capped(self) -> None:
        with self.assertRaises(DocumentError) as caught:
            render_template(
                template_docx(),
                {},
                renderer=lambda data, values: b"x" * (MAX_OUTPUT_BYTES + 1),
            )
        self.assertEqual(caught.exception.code, "too_large")

    def test_the_streaming_cap_stops_a_long_output(self) -> None:
        def chunks():
            for _ in range(1000):
                yield "x" * 1024

        concat = _capped_concat(4096)
        with self.assertRaises(DocumentError) as caught:
            concat(chunks())
        self.assertEqual(caught.exception.code, "too_large")
        self.assertEqual(_capped_concat(4096)(["ab", "cd"]), "abcd")


@unittest.skipUnless(HAVE_JINJA, "jinja2 is not installed")
class TestSandbox(unittest.TestCase):
    def test_traversal_payloads_never_reach_python(self) -> None:
        from documents.render import _sandboxed_environment

        environment = _sandboxed_environment()
        for payload in TRAVERSALS:
            with self.assertRaises(Exception) as caught:  # noqa: B017 - any refusal
                environment.from_string(payload).render({})
            # A sandbox violation or a strict undefined; never command output.
            self.assertNotIn("uid=", str(caught.exception))
            self.assertNotIn("<class", str(caught.exception))

    def test_the_capped_concat_stops_a_loop_while_rendering(self) -> None:
        from documents.render import _sandboxed_environment

        environment = _sandboxed_environment()
        template = environment.from_string(
            "{% for i in range(100000) %}{{ 'x' * 1000 }}{% endfor %}"
        )
        with self.assertRaises(DocumentError) as caught:
            environment.concat(template.root_render_func(template.new_context({})))
        self.assertEqual(caught.exception.code, "too_large")


@unittest.skipUnless(HAVE_DOCXTPL, "docxtpl is not installed")
class TestNormalTemplate(unittest.TestCase):
    def test_a_placeholder_still_renders(self) -> None:
        result = render_template(template_docx("Hello {{ name }}"), {"name": "Ada"})
        self.assertTrue(result.startswith(b"PK"))
        with zipfile.ZipFile(io.BytesIO(result)) as archive:
            xml = archive.read("word/document.xml").decode("utf-8")
        self.assertIn("Hello Ada", xml)

    def test_a_traversal_in_the_template_is_refused(self) -> None:
        for payload in TRAVERSALS:
            with self.assertRaises(DocumentError):
                render_template(template_docx(payload), {})


if __name__ == "__main__":
    unittest.main()
