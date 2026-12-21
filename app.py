from collections import defaultdict, deque
import json
from threading import Lock
import os
import time
from flask import Flask, request, jsonify, Response, stream_with_context
from agents.swarm import run_swarm, stream_swarm
from agents.gemini import GeminiUnavailable
import requests

app = Flask(__name__, static_folder="frontend", static_url_path="")
app.config["MAX_CONTENT_LENGTH"] = 64 * 1024

_rate_buckets = defaultdict(deque)
_rate_lock = Lock()
_RATE_LIMITS = {"/api/run": (10, 60.0), "/api/run-stream": (10, 60.0), "/api/tts": (30, 60.0)}


@app.before_request
def enforce_rate_limit():
    if request.method != "POST" or request.path not in _RATE_LIMITS:
        return None
    max_requests, window_seconds = _RATE_LIMITS[request.path]
    forwarded = request.headers.get("X-Forwarded-For", "")
    client_ip = forwarded.split(",")[0].strip() if forwarded else (request.remote_addr or "unknown")
    key = (client_ip, request.path)
    now = time.monotonic()
    with _rate_lock:
        bucket = _rate_buckets[key]
        while bucket and now - bucket[0] > window_seconds:
            bucket.popleft()
        if len(bucket) >= max_requests:
            return jsonify({"error": "Too many requests. Please wait a moment and retry."}), 429
        bucket.append(now)
    return None


@app.get("/health")
def health():
    return jsonify(status="ok", voiceConfigured=bool(os.getenv("ELEVENLABS_API_KEY", "").strip()))

VOICE_CONFIG = {
    "nexus": {"primary": os.getenv("RESEARCH_VOICE_ID", "Xb7hH8MSUJpSbSDYk0k2"), "fallback": "Xb7hH8MSUJpSbSDYk0k2"},
    "research": {"primary": os.getenv("RESEARCH_VOICE_ID", "Xb7hH8MSUJpSbSDYk0k2"), "fallback": "Xb7hH8MSUJpSbSDYk0k2"},
    "aura": {"primary": os.getenv("FINANCE_VOICE_ID", "EXAVITQu4vr4xnSDxMaL"), "fallback": "EXAVITQu4vr4xnSDxMaL"},
    "finance": {"primary": os.getenv("FINANCE_VOICE_ID", "EXAVITQu4vr4xnSDxMaL"), "fallback": "EXAVITQu4vr4xnSDxMaL"},
    "echo": {"primary": os.getenv("MARKETING_VOICE_ID", "FGY2WhTYpPnrIDTdsKH5"), "fallback": "FGY2WhTYpPnrIDTdsKH5"},
    "marketing": {"primary": os.getenv("MARKETING_VOICE_ID", "FGY2WhTYpPnrIDTdsKH5"), "fallback": "FGY2WhTYpPnrIDTdsKH5"},
    "cog": {"primary": os.getenv("OPERATIONS_VOICE_ID", "IKne3meq5aSn9XLyUdCD"), "fallback": "IKne3meq5aSn9XLyUdCD"},
    "operations": {"primary": os.getenv("OPERATIONS_VOICE_ID", "IKne3meq5aSn9XLyUdCD"), "fallback": "IKne3meq5aSn9XLyUdCD"},
    "compliance": {"primary": os.getenv("OPERATIONS_VOICE_ID", "IKne3meq5aSn9XLyUdCD"), "fallback": "IKne3meq5aSn9XLyUdCD"},
    "vex": {"primary": os.getenv("DEVIL_VOICE_ID", "N2lVS1w4EtoT3dr4eOWO"), "fallback": "N2lVS1w4EtoT3dr4eOWO"},
    "credit": {"primary": os.getenv("DEVIL_VOICE_ID", "N2lVS1w4EtoT3dr4eOWO"), "fallback": "N2lVS1w4EtoT3dr4eOWO"},
    "credit_risk": {"primary": os.getenv("DEVIL_VOICE_ID", "N2lVS1w4EtoT3dr4eOWO"), "fallback": "N2lVS1w4EtoT3dr4eOWO"},
    "devils_advocate": {"primary": os.getenv("DEVIL_VOICE_ID", "N2lVS1w4EtoT3dr4eOWO"), "fallback": "N2lVS1w4EtoT3dr4eOWO"},
    "prime": {"primary": os.getenv("CEO_VOICE_ID", "JBFqnCBsd6RMkjVDRZzb"), "fallback": "JBFqnCBsd6RMkjVDRZzb"},
    "ceo": {"primary": os.getenv("CEO_VOICE_ID", "JBFqnCBsd6RMkjVDRZzb"), "fallback": "JBFqnCBsd6RMkjVDRZzb"},
}


@app.route("/")
def index():
    return app.send_static_file("index.html")


@app.route("/terminal")
def terminal():
    return index()


@app.route("/replay")
def replay():
    return app.send_static_file("replay.html")


@app.route("/api/tts", methods=["POST"])
def tts():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "A JSON object is required."}), 400
    text = data.get("text", "")
    agent = data.get("agent", "prime")
    if not isinstance(text, str) or not isinstance(agent, str):
        return jsonify({"error": "Text and agent must be strings."}), 400
    text, agent = text.strip(), agent.lower()
    eleven_key = os.getenv("ELEVENLABS_API_KEY", "")
    if not text:
        return jsonify({"error": "Text is required."}), 400
    if not eleven_key:
        return jsonify({"error": "Voice synthesis is unavailable."}), 503

    cfg = VOICE_CONFIG.get(agent, {"primary": os.getenv("CEO_VOICE_ID", "JBFqnCBsd6RMkjVDRZzb"), "fallback": "JBFqnCBsd6RMkjVDRZzb"})
    primary_voice = cfg["primary"]
    fallback_voice = cfg["fallback"]

    # Truncate text if long to preserve response speed
    clean_text = text[:600]
    
    # Get ElevenLabs model ID from environment
    model_id = os.getenv("ELEVENLABS_MODEL_ID", "eleven_flash_v2_5")

    headers = {
        "xi-api-key": eleven_key,
        "Content-Type": "application/json"
    }
    payload = {
        "text": clean_text,
        "model_id": model_id,
        "voice_settings": {
            "stability": 0.5,
            "similarity_boost": 0.75
        }
    }

    # Attempt primary voice first
    try:
        url = f"https://api.elevenlabs.io/v1/text-to-speech/{primary_voice}"
        r = requests.post(url, json=payload, headers=headers, timeout=12)
        if r.status_code == 200:
            return Response(r.content, mimetype="audio/mpeg")
        if r.status_code in (401, 403):
            app.logger.warning("ElevenLabs auth/tier error (HTTP %s); client should use browser TTS fallback.", r.status_code)
            return jsonify({"error": "ElevenLabs unavailable on this key; using browser voice fallback.", "fallback": True}), 503

        # If primary returned 400/402/404, fallback to verified premade voice
        if r.status_code in (400, 402, 404):
            url_fallback = f"https://api.elevenlabs.io/v1/text-to-speech/{fallback_voice}"
            r_fallback = requests.post(url_fallback, json=payload, headers=headers, timeout=12)
            if r_fallback.status_code == 200:
                return Response(r_fallback.content, mimetype="audio/mpeg")

        return jsonify({"error": "Voice synthesis provider rejected the request.", "fallback": True}), 502
    except requests.RequestException:
        return jsonify({"error": "Voice synthesis provider is unavailable.", "fallback": True}), 502


_NODE_OUTPUT_MAP = {
    "research_agent": ("research", "Research Agent", "research_output"),
    "finance_agent": ("finance", "Finance & Treasury", "finance_output"),
    "marketing_agent": ("marketing", "Marketing & Sales", "marketing_output"),
    "challenge_node": ("challenge", "Conflict Reviewer", "challenge_log"),
    "credit_risk_agent": ("credit_risk", "Credit Risk Agent", "credit_risk_output"),
    "compliance_agent": ("compliance", "Compliance Agent", "compliance_output"),
    "ceo_agent": ("ceo", "CEO Agent", "ceo_decision"),
    "surprise_agent": ("surprise", "Adaptive CEO", "revised_decision"),
}


def _sse(event_name: str, data: dict) -> str:
    return f"event: {event_name}\ndata: {json.dumps(data)}\n\n"


@app.route("/api/run-stream", methods=["POST"])
def run_stream():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "A JSON object is required."}), 400
    business_problem = data.get("business_problem", "")
    surprise = data.get("surprise", "")
    if not isinstance(business_problem, str) or not isinstance(surprise, str):
        return jsonify({"error": "Problem and surprise must be strings."}), 400
    business_problem, surprise = business_problem.strip(), surprise.strip()
    if not business_problem:
        return jsonify({"error": "business_problem is required"}), 400

    def generate():
        merged = {
            "trace": [],
            "research": "",
            "finance": "",
            "marketing": "",
            "credit_risk": "",
            "compliance": "",
            "operations": "",
            "devils_advocate": "",
            "challenge": "",
            "ceo_decision": "",
            "kpis": [],
            "revised_decision": "",
        }
        yield _sse("start", {"hasSurprise": bool(surprise)})
        try:
            for node_name, update in stream_swarm(business_problem, surprise):
                if not isinstance(update, dict):
                    continue
                trace_items = update.get("trace", []) or []
                merged["trace"].extend(trace_items)
                if "kpis" in update and update["kpis"]:
                    merged["kpis"] = update["kpis"]

                meta = _NODE_OUTPUT_MAP.get(node_name)
                if meta:
                    role_key, label, state_field = meta
                    text = update.get(state_field, "") or ""
                    if role_key == "research":
                        merged["research"] = text
                    elif role_key == "finance":
                        merged["finance"] = text
                    elif role_key == "marketing":
                        merged["marketing"] = text
                    elif role_key == "challenge":
                        merged["challenge"] = text
                    elif role_key == "credit_risk":
                        merged["credit_risk"] = text
                        merged["devils_advocate"] = text
                    elif role_key == "compliance":
                        merged["compliance"] = text
                        merged["operations"] = text
                    elif role_key == "ceo":
                        merged["ceo_decision"] = text
                    elif role_key == "surprise":
                        merged["revised_decision"] = text

                    yield _sse("node", {
                        "node": node_name,
                        "role": role_key,
                        "label": label,
                        "text": text,
                        "trace": trace_items,
                        "kpis": update.get("kpis", []) if role_key == "ceo" else [],
                    })
            yield _sse("complete", merged)
        except GeminiUnavailable as error:
            app.logger.warning("Streamed boardroom stopped at %s: %s", error.stage, error)
            yield _sse("error", {"error": str(error), "stage": error.stage})
        except Exception:
            app.logger.error("Streamed boardroom failed outside Gemini.")
            yield _sse("error", {"error": "The boardroom could not complete this run."})

    return Response(
        stream_with_context(generate()),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@app.route("/api/run", methods=["POST"])
def run():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "A JSON object is required."}), 400
    business_problem = data.get("business_problem", "")
    surprise = data.get("surprise", "")
    if not isinstance(business_problem, str) or not isinstance(surprise, str):
        return jsonify({"error": "Problem and surprise must be strings."}), 400
    business_problem, surprise = business_problem.strip(), surprise.strip()
    if not business_problem:
        return jsonify({"error": "business_problem is required"}), 400
    try:
        result = run_swarm(business_problem, surprise)
        return jsonify({
            "trace": result.get("trace", []),
            "research": result.get("research_output", ""),
            "finance": result.get("finance_output", ""),
            "marketing": result.get("marketing_output", ""),
            "credit_risk": result.get("credit_risk_output", ""),
            "compliance": result.get("compliance_output", ""),
            "operations": result.get("compliance_output", ""),
            "devils_advocate": result.get("credit_risk_output", ""),
            "challenge": result.get("challenge_log", ""),
            "ceo_decision": result.get("ceo_decision", ""),
            "kpis": result.get("kpis", []),
            "revised_decision": result.get("revised_decision", ""),
        })
    except GeminiUnavailable as error:
        app.logger.warning("Boardroom stopped at %s: %s", error.stage, error)
        return jsonify({"error": str(error)}), 502
    except Exception:
        app.logger.error("Boardroom execution failed outside Gemini.")
        return jsonify({"error": "The boardroom could not complete this run."}), 500


@app.route("/api/testcases-report", methods=["GET"])
def testcases_report():
    import json
    report_path = os.path.join(app.root_path, "data", "testcases_report.json")
    if os.path.exists(report_path):
        with open(report_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return jsonify(data)
    return jsonify({"error": "Report not found"}), 404


if __name__ == "__main__":
    app.run(host=os.getenv("HOST", "127.0.0.1"), port=int(os.getenv("PORT", "5000")))
