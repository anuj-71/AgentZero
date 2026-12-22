(() => {
  const API_BASE = (window.location.hostname.endsWith(".onrender.com") && window.location.hostname !== "boardroom-zero.onrender.com")
    ? "https://boardroom-zero.onrender.com"
    : "";
  const HISTORY_KEY = "agentzero_runs_v1";
  const MAX_HISTORY = 6;
  const NODE_ORDER = ["research", "finance", "marketing", "challenge", "credit_risk", "compliance", "ceo"];
  const ROLE_COLORS = {
    research: "dot-emerald",
    finance: "dot-blue",
    marketing: "dot-violet",
    challenge: "dot-rose",
    credit_risk: "dot-amber",
    compliance: "dot-cyan",
    ceo: "dot-indigo",
    surprise: "dot-amber",
  };
  // Distinct pitch/rate profiles for browser Web Speech API fallback
  const BROWSER_VOICE_PROFILE = {
    research: { pitch: 1.08, rate: 1.02 },
    finance: { pitch: 0.96, rate: 0.98 },
    marketing: { pitch: 1.15, rate: 1.05 },
    challenge: { pitch: 0.9, rate: 1.06 },
    credit_risk: { pitch: 0.88, rate: 0.96 },
    compliance: { pitch: 1.0, rate: 0.97 },
    ceo: { pitch: 0.84, rate: 0.94 },
    surprise: { pitch: 0.84, rate: 0.95 },
  };

  let completedSession = null;
  let currentBusinessProblem = "";
  let logEntries = [];
  let activeLogFilter = "ALL";
  let runTimer = null;
  let roomTurns = [];
  let completedNodeSet = new Set();

  // Voice Engine State (ElevenLabs -> automatic Browser SpeechSynthesis fallback)
  let voiceEnabled = false;
  let speechSpeed = 1.0;
  let externalTtsHealthy = false;
  let speechQueue = [];
  let isSpeaking = false;
  let activeAudio = null;
  let playback = null;
  let activeTurnEl = null;
  let activeSeatKey = null;

  const $ = (id) => document.getElementById(id);

  function showToast(msg, type = "info") {
    const region = $("toast_region");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    region.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.2s ease";
      setTimeout(() => el.remove(), 220);
    }, 3400);
  }

  function setServiceState(state, label) {
    const pill = $("service_pill");
    pill.dataset.state = state;
    $("service_label").textContent = label;
    $("cold_start_banner").hidden = state !== "waking";
  }

  async function checkServiceHealth(retriesLeft = 4) {
    const slowTimer = setTimeout(() => setServiceState("waking", "Waking server…"), 3000);
    try {
      const res = await fetch(`${API_BASE}/health`, { cache: "no-store", signal: AbortSignal.timeout(15000) });
      clearTimeout(slowTimer);
      if (res.ok) {
        const health = await res.json().catch(() => ({}));
        externalTtsHealthy = health.voiceConfigured === true;
        setServiceState("online", "Server online");
        return;
      }
      if ([502, 503, 504].includes(res.status) && retriesLeft > 0) {
        setServiceState("waking", "Waking server…");
        setTimeout(() => checkServiceHealth(retriesLeft - 1), 6000);
        return;
      }
      setServiceState("offline", "Server unavailable");
    } catch {
      clearTimeout(slowTimer);
      if (retriesLeft > 0) {
        setServiceState("waking", "Waking server…");
        setTimeout(() => checkServiceHealth(retriesLeft - 1), 6000);
      } else {
        setServiceState("offline", "Connection error");
      }
    }
  }

  function navigateToPage(pageId) {
    let activeLabel = "Command Brief";
    document.querySelectorAll(".nav-link").forEach((button) => {
      const active = button.dataset.page === pageId;
      button.classList.toggle("active", active);
      if (active) {
        button.setAttribute("aria-current", "page");
        activeLabel = button.querySelector("span")?.textContent || activeLabel;
      } else {
        button.removeAttribute("aria-current");
      }
    });
    const crumb = $("topbar_view_label");
    if (crumb) crumb.textContent = activeLabel;
    document.querySelectorAll(".page-section").forEach((s) => s.classList.toggle("active", s.id === pageId));
    $("sidebar").classList.remove("open");
    $("mobile_menu_btn").setAttribute("aria-expanded", "false");
    $("runs_menu").open = false;
    const title = $(pageId).querySelector("h1, h2");
    if (title) {
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
    }
    window.scrollTo(0, 0);
  }

  function setStatusChip(state, label) {
    const chip = $("status_bar");
    chip.className = `status-chip ${state}`.trim();
    $("status_text").textContent = label;
  }

  // ---------- Voice Playback (ElevenLabs + Browser TTS Fallback) ----------
  function updateVoicePill(engine, label) {
    const pill = $("voice_engine_pill");
    if (!pill) return;
    pill.dataset.engine = engine;
    pill.textContent = label;
  }

  function updateVoiceButtons() {
    $("voice_toggle_btn").textContent = voiceEnabled ? "Voice on" : "Enable voice";
    $("voice_toggle_btn").setAttribute("aria-pressed", String(voiceEnabled));
    $("voice_replay_btn").disabled = roomTurns.length === 0;
    $("voice_skip_btn").disabled = !isSpeaking;
    $("voice_stop_btn").disabled = !isSpeaking && speechQueue.length === 0;
  }

  function summarizeForSpeech(text) {
    const cleaned = String(text || "")
      .replace(/[*#`]+/g, "")
      .replace(/---+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned.length <= 420) return cleaned;
    const cut = cleaned.slice(0, 420);
    const period = cut.lastIndexOf(". ");
    return period > 180 ? cut.slice(0, period + 1) : `${cut}.`;
  }

  function clearSpeakingHighlight() {
    if (activeTurnEl) activeTurnEl.classList.remove("speaking");
    if (activeSeatKey) {
      const seat = document.querySelector(`.table-seat[data-seat="${activeSeatKey}"]`);
      if (seat) {
        seat.classList.remove("speaking");
        if (completedNodeSet.has(activeSeatKey)) {
          seat.classList.add("done");
          seat.querySelector(".seat-state").textContent = "Done";
        }
      }
      const link = document.querySelector(`.arena-links line[data-link="${activeSeatKey}"]`);
      if (link) {
        link.classList.remove("active");
        if (completedNodeSet.has(activeSeatKey)) link.classList.add("done");
      }
    }
    activeTurnEl = null;
    activeSeatKey = null;
  }

  function stopVoice(clearQueue = true) {
    if (clearQueue) speechQueue = [];
    playback?.abort();
    playback = null;
    clearSpeakingHighlight();
    isSpeaking = false;
    updateRoomActivity();
    updateVoiceButtons();
  }

  function speakWithBrowserTts(text, role, signal) {
    return new Promise((resolve) => {
      if (signal.aborted) return resolve();
      if (!("speechSynthesis" in window)) {
        updateVoicePill("muted", "Voice unavailable");
        resolve();
        return;
      }
      updateVoicePill("browser", "Browser TTS fallback");
      const utter = new SpeechSynthesisUtterance(text);
      const profile = BROWSER_VOICE_PROFILE[role] || { pitch: 1.0, rate: 1.0 };
      utter.pitch = profile.pitch;
      utter.rate = Math.min(2.0, profile.rate * speechSpeed);
      const voices = window.speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang));
      if (voices.length > 0) {
        const idx = Math.max(0, NODE_ORDER.indexOf(role)) % voices.length;
        utter.voice = voices[idx];
      }
      function finish() {
        signal.removeEventListener("abort", cancel);
        resolve();
      }
      function cancel() {
        window.speechSynthesis.cancel();
        finish();
      }
      signal.addEventListener("abort", cancel, { once: true });
      utter.onend = finish;
      utter.onerror = finish;
      try {
        window.speechSynthesis.speak(utter);
      } catch {
        finish();
      }
    });
  }

  async function speakText(text, role, signal) {
    const snippet = summarizeForSpeech(text);
    if (!snippet) return;

    if (externalTtsHealthy) {
      try {
        const res = await fetch(`${API_BASE}/api/tts`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: snippet, agent: role }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        });
        if (res.ok && (res.headers.get("content-type") || "").includes("audio")) {
          const provider = res.headers.get("X-TTS-Provider") || "elevenlabs";
          updateVoicePill(provider, provider === "voicestudio" ? "VoiceStudio Audio" : "ElevenLabs Audio");
          const blob = await res.blob();
          if (signal.aborted) return;
          const played = await new Promise((resolve) => {
            const url = URL.createObjectURL(blob);
            const audio = new Audio(url);
            audio.playbackRate = speechSpeed;
            activeAudio = audio;
            function finish(success) {
              signal.removeEventListener("abort", cancel);
              URL.revokeObjectURL(url);
              if (activeAudio === audio) activeAudio = null;
              resolve(success);
            }
            function cancel() {
              audio.pause();
              finish(false);
            }
            signal.addEventListener("abort", cancel, { once: true });
            audio.onended = () => finish(true);
            audio.onerror = () => finish(false);
            audio.play().catch(() => finish(false));
          });
          if (played || signal.aborted) return;
        }
        externalTtsHealthy = false;
      } catch {
        if (signal.aborted) return;
        externalTtsHealthy = false;
      }
    }

    await speakWithBrowserTts(snippet, role, signal);
  }

  function enqueueSpeech(item) {
    if (!voiceEnabled) return;
    speechQueue.push(item);
    updateVoiceButtons();
    if (!isSpeaking) drainSpeechQueue();
  }

  async function drainSpeechQueue() {
    if (isSpeaking || speechQueue.length === 0) return;
    const controller = new AbortController();
    playback = controller;
    isSpeaking = true;
    updateVoiceButtons();
    while (!controller.signal.aborted && speechQueue.length > 0 && voiceEnabled) {
      const next = speechQueue.shift();
      clearSpeakingHighlight();
      activeSeatKey = next.role === "surprise" ? "ceo" : next.role;
      const seat = document.querySelector(`.table-seat[data-seat="${activeSeatKey}"]`);
      if (seat) {
        seat.classList.remove("working");
        seat.classList.add("speaking");
        seat.querySelector(".seat-state").textContent = "Speaking";
      }
      const link = document.querySelector(`.arena-links line[data-link="${activeSeatKey}"]`);
      if (link) link.classList.add("active");
      $("caption_speaker").textContent = `${next.label} · speaking`;
      $("caption_text").textContent = next.summary || summarizeForSpeech(next.text);
      $("room_table_speaker").textContent = `${next.label} speaking`;
      if (next.el) {
        activeTurnEl = next.el;
        next.el.classList.add("speaking");
      }
      updateVoiceButtons();
      await speakText(next.summary || next.text, next.role, controller.signal);
    }
    if (controller.signal.aborted) return;
    playback = null;
    clearSpeakingHighlight();
    isSpeaking = false;
    updateRoomActivity();
    updateVoiceButtons();
  }

  // ---------- Seats & Pipeline ----------
  function updateRoomActivity() {
    const room = $("page_room");
    const current = room.querySelector(".table-seat.working strong");
    const labels = { ready: "Convene a brief to start", complete: "Decision issued", failed: "Session interrupted", saved: "From recent runs" };
    $("room_table_speaker").textContent = labels[room.dataset.session]
      || (current ? `${current.textContent} is preparing a report` : "Finalizing the decision");
  }

  function setRoomSession(phase, problem) {
    $("page_room").dataset.session = phase;
    $("room_stage_kicker").textContent = { running: "In session", complete: "Complete", failed: "Interrupted", saved: "Saved session" }[phase];
    $("room_brief_btn").hidden = phase === "running" || phase === "complete" || phase === "saved";
    $("room_decision_btn").hidden = phase !== "complete" && phase !== "saved";
    $("room_error").hidden = phase !== "failed";
    if (problem !== undefined) {
      $("session_problem").textContent = problem;
      $("session_brief_summary").textContent = problem;
      $("session_brief").hidden = false;
      $("session_brief").open = false;
      $("room_intro").hidden = true;
    }
    updateRoomActivity();
  }

  function updateTranscriptPosition() {
    const feed = $("room_feed");
    $("jump_latest_btn").hidden = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 32;
  }

  function resetRoomSeats() {
    completedNodeSet.clear();
    roomTurns = [];
    document.querySelectorAll(".table-seat").forEach((s) => {
      s.classList.remove("working", "done", "speaking");
      s.disabled = true;
      s.querySelector(".seat-state").textContent = "Waiting";
    });
    document.querySelectorAll(".arena-links line").forEach((l) => l.classList.remove("active", "done"));
    document.querySelectorAll(".arena-links .dag-edge").forEach((e) => e.classList.remove("active", "done"));
    document.querySelectorAll(".pipeline-step").forEach((el) => el.classList.remove("active", "done"));
    $("room_progress").value = 0;
    const arc = $("hub_progress_arc");
    if (arc) arc.style.strokeDashoffset = "326.73";
    const hubCount = $("hub_count_label");
    if (hubCount) hubCount.textContent = "0 / 7";
    $("room_progress_count").textContent = "0 of 7 agents complete";
    $("caption_speaker").textContent = "Boardroom convened";
    $("caption_text").textContent = "Waiting for the first agent to report around the table…";
    $("transcript_turn_count").textContent = "0 turns";
    $("room_feed").querySelectorAll(".feed-turn").forEach((turn) => turn.remove());
    $("transcript_empty").hidden = false;
    $("transcript_empty").querySelector("strong").textContent = "Waiting for the first report";
    $("transcript_empty").querySelector("p").textContent = "Research opens the session.";
    $("transcript_jump").hidden = true;
    $("jump_latest_btn").hidden = true;
    updateVoiceButtons();
  }

  function markSeatDone(roleKey) {
    const key = roleKey === "surprise" ? "ceo" : roleKey;
    completedNodeSet.add(key);
    const seat = document.querySelector(`.table-seat[data-seat="${key}"]`);
    if (seat) {
      seat.classList.remove("working");
      seat.classList.add("done");
      seat.disabled = false;
      if (!seat.classList.contains("speaking")) seat.querySelector(".seat-state").textContent = "Done";
    }
    const link = document.querySelector(`.arena-links line[data-link="${key}"]`);
    if (link) {
      link.classList.remove("active");
      link.classList.add("done");
    }
    const pipe = document.querySelector(`.pipeline-step[data-node="${key}"]`);
    if (pipe) {
      pipe.classList.remove("active");
      pipe.classList.add("done");
    }
    const count = NODE_ORDER.filter((k) => completedNodeSet.has(k)).length;
    $("room_progress_count").textContent = `${count} of ${NODE_ORDER.length} agents complete`;
    $("room_progress").value = count;
    const arc = $("hub_progress_arc");
    if (arc) arc.style.strokeDashoffset = String((326.73 * (1 - count / NODE_ORDER.length)).toFixed(2));
    const hubCount = $("hub_count_label");
    if (hubCount) hubCount.textContent = `${count} / ${NODE_ORDER.length}`;
    $("progress_bar").style.width = `${(count / NODE_ORDER.length) * 100}%`;
    // Update completed sequential DAG handoff edges
    for (let i = 0; i < NODE_ORDER.length - 1; i++) {
      const a = NODE_ORDER[i];
      const b = NODE_ORDER[i + 1];
      const edge = document.querySelector(`.arena-links .dag-edge[data-edge="${a}-${b}"]`);
      if (!edge) continue;
      if (completedNodeSet.has(a) && completedNodeSet.has(b)) {
        edge.classList.remove("active");
        edge.classList.add("done");
      } else if (completedNodeSet.has(a) && !completedNodeSet.has(b)) {
        edge.classList.add("active");
      }
    }
    const nextKey = NODE_ORDER.find((k) => !completedNodeSet.has(k));
    if (nextKey) {
      const nextSeat = document.querySelector(`.table-seat[data-seat="${nextKey}"]`);
      if (nextSeat && !nextSeat.classList.contains("working")) {
        nextSeat.classList.add("working");
        nextSeat.querySelector(".seat-state").textContent = "Thinking";
      }
      const nextLink = document.querySelector(`.arena-links line[data-link="${nextKey}"]`);
      if (nextLink) nextLink.classList.add("active");
      const nextPipe = document.querySelector(`.pipeline-step[data-node="${nextKey}"]`);
      if (nextPipe) nextPipe.classList.add("active");
      $("progress_label").textContent = `Running ${nextPipe?.querySelector("strong")?.textContent || nextKey}…`;
    }
    if (!isSpeaking) updateRoomActivity();
  }

  function appendRoomTurn({ role, label, summary, text, autoSpeak = true }) {
    const feed = $("room_feed");
    const following = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 32
      && !feed.querySelector("details[open]");
    $("transcript_empty").hidden = true;

    const brief = summary || summarizeForSpeech(text);
    const turnEl = document.createElement("article");
    turnEl.className = "feed-turn";
    turnEl.dataset.role = role;
    turnEl.tabIndex = -1;

    const head = document.createElement("div");
    head.className = "feed-turn-head";

    const speaker = document.createElement("span");
    speaker.className = "feed-turn-speaker";
    const dot = document.createElement("span");
    dot.className = `role-dot ${ROLE_COLORS[role] || "dot-indigo"}`;
    speaker.append(dot, document.createTextNode(label));

    const meta = document.createElement("span");
    meta.className = "feed-turn-meta";
    const ts = document.createElement("span");
    ts.className = "mono-dim";
    ts.textContent = new Date().toTimeString().split(" ")[0];
    const listen = document.createElement("button");
    listen.type = "button";
    listen.className = "icon-copy-btn";
    listen.textContent = "Listen";
    listen.setAttribute("aria-label", `Listen to ${label}`);
    listen.addEventListener("click", () => {
      stopVoice(true);
      if (!voiceEnabled) {
        voiceEnabled = true;
        updateVoiceButtons();
      }
      enqueueSpeech({ role, label, summary: brief, text, el: turnEl });
    });
    meta.append(ts, listen);
    head.append(speaker, meta);

    // Concise to-the-point spoken line shown first
    const briefEl = document.createElement("p");
    briefEl.className = "feed-turn-summary";
    briefEl.textContent = brief;

    // Expandable FULL verbatim report right underneath
    const details = document.createElement("details");
    details.className = "feed-details";
    const sum = document.createElement("summary");
    sum.textContent = "View full report";
    const body = document.createElement("div");
    body.className = "feed-turn-body";
    body.textContent = text;
    details.append(sum, body);

    turnEl.append(head, briefEl, details);
    feed.appendChild(turnEl);
    if (following) feed.scrollTop = feed.scrollHeight;
    updateTranscriptPosition();
    $("transcript_jump").hidden = false;

    const record = { role, label, summary: brief, text, el: turnEl };
    roomTurns.push(record);
    $("transcript_turn_count").textContent = `${roomTurns.length} turn${roomTurns.length === 1 ? "" : "s"}`;
    if (!isSpeaking) {
      $("caption_speaker").textContent = label;
      $("caption_text").textContent = brief;
    }
    updateVoiceButtons();
    if (autoSpeak && voiceEnabled) enqueueSpeech(record);
  }

  // ---------- Elapsed Timer ----------
  function startTimer() {
    const start = Date.now();
    $("run_progress_box").hidden = false;
    $("elapsed_tag").hidden = false;
    $("elapsed_tag").textContent = "0s";
    $("progress_elapsed").textContent = "0s";
    $("progress_bar").style.width = "8%";
    runTimer = setInterval(() => {
      const sec = Math.floor((Date.now() - start) / 1000);
      $("elapsed_tag").textContent = `${sec}s`;
      $("progress_elapsed").textContent = `${sec}s`;
      if (sec === 14) $("cold_start_banner").hidden = false;
    }, 1000);
  }

  function stopTimer() {
    clearInterval(runTimer);
    runTimer = null;
    $("run_progress_box").hidden = true;
    if ($("service_pill").dataset.state === "online") $("cold_start_banner").hidden = true;
  }

  // ---------- Logs ----------
  function classifyLog(text) {
    const up = text.toUpperCase();
    if (up.includes("[ERROR]")) return "error";
    if (up.includes("[SURPRISE]")) return "surprise";
    if (up.includes("[CEO]") || up.includes("[COMPARE]")) return "ceo";
    if (up.includes("[COMPLIANCE]")) return "compliance";
    if (up.includes("[CREDIT RISK]")) return "credit";
    if (up.includes("[MARKETING]")) return "marketing";
    if (up.includes("[FINANCE]")) return "finance";
    if (up.includes("[RESEARCH]")) return "research";
    return "system";
  }

  function appendTraceLine(entry) {
    const now = new Date().toTimeString().split(" ")[0];
    logEntries.push({ ts: now, text: String(entry), cat: classifyLog(String(entry)) });
    $("badge_logs").textContent = String(logEntries.length);
    $("badge_logs").hidden = logEntries.length === 0;
    renderLogs();
  }

  function renderLogs() {
    const container = $("trace_log_container");
    container.replaceChildren();
    const filtered = activeLogFilter === "ALL"
      ? logEntries
      : logEntries.filter((e) => e.text.toUpperCase().includes(activeLogFilter));

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "log-empty";
      empty.textContent = logEntries.length === 0 ? "No events recorded yet. Dispatch a brief to stream the execution trace." : "No log entries match this filter.";
      container.appendChild(empty);
      return;
    }

    filtered.forEach((item) => {
      const row = document.createElement("div");
      row.className = "log-line";
      const ts = document.createElement("span");
      ts.className = "log-ts";
      ts.textContent = `[${item.ts}]`;
      const msg = document.createElement("span");
      msg.className = `log-msg cat-${item.cat}`;
      msg.textContent = item.text;
      row.append(ts, msg);
      container.appendChild(row);
    });
    container.scrollTop = container.scrollHeight;
  }

  // ---------- CEO Decision Renderer ----------
  function renderCeoDecision(ceoText, kpis) {
    const container = $("ceo_decision_display");
    container.replaceChildren();

    if (!ceoText) {
      const empty = document.createElement("div");
      empty.className = "panel empty-panel";
      empty.innerHTML = "<h3>No directive generated</h3><p>Submit a brief to generate a CEO decision.</p>";
      container.appendChild(empty);
      return;
    }

    const regex = /(STRATEGY COMPARISON|DECISION|EVIDENCE USED|REJECTED ALTERNATIVE|KEY RISKS|IMPLEMENTATION|KPIs):\s*([\s\S]*?)(?=(?:STRATEGY COMPARISON|DECISION|EVIDENCE USED|REJECTED ALTERNATIVE|KEY RISKS|IMPLEMENTATION|KPIs):|$)/gi;
    const sections = {};
    let m;
    while ((m = regex.exec(ceoText)) !== null) {
      sections[m[1].toUpperCase().trim()] = m[2].trim();
    }

    if (sections["DECISION"]) {
      const hero = document.createElement("div");
      hero.className = "decision-hero";
      const lbl = document.createElement("div");
      lbl.className = "block-label";
      lbl.textContent = "Final Decision";
      const txt = document.createElement("div");
      txt.className = "block-text";
      txt.textContent = sections["DECISION"];
      hero.append(lbl, txt);
      container.appendChild(hero);
    }

    const grid = document.createElement("div");
    grid.className = "decision-grid";
    const order = [
      ["STRATEGY COMPARISON", "Strategy Comparison", "accent", true],
      ["EVIDENCE USED", "Evidence Used", "", false],
      ["REJECTED ALTERNATIVE", "Rejected Alternative", "rose", false],
      ["KEY RISKS", "Key Risks & Trade-offs", "amber", false],
      ["IMPLEMENTATION", "Implementation Plan", "accent", true],
    ];

    let renderedAny = Boolean(sections["DECISION"]);
    order.forEach(([key, label, cls, full]) => {
      if (!sections[key]) return;
      renderedAny = true;
      const card = document.createElement("div");
      card.className = `decision-block${full ? " full" : ""}`;
      const lbl = document.createElement("div");
      lbl.className = `block-label ${cls}`.trim();
      lbl.textContent = label;
      const txt = document.createElement("div");
      txt.className = "block-text";
      txt.textContent = sections[key];
      card.append(lbl, txt);
      grid.appendChild(card);
    });

    if (!renderedAny) {
      const card = document.createElement("div");
      card.className = "decision-block full";
      const lbl = document.createElement("div");
      lbl.className = "block-label accent";
      lbl.textContent = "Executive Directive";
      const txt = document.createElement("div");
      txt.className = "block-text";
      txt.textContent = ceoText;
      card.append(lbl, txt);
      grid.appendChild(card);
    }

    if (grid.childElementCount > 0) container.appendChild(grid);

    if (Array.isArray(kpis) && kpis.length > 0) {
      const wrap = document.createElement("div");
      wrap.className = "decision-block";
      const lbl = document.createElement("div");
      lbl.className = "block-label";
      lbl.textContent = "Tracked KPI Targets";
      const kgrid = document.createElement("div");
      kgrid.className = "kpi-grid";
      kpis.forEach((k) => {
        const pill = document.createElement("div");
        pill.className = "kpi-card";
        pill.textContent = String(k);
        kgrid.appendChild(pill);
      });
      wrap.append(lbl, kgrid);
      container.appendChild(wrap);
    }
  }

  function applyPartialCard(roleKey, text) {
    const map = {
      research: "research_card_content",
      finance: "finance_card_content",
      marketing: "marketing_card_content",
      challenge: "challenge_card_content",
      credit_risk: "credit_risk_card_content",
      compliance: "compliance_card_content",
    };
    if (map[roleKey]) $(map[roleKey]).textContent = text;
    if (roleKey === "ceo") {
      $("original_decision_ref").textContent = text;
      $("dot_decision").hidden = false;
    }
    if (roleKey === "surprise") {
      $("revised_decision_display").textContent = text;
      $("dot_surprise").hidden = false;
    }
    $("badge_analysis").hidden = false;
  }

  function populateSession(problem, data, rebuildFeed = false) {
    currentBusinessProblem = problem;
    completedSession = data;

    $("research_card_content").textContent = data.research || "No research output returned.";
    $("finance_card_content").textContent = data.finance || "No finance output returned.";
    $("marketing_card_content").textContent = data.marketing || "No marketing output returned.";
    $("credit_risk_card_content").textContent = data.credit_risk || data.devils_advocate || "No credit risk output returned.";
    $("compliance_card_content").textContent = data.compliance || data.operations || "No compliance output returned.";
    $("challenge_card_content").textContent = data.challenge || "No conflict review returned.";

    renderCeoDecision(data.ceo_decision, data.kpis);
    $("original_decision_ref").textContent = data.ceo_decision || "No baseline decision available.";
    if (data.revised_decision) {
      $("revised_decision_display").textContent = data.revised_decision;
      $("dot_surprise").hidden = false;
    }

    $("badge_analysis").hidden = false;
    $("dot_decision").hidden = false;
    $("dot_room").hidden = false;

    $("surprise_input").disabled = false;
    $("run_surprise_btn").disabled = false;
    document.querySelectorAll(".surprise-preset").forEach((b) => (b.disabled = false));
    $("surprise_hint").textContent = "Re-runs the adaptive CEO against the baseline strategy.";

    if (rebuildFeed) {
      stopVoice(true);
      resetRoomSeats();
      const ordered = [
        ["research", "Research Agent", data.research],
        ["finance", "Finance & Treasury", data.finance],
        ["marketing", "Marketing & Sales", data.marketing],
        ["challenge", "Conflict Reviewer", data.challenge],
        ["credit_risk", "Credit Risk Agent", data.credit_risk],
        ["compliance", "Compliance Agent", data.compliance],
        ["ceo", "CEO Agent", data.ceo_decision],
      ];
      ordered.forEach(([role, label, text]) => {
        if (!text) return;
        markSeatDone(role);
        appendRoomTurn({ role, label, text, autoSpeak: false });
      });
      if (data.revised_decision) {
        appendRoomTurn({ role: "surprise", label: "Adaptive CEO", text: data.revised_decision, autoSpeak: false });
      }
      setRoomSession("saved", problem);
      setStatusChip("done", "Saved session");
    }
  }

  // ---------- History ----------
  function readHistory() {
    try {
      const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveRun(problem, data) {
    const items = readHistory().filter((r) => r.problem !== problem);
    items.unshift({ problem, time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), data });
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, MAX_HISTORY)));
    } catch {
      // Ignore quota issues.
    }
    renderHistory();
  }

  function renderHistory() {
    const list = $("run_history_list");
    const clearBtn = $("clear_history_btn");
    const items = readHistory();
    list.replaceChildren();
    clearBtn.hidden = items.length === 0;
    if (items.length === 0) {
      const p = document.createElement("p");
      p.className = "history-empty";
      p.textContent = "Completed sessions appear here.";
      list.appendChild(p);
      return;
    }
    items.forEach((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "history-btn";
      const t = document.createElement("span");
      t.className = "history-title";
      t.textContent = item.problem;
      const tm = document.createElement("span");
      tm.className = "history-time";
      tm.textContent = item.time;
      btn.append(t, tm);
      btn.addEventListener("click", () => {
        if ($("run_swarm_btn").disabled || $("run_surprise_btn").textContent === "Adapting…") {
          showToast("Wait for the current session to finish.");
          return;
        }
        $("business_problem").value = item.problem;
        $("problem_chars").textContent = `${item.problem.length} chars`;
        populateSession(item.problem, item.data, true);
        navigateToPage("page_room");
      });
      list.appendChild(btn);
    });
  }

  // ---------- SSE Stream Helper ----------
  async function consumeSse(response, onEvent) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() || "";
      for (const chunk of parts) {
        let eventName = "message";
        let dataLines = [];
        for (const line of chunk.split("\n")) {
          if (line.startsWith("event:")) eventName = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length > 0) {
          onEvent(eventName, JSON.parse(dataLines.join("\n")));
        }
      }
    }
  }

  // ---------- Run Live Streaming Boardroom ----------
  async function runBoardroom() {
    if ($("run_swarm_btn").disabled || $("run_surprise_btn").textContent === "Adapting…") return;
    const problem = $("business_problem").value.trim();
    if (!problem) {
      $("brief_error_text").textContent = "Enter a business problem before convening the boardroom.";
      $("brief_error").hidden = false;
      $("business_problem").focus();
      return;
    }

    stopVoice(true);
    resetRoomSeats();
    $("brief_error").hidden = true;
    $("run_swarm_btn").disabled = true;
    $("run_btn_label").textContent = "Running Boardroom…";
    $("dot_room").hidden = false;
    setStatusChip("running", "Streaming live…");
    startTimer();
    navigateToPage("page_room");

    const firstSeat = document.querySelector('.table-seat[data-seat="research"]');
    if (firstSeat) {
      firstSeat.classList.add("working");
      firstSeat.querySelector(".seat-state").textContent = "Thinking";
    }
    const firstLink = document.querySelector('.arena-links line[data-link="research"]');
    if (firstLink) firstLink.classList.add("active");
    setRoomSession("running", problem);
    appendTraceLine(`[SYSTEM] Convening live boardroom: ${problem.slice(0, 120)}${problem.length > 120 ? "…" : ""}`);

    try {
      const response = await fetch(`${API_BASE}/api/run-stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ business_problem: problem }),
        signal: AbortSignal.timeout(210000),
      });

      if (!response.ok || !(response.headers.get("content-type") || "").includes("text/event-stream")) {
        const errData = await response.json().catch(() => null);
        const msg = response.status === 429
          ? "Rate limit reached (10 runs/min). Please wait a moment and retry."
          : errData?.error || `Server error (HTTP ${response.status}).`;
        throw new Error(msg);
      }

      setServiceState("online", "Server online");
      let finalPayload = null;
      let streamError = null;

      await consumeSse(response, (eventName, payload) => {
        if (eventName === "node") {
          markSeatDone(payload.role);
          applyPartialCard(payload.role, payload.text);
          if (payload.role === "ceo") {
            renderCeoDecision(payload.text, payload.kpis || []);
          }
          if (Array.isArray(payload.trace)) payload.trace.forEach(appendTraceLine);
          appendRoomTurn({ role: payload.role, label: payload.label, summary: payload.summary, text: payload.text, autoSpeak: true });
        } else if (eventName === "complete") {
          finalPayload = payload;
        } else if (eventName === "error") {
          streamError = payload.error || "The boardroom could not complete this run.";
        }
      });

      if (streamError) throw new Error(streamError);
      if (!finalPayload) throw new Error("Stream ended before the CEO directive completed.");

      populateSession(problem, finalPayload, false);
      saveRun(problem, finalPayload);
      stopTimer();
      setStatusChip("done", "Decision issued");
      setRoomSession("complete");
      showToast("Boardroom complete: CEO directive issued.", "success");
    } catch (err) {
      stopTimer();
      const msg = err?.name === "TimeoutError"
        ? "The boardroom run timed out waiting for the AI provider. Please retry."
        : err?.message || "Boardroom run failed.";
      $("brief_error_text").textContent = msg;
      $("brief_error").hidden = false;
      $("room_error_text").textContent = msg;
      setRoomSession("failed");
      $("page_room").querySelectorAll(".table-seat.working").forEach((seat) => {
        seat.classList.remove("working");
        seat.querySelector(".seat-state").textContent = "Interrupted";
      });
      $("page_room").querySelectorAll(".arena-links line.active:not(.done)").forEach((link) => link.classList.remove("active"));
      $("transcript_empty").querySelector("strong").textContent = "Session interrupted";
      $("transcript_empty").querySelector("p").textContent = "Return to the brief to retry.";
      setStatusChip("error", "Run failed");
      appendTraceLine(`[ERROR] ${msg}`);
      showToast(msg, "error");
    } finally {
      $("run_swarm_btn").disabled = false;
      $("run_btn_label").textContent = "Convene Boardroom";
    }
  }

  // ---------- Surprise Round ----------
  async function runSurprise() {
    const surprise = $("surprise_input").value.trim();
    if (!surprise) {
      showToast("Enter a surprise event first.", "error");
      $("surprise_input").focus();
      return;
    }
    if (!currentBusinessProblem) {
      showToast("Run the initial boardroom first.", "error");
      return;
    }

    const btn = $("run_surprise_btn");
    btn.disabled = true;
    btn.textContent = "Adapting…";
    $("revised_decision_display").textContent = "Re-evaluating baseline decision against the surprise event…";
    setStatusChip("running", "Running surprise round…");
    appendTraceLine(`[SURPRISE] Injecting disruption: ${surprise}`);

    try {
      const response = await fetch(`${API_BASE}/api/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ business_problem: currentBusinessProblem, surprise }),
        signal: AbortSignal.timeout(180000),
      });
      const ct = response.headers.get("content-type") || "";
      const data = ct.includes("application/json") ? await response.json() : null;
      if (!response.ok || data?.error) {
        throw new Error(data?.error || `Surprise round failed (HTTP ${response.status}).`);
      }

      completedSession = data;
      $("revised_decision_display").textContent = data.revised_decision || "No revised decision returned.";
      $("dot_surprise").hidden = false;
      if (Array.isArray(data.trace)) {
        data.trace.filter((t) => String(t).includes("[SURPRISE]")).forEach(appendTraceLine);
      }
      if (data.revised_decision) {
        appendRoomTurn({ role: "surprise", label: "Adaptive CEO", text: data.revised_decision, autoSpeak: true });
      }
      saveRun(currentBusinessProblem, data);
      setStatusChip("done", "Strategy revised");
      showToast("Adaptive CEO directive issued.", "success");
    } catch (err) {
      $("revised_decision_display").textContent = `Error: ${err.message}`;
      appendTraceLine(`[ERROR] Surprise round failed: ${err.message}`);
      setStatusChip("error", "Surprise failed");
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Inject Surprise";
    }
  }

  // ---------- PDF Export ----------
  function downloadReport() {
    if (!completedSession) {
      showToast("Run the boardroom before exporting a PDF.", "error");
      return;
    }
    if (!window.jspdf?.jsPDF) {
      showToast("PDF generator is still loading. Try again in a moment.", "error");
      return;
    }
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF();
    const sections = [
      ["Business Brief", currentBusinessProblem],
      ["CEO Decision", completedSession.ceo_decision],
      ["Revised Decision (Surprise)", completedSession.revised_decision],
      ["Execution Trace", (completedSession.trace || []).join("\n")],
    ];
    let y = 20;
    pdf.setFontSize(17);
    pdf.text("AgentZero Boardroom Report", 16, y);
    y += 12;
    pdf.setFontSize(10);
    for (const [label, value] of sections) {
      if (!value) continue;
      for (const line of pdf.splitTextToSize(`${label}\n${value}`, 176)) {
        if (y > 278) { pdf.addPage(); y = 18; }
        pdf.text(line, 16, y);
        y += 5.6;
      }
      y += 5;
    }
    pdf.save("agentzero-boardroom.pdf");
    showToast("Exported PDF report.", "success");
  }

  // ---------- Event Wiring ----------
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll(".nav-link").forEach((btn) =>
      btn.addEventListener("click", () => navigateToPage(btn.dataset.page))
    );
    document.addEventListener("click", (event) => {
      const button = event.target.closest("[data-goto-page]");
      if (!button) return;
      if (button.tagName === "A" && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
      event.preventDefault();
      navigateToPage(button.dataset.gotoPage);
    });

    $("mobile_menu_btn").addEventListener("click", () => {
      const open = $("sidebar").classList.toggle("open");
      if (open) $("runs_menu").open = false;
      $("mobile_menu_btn").setAttribute("aria-expanded", String(open));
    });
    const backdrop = $("sidebar_backdrop");
    if (backdrop) {
      backdrop.addEventListener("click", () => {
        $("sidebar").classList.remove("open");
        $("mobile_menu_btn").setAttribute("aria-expanded", "false");
      });
    }
    $("business_problem").addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        runBoardroom();
      }
    });
    $("surprise_input").addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        runSurprise();
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const tag = (event.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || event.target?.isContentEditable) return;
      const viewKeys = { "1": "page1", "2": "page_room", "3": "page2", "4": "page3", "5": "page4", "6": "page5" };
      if (viewKeys[event.key]) navigateToPage(viewKeys[event.key]);
    });
    $("runs_menu").addEventListener("toggle", () => {
      if (!$("runs_menu").open) return;
      $("sidebar").classList.remove("open");
      $("mobile_menu_btn").setAttribute("aria-expanded", "false");
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if ($("sidebar").classList.contains("open")) {
        $("sidebar").classList.remove("open");
        $("mobile_menu_btn").setAttribute("aria-expanded", "false");
        $("mobile_menu_btn").focus();
      } else if ($("runs_menu").open) {
        $("runs_menu").open = false;
        $("runs_menu").querySelector("summary").focus();
      }
    });
    $("room_feed").addEventListener("scroll", updateTranscriptPosition);
    $("jump_latest_btn").addEventListener("click", () => {
      const feed = $("room_feed");
      feed.scrollTop = feed.scrollHeight;
      feed.focus({ preventScroll: true });
      updateTranscriptPosition();
    });

    $("business_problem").addEventListener("input", () => {
      $("problem_chars").textContent = `${$("business_problem").value.length} chars`;
    });

    document.querySelectorAll(".preset-chip:not(.surprise-preset)").forEach((chip) => {
      chip.addEventListener("click", () => {
        $("business_problem").value = chip.dataset.preset;
        $("problem_chars").textContent = `${chip.dataset.preset.length} chars`;
        $("business_problem").focus();
      });
    });

    document.querySelectorAll(".surprise-preset").forEach((chip) => {
      chip.addEventListener("click", () => {
        $("surprise_input").value = chip.dataset.preset;
        $("surprise_input").focus();
      });
    });

    $("clear_problem_btn").addEventListener("click", () => {
      $("business_problem").value = "";
      $("problem_chars").textContent = "0 chars";
      $("brief_error").hidden = true;
      $("business_problem").focus();
    });

    // Voice controls
    $("voice_toggle_btn").addEventListener("click", () => {
      voiceEnabled = !voiceEnabled;
      if (!voiceEnabled) {
        stopVoice(true);
        updateVoicePill("muted", "Voice muted");
      } else {
        updateVoicePill(externalTtsHealthy ? "elevenlabs" : "browser", externalTtsHealthy ? "Voice Ready" : "Browser TTS fallback");
      }
      updateVoiceButtons();
    });

    $("voice_speed_btn").addEventListener("click", () => {
      speechSpeed = speechSpeed === 1.0 ? 1.5 : speechSpeed === 1.5 ? 2.0 : 1.0;
      $("voice_speed_btn").textContent = `${speechSpeed}×`;
      $("voice_speed_btn").setAttribute("aria-label", `Speech speed: ${speechSpeed}×`);
      if (activeAudio) activeAudio.playbackRate = speechSpeed;
    });

    document.querySelectorAll(".table-seat").forEach((seat) => {
      seat.addEventListener("click", () => {
        const key = seat.dataset.seat;
        const turn = roomTurns.find((t) => t.role === key);
        if (!turn) return;
        const details = turn.el.querySelector("details");
        if (details) details.open = true;
        if (window.matchMedia("(max-width: 880px)").matches) {
          $("transcript_title").scrollIntoView({ block: "start" });
        }
        $("room_feed").scrollTop = turn.el.offsetTop - $("room_feed").offsetTop;
        turn.el.focus({ preventScroll: true });
      });
    });

    $("voice_replay_btn").addEventListener("click", () => {
      if (roomTurns.length === 0) return;
      stopVoice(true);
      voiceEnabled = true;
      roomTurns.forEach((turn) => enqueueSpeech(turn));
      updateVoiceButtons();
    });

    $("voice_skip_btn").addEventListener("click", () => {
      stopVoice(false);
      drainSpeechQueue();
    });

    $("voice_stop_btn").addEventListener("click", () => stopVoice(true));

    $("run_swarm_btn").addEventListener("click", runBoardroom);
    $("retry_run_btn").addEventListener("click", runBoardroom);
    $("run_surprise_btn").addEventListener("click", runSurprise);
    $("export_pdf_btn").addEventListener("click", downloadReport);

    $("copy_decision_btn").addEventListener("click", async () => {
      if (!completedSession?.ceo_decision) {
        showToast("No CEO decision to copy yet.", "error");
        return;
      }
      await navigator.clipboard.writeText(completedSession.ceo_decision);
      showToast("CEO decision copied.", "success");
    });

    document.querySelectorAll("[data-copy-target]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const text = $(btn.dataset.copyTarget)?.textContent || "";
        if (!text.trim()) return;
        await navigator.clipboard.writeText(text);
        showToast("Section copied.", "success");
      });
    });

    document.querySelectorAll(".filter-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        activeLogFilter = chip.dataset.filter;
        document.querySelectorAll(".filter-chip").forEach((c) => c.classList.toggle("active", c === chip));
        renderLogs();
      });
    });

    $("clear_history_btn").addEventListener("click", () => {
      localStorage.removeItem(HISTORY_KEY);
      renderHistory();
      showToast("History cleared.");
    });

    // Warm up browser voices list
    if ("speechSynthesis" in window) {
      window.speechSynthesis.getVoices();
    }

    renderHistory();
    renderLogs();
    updateVoiceButtons();
    checkServiceHealth();
  });
})();
