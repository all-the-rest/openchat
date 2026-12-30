"""Single-use, offline BloodPDF WASM subprocess. HTML cannot issue host calls."""
from __future__ import annotations

import os
import signal
import subprocess
from pathlib import Path
from .convert import _child_environment
from .errors import DocumentError

MAX_HTML_BYTES = 200_000
MAX_PDF_BYTES = 700 * 1024
TIMEOUT = 10
RENDERER = Path("/opt/openchat-bloodpdf")
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
NODE = "/usr/local/bin/node"


def html_to_pdf(html: bytes, workdir: str) -> bytes:
    if not html or len(html) > MAX_HTML_BYTES:
        raise DocumentError("too_large")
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
            process.communicate(input=html, timeout=TIMEOUT)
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
