#!/usr/bin/env python3
"""Import FreeBuff accounts by driving the official FreeBuff GitHub OAuth flow.

Input account format:

    github_user----github_password----totp_secret

The script never stores the GitHub password or TOTP seed. It stores only the
FreeBuff auth token returned by the CLI login status endpoint, plus non-secret
metadata in the existing SQLite `accounts` table.
"""

from __future__ import annotations

import argparse
import base64
import binascii
import contextlib
import datetime as dt
import hashlib
import hmac
import json
import os
import re
import secrets
import socket
import sqlite3
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Iterable


CHANNEL_ID = "freebuff"
DEFAULT_DB_PATH = os.environ.get("DB_PATH", "./freebuff-reverse.db")
DEFAULT_PROFILE_ROOT = os.environ.get(
    "FREEBUFF_LOGIN_PROFILE_ROOT",
    "./data/freebuff-login-profiles",
)
FREEBUFF_AUTH_BASE = os.environ.get("FREEBUFF_AUTH_BASE_URL", "https://freebuff.com")
CODEBUFF_BASE = os.environ.get("FREEBUFF_CODEBUFF_BASE_URL", "https://www.codebuff.com")
LOGIN_USER_AGENT = "ai-sdk/openai-compatible/2.0.42/codebuff"
CODEBUFF_USER_AGENT = "freebuff-reverse/freebuff"
FREEBUFF_LOGIN_METHOD = "github_auto"

PREMIUM_MODELS = {
    "moonshotai/kimi-k2.6",
    "deepseek/deepseek-v4-pro",
    "z-ai/glm-5.1",
}

MODEL_ALIASES = {
    "": "minimax/minimax-m2.7",
    "default": "minimax/minimax-m2.7",
    "minimax/minimax-m2.7": "minimax/minimax-m2.7",
    "minimax-m2.7": "minimax/minimax-m2.7",
    "minmax2.7": "minimax/minimax-m2.7",
    "deepseek/deepseek-v4-flash": "deepseek/deepseek-v4-flash",
    "deepseekv4flash": "deepseek/deepseek-v4-flash",
    "deepseek-v4-flash": "deepseek/deepseek-v4-flash",
    "moonshotai/kimi-k2.6": "moonshotai/kimi-k2.6",
    "kimik2.6": "moonshotai/kimi-k2.6",
    "kimi-k2.6": "moonshotai/kimi-k2.6",
    "deepseek/deepseek-v4-pro": "deepseek/deepseek-v4-pro",
    "deepseekv4pro": "deepseek/deepseek-v4-pro",
    "deepseek-v4-pro": "deepseek/deepseek-v4-pro",
    "z-ai/glm-5.1": "z-ai/glm-5.1",
    "glm-5.1": "z-ai/glm-5.1",
    "glm5.1": "z-ai/glm-5.1",
    "zai-glm-5.1": "z-ai/glm-5.1",
}


class AwaitingUserError(RuntimeError):
    """Raised when GitHub requires a human device/CAPTCHA/passkey action."""


class LoginFlowError(RuntimeError):
    """Raised for deterministic login flow failures."""


@dataclass
class AccountSpec:
    username: str
    password: str
    totp_secret: str
    source: str


@dataclass
class LoginCode:
    fingerprint_id: str
    fingerprint_hash: str
    expires_at_raw: int
    expires_at_unix: int
    login_url: str


@dataclass
class AuthResult:
    token: str
    user_id: str = ""
    name: str = ""
    email: str = ""


def log(message: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {message}", flush=True)


def tokenize_account_text(text: str) -> list[str]:
    items: list[str] = []
    normalized = text.replace("\r\n", "\n").replace("\r", "\n").replace("，", ",")
    for line in normalized.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        # Operators often paste several triples separated by commas. Passwords
        # containing commas should be supplied one per line instead.
        for item in line.split(","):
            item = item.strip()
            if item:
                items.append(item)
    return items


def parse_triple(raw: str, source: str) -> AccountSpec:
    parts = raw.strip().split("----")
    if len(parts) != 3:
        raise ValueError(f"{source}: expected github_user----github_password----totp_secret")
    username, password, totp_secret = (part.strip() for part in parts)
    if not username or not password or not totp_secret:
        raise ValueError(f"{source}: username, password and totp_secret are all required")
    totp_now(totp_secret)
    return AccountSpec(
        username=username,
        password=password,
        totp_secret=totp_secret,
        source=source,
    )


def load_account_specs(args: argparse.Namespace) -> list[AccountSpec]:
    raw_items: list[tuple[str, str]] = []
    for item in args.triples:
        raw_items.append((item, "argv"))
    for text in args.text or []:
        for item in tokenize_account_text(text):
            raw_items.append((item, "--text"))
    for file_name in args.file or []:
        if file_name == "-":
            content = sys.stdin.read()
        else:
            content = Path(file_name).read_text(encoding="utf-8")
        for item in tokenize_account_text(content):
            raw_items.append((item, file_name))
    if not raw_items and not sys.stdin.isatty():
        for item in tokenize_account_text(sys.stdin.read()):
            raw_items.append((item, "stdin"))
    if not raw_items:
        raise SystemExit("no accounts supplied")
    specs: list[AccountSpec] = []
    seen: set[str] = set()
    for index, (raw, source) in enumerate(raw_items, start=1):
        spec = parse_triple(raw, f"{source}:{index}")
        key = spec.username.lower()
        if key in seen:
            log(f"skip duplicate username={spec.username}")
            continue
        seen.add(key)
        specs.append(spec)
    return specs


def normalize_totp_secret(secret: str) -> bytes:
    compact = re.sub(r"\s+", "", secret).upper()
    compact = compact.replace("-", "")
    padding = "=" * ((8 - len(compact) % 8) % 8)
    try:
        return base64.b32decode(compact + padding, casefold=True)
    except binascii.Error as exc:
        raise ValueError("invalid TOTP secret") from exc


def totp_now(secret: str, at: int | None = None) -> str:
    key = normalize_totp_secret(secret)
    counter = int((at if at is not None else time.time()) // 30)
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return f"{code % 1_000_000:06d}"


def join_url(base: str, path: str) -> str:
    return urllib.parse.urljoin(base.rstrip("/") + "/", path.lstrip("/"))


def request_json(
    method: str,
    url: str,
    *,
    payload: Any | None = None,
    headers: dict[str, str] | None = None,
    timeout: float = 30.0,
) -> tuple[int, Any, str]:
    body = None
    req_headers = dict(headers or {})
    if payload is not None:
        body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        req_headers.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=body, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, decode_json_or_empty(raw), raw
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        return exc.code, decode_json_or_empty(raw), raw


def decode_json_or_empty(raw: str) -> Any:
    if not raw.strip():
        return {}
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return {"_raw": raw}


def freebuff_expires_at_unix(raw: int) -> int:
    return int(raw / 1000) if raw > 1_000_000_000_000 else int(raw)


def start_freebuff_login() -> LoginCode:
    fingerprint_id = "enhanced-" + secrets.token_hex(24)
    status, data, raw = request_json(
        "POST",
        join_url(FREEBUFF_AUTH_BASE, "/api/auth/cli/code"),
        payload={"fingerprintId": fingerprint_id},
        headers={"User-Agent": LOGIN_USER_AGENT},
    )
    if status < 200 or status >= 300:
        raise LoginFlowError(f"FreeBuff login code failed: status={status} body={raw[:200]}")
    if not isinstance(data, dict):
        raise LoginFlowError("FreeBuff login code returned non-object JSON")
    fingerprint_id = str(data.get("fingerprintId") or fingerprint_id)
    fingerprint_hash = str(data.get("fingerprintHash") or "")
    login_url = str(data.get("loginUrl") or "")
    expires_at_raw = int(data.get("expiresAt") or 0)
    if not fingerprint_hash or not login_url or expires_at_raw <= 0:
        raise LoginFlowError("FreeBuff login code response missing required fields")
    return LoginCode(
        fingerprint_id=fingerprint_id,
        fingerprint_hash=fingerprint_hash,
        expires_at_raw=expires_at_raw,
        expires_at_unix=freebuff_expires_at_unix(expires_at_raw),
        login_url=login_url,
    )


def login_status_url(code: LoginCode) -> str:
    query = urllib.parse.urlencode(
        {
            "fingerprintId": code.fingerprint_id,
            "fingerprintHash": code.fingerprint_hash,
            "expiresAt": str(code.expires_at_raw),
        }
    )
    return join_url(FREEBUFF_AUTH_BASE, "/api/auth/cli/status") + "?" + query


def poll_freebuff_login(code: LoginCode, deadline: float, interval: float) -> AuthResult:
    url = login_status_url(code)
    last_status = 0
    while time.time() < deadline:
        status, data, raw = request_json(
            "GET",
            url,
            headers={"User-Agent": LOGIN_USER_AGENT},
            timeout=30,
        )
        last_status = status
        if 200 <= status < 300 and isinstance(data, dict):
            result = auth_result_from_status(data)
            if result.token:
                return result
        elif status >= 500:
            log(f"FreeBuff status transient failure status={status} body={raw[:120]}")
        time.sleep(interval)
    raise TimeoutError(f"FreeBuff login status did not return authToken, last_status={last_status}")


def auth_result_from_status(data: dict[str, Any]) -> AuthResult:
    user = data.get("user") if isinstance(data.get("user"), dict) else {}
    token = first_text(data.get("authToken"), user.get("authToken"))
    return AuthResult(
        token=token,
        user_id=first_text(user.get("id"), data.get("id")),
        name=first_text(user.get("name"), data.get("name")),
        email=first_text(user.get("email"), data.get("email")),
    )


def first_text(*values: Any) -> str:
    for value in values:
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ""


def safe_profile_name(username: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9_.-]+", "_", username).strip("._-") or "github"
    digest = hashlib.sha1(username.lower().encode("utf-8")).hexdigest()[:8]
    return f"{slug}-{digest}"


def parse_proxy(proxy_url: str | None) -> dict[str, str] | None:
    if not proxy_url:
        return None
    parsed = urllib.parse.urlparse(proxy_url)
    if not parsed.scheme or not parsed.hostname:
        raise ValueError(f"invalid proxy URL: {proxy_url}")
    netloc = parsed.hostname
    if parsed.port:
        netloc += f":{parsed.port}"
    proxy: dict[str, str] = {"server": f"{parsed.scheme}://{netloc}"}
    if parsed.username:
        proxy["username"] = urllib.parse.unquote(parsed.username)
    if parsed.password:
        proxy["password"] = urllib.parse.unquote(parsed.password)
    return proxy


@contextlib.contextmanager
def browser_proxy_conf(proxy_conf: dict[str, str] | None) -> Iterable[dict[str, str] | None]:
    if not proxy_conf or not proxy_needs_local_bridge(proxy_conf):
        yield proxy_conf
        return

    bridge = start_local_proxy_bridge(proxy_conf)
    try:
        yield {"server": bridge.server}
    finally:
        bridge.close()


@dataclass
class LocalProxyBridge:
    server: str
    process: subprocess.Popen[str]
    auth_file: str

    def close(self) -> None:
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.process.kill()
        if self.auth_file:
            try:
                os.unlink(self.auth_file)
            except OSError:
                pass


def proxy_needs_local_bridge(proxy_conf: dict[str, str]) -> bool:
    server = proxy_conf.get("server", "")
    scheme = urllib.parse.urlparse(server).scheme.lower()
    return scheme in {"socks5", "socks5h"} and bool(
        proxy_conf.get("username") or proxy_conf.get("password")
    )


def start_local_proxy_bridge(proxy_conf: dict[str, str]) -> LocalProxyBridge:
    try:
        import pproxy  # noqa: F401
    except ImportError as exc:
        raise RuntimeError(
            "Authenticated SOCKS proxies require pproxy. Install scripts/freebuff_auto_login_requirements.txt."
        ) from exc

    server = proxy_conf["server"]
    parsed = urllib.parse.urlparse(server)
    if not parsed.hostname or not parsed.port:
        raise ValueError(f"invalid SOCKS proxy server: {server}")

    auth_file = tempfile.NamedTemporaryFile("w", encoding="utf-8", delete=False)
    try:
        auth_file.write(f"{proxy_conf.get('username', '')}:{proxy_conf.get('password', '')}")
        auth_file.close()
        port = free_local_port()
        remote = f"{parsed.scheme}://{parsed.hostname}:{parsed.port}##{auth_file.name}"
        listen = f"http://127.0.0.1:{port}/"
        process = subprocess.Popen(
            [sys.executable, "-m", "pproxy", "-l", listen, "-r", remote],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            text=True,
        )
        bridge = LocalProxyBridge(
            server=f"http://127.0.0.1:{port}",
            process=process,
            auth_file=auth_file.name,
        )
        try:
            wait_local_port(port, process)
        except Exception:
            bridge.close()
            raise
        log("local proxy bridge started for authenticated SOCKS proxy")
        return bridge
    except Exception:
        try:
            os.unlink(auth_file.name)
        except OSError:
            pass
        raise


def free_local_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def wait_local_port(port: int, process: subprocess.Popen[str]) -> None:
    deadline = time.time() + 5
    while time.time() < deadline:
        if process.poll() is not None:
            raise RuntimeError("local proxy bridge exited before accepting connections")
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                return
        except OSError:
            time.sleep(0.1)
    raise TimeoutError("local proxy bridge did not start")


def run_browser_login(
    spec: AccountSpec,
    code: LoginCode,
    *,
    browser: str,
    profile_root: Path,
    headless: bool,
    proxy: str | None,
    timeout_seconds: int,
    manual_timeout_seconds: int,
) -> None:
    profile_dir = profile_root / safe_profile_name(spec.username)
    profile_dir.mkdir(parents=True, exist_ok=True)
    proxy_conf = parse_proxy(proxy)
    deadline = time.time() + timeout_seconds
    with browser_proxy_conf(proxy_conf) as browser_proxy:
        if browser == "camoufox":
            run_camoufox_flow(
                spec,
                code,
                profile_dir=profile_dir,
                headless=headless,
                proxy_conf=browser_proxy,
                deadline=deadline,
                manual_timeout_seconds=manual_timeout_seconds,
            )
            return
        run_playwright_flow(
            spec,
            code,
            profile_dir=profile_dir,
            headless=headless,
            proxy_conf=browser_proxy,
            deadline=deadline,
            manual_timeout_seconds=manual_timeout_seconds,
        )


def run_camoufox_flow(
    spec: AccountSpec,
    code: LoginCode,
    *,
    profile_dir: Path,
    headless: bool,
    proxy_conf: dict[str, str] | None,
    deadline: float,
    manual_timeout_seconds: int,
) -> None:
    try:
        from camoufox.sync_api import Camoufox
    except ImportError as exc:
        raise RuntimeError(
            "Camoufox is not installed. Install scripts/freebuff_auto_login_requirements.txt "
            "and run `python -m camoufox fetch`."
        ) from exc

    kwargs: dict[str, Any] = {
        "persistent_context": True,
        "user_data_dir": str(profile_dir),
        "headless": headless,
        "humanize": True,
        "geoip": True,
    }
    if not any(profile_dir.iterdir()):
        kwargs["os"] = secrets.choice(("windows", "macos"))
    if proxy_conf:
        kwargs["proxy"] = proxy_conf
    with Camoufox(**kwargs) as ctx:
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        authorize_freebuff_login(
            ctx,
            page,
            spec,
            code,
            deadline=deadline,
            manual_timeout_seconds=manual_timeout_seconds,
        )


def run_playwright_flow(
    spec: AccountSpec,
    code: LoginCode,
    *,
    profile_dir: Path,
    headless: bool,
    proxy_conf: dict[str, str] | None,
    deadline: float,
    manual_timeout_seconds: int,
) -> None:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:
        raise RuntimeError("Playwright is not installed") from exc

    with sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(
            str(profile_dir),
            headless=headless,
            proxy=proxy_conf,
        )
        try:
            page = ctx.pages[0] if ctx.pages else ctx.new_page()
            authorize_freebuff_login(
                ctx,
                page,
                spec,
                code,
                deadline=deadline,
                manual_timeout_seconds=manual_timeout_seconds,
            )
        finally:
            ctx.close()


def authorize_freebuff_login(
    ctx: Any,
    page: Any,
    spec: AccountSpec,
    code: LoginCode,
    *,
    deadline: float,
    manual_timeout_seconds: int,
) -> None:
    del ctx
    page.goto(code.login_url, wait_until="domcontentloaded", timeout=60_000)
    settle(page, 1.0)
    log(f"FreeBuff login page loaded url={current_url(page)}")

    for _ in range(3):
        if freebuff_login_completed(page):
            log(f"FreeBuff login completed without GitHub redirect url={current_url(page)}")
            return
        if "github.com" in current_url(page):
            break
        action = click_freebuff_login_action(page)
        if action == "":
            raise LoginFlowError(f"FreeBuff GitHub login button not found at {current_url(page)}")
        state = wait_for_freebuff_or_github(page, timeout_ms=60_000)
        if state == "completed":
            log(f"FreeBuff login completed via {action} url={current_url(page)}")
            return
        if state == "github":
            break
        if action == "switch_account":
            continue
        raise LoginFlowError(f"FreeBuff did not redirect to GitHub after {action} url={current_url(page)}")

    handle_github_until_freebuff(
        page,
        spec,
        deadline=deadline,
        manual_timeout_seconds=manual_timeout_seconds,
    )


def click_freebuff_login_action(page: Any) -> str:
    if click_first(
        page,
        [
            'button:has-text("Continue as")',
            'button:has-text("Continue with this account")',
            'button:has-text("Continue")',
        ],
        timeout_ms=2_000,
    ):
        log(f"FreeBuff continue-session button clicked url={current_url(page)}")
        return "continue_session"

    if click_first(
        page,
        [
            'button:has-text("Continue with GitHub")',
            'button:has-text("Sign in with GitHub")',
            'button:has-text("Log in with GitHub")',
            'button:has-text("GitHub")',
            'a[href*="/api/auth/github"]',
            'a[href*="/auth/github"]',
            'a[href*="github.com/login/oauth"]',
        ],
        timeout_ms=3_000,
    ):
        log(f"FreeBuff GitHub auth button clicked url={current_url(page)}")
        return "github_auth"

    if click_first(
        page,
        [
            'button:has-text("Use another account")',
            'button:has-text("Sign in with another")',
            'button:has-text("Switch account")',
        ],
        timeout_ms=2_000,
    ):
        log(f"FreeBuff switch-account button clicked url={current_url(page)}")
        settle(page, 1.0)
        return "switch_account"

    return ""


def wait_for_freebuff_or_github(page: Any, *, timeout_ms: int) -> str:
    deadline = time.time() + timeout_ms / 1000
    while time.time() < deadline:
        url = current_url(page)
        if "github.com" in url:
            return "github"
        if freebuff_login_completed(page):
            return "completed"
        settle(page, 0.5)
    return ""


def freebuff_login_completed(page: Any) -> bool:
    url = current_url(page)
    if "freebuff.com/onboard" in url:
        return True
    try:
        body = page.locator("body").inner_text(timeout=1_000)
    except Exception:
        body = ""
    text = body.lower()
    return "login successful" in text or "successfully logged in" in text


def handle_github_until_freebuff(
    page: Any,
    spec: AccountSpec,
    *,
    deadline: float,
    manual_timeout_seconds: int,
) -> None:
    submitted_password = False
    submitted_totp = False
    while time.time() < deadline:
        url = current_url(page)
        if "github.com" not in url:
            log(f"GitHub flow left github.com url={url}")
            return

        if is_visible(page, "#login_field", timeout_ms=1_500):
            if submitted_password:
                message = read_flash(page) or "GitHub login form remained after submit"
                raise LoginFlowError(message)
            page.fill("#login_field", spec.username)
            settle(page, 0.3)
            page.fill("#password", spec.password)
            settle(page, 0.3)
            page.click('input[name="commit"]', timeout=8_000)
            submitted_password = True
            log("GitHub password form submitted")
            wait_for_url_contains(
                page,
                [
                    "two-factor",
                    "verified-device",
                    "login/oauth/authorize",
                    "sessions/trusted_device",
                    "sessions/passkey",
                    "freebuff.com",
                ],
                timeout_ms=30_000,
            )
            continue

        if "verified-device" in url:
            log("GitHub requires device email verification")
            if manual_timeout_seconds <= 0:
                raise AwaitingUserError("GitHub requires device email verification")
            if not wait_for_url_leaves(page, "verified-device", timeout_ms=manual_timeout_seconds * 1000):
                raise AwaitingUserError("GitHub device verification timed out")
            continue

        if "two-factor" in url or "sessions/two-factor" in url:
            log("GitHub TOTP page detected")
            if submitted_totp:
                message = read_flash(page) or "GitHub TOTP page remained after submit"
                raise LoginFlowError(message)
            if not submit_github_totp(page, spec, timeout_ms=15_000):
                raise LoginFlowError("GitHub TOTP input not found")
            submitted_totp = True
            wait_for_url_leaves(page, "two-factor", timeout_ms=30_000)
            continue

        if "sessions/passkey" in url or "sessions/trusted_device" in url:
            log(f"GitHub device/passkey page detected url={url}")
            if click_first(
                page,
                [
                    'button:has-text("Skip")',
                    'a:has-text("Skip")',
                    'button:has-text("Not now")',
                    'a:has-text("Not now")',
                    'button:has-text("Remind me later")',
                    'a:has-text("Remind me later")',
                ],
                timeout_ms=2_000,
            ):
                settle(page, 1.0)
                continue
            raise AwaitingUserError("GitHub requires passkey/trusted-device interaction")

        if handle_github_2fa_settings_check(page, spec):
            continue

        if "login/oauth/authorize" in url:
            log("GitHub OAuth authorize page detected")
            log(debug_page_summary(page, "oauth-before-click"))
            if not click_first(
                page,
                [
                    'button[name="authorize"][value="1"]',
                    'input[name="authorize"][value="1"]',
                    'button:has-text("Authorize")',
                    'button:has-text("授权")',
                    'button:has-text("Continue")',
                    'button:has-text("Confirm")',
                    'button:has-text("Allow")',
                    'input[type="submit"][value*="Authorize"]',
                    'input[type="submit"][value*="Continue"]',
                    'input[type="submit"][value*="Confirm"]',
                ],
                timeout_ms=8_000,
            ):
                if "github.com" not in current_url(page):
                    log(f"GitHub flow left github.com url={current_url(page)}")
                    return
                log(debug_page_summary(page, "oauth-authorize"))
                raise LoginFlowError("GitHub OAuth authorize button not found")
            log("GitHub OAuth authorize clicked")
            if wait_for_url_leaves(page, "login/oauth/authorize", timeout_ms=30_000):
                continue
            log(debug_page_summary(page, "oauth-after-click"))
            if handle_github_password_confirmation(page, spec):
                wait_for_url_leaves(page, "login/oauth/authorize", timeout_ms=30_000)
                continue
            raise LoginFlowError("GitHub OAuth authorize click did not leave authorize page")
            continue

        flash = read_flash(page)
        if flash and ("incorrect" in flash.lower() or "password" in flash.lower()):
            raise LoginFlowError(f"GitHub login rejected: {flash}")

        settle(page, 1.0)
    raise TimeoutError("browser login flow timed out")


def current_url(page: Any) -> str:
    try:
        return redact_url_for_log(str(page.url))
    except Exception as exc:
        return f"<unavailable:{exc.__class__.__name__}>"


def redact_url_for_log(value: str) -> str:
    sensitive = {"auth_code", "code", "token", "authtoken", "fingerprinthash"}
    try:
        parsed = urllib.parse.urlsplit(value)
    except Exception:
        return value
    if not parsed.query:
        return value
    pairs = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
    changed = False
    redacted: list[tuple[str, str]] = []
    for key, item in pairs:
        if key.lower() in sensitive:
            redacted.append((key, "[redacted]"))
            changed = True
        else:
            redacted.append((key, item))
    if not changed:
        return value
    return urllib.parse.urlunsplit(
        (
            parsed.scheme,
            parsed.netloc,
            parsed.path,
            urllib.parse.urlencode(redacted),
            parsed.fragment,
        )
    )


def settle(page: Any, seconds: float) -> None:
    page.wait_for_timeout(int(seconds * 1000))


def is_visible(page: Any, selector: str, *, timeout_ms: int) -> bool:
    try:
        page.locator(selector).first.wait_for(state="visible", timeout=timeout_ms)
        return True
    except Exception:
        return False


def first_visible_selector(page: Any, selectors: Iterable[str], *, timeout_ms: int) -> str:
    for selector in selectors:
        if is_visible(page, selector, timeout_ms=timeout_ms):
            return selector
    return ""


def click_first(page: Any, selectors: Iterable[str], *, timeout_ms: int) -> bool:
    for selector in selectors:
        try:
            page.locator(selector).first.click(timeout=timeout_ms)
            return True
        except Exception:
            continue
    return False


def wait_for_url_contains(page: Any, needles: list[str], *, timeout_ms: int) -> bool:
    try:
        page.wait_for_url(lambda url: any(needle in str(url) for needle in needles), timeout=timeout_ms)
        return True
    except Exception:
        url = current_url(page)
        return any(needle in url for needle in needles)


def wait_for_url_leaves(page: Any, needle: str, *, timeout_ms: int) -> bool:
    try:
        page.wait_for_url(lambda url: needle not in str(url), timeout=timeout_ms)
        return True
    except Exception:
        return needle not in current_url(page)


def read_flash(page: Any) -> str:
    for selector in (".flash-error", ".js-flash-alert", '[role="alert"]'):
        try:
            text = page.locator(selector).first.inner_text(timeout=1_500).strip()
            if text:
                return text
        except Exception:
            continue
    return ""


def submit_github_totp(page: Any, spec: AccountSpec, *, timeout_ms: int) -> bool:
    selector = first_visible_selector(
        page,
        [
            "#app_totp",
            'input[name="app_otp"]',
            'input[name="otp"]',
            'input[name="totp"]',
            'input[autocomplete="one-time-code"]',
            'input[inputmode="numeric"]',
            'input[type="tel"]',
            'input[type="text"]',
        ],
        timeout_ms=timeout_ms,
    )
    if selector == "":
        return False
    page.fill(selector, totp_now(spec.totp_secret))
    if not click_first(
        page,
        [
            'button:has-text("Verify")',
            'button:has-text("Continue")',
            'button:has-text("Confirm")',
            'button:has-text("Submit")',
            'input[type="submit"][value*="Verify"]',
            'input[type="submit"][value*="Continue"]',
            'input[type="submit"][value*="Confirm"]',
            'button[type="submit"]',
            'input[type="submit"]',
        ],
        timeout_ms=3_000,
    ):
        page.keyboard.press("Enter")
    log("GitHub TOTP submitted")
    return True


def handle_github_2fa_settings_check(page: Any, spec: AccountSpec) -> bool:
    try:
        body = page.locator("body").inner_text(timeout=1_000)
    except Exception:
        body = ""
    if "Verify your two-factor authentication" not in body and "skip 2FA verification" not in body:
        return False
    log("GitHub 2FA settings verification prompt detected")
    if submit_github_totp(page, spec, timeout_ms=2_000):
        settle(page, 1.0)
        return True
    if not click_first(
        page,
        [
            'button:has-text("skip 2FA verification")',
            'button:has-text("Skip 2FA verification")',
            'button:has-text("Skip")',
            'a:has-text("skip 2FA verification")',
            'a:has-text("Skip 2FA verification")',
            'a:has-text("Skip")',
            'button:has-text("Not now")',
            'a:has-text("Not now")',
            'button:has-text("Remind me later")',
            'a:has-text("Remind me later")',
            'button:has-text("Ask me later")',
            'a:has-text("Ask me later")',
            'input[type="submit"][value*="skip"]',
            'input[type="submit"][value*="Skip"]',
        ],
        timeout_ms=3_000,
    ):
        log(debug_page_summary(page, "2fa-settings-check"))
        raise AwaitingUserError("GitHub 2FA settings verification prompt could not be skipped")
    log("GitHub 2FA settings verification skipped")
    settle(page, 1.0)
    return True


def handle_github_password_confirmation(page: Any, spec: AccountSpec) -> bool:
    password_selectors = [
        "#sudo_password",
        'input[name="sudo_password"]',
        'input[name="password"]',
        'input[type="password"]',
    ]
    target = ""
    for selector in password_selectors:
        if is_visible(page, selector, timeout_ms=1_000):
            target = selector
            break
    if not target:
        return False
    log("GitHub password confirmation page detected")
    page.fill(target, spec.password)
    if not click_first(
        page,
        [
            'button:has-text("Confirm")',
            'button:has-text("Authorize")',
            'button:has-text("Continue")',
            'input[type="submit"][value*="Confirm"]',
            'input[type="submit"][value*="Authorize"]',
            'button[type="submit"]',
            'input[type="submit"]',
        ],
        timeout_ms=3_000,
    ):
        page.keyboard.press("Enter")
    log("GitHub password confirmation submitted")
    return True


def debug_page_summary(page: Any, label: str) -> str:
    try:
        data = page.evaluate(
            """
            () => {
              const text = document.body ? document.body.innerText || '' : '';
              const controls = Array.from(document.querySelectorAll('button,input[type=submit],a[role=button],a'))
                .slice(0, 30)
                .map((el) => ({
                  tag: el.tagName.toLowerCase(),
                  type: el.getAttribute('type') || '',
                  name: el.getAttribute('name') || '',
                  value: el.getAttribute('value') || '',
                  text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 120),
                  visible: !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length),
                }))
                .filter((el) => el.visible || el.text || el.value || el.name);
              return { text: text.slice(0, 500), controls };
            }
            """
        )
        return f"debug {label} url={current_url(page)} summary={json.dumps(data, ensure_ascii=False)}"
    except Exception as exc:
        return f"debug {label} failed={exc.__class__.__name__}:{exc} url={current_url(page)}"


def open_db(path: str) -> sqlite3.Connection:
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    apply_schema(conn)
    apply_additive_migrations(conn)
    return conn


def apply_schema(conn: sqlite3.Connection) -> None:
    schema_path = Path(__file__).resolve().parents[1] / "internal" / "storage" / "schema.sql"
    if schema_path.exists():
        conn.executescript(schema_path.read_text(encoding="utf-8"))
        conn.commit()


def apply_additive_migrations(conn: sqlite3.Connection) -> None:
    migrations = [
        ("request_logs", "tokens_in", "INTEGER"),
        ("request_logs", "tokens_out", "INTEGER"),
        ("request_logs", "stream", "INTEGER NOT NULL DEFAULT 0"),
        ("request_logs", "selection_key", "TEXT"),
        ("request_logs", "model", "TEXT"),
        ("accounts", "quota_total", "INTEGER"),
        ("accounts", "quota_period", "TEXT"),
        ("accounts", "quota_used", "INTEGER NOT NULL DEFAULT 0"),
        ("accounts", "quota_period_start", "INTEGER"),
    ]
    for table, column, typ in migrations:
        if table_exists(conn, table) and not column_exists(conn, table, column):
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {typ}")
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_logs_model_time "
        "ON request_logs(model, created_at DESC)"
    )
    conn.commit()


def table_exists(conn: sqlite3.Connection, table: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        (table,),
    ).fetchone()
    return row is not None


def column_exists(conn: sqlite3.Connection, table: str, column: str) -> bool:
    rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return any(row["name"] == column for row in rows)


def upsert_account(
    conn: sqlite3.Connection,
    spec: AccountSpec,
    result: AuthResult,
    code: LoginCode,
    *,
    priority: int,
    rpm_limit: int | None,
    proxy_id: str | None,
) -> tuple[str, bool]:
    now = int(time.time())
    name = first_text(result.name, result.email, spec.username)
    metadata = {
        "auth_method": FREEBUFF_LOGIN_METHOD,
        "github_login": spec.username,
        "freebuff_fingerprint_id": code.fingerprint_id,
        "freebuff_auto_login_imported_at": now,
    }
    if result.user_id:
        metadata["github_user_id"] = result.user_id
    if result.name:
        metadata["github_user_name"] = result.name
    if result.email:
        metadata["github_user_email"] = result.email
    if proxy_id:
        metadata["proxy_id"] = proxy_id

    existing = find_existing_account(conn, spec.username, result)
    if existing:
        existing_metadata = parse_json_object(existing["metadata_json"])
        existing_metadata.update(metadata)
        conn.execute(
            """
            UPDATE accounts
               SET name = ?,
                   credential_enc = ?,
                   is_active = 1,
                   metadata_json = ?,
                   updated_at = ?
             WHERE id = ?
            """,
            (
                name,
                result.token,
                json.dumps(existing_metadata, separators=(",", ":"), sort_keys=True),
                now,
                existing["id"],
            ),
        )
        conn.commit()
        return str(existing["id"]), False

    account_id = secrets.token_hex(12)
    conn.execute(
        """
        INSERT INTO accounts (
            id, channel_id, name, credential_enc, priority, rpm_limit,
            quota_total, quota_period, quota_used, quota_period_start,
            is_active, metadata_json, created_at, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        (
            account_id,
            CHANNEL_ID,
            name,
            result.token,
            priority,
            rpm_limit,
            None,
            None,
            0,
            None,
            1,
            json.dumps(metadata, separators=(",", ":"), sort_keys=True),
            now,
            now,
        ),
    )
    conn.commit()
    return account_id, True


def find_existing_account(
    conn: sqlite3.Connection,
    github_login: str,
    result: AuthResult,
) -> sqlite3.Row | None:
    if result.token:
        row = conn.execute(
            "SELECT id, name, metadata_json FROM accounts "
            "WHERE channel_id = ? AND credential_enc = ?",
            (CHANNEL_ID, result.token),
        ).fetchone()
        if row:
            return row

    rows = conn.execute(
        "SELECT id, name, metadata_json FROM accounts WHERE channel_id = ?",
        (CHANNEL_ID,),
    ).fetchall()
    login_lower = github_login.lower()
    for row in rows:
        metadata = parse_json_object(row["metadata_json"])
        if str(metadata.get("github_login", "")).lower() == login_lower:
            return row
        if result.user_id and metadata.get("github_user_id") == result.user_id:
            return row
        if result.email and str(metadata.get("github_user_email", "")).lower() == result.email.lower():
            return row
        if str(row["name"]).lower() == login_lower:
            return row
    return None


def parse_json_object(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, str) or not raw.strip():
        return {}
    try:
        decoded = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return decoded if isinstance(decoded, dict) else {}


def refresh_freebuff_state(conn: sqlite3.Connection, account_id: str, token: str) -> None:
    status, data, raw = request_json(
        "GET",
        join_url(CODEBUFF_BASE, "/api/v1/freebuff/session"),
        headers={
            "Authorization": "Bearer " + token,
            "User-Agent": CODEBUFF_USER_AGENT,
            "Content-Type": "application/json",
        },
        timeout=30,
    )
    if status < 200 or status >= 300:
        raise LoginFlowError(f"FreeBuff session refresh failed: status={status} body={raw[:200]}")
    if not isinstance(data, dict):
        raise LoginFlowError("FreeBuff session refresh returned non-object JSON")
    persist_freebuff_state(conn, account_id, data)


def persist_freebuff_state(conn: sqlite3.Connection, account_id: str, payload: dict[str, Any]) -> None:
    now = int(time.time())
    raw_json = json.dumps(redact_secrets(payload), separators=(",", ":"), sort_keys=True)
    user = payload.get("user") if isinstance(payload.get("user"), dict) else {}
    conn.execute(
        """
        INSERT INTO freebuff_account_state (
            account_id, upstream_user_id, email, access_tier, last_sync_at, raw_json
        ) VALUES (?,?,?,?,?,?)
        ON CONFLICT(account_id) DO UPDATE SET
            upstream_user_id = excluded.upstream_user_id,
            email = excluded.email,
            access_tier = excluded.access_tier,
            last_sync_at = excluded.last_sync_at,
            raw_json = excluded.raw_json
        """,
        (
            account_id,
            first_text(user.get("id"), payload.get("userId")),
            first_text(user.get("email"), payload.get("email")),
            first_text(payload.get("accessTier")),
            now,
            raw_json,
        ),
    )
    for limit in iter_rate_limits(payload):
        upsert_quota(conn, account_id, now, limit)
    instance_id = first_text(payload.get("instanceId"))
    if instance_id:
        upsert_upstream_session(conn, account_id, now, payload, raw_json)
    conn.commit()


def iter_rate_limits(payload: dict[str, Any]) -> list[dict[str, Any]]:
    limits: dict[str, dict[str, Any]] = {}
    rate_limit = payload.get("rateLimit")
    if isinstance(rate_limit, dict):
        model = canonical_model(first_text(rate_limit.get("model")))
        if model:
            copied = dict(rate_limit)
            copied["model"] = model
            limits[model] = copied
    by_model = payload.get("rateLimitsByModel")
    if isinstance(by_model, dict):
        for key, value in by_model.items():
            if not isinstance(value, dict):
                continue
            copied = dict(value)
            model = canonical_model(first_text(copied.get("model"), key))
            if model:
                copied["model"] = model
                limits[model] = copied
    return list(limits.values())


def canonical_model(model: str) -> str:
    return MODEL_ALIASES.get(model.strip().lower(), model.strip())


def quota_group_for_model(model: str) -> str:
    return "premium_shared" if canonical_model(model) in PREMIUM_MODELS else "unlimited"


def upsert_quota(
    conn: sqlite3.Connection,
    account_id: str,
    updated_at: int,
    limit: dict[str, Any],
) -> None:
    model = canonical_model(first_text(limit.get("model")))
    raw_json = json.dumps(redact_secrets(limit), separators=(",", ":"), sort_keys=True)
    conn.execute(
        """
        INSERT INTO freebuff_quota_snapshots (
            account_id, quota_group, model, limit_count, recent_count, period,
            reset_timezone, reset_at, window_hours, updated_at, raw_json
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(account_id, quota_group, model) DO UPDATE SET
            limit_count = excluded.limit_count,
            recent_count = excluded.recent_count,
            period = excluded.period,
            reset_timezone = excluded.reset_timezone,
            reset_at = excluded.reset_at,
            window_hours = excluded.window_hours,
            updated_at = excluded.updated_at,
            raw_json = excluded.raw_json
        """,
        (
            account_id,
            quota_group_for_model(model),
            model,
            positive_int_or_none(limit.get("limit")),
            float_or_zero(limit.get("recentCount")),
            first_text(limit.get("period")),
            first_text(limit.get("resetTimeZone")),
            parse_provider_unix(limit.get("resetAt")),
            positive_int_or_none(limit.get("windowHours")),
            updated_at,
            raw_json,
        ),
    )


def upsert_upstream_session(
    conn: sqlite3.Connection,
    account_id: str,
    updated_at: int,
    payload: dict[str, Any],
    raw_json: str,
) -> None:
    model = canonical_model(first_text(payload.get("model")))
    status = first_text(payload.get("status")) or "active"
    ended_at = updated_at if status in {"ended", "superseded"} else None
    conn.execute(
        """
        INSERT INTO freebuff_upstream_sessions (
            instance_id, account_id, local_session_id, model, quota_group, status,
            admitted_at, expires_at, remaining_ms, ended_at, updated_at, raw_json
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(instance_id) DO UPDATE SET
            account_id = excluded.account_id,
            local_session_id = excluded.local_session_id,
            model = excluded.model,
            quota_group = excluded.quota_group,
            status = excluded.status,
            admitted_at = excluded.admitted_at,
            expires_at = excluded.expires_at,
            remaining_ms = excluded.remaining_ms,
            ended_at = excluded.ended_at,
            updated_at = excluded.updated_at,
            raw_json = excluded.raw_json
        """,
        (
            first_text(payload.get("instanceId")),
            account_id,
            None,
            model,
            quota_group_for_model(model),
            status,
            parse_provider_unix(payload.get("admittedAt")),
            parse_provider_unix(payload.get("expiresAt")),
            positive_int_or_none(payload.get("remainingMs")),
            ended_at,
            updated_at,
            raw_json,
        ),
    )


def positive_int_or_none(value: Any) -> int | None:
    try:
        number = int(float(value))
    except (TypeError, ValueError):
        return None
    return number if number > 0 else None


def float_or_zero(value: Any) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def parse_provider_unix(value: Any) -> int | None:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        number = int(value)
        return int(number / 1000) if number > 1_000_000_000_000 else number
    if not isinstance(value, str) or not value.strip():
        return None
    raw = value.strip()
    try:
        if raw.isdigit():
            return parse_provider_unix(int(raw))
        parsed = dt.datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=dt.timezone.utc)
        return int(parsed.timestamp())
    except ValueError:
        return None


def redact_secrets(value: Any) -> Any:
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for key, item in value.items():
            lower = str(key).lower()
            if any(marker in lower for marker in ("token", "password", "secret", "credential")):
                out[key] = "[redacted]"
            else:
                out[key] = redact_secrets(item)
        return out
    if isinstance(value, list):
        return [redact_secrets(item) for item in value]
    return value


def process_account(args: argparse.Namespace, conn: sqlite3.Connection, spec: AccountSpec) -> dict[str, Any]:
    started_at = time.time()
    log(f"account={spec.username} start FreeBuff login")
    code = start_freebuff_login()
    deadline = min(started_at + args.timeout, code.expires_at_unix - 5)
    run_browser_login(
        spec,
        code,
        browser=args.browser,
        profile_root=Path(args.profile_root),
        headless=args.headless,
        proxy=args.proxy,
        timeout_seconds=max(1, int(deadline - time.time())),
        manual_timeout_seconds=args.manual_timeout,
    )
    auth = poll_freebuff_login(code, deadline=deadline, interval=args.poll_interval)
    account_id, created = upsert_account(
        conn,
        spec,
        auth,
        code,
        priority=args.priority,
        rpm_limit=args.rpm_limit,
        proxy_id=args.proxy_id,
    )
    refreshed = False
    if not args.skip_refresh:
        refresh_freebuff_state(conn, account_id, auth.token)
        refreshed = True
    elapsed_ms = int((time.time() - started_at) * 1000)
    status = "created" if created else "updated"
    log(f"account={spec.username} {status} id={account_id} refreshed={refreshed}")
    return {
        "username": spec.username,
        "account_id": account_id,
        "status": status,
        "refreshed": refreshed,
        "elapsed_ms": elapsed_ms,
    }


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Login FreeBuff through GitHub OAuth and import auth tokens into SQLite."
    )
    parser.add_argument("triples", nargs="*", help="github_user----github_password----totp_secret")
    parser.add_argument("--text", action="append", help="Account triple text. Can be repeated.")
    parser.add_argument("--file", action="append", help="File containing one triple per line; use - for stdin.")
    parser.add_argument("--db", default=DEFAULT_DB_PATH, help=f"SQLite DB path. Default: {DEFAULT_DB_PATH}")
    parser.add_argument(
        "--profile-root",
        default=DEFAULT_PROFILE_ROOT,
        help=f"Persistent browser profile root. Default: {DEFAULT_PROFILE_ROOT}",
    )
    parser.add_argument("--browser", choices=("camoufox", "playwright"), default="camoufox")
    parser.add_argument("--proxy", help="Optional proxy URL, e.g. http://127.0.0.1:7897")
    parser.add_argument("--proxy-id", help="Proxy pool entry ID to bind imported accounts to.")
    parser.add_argument("--headless", dest="headless", action="store_true", default=True)
    parser.add_argument("--headed", dest="headless", action="store_false")
    parser.add_argument("--timeout", type=int, default=240, help="Per-account timeout seconds.")
    parser.add_argument("--poll-interval", type=float, default=2.0)
    parser.add_argument("--manual-timeout", type=int, default=0, help="Seconds to wait for manual device verification.")
    parser.add_argument("--priority", type=int, default=50)
    parser.add_argument("--rpm-limit", type=int)
    parser.add_argument("--skip-refresh", action="store_true", help="Skip initial /freebuff/session refresh.")
    parser.add_argument("--dry-run", action="store_true", help="Validate input only; do not open browser or DB.")
    parser.add_argument("--json", action="store_true", help="Print machine-readable summary JSON.")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_arg_parser().parse_args(argv)
    try:
        specs = load_account_specs(args)
    except Exception as exc:
        print(f"input error: {exc}", file=sys.stderr)
        return 2

    if args.dry_run:
        summary = {
            "status": "dry_run_ok",
            "accounts": [{"username": spec.username, "source": spec.source} for spec in specs],
        }
        print(json.dumps(summary, ensure_ascii=False, indent=2) if args.json else summary["status"])
        return 0

    results: list[dict[str, Any]] = []
    failures: list[dict[str, Any]] = []
    with open_db(args.db) as conn:
        for spec in specs:
            try:
                results.append(process_account(args, conn, spec))
            except AwaitingUserError as exc:
                log(f"account={spec.username} awaiting_user error={exc}")
                failures.append({"username": spec.username, "status": "awaiting_user", "error": str(exc)})
            except Exception as exc:
                log(f"account={spec.username} failed error={exc}")
                failures.append({"username": spec.username, "status": "failed", "error": str(exc)})

    summary = {
        "status": "ok" if not failures else "partial_failed",
        "imported": results,
        "failures": failures,
    }
    if args.json:
        print(json.dumps(summary, ensure_ascii=False, indent=2))
    else:
        log(f"done imported={len(results)} failed={len(failures)}")
    return 0 if not failures else 1


if __name__ == "__main__":
    raise SystemExit(main())
