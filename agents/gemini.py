"""Server-side Gemini transport for the boardroom graph."""

import os
import random
import re
import time

import requests


class GeminiUnavailable(RuntimeError):
    def __init__(self, stage, reason):
        super().__init__(f"{stage}: {reason}")
        self.stage = stage


def configured_keys():
    names = (
        "GEMINI_API_KEY", "GOOGLE_API_KEY", "GEMINI_BACKUP_KEY_1",
        "GEMINI_BACKUP_KEY_2", "Bckp1_API", "Bckp2_API",
    )
    candidates = [os.getenv(name, "").strip() for name in names]
    return list(dict.fromkeys(key for key in candidates if key and not key.startswith("your_")))


def _configured_models():
    primary = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
    fallback = os.getenv("GEMINI_FALLBACK_MODEL", "gemini-3.1-flash-lite").strip()
    models = [m for m in (primary, fallback) if m]
    return list(dict.fromkeys(models))


def generate_text(system_prompt, prompt, stage, *, output_tokens=1024):
    keys = configured_keys()
    if not keys:
        raise GeminiUnavailable(stage, "no Gemini credential is configured.")
    models = _configured_models()
    if not models or not all(re.fullmatch(r"gemini-[A-Za-z0-9.-]+", m) for m in models):
        raise GeminiUnavailable(stage, "the Gemini model identifier is invalid.")

    # Bounded retry schedule alternating model and rotating backup keys.
    read_timeouts = (14, 18, 20, 22)
    deadline = time.monotonic() + 78.0
    disabled_keys = set()
    key_index = 0
    model_index = 0
    last_issue = "Gemini did not respond."

    with requests.Session() as session:
        for attempt, read_timeout in enumerate(read_timeouts):
            remaining = deadline - time.monotonic()
            if remaining <= 2:
                last_issue = "Gemini timed out after retries."
                break

            active_keys = [i for i in range(len(keys)) if i not in disabled_keys]
            if not active_keys:
                break
            if key_index not in active_keys:
                key_index = active_keys[0]

            model = models[model_index % len(models)]
            endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            config = {"maxOutputTokens": output_tokens, "temperature": 0.2}
            if model.startswith("gemini-3.") and "flash" in model:
                config["thinkingConfig"] = {"thinkingLevel": "LOW"}
            payload = {
                "systemInstruction": {"parts": [{"text": system_prompt}]},
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": config,
            }

            try:
                response = session.post(
                    endpoint,
                    headers={"x-goog-api-key": keys[key_index]},
                    json=payload,
                    timeout=(4, min(read_timeout, max(3, remaining - 1))),
                    allow_redirects=False,
                )
            except requests.Timeout:
                last_issue = f"Gemini timed out ({model})."
                if len(models) > 1:
                    model_index += 1
                if len(active_keys) > 1:
                    key_index = active_keys[(active_keys.index(key_index) + 1) % len(active_keys)]
            except requests.RequestException:
                last_issue = f"the Gemini service could not be reached ({model})."
                if len(models) > 1:
                    model_index += 1
            else:
                status = response.status_code
                if status == 200:
                    try:
                        candidate = response.json()["candidates"][0]
                        parts = candidate.get("content", {}).get("parts", [])
                        text = "".join(part.get("text", "") for part in parts if not part.get("thought")).strip()
                        finished = candidate.get("finishReason") == "STOP"
                    except (KeyError, IndexError, TypeError, ValueError):
                        text = ""
                        finished = False
                    if text and finished:
                        return text
                    last_issue = f"Gemini did not complete its response ({model})."
                    if len(models) > 1:
                        model_index += 1
                else:
                    last_issue = f"Gemini returned HTTP {status} ({model})."
                    if status in (401, 403):
                        disabled_keys.add(key_index)
                        if len(disabled_keys) >= len(keys):
                            break
                        continue
                    if status == 404 and len(models) > 1:
                        model_index += 1
                        continue
                    if status == 429:
                        if len(active_keys) > 1:
                            key_index = active_keys[(active_keys.index(key_index) + 1) % len(active_keys)]
                        elif len(models) > 1:
                            model_index += 1
                    elif status in (500, 502, 503, 504):
                        if len(models) > 1:
                            model_index += 1
                        if len(active_keys) > 1:
                            key_index = active_keys[(active_keys.index(key_index) + 1) % len(active_keys)]
                    else:
                        break

            if attempt < len(read_timeouts) - 1:
                sleep_for = 0.45 * (attempt + 1) + random.uniform(0, 0.3)
                if time.monotonic() + sleep_for < deadline - 2:
                    time.sleep(sleep_for)

    raise GeminiUnavailable(stage, last_issue)
