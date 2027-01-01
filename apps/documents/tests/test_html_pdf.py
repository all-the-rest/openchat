"""Real offline renderer and bounds; Docker build runs the installed path."""
from __future__ import annotations

import base64
import hashlib
import http.client
import io
import json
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

# Physical paper-size compatibility: at most one 96-DPI raster pixel.
A4_EDGE_TOLERANCE_PT = 72 / 96


def image_asset(size=(20, 10), color=(200, 30, 60), key="photo"):
    from PIL import Image
    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, format="PNG")
    raw = out.getvalue()
    return raw, {"key": key, "mime": "image/png", "sha256": hashlib.sha256(raw).hexdigest(),
                 "data": base64.b64encode(raw).decode()}


class HtmlPdfLimits(unittest.TestCase):
    def test_asset_integrity_and_decoded_pixel_limits_before_process(self):
        _, good = image_asset()
        _, huge = image_asset((1501, 1000))
        _, a = image_asset((1500, 1000), key="a")
        _, b = image_asset((1500, 1000), key="b")
        _, c = image_asset((20, 10), key="c")
        for assets in ([{**good, "sha256": "0"*64}], [{**good, "mime": "image/jpeg"}],
                       [{**good, "key": "../file"}], [good, good], [huge], [a, b, c]):
            with tempfile.TemporaryDirectory() as work, patch.object(html_pdf.subprocess, "Popen") as start:
                with self.assertRaises(DocumentError):
                    html_pdf.html_to_pdf(b"<p>text</p>", work, assets)
                start.assert_not_called()

    def test_refuses_oversize_before_process(self):
        with tempfile.TemporaryDirectory() as work, patch.object(html_pdf.subprocess, "Popen") as start:
            with self.assertRaises(DocumentError) as error:
                html_pdf.html_to_pdf(b"x" * (html_pdf.MAX_HTML_BYTES + 1), work)
            self.assertEqual(error.exception.code, "too_large")
            start.assert_not_called()


@unittest.skipUnless((html_pdf.RENDERER / "node_modules/bloodpdf").is_dir() or os.environ.get("OPENCHAT_TEST_RENDERER"), "BloodPDF image not built")
class RealHtmlPdf(unittest.TestCase):
    def test_a4_page_break_and_configured_margin(self):
        from pypdf import PdfReader

        html = (
            b'<html><head><style>body { margin: 0; padding: 0; } div { margin: 0; padding: 0; }</style></head>'
            b'<body><div>First synthetic page</div>'
            b'<div style="page-break-before:always">Second synthetic page</div></body></html>'
        )
        renderer = Path(os.environ.get("OPENCHAT_TEST_RENDERER", str(html_pdf.RENDERER)))
        node = shutil.which("node") or html_pdf.NODE
        with tempfile.TemporaryDirectory() as work, patch.object(html_pdf, "RENDERER", renderer), patch.object(html_pdf, "NODE", node):
            reader = PdfReader(io.BytesIO(html_pdf.html_to_pdf(html, work)), strict=True)
            self.assertEqual(len(reader.pages), 2)
            points_per_mm = 72 / 25.4
            margin = 15 * points_per_mm
            for page, marker in zip(reader.pages, ("First synthetic page", "Second synthetic page")):
                width, height = float(page.mediabox.width), float(page.mediabox.height)
                self.assertAlmostEqual(width, 210 * points_per_mm, delta=A4_EDGE_TOLERANCE_PT)
                self.assertAlmostEqual(height, 297 * points_per_mm, delta=A4_EDGE_TOLERANCE_PT)
                origins = []

                def visitor(text, cm, tm, _font, font_size):
                    if text.strip() == marker:
                        # Text matrix origin transformed into page coordinates.
                        x = tm[4] * cm[0] + tm[5] * cm[2] + cm[4]
                        y = tm[4] * cm[1] + tm[5] * cm[3] + cm[5]
                        origins.append((x, y, font_size))

                self.assertEqual(page.extract_text(visitor_text=visitor).strip(), marker)
                self.assertEqual(len(origins), 1)
                x, y, font_size = origins[0]
                self.assertAlmostEqual(x, margin, delta=1)
                # The renderer rounds to whole points; a font baseline sits
                # roughly one em below the top of the first line.
                self.assertAlmostEqual(height - y - font_size, margin, delta=2)

    def test_http_document_route_returns_real_pdf(self):
        from pypdf import PdfReader
        from documents.server import Service, make_handler

        _, asset = image_asset()
        html = (
            '<html><head><style>body, div { margin: 0; padding: 0; }</style></head>'
            '<body><div>Grüße €</div>'
            '<div style="page-break-before:always">Second synthetic page</div>'
            '<img src="bloodpdf://asset-photo"></body></html>'
        )
        payload = json.dumps({"html": html, "name": "synthetic-report", "assets": [asset]}).encode()
        renderer = Path(os.environ.get("OPENCHAT_TEST_RENDERER", str(html_pdf.RENDERER)))
        node = shutil.which("node") or html_pdf.NODE
        token = "synthetic-documents-test"
        with patch.object(html_pdf, "RENDERER", renderer), patch.object(html_pdf, "NODE", node):
            # Use the actual service and default rendering operations, not the
            # fake PDF bytes in the separate HTTP contract tests.
            with ThreadingHTTPServer(("127.0.0.1", 0), make_handler(Service(token))) as server:
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                connection = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=30)
                try:
                    connection.request("POST", "/html-pdf", payload, {
                        "Authorization": f"Bearer {token}", "Content-Type": "application/json",
                    })
                    response = connection.getresponse()
                    status, body = response.status, json.loads(response.read())
                finally:
                    connection.close()
                    server.shutdown()
                    thread.join(timeout=5)
                self.assertFalse(thread.is_alive())

        self.assertEqual(status, 200)
        self.assertEqual(body["pdfName"], "synthetic-report.pdf")
        pdf = base64.b64decode(body["pdf"], validate=True)
        reader = PdfReader(io.BytesIO(pdf), strict=True)
        self.assertEqual(len(reader.pages), 2)
        self.assertIn("Grüße €", reader.pages[0].extract_text())
        self.assertIn("Second synthetic page", reader.pages[1].extract_text())
        for page in reader.pages:
            self.assertAlmostEqual(float(page.mediabox.width), 210 * 72 / 25.4, delta=A4_EDGE_TOLERANCE_PT)
            self.assertAlmostEqual(float(page.mediabox.height), 297 * 72 / 25.4, delta=A4_EDGE_TOLERANCE_PT)
        self.assertTrue(any(img.image.size == (20, 10) for img in reader.pages[1].images))

    def test_render_selected_png_as_real_pdf_image_and_keep_source(self):
        from pypdf import PdfReader
        raw, asset = image_asset()
        renderer = Path(os.environ.get("OPENCHAT_TEST_RENDERER", str(html_pdf.RENDERER)))
        node = shutil.which("node") or html_pdf.NODE
        with tempfile.TemporaryDirectory() as work, patch.object(html_pdf, "RENDERER", renderer), patch.object(html_pdf, "NODE", node):
            pdf = html_pdf.html_to_pdf(b'<h1>Photo</h1><img src="bloodpdf://asset-photo">', work, [asset])
            reader = PdfReader(io.BytesIO(pdf), strict=True)
            images = list(reader.pages[0].images)
            self.assertTrue(any(img.image.size == (20, 10) for img in images))
            self.assertEqual(hashlib.sha256(raw).hexdigest(), asset["sha256"])
            self.assertEqual(list(Path(work).iterdir()), [])
            for markup in (
                '<img src="bloodpdf://asset-">',
                '<img src="bloodpdf://ASSET-missing">',
                '<img src="bloodpdf://asset-%6dissing">',
                '<img src="bloodpdf&#58;//asset-missing">',
                '<img src="&#98;loodpdf://asset-missing">',
                '<img src="asset-missing">',
                '<div style="background-image:url(bloodpdf://asset-missing)">test</div>',
            ):
                with self.subTest(markup=markup), self.assertRaises(DocumentError):
                    html_pdf.html_to_pdf(markup.encode(), work)
                self.assertEqual(list(Path(work).iterdir()), [])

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
