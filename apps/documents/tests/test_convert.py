"""LibreOffice runs with an allowlisted environment, never the service's own."""

from __future__ import annotations

import os
import tempfile
import unittest

from documents.convert import docx_to_pdf

# cwd is the per-request workdir, so fixed relative paths need no env var
# (the child environment is the thing under test and carries no extras).
FAKE_SOFFICE = """#!/bin/sh
env > child-env.txt
printf '%%PDF-1.7\\n' > input.pdf
"""


class TestConvertEnvironment(unittest.TestCase):
    def test_the_service_token_is_not_inherited(self) -> None:
        with tempfile.TemporaryDirectory() as workdir:
            binaries = os.path.join(workdir, "bin")
            os.mkdir(binaries)
            fake = os.path.join(binaries, "soffice")
            with open(fake, "w", encoding="utf-8") as handle:
                handle.write(FAKE_SOFFICE)
            os.chmod(fake, 0o755)

            saved = {key: os.environ.get(key) for key in ("PATH", "DOCUMENTS_TOKEN")}
            os.environ["PATH"] = binaries + os.pathsep + (saved["PATH"] or "")
            os.environ["DOCUMENTS_TOKEN"] = "service-secret-token"
            try:
                result = docx_to_pdf(b"PK\x03\x04docx", workdir)
            finally:
                for key, value in saved.items():
                    if value is None:
                        os.environ.pop(key, None)
                    else:
                        os.environ[key] = value

            self.assertTrue(result.startswith(b"%PDF-"))
            with open(os.path.join(workdir, "child-env.txt"), encoding="utf-8") as handle:
                child = handle.read()
            self.assertNotIn("DOCUMENTS_TOKEN", child)
            self.assertNotIn("service-secret-token", child)
            # What LibreOffice needs is still there.
            self.assertIn(f"HOME={workdir}", child)
            self.assertIn(f"TMPDIR={workdir}", child)
            self.assertIn("LANG=C.UTF-8", child)
            self.assertIn("PATH=", child)


if __name__ == "__main__":
    unittest.main()
