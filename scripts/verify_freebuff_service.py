#!/usr/bin/env python3
"""Smoke-test a running FreeBuffReverse gateway over HTTP.

The script intentionally uses only Python's standard library so it can run in
minimal environments. It verifies the admin login flow, embedded frontend,
FreeBuff account creation, scheduler snapshot visibility, API key creation, and
the authenticated OpenAI-compatible models endpoint.
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from http.cookiejar import CookieJar
from typing import Any


BASE_URL = os.environ.get("SERVICE_BASE", "http://127.0.0.1:30081").rstrip("/")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "admin")


class Client:
    def __init__(self, base_url: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.cookies = CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self.cookies)
        )

    def request(
        self,
        method: str,
        path: str,
        body: Any | None = None,
        headers: dict[str, str] | None = None,
        timeout: float = 10.0,
    ) -> tuple[int, bytes, str]:
        data: bytes | None = None
        request_headers = dict(headers or {})
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            request_headers.setdefault("Content-Type", "application/json")
        req = urllib.request.Request(
            self.base_url + path,
            data=data,
            headers=request_headers,
            method=method,
        )
        try:
            with self.opener.open(req, timeout=timeout) as resp:
                return resp.status, resp.read(), resp.headers.get("Content-Type", "")
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")
            raise AssertionError(f"{method} {path} -> {exc.code}: {detail}") from exc

    def json(self, method: str, path: str, body: Any | None = None) -> Any:
        status, raw, content_type = self.request(method, path, body)
        assert 200 <= status < 300, f"{method} {path} returned {status}"
        assert "application/json" in content_type, (
            f"{method} {path} returned non-json content type {content_type!r}"
        )
        return json.loads(raw.decode("utf-8"))


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def create_proxy(client: Client) -> dict[str, Any]:
    proxy = client.json(
        "POST",
        "/api/admin/freebuff/proxies",
        {
            "name": "verify-proxy",
            "proxy_url": "http://verify-user:verify-pass@127.0.0.1:65535",
            "notes": "smoke test",
        },
    )
    require(proxy.get("id"), "created proxy did not include id")
    require(proxy.get("is_active") is True, "created proxy should be active")
    require("verify-pass" not in proxy.get("url_redacted", ""), "proxy password leaked")
    return proxy


def create_account(client: Client, suffix: str, proxy_id: str | None = None) -> dict[str, Any]:
    credential = {
        "authToken": f"verify-token-{suffix}-{int(time.time())}",
        "user": {
            "id": f"verify-user-{suffix}",
            "name": f"Verify {suffix}",
            "email": f"verify-{suffix}@example.test",
        },
    }
    payload: dict[str, Any] = {
        "channel_id": "freebuff",
        "name": f"verify-{suffix}",
        "credential": json.dumps(credential),
        "session_max_concurrent_per_session": 2,
    }
    if proxy_id:
        payload["proxy_id"] = proxy_id
    account = client.json("POST", "/api/admin/accounts", payload)
    require(account.get("id"), "created account did not include id")
    require(account.get("channel_id") == "freebuff", "created account channel mismatch")
    require(account.get("is_active") is True, "created account should be active")
    if proxy_id:
        binding = account.get("proxy_binding") or {}
        require(binding.get("proxy_id") == proxy_id, "created account proxy binding mismatch")
        require(binding.get("status") == "active", "created account proxy binding inactive")
    return account


def main() -> int:
    client = Client(BASE_URL)

    status, raw, content_type = client.request("GET", "/")
    require(status == 200, f"frontend root returned {status}")
    require("text/html" in content_type, f"frontend root content type was {content_type!r}")
    require(b"FreeBuffReverse" in raw, "frontend HTML did not include FreeBuffReverse")

    login = client.json("POST", "/api/admin/login", {"password": ADMIN_PASSWORD})
    require(login.get("authenticated") is True, "admin login failed")

    me = client.json("GET", "/api/admin/me")
    require(me.get("authenticated") is True, "admin session was not authenticated")

    channels = client.json("GET", "/api/admin/channels")
    require(
        any(item.get("id") == "freebuff" for item in channels),
        "freebuff channel was not registered",
    )

    proxy = create_proxy(client)

    proxies = client.json("GET", "/api/admin/freebuff/proxies")
    require(any(item.get("id") == proxy["id"] for item in proxies), "created proxy missing from list")

    first = create_account(client, "a", proxy["id"])
    second = create_account(client, "b")
    account_ids = {first["id"], second["id"]}

    accounts = client.json("GET", "/api/admin/accounts?channel=freebuff")
    returned_ids = {item.get("id") for item in accounts}
    require(account_ids <= returned_ids, "created accounts were not returned by account list")
    account_by_id = {item.get("id"): item for item in accounts}
    require(
        (account_by_id[first["id"]].get("proxy_binding") or {}).get("proxy_id") == proxy["id"],
        "generic account list did not include proxy binding",
    )

    freebuff_accounts = client.json("GET", "/api/admin/freebuff/accounts")
    freebuff_ids = {item.get("id") for item in freebuff_accounts}
    require(account_ids <= freebuff_ids, "created accounts were not returned by FreeBuff list")
    freebuff_by_id = {item.get("id"): item for item in freebuff_accounts}
    require(
        (freebuff_by_id[first["id"]].get("proxy_binding") or {}).get("status") == "active",
        "FreeBuff account list did not include active proxy binding",
    )

    scheduler = client.json("GET", "/api/admin/freebuff/scheduler")
    require(isinstance(scheduler.get("accounts"), list), "scheduler accounts missing")
    scheduler_ids = {item.get("account_id") for item in scheduler["accounts"]}
    require(account_ids <= scheduler_ids, "scheduler did not include created accounts")
    for item in scheduler["accounts"]:
        if item.get("account_id") in account_ids:
            require(item.get("pool"), "scheduler account pool missing")
            require(item.get("state"), "scheduler account state missing")
            require("eligible" in item, "scheduler account eligibility missing")

    created_key = client.json("POST", "/api/admin/auth-keys", {"name": "verify-smoke"})
    api_key = created_key.get("key")
    require(api_key and api_key.startswith("sk-"), "auth key was not returned")

    status, model_raw, model_type = client.request(
        "GET",
        "/v1/models",
        headers={"Authorization": f"Bearer {api_key}"},
    )
    require(status == 200, f"/v1/models returned {status}")
    require("application/json" in model_type, "/v1/models did not return json")
    models = json.loads(model_raw.decode("utf-8"))
    require(isinstance(models.get("data"), list), "/v1/models data missing")
    require(len(models["data"]) > 0, "/v1/models returned no models")

    summary = {
        "base_url": BASE_URL,
        "created_proxy": proxy["id"],
        "created_accounts": sorted(account_ids),
        "scheduler_accounts": len(scheduler["accounts"]),
        "models": len(models["data"]),
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:  # noqa: BLE001 - CLI smoke tests should print exact failure.
        print(f"verify_freebuff_service failed: {exc}", file=sys.stderr)
        raise SystemExit(1)
