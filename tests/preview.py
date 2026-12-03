"""Isolated browser QA: serves the real HTML against an in-memory TextDB substitute.

Run: python tests/preview.py
No production data is fetched or written. Restarting resets the test layout.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
data = b""


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/__qa__/data":
            body, kind = data, "text/plain"
        elif self.path in ("/", "/index.html"):
            html = (ROOT / "index.html").read_text(encoding="utf-8")
            html = html.replace("const ENDPOINT = 'https://textdb.dev/api/data/' + ID;",
                                "const ENDPOINT = location.origin + '/__qa__/data';")
            html = html.replace("'classroom-plan-sync-cache-'", "'classroom-plan-qa-cache-'")
            body, kind = html.encode("utf-8"), "text/html; charset=utf-8"
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        global data
        if self.path != "/__qa__/data":
            self.send_error(404)
            return
        data = self.rfile.read(int(self.headers["Content-Length"]))
        self.send_response(200)
        self.end_headers()

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    print("Isolated QA preview: http://127.0.0.1:8766", flush=True)
    ThreadingHTTPServer(("127.0.0.1", 8766), Handler).serve_forever()
