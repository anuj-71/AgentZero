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


def generate_text(system_prompt, prompt, stage, *, output_tokens=1024):
    keys = configured_keys()
    if not keys:
        raise GeminiUnavailable(stage, "no Gemini credential is configured.")
    model = os.getenv("GEMINI_MODEL", "gemini-3.1-flash-lite")
    if not re.fullmatch(r"gemini-[A-Za-z0-9.-]+", model):
        raise GeminiUnavailable(stage, "the Gemini model identifier is invalid.")
    endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    config = {"maxOutputTokens": output_tokens, "temperature": 0.2}
    if model.startswith("gemini-3.") and "flash" in model:
        config["thinkingConfig"] = {"thinkingLevel": "LOW"}
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": config,
    }

    key_index = 0
    last_issue = "Gemini did not respond."
    with requests.Session() as session:
        for attempt, read_timeout in enumerate((16, 22, 26)):
            try:
                response = session.post(
                    endpoint, headers={"x-goog-api-key": keys[key_index]}, json=payload,
                    timeout=(4, read_timeout), allow_redirects=False,
                )
            except requests.Timeout:
                last_issue = "Gemini timed out."
            except requests.RequestException:
                last_issue = "the Gemini service could not be reached."
            else:
                status = response.status_code
                if status == 200:
                    try:
                        candidate = response.json()["candidates"][0]
                        parts = candidate.get("content", {}).get("parts", [])
                        text = "".join(part.get("text", "") for part in parts if not part.get("thought")).strip()
                    except (KeyError, IndexError, TypeError, ValueError):
                        text = ""
                    if text and candidate.get("finishReason") == "STOP":
                        return text
                    last_issue = "Gemini did not complete its response."
                else:
                    last_issue = f"Gemini returned HTTP {status}."
                    if status in (401, 403, 429) and key_index + 1 < len(keys):
                        key_index += 1
                    elif status not in (502, 503, 504):
                        break
            if attempt < 2:
                time.sleep(0.45 * (attempt + 1) + random.uniform(0, 0.3))
    raise GeminiUnavailable(stage, last_issue)
