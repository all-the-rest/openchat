"""Immediate-header LLM egress proxy for the Hans backend (#206).

Hans' streaming client (`post_stream` in the Hans provider) gives the
upstream only 200 ms to deliver the response headers while it waits for
them. A direct HTTPS call to the public provider endpoint, and also a
plain reverse proxy that forwards the upstream headers, misses that
window: the model needs longer before its first byte. This proxy therefore
answers the caller at once with an SSE-shaped 200 and then streams the
upstream body through as it arrives.

What it does:
- `GET /healthz` answers locally (the compose healthcheck).
- Every other request is forwarded to `https://opencode.ai/inference/go`
  with the original path and headers (the caller's Authorization and
  x-opencode-session pass through unchanged; only Host is rewritten).
- The caller always sees `200 text/event-stream` with chunked framing
  before the upstream connection is even opened. An upstream failure is
  written as one SSE `error` frame with a sanitized message (status only),
  never with headers, the key or the body.

It stores no credential, adds no header and writes no access log: the
only log line is method, path and upstream status, and the path carries
no secret.
"""

import http.client
import json
import ssl
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

UPSTREAM_HOST = "opencode.ai"
UPSTREAM_PREFIX = "/inference/go"
PORT = 8899
MAX_BODY_BYTES = 10 * 1024 * 1024
CONNECT_TIMEOUT_S = 30
READ_TIMEOUT_S = 300
# Hop-by-hop headers are the proxy's own; everything else is forwarded.
HOP_BY_HOP = {
    "host",
    "connection",
    "keep-alive",
    "proxy-connection",
    "transfer-encoding",
    "te",
    "trailer",
    "upgrade",
    "content-length",
    "accept-encoding",
}


def log(line: str) -> None:
    sys.stderr.write(f"llm-proxy: {line}\n")
    sys.stderr.flush()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "openchat-llm-proxy"
    sys_version = ""

    def _body(self) -> bytes | None:
        try:
            length = int(self.headers.get("content-length") or 0)
        except ValueError:
            return None
        if length < 0 or length > MAX_BODY_BYTES:
            return None
        return self.rfile.read(length) if length else None

    def _start_stream(self) -> None:
        # Answer before contacting the upstream: this is the whole point.
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        self.wfile.flush()

    def _chunk(self, data: bytes) -> None:
        self.wfile.write(f"{len(data):x}\r\n".encode() + data + b"\r\n")
        self.wfile.flush()

    def _end_stream(self) -> None:
        self.wfile.write(b"0\r\n\r\n")
        self.wfile.flush()

    def _error_frame(self, message: str) -> None:
        frame = json.dumps({"error": {"type": "upstream_error", "message": message}})
        self._chunk(f"data: {frame}\n\n".encode())

    def _forward(self) -> None:
        body = self._body()
        if body is None and self.command in {"POST", "PUT", "PATCH"}:
            self.send_error(413)
            return
        if self.path == "/healthz":
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", "2")
            self.end_headers()
            self.wfile.write(b"ok")
            return
        self._start_stream()
        status = "no upstream answer"
        try:
            context = ssl.create_default_context()
            connection = http.client.HTTPSConnection(
                UPSTREAM_HOST, 443, timeout=CONNECT_TIMEOUT_S, context=context
            )
            connection.putrequest(
                self.command,
                UPSTREAM_PREFIX + self.path,
                skip_host=True,
                skip_accept_encoding=True,
            )
            connection.putheader("Host", UPSTREAM_HOST)
            for name, value in self.headers.items():
                if name.lower() not in HOP_BY_HOP:
                    connection.putheader(name, value)
            if body is not None:
                connection.putheader("Content-Length", str(len(body)))
            connection.endheaders(body)
            connection.sock.settimeout(READ_TIMEOUT_S)
            response = connection.getresponse()
            status = f"upstream {response.status}"
            while True:
                data = response.read1(65536) if hasattr(response, "read1") else response.read(65536)
                if not data:
                    break
                self._chunk(data)
            connection.close()
        except Exception as error:  # noqa: BLE001 - one bad request must not kill the server
            status = f"failed ({type(error).__name__})"
            try:
                self._error_frame("The provider request failed")
            except Exception:  # noqa: BLE001 - client already gone
                pass
        finally:
            log(f"{self.command} {self.path.split('?')[0]} -> {status}")
            try:
                self._end_stream()
            except Exception:  # noqa: BLE001 - client already gone
                pass

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = _forward

    def log_message(self, format: str, *args) -> None:  # noqa: A002 - stdlib signature
        # BaseHTTPRequestHandler's default access log is disabled: a line
        # would carry request metadata around the Authorization header.
        return


def main() -> None:
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
