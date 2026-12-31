"""
Webhook relay for Aryaman's texting assistant.

Inkbox calls POST /hook/<WEBHOOK_PATH_SECRET> when a text arrives. If the text
is from ALLOWED_NUMBER, this server fires the "Text the assistant" scheduled task
through its API trigger, so replies come in about a minute instead of on the hour.

The message text is never forwarded to Claude from here: the task reads it from
Inkbox itself. This keeps the relay simple and means a forged webhook can at
most cause an extra check, not inject instructions.

Environment variables (set in Render):
  ROUTINE_FIRE_URL        full URL from the task's API trigger
  ROUTINE_FIRE_TOKEN      bearer token from the task's API trigger
  ALLOWED_NUMBER          the only sender that triggers a run, E.164
  WEBHOOK_PATH_SECRET     random string that is part of the webhook URL
  WEBHOOK_SIGNING_SECRET  optional; if set, Standard Webhooks / Svix-style
                          HMAC signatures are required
  BATCH_SECONDS           wait this long after a text to batch rapid texts (default 8)
  COOLDOWN_SECONDS        minimum gap between runs (default 60)
"""

import base64
import hashlib
import hmac
import json
import logging
import os
import threading
import time
import urllib.error
import urllib.request
from collections import OrderedDict
from datetime import datetime, timezone

from flask import Flask, abort, jsonify, redirect, request
from werkzeug.middleware.proxy_fix import ProxyFix

import dash

app = Flask(__name__)
app.wsgi_app = ProxyFix(app.wsgi_app, x_proto=1)  # so cookies are marked Secure behind Render's proxy
app.register_blueprint(dash.bp)
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("hook")

FIRE_URL = os.environ.get("ROUTINE_FIRE_URL", "")
FIRE_TOKEN = os.environ.get("ROUTINE_FIRE_TOKEN", "")
ALLOWED_NUMBER = os.environ.get("ALLOWED_NUMBER", "")
PATH_SECRET = os.environ.get("WEBHOOK_PATH_SECRET", "")
SIGNING_SECRET = os.environ.get("WEBHOOK_SIGNING_SECRET", "")
ANTHROPIC_VERSION = os.environ.get("ANTHROPIC_VERSION", "2023-06-01")
ANTHROPIC_BETA = os.environ.get("ANTHROPIC_BETA", "experimental-cc-routine-2026-04-01")
BATCH_SECONDS = float(os.environ.get("BATCH_SECONDS", "8"))
COOLDOWN_SECONDS = float(os.environ.get("COOLDOWN_SECONDS", "60"))
SIGNATURE_TOLERANCE = 300  # seconds

_lock = threading.Lock()
_timer = None
_last_fire = 0.0
_seen = OrderedDict()  # recent event ids, so retried deliveries don't fire twice
_stats = {"received": 0, "ignored": 0, "fired": 0, "fire_errors": 0, "last_fire": None}


# ---------- helpers ----------

def _digits(s):
    return "".join(ch for ch in str(s) if ch.isdigit())


def _payload_has_number(obj, target_digits):
    """True if any string in the payload is the allowed phone number."""
    if isinstance(obj, dict):
        return any(_payload_has_number(v, target_digits) for v in obj.values())
    if isinstance(obj, list):
        return any(_payload_has_number(v, target_digits) for v in obj)
    if isinstance(obj, str):
        d = _digits(obj)
        return len(d) >= 10 and (d == target_digits or d[-10:] == target_digits[-10:]) and len(d) <= 15
    return False


def _event_type(payload):
    for key in ("type", "event", "event_type", "eventType"):
        v = payload.get(key) if isinstance(payload, dict) else None
        if isinstance(v, str):
            return v
    data = payload.get("data") if isinstance(payload, dict) else None
    if isinstance(data, dict):
        return _event_type(data)
    return ""


def _event_id(payload):
    hdr = request.headers.get("webhook-id") or request.headers.get("svix-id")
    if hdr:
        return hdr
    if isinstance(payload, dict):
        for key in ("id", "event_id", "message_id"):
            if isinstance(payload.get(key), str):
                return payload[key]
        if isinstance(payload.get("data"), dict):
            return _event_id(payload["data"])
    return None


def _verify_signature(raw):
    """Standard Webhooks / Svix scheme: base64(HMAC-SHA256(secret, f'{id}.{ts}.{body}'))."""
    if not SIGNING_SECRET:
        return True
    msg_id = request.headers.get("webhook-id") or request.headers.get("svix-id")
    ts = request.headers.get("webhook-timestamp") or request.headers.get("svix-timestamp")
    sigs = request.headers.get("webhook-signature") or request.headers.get("svix-signature")
    if not (msg_id and ts and sigs):
        return False
    try:
        if abs(time.time() - int(ts)) > SIGNATURE_TOLERANCE:
            return False
    except ValueError:
        return False
    secret = SIGNING_SECRET
    key = base64.b64decode(secret.split("_", 1)[1]) if secret.startswith("whsec_") else secret.encode()
    expected = base64.b64encode(
        hmac.new(key, f"{msg_id}.{ts}.".encode() + raw, hashlib.sha256).digest()
    ).decode()
    for part in sigs.split():
        candidate = part.split(",", 1)[1] if "," in part else part
        if hmac.compare_digest(candidate, expected):
            return True
    return False


def _fire():
    """Start one run of the texting-assistant task through its API trigger."""
    global _timer, _last_fire
    with _lock:
        _timer = None
        _last_fire = time.time()
    when = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    body = json.dumps({
        "text": f"Something new from your owner arrived around {when}, by iMessage or in data/asks.json. "
                "Handle it now as described in your instructions."
    }).encode()
    req = urllib.request.Request(
        FIRE_URL,
        data=body,
        method="POST",
        headers={
            "Authorization": f"Bearer {FIRE_TOKEN}",
            "anthropic-version": ANTHROPIC_VERSION,
            "anthropic-beta": ANTHROPIC_BETA,
            "Content-Type": "application/json",
        },
    )
    why = "it couldn't be reached"
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                log.info("fired task: HTTP %s", resp.status)
                _stats["fired"] += 1
                _stats["last_fire"] = when
                return
        except urllib.error.HTTPError as e:
            log.warning("fire failed: HTTP %s %s", e.code, e.read()[:300])
            why = "too many runs were started, or your Claude usage limit is reached" if e.code == 429 else f"Claude refused the start (error {e.code})"
            if e.code < 500 and e.code != 429:
                break  # bad token or request; retrying won't help
        except Exception as e:  # network error
            log.warning("fire failed: %s", e)
            why = "it couldn't be reached"
        time.sleep(5 * (attempt + 1))
    _stats["fire_errors"] += 1
    dash.fail_waiting(f"The assistant couldn't start: {why}. Nothing was changed. Try again in a while.")


def _schedule_fire():
    """Batch texts that arrive close together and keep runs COOLDOWN apart."""
    global _timer
    with _lock:
        if _timer is not None:
            return "already scheduled"
        delay = max(BATCH_SECONDS, _last_fire + COOLDOWN_SECONDS - time.time())
        _timer = threading.Timer(delay, _fire)
        _timer.daemon = True
        _timer.start()
        return f"run in {delay:.0f}s"


# The bar on the dashboard starts the same task as a text does.
if FIRE_URL and FIRE_TOKEN:
    dash.start_assistant = _schedule_fire


# ---------- routes ----------

@app.get("/")
def home():
    return redirect("/dashboard")


@app.get("/healthz")
def health():
    return jsonify(ok=True, configured=bool(FIRE_URL and FIRE_TOKEN and PATH_SECRET and ALLOWED_NUMBER),
                   login_configured=dash.enabled(),
                   data_configured=bool(os.environ.get("GH_DATA_REPO") and os.environ.get("GH_DATA_TOKEN")),
                   inkbox_configured=bool(os.environ.get("INKBOX_API_KEY")),
                   logins=dash.stats["logins"], codes_sent=dash.stats["code_sent"],
                   code_send_errors=dash.stats["send_errors"], **_stats)


@app.post("/hook/<secret>")
def hook(secret):
    if not PATH_SECRET or not hmac.compare_digest(secret, PATH_SECRET):
        abort(404)
    raw = request.get_data()
    if not _verify_signature(raw):
        abort(401)
    _stats["received"] += 1
    try:
        payload = json.loads(raw or b"{}")
    except json.JSONDecodeError:
        abort(400)

    etype = _event_type(payload).lower()
    if etype and "received" not in etype:
        _stats["ignored"] += 1
        return jsonify(ok=True, action="ignored", reason=f"event {etype}")
    if not _payload_has_number(payload, _digits(ALLOWED_NUMBER)):
        _stats["ignored"] += 1
        return jsonify(ok=True, action="ignored", reason="not from owner")

    eid = _event_id(payload)
    if eid:
        with _lock:
            if eid in _seen:
                return jsonify(ok=True, action="duplicate")
            _seen[eid] = True
            while len(_seen) > 500:
                _seen.popitem(last=False)

    if not (FIRE_URL and FIRE_TOKEN):
        log.error("ROUTINE_FIRE_URL / ROUTINE_FIRE_TOKEN not set")
        return jsonify(ok=False, action="not configured"), 503
    return jsonify(ok=True, action=_schedule_fire())


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "8000")))
