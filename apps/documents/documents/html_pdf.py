"""Single-use, offline BloodPDF WASM subprocess. HTML cannot issue host calls."""
from __future__ import annotations

import base64
import binascii
import hashlib
import io
import json
import re
import os
import signal
import subprocess
from pathlib import Path
from PIL import Image, UnidentifiedImageError
from .convert import _child_environment
from .errors import DocumentError

MAX_HTML_BYTES = 200_000
MAX_PDF_BYTES = 700 * 1024
TIMEOUT = 10
RENDERER = Path("/opt/openchat-bloodpdf")
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
NODE = "/usr/local/bin/node"


MAX_ASSET_BYTES = 2 * 1024 * 1024
MAX_ASSET_TOTAL = 4 * 1024 * 1024
MAX_IMAGE_PIXELS = 1_500_000
MAX_TOTAL_PIXELS = 3_000_000


def validate_assets(value: object) -> list[dict[str, str]]:
    """Validate actual image bytes and decoded dimensions, not model metadata."""
    if not isinstance(value, list) or len(value) > 4:
        raise DocumentError("bad_request", "assets")
    result: list[dict[str, str]] = []
    total = pixels = 0
    keys: set[str] = set()
    for item in value:
        if not isinstance(item, dict) or set(item) != {"key", "mime", "sha256", "data"}:
            raise DocumentError("bad_request", "assets")
        key, mime, digest, data = (item[field] for field in ("key", "mime", "sha256", "data"))
        if (not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,31}", key)
                or key in keys or mime not in ("image/png", "image/jpeg")
                or not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest)
                or not isinstance(data, str)):
            raise DocumentError("bad_request", "assets")
        if len(data) > (MAX_ASSET_BYTES * 4) // 3 + 4:
            raise DocumentError("too_large")
        try:
            raw = base64.b64decode(data, validate=True)
        except (ValueError, binascii.Error):
            raise DocumentError("bad_request", "assets")
        total += len(raw)
        if not raw or len(raw) > MAX_ASSET_BYTES or total > MAX_ASSET_TOTAL:
            raise DocumentError("too_large")
        if hashlib.sha256(raw).hexdigest() != digest:
            raise DocumentError("bad_request", "assets")
        try:
            with Image.open(io.BytesIO(raw)) as image:
                expected = "PNG" if mime == "image/png" else "JPEG"
                if image.format != expected or getattr(image, "n_frames", 1) != 1:
                    raise DocumentError("bad_request", "assets")
                count = image.width * image.height
                pixels += count
                if count < 1 or count > MAX_IMAGE_PIXELS or pixels > MAX_TOTAL_PIXELS:
                    raise DocumentError("too_large")
                image.verify()
            with Image.open(io.BytesIO(raw)) as image:
                image.load()
        except (OSError, ValueError, UnidentifiedImageError, Image.DecompressionBombError):
            raise DocumentError("bad_request", "assets")
        keys.add(key)
        result.append({"key": key, "mime": mime, "sha256": digest, "data": data})
    return result


def html_to_pdf(html: bytes, workdir: str, assets: object = None) -> bytes:
    if not html or len(html) > MAX_HTML_BYTES:
        raise DocumentError("too_large")
    checked = validate_assets([] if assets is None else assets)
    payload = json.dumps({"html": html.decode("utf-8"), "assets": checked}, ensure_ascii=False).encode("utf-8")
    command = [
        "/usr/bin/prlimit", f"--fsize={MAX_PDF_BYTES}:{MAX_PDF_BYTES}", "--cpu=10:10",
        "--as=2147483648:2147483648", "--core=0:0", "--",
        NODE, "--disable-wasm-trap-handler", "--wasm-max-mem-pages=512",
        "--max-old-space-size=64", "--permission",
        f"--allow-fs-read={RENDERER / 'render.mjs'}",
        f"--allow-fs-read={RENDERER / 'node_modules' / 'bloodpdf'}",
        f"--allow-fs-read={FONT}", str(RENDERER / "render.mjs"),
    ]
    process = None
    target = Path(workdir) / "bloodpdf.pdf"
    try:
        # Fixed hard cap is also enforced inside renderer before any stdout.
        # No untrusted stderr or diagnostics are captured.
        with target.open("xb") as output:
            process = subprocess.Popen(
                command, cwd=workdir, env=_child_environment(workdir),
                stdin=subprocess.PIPE, stdout=output, stderr=subprocess.DEVNULL,
                start_new_session=True,
            )
            process.communicate(input=payload, timeout=TIMEOUT)
        if process.returncode == 3:
            raise DocumentError("too_large")
        if process.returncode != 0:
            raise DocumentError("convert_failed")
        with target.open("rb") as handle:
            pdf = handle.read(MAX_PDF_BYTES + 1)
        if len(pdf) > MAX_PDF_BYTES:
            raise DocumentError("too_large")
        if not pdf.startswith(b"%PDF-") or not pdf.rstrip().endswith(b"%%EOF"):
            raise DocumentError("convert_failed")
        return pdf
    except subprocess.TimeoutExpired:
        if process is not None:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.communicate()
        raise DocumentError("timeout")
    except OSError:
        raise DocumentError("convert_failed")
    finally:
        target.unlink(missing_ok=True)
