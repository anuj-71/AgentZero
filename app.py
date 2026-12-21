from flask import Flask, request, jsonify, Response
from secrets import compare_digest
from agents.swarm import run_swarm
from agents.gemini import GeminiUnavailable
import os
import requests

app = Flask(__name__, static_folder="frontend", static_url_path="")
app.config["MAX_CONTENT_LENGTH"] = 64 * 1024

access_password = os.getenv("DEPLOY_ACCESS_PASSWORD")
if os.getenv("APP_ENV") == "production" and not access_password:
    raise RuntimeError("Set DEPLOY_ACCESS_PASSWORD before starting AgentZero in production.")


@app.before_request
def require_deployment_access():
    if request.path == "/health" or not access_password:
        return None
    credentials = request.authorization
    if (credentials and credentials.type == "basic" and credentials.username == "agentzero"
            and compare_digest((credentials.password or "").encode(), access_password.encode())):
        return None
    return Response("Sign in to AgentZero.", 401, {"WWW-Authenticate": 'Basic realm="AgentZero"'})


@app.get("/health")
def health():
    return jsonify(status="ok")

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
        "model_id": os.getenv("ELEVENLABS_MODEL_ID", "eleven_multilingual_v2"),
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
        
        # If primary returned 402/404, fallback to verified premade voice
        if r.status_code in (400, 402, 404):
            url_fallback = f"https://api.elevenlabs.io/v1/text-to-speech/{fallback_voice}"
            r_fallback = requests.post(url_fallback, json=payload, headers=headers, timeout=12)
            if r_fallback.status_code == 200:
                return Response(r_fallback.content, mimetype="audio/mpeg")
        
        return jsonify({"error": "Voice synthesis provider rejected the request."}), 502
    except requests.RequestException:
        return jsonify({"error": "Voice synthesis provider is unavailable."}), 502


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
