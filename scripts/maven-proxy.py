#!/usr/bin/env python3
"""Local Maven artifact proxy for the gradle build.

Gradle -> http://127.0.0.1:8765/<group-path>/<artifact>  ->  Aliyun mirrors.
Caches everything it downloads. Returns 404 when no upstream has the file,
so gradle falls through to the next repository (google direct etc.).
"""
import http.server
import os
import socketserver
import urllib.error
import urllib.request

UPSTREAMS = [
    "https://maven.aliyun.com/repository/public",
    "https://maven.aliyun.com/repository/google",
    "https://maven.aliyun.com/repository/gradle-plugin",
    "https://plugins.gradle.org/m2",
]
CACHE = "/home/z/my-project/android-build/mproxy-cache"


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self):
        self._serve(head=False)

    def do_HEAD(self):
        self._serve(head=True)

    def _serve(self, head=False):
        path = self.path.split("?")[0]
        safe = path.lstrip("/").replace("..", "_")
        local = os.path.join(CACHE, safe)
        try:
            if os.path.exists(local) and os.path.getsize(local) > 0:
                with open(local, "rb") as f:
                    data = f.read()
                self._respond(200, data, head)
                return
            for up in UPSTREAMS:
                try:
                    req = urllib.request.Request(up + path, headers={"User-Agent": "mproxy/1"})
                    with urllib.request.urlopen(req, timeout=90) as r:
                        data = r.read()
                    self._respond(200, data, head)
                    return
                except urllib.error.HTTPError as e:
                    if e.code == 404:
                        continue
                    continue  # 429/5xx -> next upstream
                except Exception:
                    continue
            self.send_response(404)
            self.end_headers()
        except Exception:
            try:
                self.send_response(500)
                self.end_headers()
            except Exception:
                pass

    def _respond(self, code, data, head):
        self.send_response(code)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Content-Type", "application/octet-stream")
        self.end_headers()
        if not head:
            self.wfile.write(data)

    def log_message(self, *args):
        pass


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    os.makedirs(CACHE, exist_ok=True)
    with Server(("127.0.0.1", 8765), Handler) as httpd:
        httpd.serve_forever()
