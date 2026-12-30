"""Real offline renderer and bounds; Docker build runs the installed path."""
from __future__ import annotations

import hashlib
import io
import os
import shutil
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from documents import html_pdf
from documents.errors import DocumentError


class HtmlPdfLimits(unittest.TestCase):
    def test_refuses_oversize_before_process(self):
        with tempfile.TemporaryDirectory() as work, patch.object(html_pdf.subprocess, "Popen") as start:
            with self.assertRaises(DocumentError) as error:
                html_pdf.html_to_pdf(b"x" * (html_pdf.MAX_HTML_BYTES + 1), work)
            self.assertEqual(error.exception.code, "too_large")
            start.assert_not_called()


@unittest.skipUnless((html_pdf.RENDERER / "node_modules/bloodpdf").is_dir() or os.environ.get("OPENCHAT_TEST_RENDERER"), "BloodPDF image not built")
class RealHtmlPdf(unittest.TestCase):
    def test_offline_valid_unicode_pdf_with_limits_and_no_leak(self):
        from pypdf import PdfReader
        requests = []
        class Canary(BaseHTTPRequestHandler):
            def do_GET(self):
                requests.append(self.path)
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"NETWORK-CANARY")
            def log_message(self, *_):
                pass
        server = ThreadingHTTPServer(("127.0.0.1", 0), Canary)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)
        with tempfile.TemporaryDirectory() as work, tempfile.TemporaryDirectory() as outside:
            secret = Path(outside) / "canary.svg"
            secret.write_text('<svg xmlns="http://www.w3.org/2000/svg"><text>PRIVATE-CANARY</text></svg>')
            remote = f"http://127.0.0.1:{server.server_port}/canary"
            text = f"""<style>@import url("{remote}");body{{background-image:url("file://{secret}")}}</style>
            <h1>Österreich – Grüße aus Linz</h1><p>€ 42,50 – Łódź – äöüß</p>
            <img src="{remote}"><img src="file://{secret}">
            <div style="page-break-before:always">Zweite Seite</div>"""
            renderer = Path(os.environ.get("OPENCHAT_TEST_RENDERER", str(html_pdf.RENDERER)))
            node = shutil.which("node") or html_pdf.NODE
            with patch.object(html_pdf, "RENDERER", renderer), patch.object(html_pdf, "NODE", node):
                first = html_pdf.html_to_pdf(text.encode(), work)
                second = html_pdf.html_to_pdf(text.encode(), work)
                self.assertEqual(hashlib.sha256(first).digest(), hashlib.sha256(second).digest())
                reader = PdfReader(io.BytesIO(first), strict=True)
                self.assertEqual(len(reader.pages), 2)
                extracted = " ".join(page.extract_text() for page in reader.pages)
                for expected in ("Österreich", "Grüße aus Linz", "€ 42,50", "Łódź", "Zweite Seite"):
                    self.assertIn(expected, extracted)
                self.assertNotIn("PRIVATE-CANARY", extracted)
                self.assertFalse(requests)
                self.assertEqual(list(Path(work).iterdir()), [])
                with patch.object(html_pdf, "TIMEOUT", 0.0001):
                    with self.assertRaises(DocumentError) as error:
                        html_pdf.html_to_pdf(text.encode(), work)
                    self.assertEqual(error.exception.code, "timeout")
                self.assertEqual(list(Path(work).iterdir()), [])
