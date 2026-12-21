(() => {
  const HISTORY_KEY = "agentzero_runs_v1";
  const MAX_HISTORY = 6;
  const PAGE_TITLES = {
    page1: "Brief & Mission Control",
    page2: "Specialist Agent Analysis",
    page3: "CEO Executive Directive",
    page4: "Surprise Round — Stress Test",
    page5: "Execution Trace Log",
  };
  const NODE_ORDER = ["research", "finance", "marketing", "challenge", "credit_risk", "compliance", "ceo"];

  let completedSession = null;
  let currentBusinessProblem = "";
  let logEntries = [];
  let activeLogFilter = "ALL";
  let runTimer = null;
  let nodeTimer = null;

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
      const res = await fetch("/health", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      clearTimeout(slowTimer);
      if (res.ok) {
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
    document.querySelectorAll(".nav-link").forEach((b) => b.classList.toggle("active", b.dataset.page === pageId));
    document.querySelectorAll(".page-section").forEach((s) => s.classList.toggle("active", s.id === pageId));
    $("topbar_title").textContent = PAGE_TITLES[pageId] || "AgentZero";
    $("sidebar").classList.remove("open");
    $("mobile_menu_btn").setAttribute("aria-expanded", "false");
  }

  function setStatusChip(state, label) {
    const chip = $("status_bar");
    chip.className = `status-chip ${state}`.trim();
    $("status_text").textContent = label;
  }

  function startPipelineProgress() {
    const start = Date.now();
    $("run_progress_box").hidden = false;
    $("elapsed_tag").hidden = false;
    $("elapsed_tag").textContent = "0s";
    $("progress_elapsed").textContent = "0s";
    $("progress_bar").style.width = "10%";
    const steps = Array.from(document.querySelectorAll(".pipeline-step"));
    steps.forEach((el, i) => {
      el.classList.toggle("active", i === 0);
      el.classList.remove("done");
    });

    runTimer = setInterval(() => {
      const sec = Math.floor((Date.now() - start) / 1000);
      $("elapsed_tag").textContent = `${sec}s`;
      $("progress_elapsed").textContent = `${sec}s`;
      if (sec === 14) $("cold_start_banner").hidden = false;
    }, 1000);

    let idx = 0;
    nodeTimer = setInterval(() => {
      if (idx < NODE_ORDER.length - 1) {
        steps[idx].classList.remove("active");
        steps[idx].classList.add("done");
        idx += 1;
        steps[idx].classList.add("active");
        const pct = Math.min(92, Math.round(((idx + 1) / NODE_ORDER.length) * 90));
        $("progress_bar").style.width = `${pct}%`;
        $("progress_label").textContent = `Running ${steps[idx].querySelector("strong").textContent}…`;
      }
    }, 6200);
  }

  function finishPipelineProgress(ok) {
    clearInterval(runTimer);
    clearInterval(nodeTimer);
    runTimer = null;
    nodeTimer = null;
    $("run_progress_box").hidden = true;
    if ($("service_pill").dataset.state === "online") $("cold_start_banner").hidden = true;
    const steps = Array.from(document.querySelectorAll(".pipeline-step"));
    if (ok) {
      $("progress_bar").style.width = "100%";
      steps.forEach((el) => {
        el.classList.remove("active");
        el.classList.add("done");
      });
    } else {
      steps.forEach((el) => el.classList.remove("active"));
    }
  }

  // Logs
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

  // CEO Decision Parser (safe DOM)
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

  function populateSession(problem, data) {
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

    $("surprise_input").disabled = false;
    $("run_surprise_btn").disabled = false;
    document.querySelectorAll(".surprise-preset").forEach((b) => (b.disabled = false));
    $("surprise_hint").textContent = "Re-runs the adaptive CEO against the baseline strategy.";
  }

  // Local History (real runs only)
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
        $("business_problem").value = item.problem;
        $("problem_chars").textContent = `${item.problem.length} chars`;
        populateSession(item.problem, item.data);
        navigateToPage("page3");
      });
      list.appendChild(btn);
    });
  }

  // Run Boardroom
  async function runBoardroom() {
    const problem = $("business_problem").value.trim();
    if (!problem) {
      $("brief_error_text").textContent = "Enter a business problem before convening the boardroom.";
      $("brief_error").hidden = false;
      $("business_problem").focus();
      return;
    }

    $("brief_error").hidden = true;
    $("run_swarm_btn").disabled = true;
    $("run_btn_label").textContent = "Running Boardroom…";
    setStatusChip("running", "Running 7 agents…");
    startPipelineProgress();
    appendTraceLine(`[SYSTEM] Dispatching boardroom brief: ${problem.slice(0, 120)}${problem.length > 120 ? "…" : ""}`);

    try {
      const response = await fetch("/api/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ business_problem: problem }),
        signal: AbortSignal.timeout(180000),
      });

      const ct = response.headers.get("content-type") || "";
      const data = ct.includes("application/json") ? await response.json() : null;

      if (!response.ok || data?.error) {
        const msg = response.status === 429
          ? "Rate limit reached (10 runs/min). Please wait a moment and retry."
          : data?.error || `Server error (HTTP ${response.status}).`;
        throw new Error(msg);
      }

      setServiceState("online", "Server online");
      populateSession(problem, data);
      if (Array.isArray(data.trace)) data.trace.forEach(appendTraceLine);
      saveRun(problem, data);
      finishPipelineProgress(true);
      setStatusChip("done", "Decision issued");
      showToast("Boardroom complete — CEO directive issued.", "success");
      navigateToPage("page3");
    } catch (err) {
      finishPipelineProgress(false);
      const msg = err?.name === "TimeoutError"
        ? "The boardroom run timed out waiting for the AI provider. Please retry."
        : err?.message || "Boardroom run failed.";
      $("brief_error_text").textContent = msg;
      $("brief_error").hidden = false;
      setStatusChip("error", "Run failed");
      appendTraceLine(`[ERROR] ${msg}`);
      showToast(msg, "error");
    } finally {
      $("run_swarm_btn").disabled = false;
      $("run_btn_label").textContent = "Convene Boardroom";
    }
  }

  // Run Surprise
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
      const response = await fetch("/api/run", {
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

  // Export PDF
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
        if (y > 278) {
          pdf.addPage();
          y = 18;
        }
        pdf.text(line, 16, y);
        y += 5.6;
      }
      y += 5;
    }
    pdf.save("agentzero-boardroom.pdf");
    showToast("Exported PDF report.", "success");
  }

  // Wire events
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll(".nav-link").forEach((btn) =>
      btn.addEventListener("click", () => navigateToPage(btn.dataset.page))
    );
    document.querySelectorAll("[data-goto-page]").forEach((btn) =>
      btn.addEventListener("click", () => navigateToPage(btn.dataset.gotoPage))
    );

    $("mobile_menu_btn").addEventListener("click", () => {
      const open = $("sidebar").classList.toggle("open");
      $("mobile_menu_btn").setAttribute("aria-expanded", String(open));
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

    $("run_swarm_btn").addEventListener("click", runBoardroom);
    $("retry_run_btn").addEventListener("click", runBoardroom);
    $("run_surprise_btn").addEventListener("click", runSurprise);
    $("export_pdf_top").addEventListener("click", downloadReport);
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

    renderHistory();
    renderLogs();
    checkServiceHealth();
  });
})();
