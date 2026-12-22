# AgentZero Boardroom

Live demo: **https://boardroom-zero.onrender.com**

AgentZero convenes a business decision panel covering research, finance, marketing, conflict review, credit risk and compliance. Listen to the discussion or read each agent's transcript as it arrives. The CEO synthesizes the result, and a surprise event can trigger a revised decision.

## Preview

![AgentZero brief](docs/screenshots/desktop-brief.png)
![AgentZero live boardroom](docs/screenshots/desktop-live-boardroom.png)
![AgentZero CEO decision](docs/screenshots/desktop-decision.png)

## Local setup

Install requirements in a Python 3.12 virtual environment. Copy .env.example to .env and set GEMINI_API_KEY. Run python app.py and open http://127.0.0.1:5000/. ElevenLabs credentials are optional for voice synthesis.

The main page uses the live graph and exports completed sessions to PDF. Select a completed seat to open its full report or use **Listen** to play the takeaway. Voice starts off and can be enabled during a session. The /replay route presents the original scripted walkthrough. The optional run_all_tc.py evaluation script writes its generated report to data/testcases_report.json.

## Deployment

Build the Dockerfile and supply GEMINI_API_KEY, GEMINI_MODEL and optional GEMINI_FALLBACK_MODEL as runtime settings. Serve the app over HTTPS and allow enough request time for sequential provider calls. The deployed demo is public and rate-limited. Use synthetic business briefs. Use /health for the host health check. The app has no database. The workspace displays provider failures without claiming that a decision was generated.

The active backend is app.py and agents/swarm.py. The client lives in frontend/ with its live styles and script in frontend/assets/.

### Container commands

Set the runtime variables above in an ignored .env file first.

    docker build -t agentzero .
    docker run --rm --env-file .env -p 127.0.0.1:5000:5000 agentzero

The local port mapping is for manual review. On a hosting service, pass the same variables through the secrets dashboard and terminate HTTPS at the host.

## Deploy directly on a hosting service

Use Python 3.12. Install with pip install -r requirements.txt. Use waitress-serve --listen=0.0.0.0:$PORT app:app as the start command on a shell-based host. Set APP_ENV=production and supply GEMINI_API_KEY, GEMINI_MODEL and optional GEMINI_FALLBACK_MODEL as runtime settings. Health path: /health.

A live boardroom runs several Gemini calls in one HTTP request. Use a long-running web service and a proxy that can allow requests of several minutes. Avoid functions with fixed short request limits.
