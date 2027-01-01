"""Synthetic old/new visual acceptance at 96 DPI, run by documents-image CI.

The committed reference PDF is from BloodPDF 1.5.3 with OpenChat's exact
font and renderer contract. Rasterize both PDFs with the same Poppler build.
The report and its deliberately omitted-image control contain no user data.
"""
from __future__ import annotations

import base64
import hashlib
import io
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageStat
from pypdf import PdfReader

DPI = 96
PAGE_TOLERANCE_PT = 72 / DPI
GLOBAL_MAE_LIMIT = 2.0  # 0..255 channels; omission control also needs a local check.
LOCAL_MAE_LIMIT = 2.0
HTML = '''<html><head><style>body { margin: 0; padding: 0; font-size: 12pt; } h1 { font-size: 20pt; margin: 0 0 8pt; } p { margin: 0 0 8pt; } table { width: 100%; border-collapse: collapse; } th,td { border: 1px solid #576575; padding: 6pt; text-align:left; } th { background: #e4ecf7; } .next { page-break-before: always; } img { width: 96px; height: 64px; display:block; }</style></head><body><h1>Report 2027</h1><p>Grüße aus Linz – € 42,50</p><table><tr><th>Leistung</th><th>Betrag</th></tr><tr><td>Fotografie</td><td>€ 42,50</td></tr></table><div class="next"><h1>Selected image</h1><img src="bloodpdf://asset-photo"><p>Unveränderte Originaldatei</p></div></body></html>'''


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def render(omit: bool) -> bytes:
    from documents import html_pdf

    image = Image.new('RGB', (96, 64), 'white')
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, 47, 63), fill=(191, 25, 48))
    draw.rectangle((48, 0, 95, 63), fill=(25, 110, 190))
    out = io.BytesIO()
    image.save(out, format='PNG')
    raw = out.getvalue()
    asset = {"key": "photo", "mime": "image/png", "sha256": hashlib.sha256(raw).hexdigest(),
             "data": base64.b64encode(raw).decode()}
    html = HTML.replace('<img src="bloodpdf://asset-photo">', '<div style="height:64px"></div>') if omit else HTML
    with tempfile.TemporaryDirectory() as work:
        return html_pdf.html_to_pdf(html.encode(), work, [] if omit else [asset])


def pages(path: Path, work: Path) -> list[Image.Image]:
    prefix = work / path.stem
    subprocess.run(["pdftoppm", "-r", str(DPI), "-png", str(path), str(prefix)],
                   check=True, timeout=30, stdout=subprocess.DEVNULL)
    images = []
    for i in (1, 2):
        with Image.open(f"{prefix}-{i}.png") as page:
            images.append(page.convert('RGB'))
    return images


def color_region(image: Image.Image, red: bool) -> tuple[tuple[int, int, int, int], int]:
    # Distinct large red and blue blocks identify the selected image, not text
    # or the pale-blue table heading. Check actual colored pixels, not XObjects.
    channels = image.split()
    thresholds = ((lambda x: 255 if x > 140 else 0), (lambda x: 255 if x < 65 else 0),
                  (lambda x: 255 if x < 100 else 0)) if red else (
                  (lambda x: 255 if x < 65 else 0), (lambda x: 255 if x > 70 else 0),
                  (lambda x: 255 if x > 140 else 0))
    mask = ImageChops.multiply(ImageChops.multiply(channels[0].point(thresholds[0]),
                                                   channels[1].point(thresholds[1])),
                               channels[2].point(thresholds[2]))
    box = mask.getbbox()
    require(box is not None, "selected image color region absent")
    return box, mask.histogram()[255]


def compare(reference: Path, candidate: Path, *, verbose: bool = True) -> None:
    old = PdfReader(reference, strict=True)
    new = PdfReader(candidate, strict=True)
    require(len(old.pages) == len(new.pages) == 2, "expected two pages")
    expected = ("Report 2027\nGrüße aus Linz – € 42,50\nLeistung Betrag\nFotografie € 42,50",
                "Selected image\nUnveränderte Originaldatei")
    for i, (a, b) in enumerate(zip(old.pages, new.pages)):
        require(a.extract_text().strip() == b.extract_text().strip() == expected[i], "text or page assignment changed")
        for page in (a, b):
            require(abs(float(page.mediabox.width) - 210 * 72 / 25.4) <= PAGE_TOLERANCE_PT and
                    abs(float(page.mediabox.height) - 297 * 72 / 25.4) <= PAGE_TOLERANCE_PT,
                    "A4 physical paper edge differs by more than one 96-DPI pixel")
    with tempfile.TemporaryDirectory() as work:
        aa, bb = pages(reference, Path(work)), pages(candidate, Path(work))
        for i, (a, b) in enumerate(zip(aa, bb), 1):
            require(abs(a.width-b.width) <= 1 and abs(a.height-b.height) <= 1, "raster edge differs by more than one pixel")
            common = (0, 0, min(a.width, b.width), min(a.height, b.height))
            # Crop only the at-most-one-pixel paper-edge difference; never
            # scale or reposition the content when comparing.
            a, b = a.crop(common), b.crop(common)
            delta = ImageChops.difference(a, b)
            mae = sum(ImageStat.Stat(delta).mean) / 3
            if verbose:
                print(f"page {i}: global MAE={mae:.3f}")
            require(mae <= GLOBAL_MAE_LIMIT, f"page {i} global raster changed")
            if i == 2:
                for red in (True, False):
                    old_box, old_count = color_region(a, red)
                    new_box, new_count = color_region(b, red)
                    require(old_count > 1000 and abs(new_count-old_count) <= old_count * 0.02,
                            "selected image colored area changed")
                    require(max(abs(x-y) for x, y in zip(old_box, new_box)) <= 1, "selected image shifted")
                    local_mae = sum(ImageStat.Stat(delta.crop(old_box)).mean) / 3
                    if verbose:
                        print(f"selected {'red' if red else 'blue'} block: MAE={local_mae:.3f}, pixels={old_count}/{new_count}")
                    require(local_mae <= LOCAL_MAE_LIMIT, "selected image local raster changed")


if __name__ == '__main__':
    if len(sys.argv) == 2 and sys.argv[1] in ('render', 'render-without-image'):
        sys.stdout.buffer.write(render(sys.argv[1] == 'render-without-image'))
    elif len(sys.argv) == 5 and sys.argv[1] == 'compare':
        reference, candidate, missing = map(Path, sys.argv[2:])
        compare(reference, candidate)
        try:
            compare(reference, missing, verbose=False)
        except AssertionError as error:
            require(str(error) == "selected image color region absent", f"unexpected omission-control failure: {error}")
            print("omission control rejected by local image check")
        else:
            raise AssertionError("omission control incorrectly accepted")
    else:
        raise SystemExit("expected render, render-without-image, or compare REFERENCE CANDIDATE MISSING")
