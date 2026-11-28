"""Malý HTTP klient nad urllib (bez závislostí)."""
from __future__ import annotations

import gzip
import http.cookiejar
import json
import time
import urllib.error
import urllib.request

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")


class HttpError(Exception):
    def __init__(self, status: int, url: str, body: str = ""):
        super().__init__(f"HTTP {status} pro {url}: {body[:200]}")
        self.status = status


class Client:
    def __init__(self, headers: dict | None = None, timeout: float = 30):
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.headers = {"User-Agent": UA, "Accept-Encoding": "gzip", **(headers or {})}
        self.timeout = timeout

    def request(self, method: str, url: str, body=None, headers: dict | None = None,
                retries: int = 2) -> bytes:
        data = None
        h = dict(self.headers)
        if headers:
            h.update(headers)
        if body is not None:
            data = json.dumps(body).encode()
            h.setdefault("Content-Type", "application/json")
        for attempt in range(retries + 1):
            req = urllib.request.Request(url, data=data, headers=h, method=method)
            try:
                with self.opener.open(req, timeout=self.timeout) as resp:
                    raw = resp.read()
                    if resp.headers.get("Content-Encoding") == "gzip":
                        raw = gzip.decompress(raw)
                    return raw
            except urllib.error.HTTPError as e:
                text = ""
                try:
                    text = e.read().decode(errors="replace")
                except Exception:
                    pass
                if e.code in (429, 500, 502, 503, 504) and attempt < retries:
                    wait = float(e.headers.get("Retry-After") or 3 * (attempt + 1))
                    time.sleep(min(wait, 30))
                    continue
                raise HttpError(e.code, url, text) from None
            except urllib.error.URLError:
                if attempt < retries:
                    time.sleep(3 * (attempt + 1))
                    continue
                raise
        raise RuntimeError("unreachable")

    def get_json(self, url: str, headers: dict | None = None):
        return json.loads(self.request("GET", url, headers=headers))

    def post_json(self, url: str, body, headers: dict | None = None):
        return json.loads(self.request("POST", url, body=body, headers=headers))
