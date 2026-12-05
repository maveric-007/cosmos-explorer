"""Development gateway; deploy behind a rate-limited HTTPS reverse proxy."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs
import json, os, time, threading
from stellar_query import fetch_cone, query_url
from collections import OrderedDict

cache = OrderedDict()
lock = threading.Lock()
slots = threading.BoundedSemaphore(2)

class Handler(BaseHTTPRequestHandler):
    def reply(self, status, data):
        body = json.dumps(data, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        origin = os.environ.get("COSMOS_ALLOWED_ORIGIN")
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urlsplit(self.path)
        if u.path != "/api/v1/stars":
            return self.reply(404, {"error":"Unknown route"})
        try:
            q = parse_qs(u.query, strict_parsing=True)
            if set(q)-{"ra","dec","radius","limit"} or any(len(v)!=1 for v in q.values()):
                raise ValueError()
            args = (float(q["ra"][0]),float(q["dec"][0]),float(q["radius"][0]),int(q.get("limit",["1000"])[0]))
            key = query_url(*args)
        except (ValueError, KeyError):
            return self.reply(400, {"error":"Invalid cone parameters"})
        with lock:
            hit = cache.get(key)
            if hit and time.monotonic()-hit[0]<3600:
                cache.move_to_end(key)
            else:
                hit = None
        if hit:
            return self.reply(200, hit[1])
        if not slots.acquire(blocking=False):
            return self.reply(503, {"error":"Provider busy; retry later"})
        try:
            data = fetch_cone(*args)
            with lock:
                cache[key] = (time.monotonic(), data)
                while len(cache)>32:
                    cache.popitem(last=False)
            self.reply(200, data)
        except Exception:
            self.reply(502, {"error":"Provider request failed"})
        finally:
            slots.release()

if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1",int(os.environ.get("PORT","8080"))),Handler).serve_forever()
