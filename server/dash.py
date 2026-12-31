"""
Private dashboard for Aryaman: login, data proxy and text log.

Login is two steps. Step 1 is the password (checked against a scrypt hash that
lives only in an environment variable). Step 2 is a 6-digit code texted by
iMessage; it is only asked on a device that has not been trusted yet. A trusted
device is remembered for 30 days by a signed cookie. Signing in still needs the
password every time a session ends.

The dashboard's data is NOT in this repo. It lives in a separate private
GitHub repo that this server reaches with a token for that one repo. The server
writes these there: data/done.json (the ticks on saved ideas and packing),
data/asks.json (sentences typed into the bar on Home, which the texting assistant
reads and answers in the same file), data/pages/ (the text of links in those
sentences, because most sites are blocked where the assistant runs), data/plan.json (the planner) and data/board/
(vision board pictures). Everything else it only reads. With a
read-only token, ticks stay on each device and the bar says it can't send.

Environment variables (Render):
  DASH_PASSWORD_HASH   output of make_hash.py
  SESSION_SECRET       long random string; signs the cookies
  INKBOX_API_KEY       lets the server send the code text and read the text log
  INKBOX_IDENTITY_ID   the assistant's identity id (default is baked in below)
  ALLOWED_NUMBER       the owner's phone, E.164 (also used by the webhook relay)
  GH_DATA_REPO         "owner/name" of the private data repo
  GH_DATA_TOKEN        fine-grained token, Contents: read and write, that one repo
  GH_DATA_BRANCH       default "main"
Testing only: DATA_DIR (read data files from a folder), INKBOX_BASE, GH_API_BASE.
"""

import base64
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

from flask import Blueprint, abort, jsonify, make_response, redirect, request, send_from_directory

import pages

log = logging.getLogger("dash")
bp = Blueprint("dash", __name__)
WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")

DATA_NAMES = {"deadlines", "feed", "morning", "control", "usage", "courses", "grades", "calendar", "outfit", "ideas", "misc", "packing", "done", "asks", "plan"}
DEFAULT_IDENTITY = "e8928d81-869d-4ad7-a3f0-081114560f13"

SESSION_TTL = 12 * 3600          # a signed-in session lasts 12 hours
DEVICE_TTL = 30 * 24 * 3600      # a trusted device lasts 30 days
CODE_TTL = 300                   # a texted code works for 5 minutes
CODE_TRIES = 5
IP_FAILS, IP_WINDOW = 5, 15 * 60          # 5 wrong tries per IP, then a 15-minute lock
ALL_FAILS, ALL_WINDOW = 20, 3600          # 20 wrong tries from anywhere in an hour locks everyone for a while
SENDS_MAX, SENDS_WINDOW = 3, 15 * 60      # at most 3 code texts per 15 minutes

_lock = threading.Lock()
_ip_fails = {}
_all_fails = []
_sends = []
_challenges = {}
_cache = {}
_textlog_params = None   # set once we learn this Inkbox key needs agent_identity_id
start_assistant = None   # set by app.py: starts the texting assistant, or None if it isn't connected
stats = {"logins": 0, "code_sent": 0, "send_errors": 0, "last_send_error": None, "blocked": 0}


def cfg(name, default=""):
    return os.environ.get(name, default)


def enabled():
    return bool(cfg("DASH_PASSWORD_HASH") and cfg("SESSION_SECRET"))


# ---------- signed tokens ----------

def _b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _unb64(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _sign(payload):
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    sig = _b64(hmac.new(cfg("SESSION_SECRET").encode(), body.encode(), hashlib.sha256).digest())
    return f"{body}.{sig}"


def _unsign(token):
    try:
        body, sig = token.split(".", 1)
        good = _b64(hmac.new(cfg("SESSION_SECRET").encode(), body.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, good):
            return None
        data = json.loads(_unb64(body))
        if not isinstance(data, dict) or data.get("exp", 0) < time.time():
            return None
        return data
    except Exception:
        return None


def _cookie(resp, name, value, ttl, path="/"):
    resp.set_cookie(name, value, max_age=ttl, httponly=True, secure=request.is_secure,
                    samesite="Lax", path=path)


def _client_ip():
    """First X-Forwarded-For entry (Render puts the visitor there), else the socket address."""
    xff = request.headers.get("X-Forwarded-For", "")
    return (xff.split(",")[0].strip() if xff else request.remote_addr) or "?"


def _signed_in():
    s = _unsign(request.cookies.get("sess", ""))
    return bool(s and s.get("k") == "sess")


def _trusted():
    d = _unsign(request.cookies.get("dev", ""))
    return bool(d and d.get("k") == "dev")


# ---------- password ----------

def _check_password(pw):
    """Hash format: scrypt$N$r$p$salt_b64$hash_b64 (see make_hash.py)."""
    try:
        scheme, n, r, p, salt, want = cfg("DASH_PASSWORD_HASH").split("$")
        if scheme != "scrypt":
            return False
        got = hashlib.scrypt(pw.encode(), salt=_unb64(salt), n=int(n), r=int(r), p=int(p),
                             dklen=len(_unb64(want)), maxmem=128 * 1024 * 1024)
        return hmac.compare_digest(got, _unb64(want))
    except Exception:
        log.exception("password check failed")
        return False


# ---------- rate limits ----------

def _prune(lst, window):
    cut = time.time() - window
    lst[:] = [t for t in lst if t > cut]


def _locked(ip):
    with _lock:
        _prune(_all_fails, ALL_WINDOW)
        mine = _ip_fails.setdefault(ip, [])
        _prune(mine, IP_WINDOW)
        return len(mine) >= IP_FAILS or len(_all_fails) >= ALL_FAILS


def _fail(ip):
    with _lock:
        _ip_fails.setdefault(ip, []).append(time.time())
        _all_fails.append(time.time())


def _ok(ip):
    with _lock:
        _ip_fails.pop(ip, None)


# ---------- Inkbox ----------

def _inkbox(method, path, body=None, params=None):
    base = cfg("INKBOX_BASE", "https://inkbox.ai/api/v1").rstrip("/")
    url = base + path + ("?" + urllib.parse.urlencode(params, doseq=True) if params else "")
    data = json.dumps(body).encode() if body is not None else None
    headers = {"X-API-Key": cfg("INKBOX_API_KEY"), "Accept": "application/json"}
    if data:
        headers["Content-Type"] = "application/json"
        headers["Idempotency-Key"] = uuid.uuid4().hex
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=15) as resp:
        raw = resp.read()
        return json.loads(raw) if raw else {}


def _send_code(code):
    """Text the code to the owner. Returns None on success or a short error."""
    text = (f"Dashboard sign-in code: {code}. It works for 5 minutes. "
            "If you didn't ask for it, ignore this and text 'pause everything'.")
    try:
        # Inkbox: body is {"to", "text"}; the identity goes in the query string.
        _inkbox("POST", "/imessage/messages", {"to": cfg("ALLOWED_NUMBER"), "text": text},
                params={"agent_identity_id": cfg("INKBOX_IDENTITY_ID", DEFAULT_IDENTITY)})
        return None
    except urllib.error.HTTPError as e:
        detail = e.read()[:160].decode("utf-8", "replace").replace(code, "******")
        return f"HTTP {e.code} {detail}"
    except Exception as e:  # network error
        return str(e).replace(code, "******")[:200]


def _items(obj, *keys):
    if isinstance(obj, list):
        return obj
    if isinstance(obj, dict):
        for k in keys + ("data", "items", "results"):
            if isinstance(obj.get(k), list):
                return obj[k]
    return []


# ---------- request guards ----------

@bp.before_request
def _guard():
    if request.method == "POST":
        site = request.headers.get("Sec-Fetch-Site")
        origin = request.headers.get("Origin")
        if site and site not in ("same-origin", "none"):
            abort(403)
        if origin and urllib.parse.urlparse(origin).netloc != request.host:
            abort(403)


@bp.after_request
def _headers(resp):
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "no-referrer"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; "
        "connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
    if request.is_secure:
        resp.headers["Strict-Transport-Security"] = "max-age=31536000"
    if request.path.startswith("/api/") or request.path in ("/dashboard", "/login"):
        kept = request.method == "GET" and request.path.startswith("/api/board/") and resp.status_code == 200
        resp.headers["Cache-Control"] = "private, max-age=604800" if kept else "no-store"
    return resp


def _need_login():
    if request.path.startswith("/api/"):
        return jsonify(error="Sign in first."), 401
    return redirect("/login")


# ---------- pages and static files ----------

@bp.get("/login")
def login_page():
    if _signed_in():
        return redirect("/dashboard")
    return send_from_directory(WEB, "login.html")


@bp.get("/dashboard")
def dashboard_page():
    if not _signed_in():
        return redirect("/login")
    return send_from_directory(WEB, "dashboard.html")


@bp.get("/<any(css,js,fonts,assets):folder>/<path:name>")
def static_files(folder, name):
    # Pages link CSS and JS with ?v=<version>, so those copies never go stale; anything else is re-checked.
    return send_from_directory(os.path.join(WEB, folder), name, max_age=31536000 if request.args.get("v") else 0)


# ---------- auth API ----------

def _begin_session(resp, device_token=None):
    _cookie(resp, "sess", _sign({"k": "sess", "exp": time.time() + SESSION_TTL}), SESSION_TTL)
    if device_token:
        _cookie(resp, "dev", device_token, DEVICE_TTL)
    return resp


@bp.post("/api/login")
def api_login():
    if not enabled():
        return jsonify(error="Login isn't set up yet."), 503
    ip = _client_ip()
    if _locked(ip):
        stats["blocked"] += 1
        return jsonify(error="Too many attempts. Try again in 15 minutes."), 429
    body = request.get_json(silent=True) or {}
    pw = body.get("password")
    if not isinstance(pw, str) or not pw or len(pw) > 200 or not _check_password(pw):
        _fail(ip)
        time.sleep(0.6)
        return jsonify(error="That password isn't right."), 401
    _ok(ip)
    stats["logins"] += 1

    if _trusted():
        return _begin_session(jsonify(next="dashboard"))

    with _lock:
        _prune(_sends, SENDS_WINDOW)
        if len(_sends) >= SENDS_MAX:
            return jsonify(error="Too many codes requested. Wait a few minutes."), 429
        _sends.append(time.time())
    code = f"{secrets.randbelow(10**6):06d}"
    err = _send_code(code)
    if err:
        stats["send_errors"] += 1
        stats["last_send_error"] = err
        log.warning("code text failed: %s", err)
        return jsonify(error="Couldn't text the code. Try again in a minute. (Detail: %s)" % err[:420]), 502
    stats["code_sent"] += 1
    cid = secrets.token_urlsafe(16)
    with _lock:
        for k in [k for k, v in _challenges.items() if v["exp"] < time.time()]:
            _challenges.pop(k, None)
        _challenges[cid] = {"h": _hash_code(cid, code), "exp": time.time() + CODE_TTL, "tries": 0}
    resp = jsonify(next="code")
    _cookie(resp, "chal", _sign({"k": "chal", "id": cid, "exp": time.time() + CODE_TTL}), CODE_TTL, path="/api")
    return resp


def _hash_code(cid, code):
    return hmac.new(cfg("SESSION_SECRET").encode(), f"{cid}:{code}".encode(), hashlib.sha256).hexdigest()


@bp.post("/api/verify")
def api_verify():
    if not enabled():
        return jsonify(error="Login isn't set up yet."), 503
    ip = _client_ip()
    if _locked(ip):
        stats["blocked"] += 1
        return jsonify(error="Too many attempts. Try again in 15 minutes."), 429
    ch = _unsign(request.cookies.get("chal", ""))
    code = (request.get_json(silent=True) or {}).get("code")
    if not ch or ch.get("k") != "chal" or not isinstance(code, str):
        return jsonify(error="That code expired. Sign in again.", restart=True), 400
    with _lock:
        st = _challenges.get(ch["id"])
        if not st or st["exp"] < time.time():
            _challenges.pop(ch["id"], None)
            return jsonify(error="That code expired. Sign in again.", restart=True), 400
        good = hmac.compare_digest(st["h"], _hash_code(ch["id"], code.strip()))
        if good:
            _challenges.pop(ch["id"], None)
        else:
            st["tries"] += 1
            if st["tries"] >= CODE_TRIES:
                _challenges.pop(ch["id"], None)
                dead = True
            else:
                dead = False
    if not good:
        _fail(ip)
        time.sleep(0.4)
        if dead:
            return jsonify(error="Too many wrong codes. Sign in again.", restart=True), 401
        return jsonify(error="That code isn't right."), 401
    _ok(ip)
    dev = _sign({"k": "dev", "id": secrets.token_urlsafe(12), "exp": time.time() + DEVICE_TTL})
    resp = _begin_session(jsonify(next="dashboard"), dev)
    resp.delete_cookie("chal", path="/api")
    return resp


@bp.post("/api/logout")
def api_logout():
    resp = jsonify(ok=True)
    resp.delete_cookie("sess", path="/")
    return resp


# ---------- data ----------

def _fetch_repo_file(path):
    """Raw bytes of one file under data/ in the private repo, or None if it isn't there."""
    repo, token = cfg("GH_DATA_REPO"), cfg("GH_DATA_TOKEN")
    if not (repo and token):
        raise RuntimeError("not configured")
    base = cfg("GH_API_BASE", "https://api.github.com").rstrip("/")
    url = f"{base}/repos/{repo}/contents/data/{path}?ref={urllib.parse.quote(cfg('GH_DATA_BRANCH', 'main'))}"
    req = urllib.request.Request(url, headers={
        "Authorization": f"Bearer {token}", "Accept": "application/vnd.github.raw+json",
        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "aryaman-dashboard"})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.read()
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def _read_data(name):
    local = cfg("DATA_DIR")
    if local:
        path = os.path.join(local, f"{name}.json")
        if not os.path.isfile(path):
            return None
        with open(path, "rb") as f:
            return json.load(f)
    hit = _cache.get(name)
    fresh = name == "asks"   # the page is waiting for an answer
    if hit and hit[0] > time.time() and not fresh:
        return hit[1]
    raw = _fetch_repo_file(f"{name}.json")
    data = json.loads(raw) if raw is not None else None
    if fresh and hit and hit[1] != data:
        _cache.clear()   # an answer often comes with changes to the other files
    _cache[name] = (time.time() + 30, data)
    return data


@bp.get("/api/data/<name>")
def api_data(name):
    if not _signed_in():
        return _need_login()
    if name not in DATA_NAMES:
        abort(404)
    try:
        return jsonify(data=_read_data(name))
    except RuntimeError:
        return jsonify(error="Dashboard data isn't connected yet."), 503
    except Exception as e:
        log.warning("data read failed for %s: %s", name, e)
        return jsonify(error="Couldn't load data."), 502


# ---------- ticks on saved ideas and packing ----------

TICK_ID = re.compile(r"[A-Za-z0-9_-]{1,80}")
_done_lock = threading.Lock()


class ReadOnly(Exception):
    """The data token isn't allowed to write."""


def _merge_ticks(old, new):
    """Newest tick per idea wins, so two devices can't undo each other with stale data."""
    ticks = dict(old.get("ticks") or {}) if isinstance(old, dict) else {}
    changed = False
    for k, t in new.items():
        cur = ticks.get(k)
        if not isinstance(cur, dict) or t["at"] > cur.get("at", 0):
            ticks[k] = t
            changed = True
    return ticks, changed


def _github_file(name, method, body=None, ext="json"):
    repo, token = cfg("GH_DATA_REPO"), cfg("GH_DATA_TOKEN")
    if not (repo and token):
        raise RuntimeError("not configured")
    base, branch = cfg("GH_API_BASE", "https://api.github.com").rstrip("/"), cfg("GH_DATA_BRANCH", "main")
    url = f"{base}/repos/{repo}/contents/data/{name}.{ext}"
    if method == "GET":
        url += "?ref=" + urllib.parse.quote(branch)
    req = urllib.request.Request(url, method=method, data=json.dumps({**body, "branch": branch}).encode() if body else None, headers={
        "Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json", "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "aryaman-dashboard"})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read())
    except urllib.error.HTTPError as e:
        # A renamed account or repo answers with a redirect. urllib follows it for reads but not for writes.
        to = urllib.parse.urljoin(url, e.headers.get("Location") or "")
        if e.code not in (301, 302, 307, 308) or not to.startswith(base + "/"):
            raise
        moved = urllib.request.Request(to, method=method, data=req.data, headers=dict(req.header_items()))
        with urllib.request.urlopen(moved, timeout=15) as resp:
            return json.loads(resp.read())


def _save_ticks(new):
    def pack(ticks):
        return {"updated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "ticks": ticks}
    local = cfg("DATA_DIR")
    if local:
        ticks, changed = _merge_ticks(_read_data("done"), new)
        if changed:
            with open(os.path.join(local, "done.json"), "w") as f:
                json.dump(pack(ticks), f, indent=1)
        return ticks
    for attempt in range(4):
        sha, old = None, None
        try:
            cur = _github_file("done", "GET")
            sha, old = cur["sha"], json.loads(base64.b64decode(cur["content"]))
        except urllib.error.HTTPError as e:
            if e.code != 404:   # 404: no ticks saved yet
                raise
        ticks, changed = _merge_ticks(old, new)
        data = pack(ticks)
        if changed:
            body = {"message": "Update ticks", "content": base64.b64encode(json.dumps(data, indent=1).encode()).decode()}
            if sha:
                body["sha"] = sha
            try:
                _github_file("done", "PUT", body)
            except urllib.error.HTTPError as e:
                if e.code in (401, 403, 404):
                    raise ReadOnly()
                if e.code in (409, 422) and attempt < 3:   # someone else pushed in between: read again and retry
                    time.sleep(0.4 * (attempt + 1))
                    continue
                raise
        _cache["done"] = (time.time() + 30, data)
        return ticks


@bp.post("/api/done")
def api_done():
    if not _signed_in():
        return _need_login()
    sent = (request.get_json(silent=True) or {}).get("ticks")
    if not isinstance(sent, dict) or not 0 < len(sent) <= 200:
        abort(400)
    now, new = int(time.time() * 1000), {}
    for k, t in sent.items():
        at = t.get("at") if isinstance(t, dict) else None
        if not TICK_ID.fullmatch(k) or type(at) is not int or not isinstance(t.get("done"), bool):
            abort(400)
        new[k] = {"done": t["done"], "at": max(1, min(at, now))}   # a fast clock can't win forever
    try:
        with _done_lock:
            return jsonify(ticks=_save_ticks(new))
    except ReadOnly:
        return jsonify(error="Checkmarks are only saved on this device for now.", readonly=True), 503
    except Exception as e:
        log.warning("saving ticks failed: %s", e)
        why = f" (GitHub said {e.code})" if isinstance(e, urllib.error.HTTPError) else ""
        return jsonify(error=f"Couldn't sync your checkmarks{why}. They're saved on this device and will sync later."), 502


# ---------- the bar on Home: a sentence for the texting assistant ----------
# The sentence is saved first, then the assistant is started. It reads the file, does the work and
# writes its answer next to the sentence, so nothing typed here travels in the start signal itself.

ASK_MAX, ASKS_KEPT = 500, 30
ASKS_WINDOW, ASKS_PER_WINDOW = 10 * 60, 10
_ask_times = []


def _with_ask(old, ask):
    asks = [a for a in (old or {}).get("asks") or [] if isinstance(a, dict)]
    return {"updated": ask["at"], "asks": (asks + [ask])[-ASKS_KEPT:]}


def _update_asks(change, message):
    """Rewrites data/asks.json with change(old). change returns None to leave the file alone."""
    local = cfg("DATA_DIR")
    if local:
        data = change(_read_data("asks"))
        if data is not None:
            with open(os.path.join(local, "asks.json"), "w") as f:
                json.dump(data, f, indent=1)
        return
    for attempt in range(4):
        sha, old = None, None
        try:
            cur = _github_file("asks", "GET")
            sha, old = cur["sha"], json.loads(base64.b64decode(cur["content"]))
        except urllib.error.HTTPError as e:
            if e.code != 404:   # 404: nothing asked yet
                raise
        data = change(old)
        if data is None:
            return
        body = {"message": message, "content": base64.b64encode(json.dumps(data, indent=1).encode()).decode()}
        if sha:
            body["sha"] = sha
        try:
            _github_file("asks", "PUT", body)
            return
        except urllib.error.HTTPError as e:
            if e.code not in (409, 422) or attempt == 3:
                raise
            time.sleep(0.4 * (attempt + 1))


def _save_ask(ask):
    _update_asks(lambda old: _with_ask(old, ask), "Ask the assistant")


def _save_pages(ask):
    """Opens the links in the sentence and saves their text for the assistant, named in the entry's page_file."""
    urls = pages.links_in(ask["text"])
    if not urls:
        return
    text, name = pages.read_links(urls), f"pages/{ask['id']}"
    local = cfg("DATA_DIR")
    if local:
        os.makedirs(os.path.join(local, "pages"), exist_ok=True)
        with open(os.path.join(local, name + ".txt"), "w", encoding="utf-8") as f:
            f.write(text)
    else:
        _github_file(name, "PUT", {"message": "Read a linked page", "content": base64.b64encode(text.encode("utf-8", "replace")).decode()}, ext="txt")
    ask["page_file"] = f"data/{name}.txt"


def fail_waiting(reason):
    """The assistant couldn't be started: say why on every sentence still waiting for it."""
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    def change(old):
        asks = [a for a in (old or {}).get("asks") or [] if isinstance(a, dict)]
        waiting = [a for a in asks if a.get("status") == "waiting"]
        for a in waiting:
            a.update(status="failed", reply=reason, answered_at=now)
        return {"updated": now, "asks": asks} if waiting else None

    try:
        with _done_lock:
            _update_asks(change, "The assistant couldn't start")
    except Exception as e:
        log.warning("saving the failure failed: %s", e)


@bp.post("/api/ask")
def api_ask():
    if not _signed_in():
        return _need_login()
    sent = (request.get_json(silent=True) or {}).get("text")
    text = " ".join(sent.split()) if isinstance(sent, str) else ""
    if not text or len(text) > ASK_MAX:
        return jsonify(error=f"Type a sentence of up to {ASK_MAX} characters."), 400
    if start_assistant is None:
        return jsonify(error="The assistant isn't connected."), 503
    with _lock:
        _prune(_ask_times, ASKS_WINDOW)
        if len(_ask_times) >= ASKS_PER_WINDOW:
            return jsonify(error="That's a lot at once. Wait a few minutes."), 429
        _ask_times.append(time.time())
    ask = {"id": secrets.token_hex(6), "text": text, "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "status": "waiting", "reply": ""}
    try:
        _save_pages(ask)
    except Exception as e:   # the assistant can still try the link itself
        log.warning("saving a linked page failed: %s", e)
    try:
        with _done_lock:
            _save_ask(ask)
    except Exception as e:
        log.warning("saving an ask failed: %s", e)
        return jsonify(error="Couldn't send that. Try again, or text the assistant."), 502
    start_assistant()
    return jsonify(ask=ask)


# ---------- the planner ----------
# One flat file of small records: a goal, a task, a habit, one day's habit ticks and so on. Each
# carries the time it last changed, and the newest copy wins, so two devices can both be used.
# A deleted record stays as a marker; otherwise an older device would bring it back.

PLAN_ID = re.compile(r"[A-Za-z0-9_-]{1,60}")
PLAN_RECORD_MAX, PLAN_FILE_MAX = 8000, 900_000   # GitHub returns a file's content only up to 1 MB


class TooBig(Exception):
    """The planner file has no room for this change."""


def _merge_plan(old, new):
    records = dict((old or {}).get("records") or {}) if isinstance(old, dict) else {}
    for k, rec in new.items():
        cur = records.get(k)
        if not isinstance(cur, dict) or rec["at"] > cur.get("at", 0):
            records[k] = rec
    raw = json.dumps({"updated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "records": records},
                     separators=(",", ":"), ensure_ascii=False).encode()
    if len(raw) > PLAN_FILE_MAX:
        raise TooBig()
    return records, raw


def _save_plan(new):
    local = cfg("DATA_DIR")
    if local:
        records, raw = _merge_plan(_read_data("plan"), new)
        with open(os.path.join(local, "plan.json"), "wb") as f:
            f.write(raw)
        return records
    for attempt in range(4):
        sha, old = None, None
        try:
            cur = _github_file("plan", "GET")
            sha, old = cur["sha"], json.loads(base64.b64decode(cur["content"]))
        except urllib.error.HTTPError as e:
            if e.code != 404:   # 404: nothing planned yet
                raise
        records, raw = _merge_plan(old, new)
        body = {"message": "Update plan", "content": base64.b64encode(raw).decode()}
        if sha:
            body["sha"] = sha
        try:
            _github_file("plan", "PUT", body)
        except urllib.error.HTTPError as e:
            if e.code in (401, 403, 404):
                raise ReadOnly()
            if e.code in (409, 422) and attempt < 3:
                time.sleep(0.4 * (attempt + 1))
                continue
            raise
        _cache["plan"] = (time.time() + 30, json.loads(raw))
        return records


@bp.post("/api/plan")
def api_plan():
    if not _signed_in():
        return _need_login()
    sent = (request.get_json(silent=True) or {}).get("records")
    if not isinstance(sent, dict) or not 0 < len(sent) <= 200:
        abort(400)
    now, new = int(time.time() * 1000), {}
    for k, rec in sent.items():
        if not PLAN_ID.fullmatch(k) or not isinstance(rec, dict) or type(rec.get("at")) is not int:
            abort(400)
        if len(json.dumps(rec)) > PLAN_RECORD_MAX:
            return jsonify(error="That entry is too long to save."), 413
        new[k] = {**rec, "at": max(1, min(rec["at"], now))}
    try:
        with _done_lock:
            records = _save_plan(new)
        return jsonify(records={k: records[k] for k in new})
    except TooBig:
        return jsonify(error="The planner is full. Delete some old entries first."), 413
    except ReadOnly:
        return jsonify(error="Your plan is only saved on this device for now.", readonly=True), 503
    except Exception as e:
        log.warning("saving the plan failed: %s", e)
        why = f" (GitHub said {e.code})" if isinstance(e, urllib.error.HTTPError) else ""
        return jsonify(error=f"Couldn't sync your plan{why}. It's saved on this device and will sync later."), 502


BOARD_ID = re.compile(r"v[a-z0-9]{6,30}")
BOARD_MAX = 600_000


@bp.post("/api/board/<pid>")
def api_board_add(pid):
    """One vision board picture, already shrunk to a JPEG by the page."""
    if not _signed_in():
        return _need_login()
    if not BOARD_ID.fullmatch(pid) or (request.content_length or BOARD_MAX + 1) > BOARD_MAX:
        abort(400)
    raw = request.get_data()
    if raw[:3] != b"\xff\xd8\xff":
        abort(400)
    try:
        local = cfg("DATA_DIR")
        if local:
            os.makedirs(os.path.join(local, "board"), exist_ok=True)
            with open(os.path.join(local, "board", pid + ".jpg"), "wb") as f:
                f.write(raw)
        else:
            _github_file(f"board/{pid}", "PUT", {"message": "Add a vision board picture", "content": base64.b64encode(raw).decode()}, ext="jpg")
    except Exception as e:
        log.warning("saving a picture failed: %s", e)
        return jsonify(error="Couldn't save that picture. Try again."), 502
    return jsonify(ok=True)


@bp.get("/api/board/<pid>")
def api_board(pid):
    if not _signed_in():
        return _need_login()
    if not BOARD_ID.fullmatch(pid):
        abort(404)
    try:
        local = cfg("DATA_DIR")
        if local:
            path = os.path.join(local, "board", pid + ".jpg")
            raw = open(path, "rb").read() if os.path.isfile(path) else None
        else:
            raw = _fetch_repo_file(f"board/{pid}.jpg")
    except Exception as e:
        log.warning("picture read failed for %s: %s", pid, e)
        abort(502)
    if raw is None or raw[:3] != b"\xff\xd8\xff":
        abort(404)
    resp = make_response(raw)
    resp.headers["Content-Type"] = "image/jpeg"
    return resp


PHOTO_NAME = re.compile(r"[A-Za-z0-9_-]{1,100}\.jpg")


@bp.get("/api/photo/<name>")
def api_photo(name):
    """A photo of one piece of clothing, copied into data/photos/ by the morning brief."""
    if not _signed_in():
        return _need_login()
    if not PHOTO_NAME.fullmatch(name):
        abort(404)
    try:
        local = cfg("DATA_DIR")
        if local:
            path = os.path.join(local, "photos", name)
            raw = open(path, "rb").read() if os.path.isfile(path) else None
        else:
            raw = _fetch_repo_file(f"photos/{name}")
    except Exception as e:
        log.warning("photo read failed for %s: %s", name, e)
        abort(502)
    if raw is None or raw[:3] != b"\xff\xd8\xff":
        abort(404)
    resp = make_response(raw)
    resp.headers["Content-Type"] = "image/jpeg"
    return resp


@bp.get("/api/textlog")
def api_textlog():
    if not _signed_in():
        return _need_login()
    if not cfg("INKBOX_API_KEY"):
        return jsonify(error="Text log isn't connected yet."), 503
    global _textlog_params
    try:
        try:
            idp = _textlog_params
            convs = _items(_inkbox("GET", "/imessage/conversations",
                                   params={**(idp or {}), "participants": cfg("ALLOWED_NUMBER")}), "conversations")
        except urllib.error.HTTPError as e:
            if _textlog_params is not None or e.code not in (400, 403, 422):
                raise
            idp = {"agent_identity_id": cfg("INKBOX_IDENTITY_ID", DEFAULT_IDENTITY)}
            convs = _items(_inkbox("GET", "/imessage/conversations",
                                   params={**idp, "participants": cfg("ALLOWED_NUMBER")}), "conversations")
            _textlog_params = idp
        if not convs:
            return jsonify(messages=[])
        cid = convs[0].get("id") or convs[0].get("conversation_id")
        conv = _inkbox("GET", f"/imessage/conversations/{urllib.parse.quote(str(cid))}",
                       params=idp)
        raw = _items(conv.get("conversation", conv) if isinstance(conv, dict) else conv, "messages")
        if not raw and isinstance(conv, dict):
            raw = _items(conv, "messages")
    except Exception as e:
        log.warning("text log failed: %s", e)
        return jsonify(error="Couldn't load texts."), 502
    out = []
    for m in raw:
        text = str(m.get("content") or m.get("text") or m.get("body") or "")
        if "sign-in code" in text.lower():
            text = "(sign-in code)"
        out.append({"dir": "in" if m.get("direction") == "inbound" else "out",
                    "text": text[:600], "at": m.get("created_at")})
    out.sort(key=lambda x: str(x.get("at") or ""))  # oldest first
    out = out[-40:]
    return jsonify(messages=out)
