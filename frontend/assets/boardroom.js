let completedSession = null;

    // State
    let currentBusinessProblem = "";
    let isRunning = false;

    // Navigation
    const navLinks = document.querySelectorAll('.nav-link');
    const pageSections = document.querySelectorAll('.page-section');

    function navigateToPage(pageId) {
      navLinks.forEach(link => {
        if (link.getAttribute('data-page') === pageId) {
          link.classList.add('active');
        } else {
          link.classList.remove('active');
        }
      });

      pageSections.forEach(section => {
        if (section.id === pageId) {
          section.classList.add('active');
        } else {
          section.classList.remove('active');
        }
      });
    }

    navLinks.forEach(link => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        const targetPage = link.getAttribute('data-page');
        navigateToPage(targetPage);
      });
    });

    // Formatting timestamp
    function getTimestamp() {
      const now = new Date();
      return '[' + now.toTimeString().split(' ')[0] + ']';
    }

    // Append log line
    function appendTraceLine(entry) {
      const container = document.getElementById('trace_log_container');
      const line = document.createElement('div');
      line.className = 'log-line';

      let colorClass = 'log-content';
      if (entry.includes('[RESEARCH]')) colorClass = 'log-research';
      else if (entry.includes('[FINANCE]')) colorClass = 'log-finance';
      else if (entry.includes('[MARKETING]')) colorClass = 'log-marketing';
      else if (entry.includes('[CHALLENGE]')) colorClass = 'log-challenge';
      else if (entry.includes('[CEO]')) colorClass = 'log-ceo';
      else if (entry.includes('[SURPRISE]')) colorClass = 'log-surprise';

      line.innerHTML = `
        <span class="log-ts">${getTimestamp()}</span>
        <span class="${colorClass}">${escapeHtml(entry)}</span>
      `;
      container.appendChild(line);
      container.scrollTop = container.scrollHeight;
    }

    function escapeHtml(text) {
      if (!text) return '';
      return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
    }

    // Parse CEO output into formatted sections
    function renderCeoDecision(ceoText, kpis) {
      const display = document.getElementById('ceo_decision_display');
      display.innerHTML = '';

      if (!ceoText) {
        display.innerHTML = '<div class="card-empty">No decision generated.</div>';
        return;
      }

      const sectionRegex = /(DECISION|EVIDENCE USED|REJECTED ALTERNATIVE|KEY RISKS|IMPLEMENTATION|KPIs):\s*([\s\S]*?)(?=(?:DECISION|EVIDENCE USED|REJECTED ALTERNATIVE|KEY RISKS|IMPLEMENTATION|KPIs):|$)/gi;
      let match;
      const parsedSections = {};

      while ((match = sectionRegex.exec(ceoText)) !== null) {
        const title = match[1].toUpperCase().trim();
        const content = match[2].trim();
        parsedSections[title] = content;
      }

      const sectionConfigs = [
        { key: 'DECISION', label: 'DECISION', cssClass: 'decision', lblClass: 'lbl-decision' },
        { key: 'EVIDENCE USED', label: 'EVIDENCE USED', cssClass: 'evidence', lblClass: 'lbl-evidence' },
        { key: 'REJECTED ALTERNATIVE', label: 'REJECTED ALTERNATIVE', cssClass: 'rejected', lblClass: 'lbl-rejected' },
        { key: 'KEY RISKS', label: 'KEY RISKS', cssClass: 'risks', lblClass: 'lbl-risks' },
        { key: 'IMPLEMENTATION', label: 'IMPLEMENTATION', cssClass: 'implementation', lblClass: 'lbl-implementation' },
        { key: 'KPIs', label: 'KPIs', cssClass: 'kpis-block', lblClass: 'lbl-kpis' }
      ];

      sectionConfigs.forEach(cfg => {
        if (parsedSections[cfg.key]) {
          const block = document.createElement('div');
          block.className = `ceo-section-block ${cfg.cssClass}`;
          block.innerHTML = `
            <div class="ceo-label ${cfg.lblClass}">&#9654; ${cfg.label}</div>
            <div class="ceo-text">${escapeHtml(parsedSections[cfg.key])}</div>
          `;
          display.appendChild(block);
        }
      });

      // If regex did not match standard structure, output full text
      if (Object.keys(parsedSections).length === 0) {
        const fallback = document.createElement('div');
        fallback.className = 'ceo-section-block decision';
        fallback.innerHTML = `
          <div class="ceo-label lbl-decision">&#9654; EXECUTIVE SUMMARY</div>
          <div class="ceo-text">${escapeHtml(ceoText)}</div>
        `;
        display.appendChild(fallback);
      }

      // Display KPI badges / pills
      if (kpis && kpis.length > 0) {
        const kpiBlock = document.createElement('div');
        kpiBlock.style.marginTop = '10px';
        kpiBlock.innerHTML = `<div class="ceo-label lbl-kpis">&#9889; TRACKED KPI TARGETS:</div>`;

        const pillsContainer = document.createElement('div');
        pillsContainer.className = 'kpi-pills';
        kpis.forEach(kpi => {
          const pill = document.createElement('div');
          pill.className = 'kpi-pill';
          pill.textContent = kpi;
          pillsContainer.appendChild(pill);
        });
        kpiBlock.appendChild(pillsContainer);
        display.appendChild(kpiBlock);
      }
    }

    // Deploy Swarm Handler
    document.getElementById('run_swarm_btn').addEventListener('click', async () => {
      const problemInput = document.getElementById('business_problem').value.trim();
      if (!problemInput) {
        alert('Please enter a business problem statement.');
        return;
      }

      currentBusinessProblem = problemInput;
      isRunning = true;

      const statusBar = document.getElementById('status_bar');
      const statusText = document.getElementById('status_text');
      const statusCursor = document.getElementById('status_cursor');
      const runBtn = document.getElementById('run_swarm_btn');

      statusBar.classList.add('active');
      statusText.textContent = 'DEPLOYING SWARM...';
      statusCursor.style.display = 'inline-block';
      runBtn.disabled = true;

      appendTraceLine('[SYSTEM] Dispatching swarm mission: ' + problemInput);

      try {
        const response = await fetch('/api/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ business_problem: problemInput })
        });

        const data = await response.json();

        if (!response.ok || data.error) {
          throw new Error(data.error || 'Server error occurred');
        }

        // Populate Cards
        document.getElementById('research_card_content').textContent = data.research || 'No research output';
        document.getElementById('finance_card_content').textContent = data.finance || 'No finance output';
        document.getElementById('marketing_card_content').textContent = data.marketing || 'No marketing output';
        document.getElementById('challenge_card_content').textContent = data.challenge || 'No challenge output';

        // Populate CEO Decision
        renderCeoDecision(data.ceo_decision, data.kpis);

        // Populate Trace Log
        completedSession = data;
        if (data.trace && Array.isArray(data.trace)) {
          data.trace.forEach(entry => appendTraceLine(entry));
        }

        // Enable Surprise Round
        document.getElementById('surprise_input').disabled = false;
        document.getElementById('run_surprise_btn').disabled = false;

        statusText.textContent = 'MISSION COMPLETE // CEO DECISION ISSUED';
        statusCursor.style.display = 'none';

        // Auto-navigate to Page 2, then Page 3
        setTimeout(() => {
          navigateToPage('page2');
          setTimeout(() => {
            navigateToPage('page3');
          }, 600);
        }, 600);

      } catch (err) {
        statusText.textContent = 'MISSION ERROR: ' + err.message;
        statusCursor.style.display = 'none';
        appendTraceLine('[ERROR] ' + err.message);
      } finally {
        isRunning = false;
        runBtn.disabled = false;
      }
    });

    // Inject Surprise Handler
    document.getElementById('run_surprise_btn').addEventListener('click', async () => {
      const surpriseInput = document.getElementById('surprise_input').value.trim();
      if (!surpriseInput) {
        alert('Please enter a surprise event statement.');
        return;
      }

      if (!currentBusinessProblem) {
        alert('Please deploy the initial swarm first.');
        return;
      }

      const surpriseBtn = document.getElementById('run_surprise_btn');
      const surpriseDisplay = document.getElementById('revised_decision_display');
      surpriseBtn.disabled = true;
      surpriseDisplay.textContent = 'EVALUATING SURPRISE EVENT & ADAPTING STRATEGY...';

      appendTraceLine('[SURPRISE] Injecting event: ' + surpriseInput);

      try {
        const response = await fetch('/api/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            business_problem: currentBusinessProblem,
            surprise: surpriseInput
          })
        });

        const data = await response.json();

        if (!response.ok || data.error) {
          throw new Error(data.error || 'Server error occurred');
        }

        surpriseDisplay.textContent = data.revised_decision || 'No revised decision produced.';

        completedSession = data;
        if (data.trace && Array.isArray(data.trace)) {
          // Append the surprise trace line if present
          data.trace.filter(t => t.includes('[SURPRISE]')).forEach(entry => appendTraceLine(entry));
        }

        appendTraceLine('[SURPRISE] Re-evaluation complete');
      } catch (err) {
        surpriseDisplay.textContent = 'ERROR: ' + err.message;
        appendTraceLine('[ERROR] Surprise execution failed: ' + err.message);
      } finally {
        surpriseBtn.disabled = false;
      }
    });

function downloadReport() {
  if (!completedSession) {
    alert('Run the boardroom before exporting a report.');
    return;
  }
  if (!window.jspdf?.jsPDF) {
    alert('The PDF library is unavailable.');
    return;
  }
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF();
  const sections = [
    ['Decision', completedSession.ceo_decision],
    ['Revised decision', completedSession.revised_decision],
    ['Execution trace', (completedSession.trace ?? []).join('\n')]
  ];
  let y = 20;
  pdf.setFontSize(17);
  pdf.text('AgentZero boardroom report', 16, y);
  y += 12;
  pdf.setFontSize(11);
  for (const [label, value] of sections) {
    if (!value) continue;
    for (const line of pdf.splitTextToSize(label + '\n' + value, 176)) {
      if (y > 278) { pdf.addPage(); y = 18; }
      pdf.text(line, 16, y);
      y += 6;
    }
    y += 5;
  }
  pdf.save('agentzero-boardroom.pdf');
}
