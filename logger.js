// logger.js — Automatic end-of-game logging, feedback update POST, and Copy-my-results fallback
// Relies on window.GAME_CONFIG and window.Coach

window.GameLogger = (function () {
  "use strict";

  const CFG = window.GAME_CONFIG;

  const LOG_COLUMNS = [
    "timestamp",
    "gameId",
    "player",
    "level",
    "rounds",
    "seed",
    "rank",
    "cum_profit",
    "rivals_cum_profit",
    "decisions",
    "results",
    "reports_bought",
    "seconds_per_round",
    "mistakes",
    "mistakes_fixed",
    "shocks",
    "scorecard",
    "suggestions",
    "q1",
    "q2",
    "q3",
    "q4",
    "q5",
    "q6",
    "q7"
  ];

  // Active listeners waiting for an in-flight auto-send to finish
  const autoSendListeners = new Map();

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function copyToClipboard(text, onDone) {
    const finish = () => { if (typeof onDone === "function") onDone(); };
    if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(finish).catch(() => fallbackCopy(text, finish));
    } else {
      fallbackCopy(text, finish);
    }
  }

  function fallbackCopy(text, onDone) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    } catch (e) {}
    if (typeof onDone === "function") onDone();
  }

  function ensureGameId(state) {
    if (!state.gameId) {
      if (window.GameManager && typeof window.GameManager.generateGameId === "function") {
        state.gameId = window.GameManager.generateGameId();
      } else {
        state.gameId = "g-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
      }
    }
    return state.gameId;
  }

  // --- Build Complete 25-Column Row Payload (with gameId; feedback columns blank when omitted) ---
  function buildLogPayload(state, feedback) {
    const fb = feedback || {};
    const totalRounds = state.totalRounds;
    const ranked = [...state.firms].sort((a, b) => b.cumProfit - a.cumProfit);
    const rank = ranked.findIndex((f) => f.isPlayer) + 1;

    const rivalsCumProfit = {};
    for (let f = 1; f <= 3; f++) {
      rivalsCumProfit[state.firms[f].name] = Math.round(state.firms[f].cumProfit);
    }

    const decisions = [];
    const results = [];
    const reportsBought = [];

    for (let r = 1; r <= totalRounds; r++) {
      const hr = state.history[r];
      if (!hr) continue;
      const fr = hr.firms[0];
      const d = fr.decisions;
      const mkt = hr.marketSizeUnits || 1;
      const demTot = fr.products.V.demand + fr.products.P.demand;
      const soldTot = fr.products.V.sold + fr.products.P.sold;
      const stockTot = fr.products.V.stockLeft + fr.products.P.stockLeft;

      decisions.push({
        round: r,
        priceV: Number(d.priceV.toFixed(2)),
        priceP: Number(d.priceP.toFixed(2)),
        discountV: Number((d.discountV * 100).toFixed(1)),
        discountP: Number((d.discountP * 100).toFixed(1)),
        adBudgetV_L: Number((d.adBudgetV / 100000).toFixed(1)),
        adBudgetP_L: Number((d.adBudgetP / 100000).toFixed(1)),
        mediaSplitV: d.mediaSplitV,
        mediaSplitP: d.mediaSplitP,
        prodV_L: Number((d.prodV / 100000).toFixed(2)),
        prodP_L: Number((d.prodP / 100000).toFixed(2)),
        qualityV: d.qualityV,
        qualityP: d.qualityP,
        salespeopleTotal: d.salespeopleTotal,
        ruralSharePct: Number((d.ruralShare * 100).toFixed(1)),
        gtMarginPct: Number((d.gtMargin * 100).toFixed(1)),
        mtMarginPct: Number((d.mtMargin * 100).toFixed(1)),
        creditDays: d.creditDays,
        newPlants: d.newPlants,
        loanDelta_Cr: Number((d.loanDelta / 10000000).toFixed(2))
      });

      results.push({
        round: r,
        revenue: Math.round(fr.pnl.grossRevenueList),
        net_profit: Math.round(fr.pnl.netProfit),
        share: Number(((demTot / mkt) * 100).toFixed(2)),
        demand: Math.round(demTot),
        units_sold: Math.round(soldTot),
        stock_left: Math.round(stockTot),
        cash: Math.round(fr.operations.cash)
      });

      const rb = d.reportsBought || {};
      const boughtList = Object.keys(rb).filter((k) => rb[k]);
      reportsBought.push({ round: r, reports: boughtList });
    }

    const debrief = window.Coach && typeof window.Coach.buildDebrief === "function"
      ? window.Coach.buildDebrief(state)
      : null;

    const mistakes = (state.inheritedMistakes || []).map((m) => ({
      key: m.key,
      label: m.label,
      direction: m.direction
    }));

    const mistakesFixed = debrief
      ? debrief.mistakesSummary.filter((m) => m.fixed).map((m) => m.key)
      : [];

    const shocks = (state.shocks || [])
      .filter((s) => s.startRound <= totalRounds)
      .map((s) => ({ round: s.startRound, key: s.key, name: s.name }));

    const scorecard = debrief
      ? {
          Product: Math.round(debrief.scorecard.Product),
          Price: Math.round(debrief.scorecard.Price),
          Place: Math.round(debrief.scorecard.Place),
          Promotion: Math.round(debrief.scorecard.Promotion),
          Supply: Math.round(debrief.scorecard.Supply)
        }
      : { Product: 0, Price: 0, Place: 0, Promotion: 0, Supply: 0 };

    return {
      timestamp: new Date().toISOString(),
      gameId: ensureGameId(state),
      player: state.playerName || "Player",
      level: state.level,
      rounds: totalRounds,
      seed: state.seed,
      rank: rank,
      cum_profit: Math.round(state.firms[0].cumProfit),
      rivals_cum_profit: rivalsCumProfit,
      decisions: decisions,
      results: results,
      reports_bought: reportsBought,
      seconds_per_round: (state.roundTimesSec || []).slice(0, totalRounds),
      mistakes: mistakes,
      mistakes_fixed: mistakesFixed,
      shocks: shocks,
      scorecard: scorecard,
      suggestions: state.suggestions || [],
      q1: fb.q1 !== undefined && fb.q1 !== "" ? Number(fb.q1) : "",
      q2: fb.q2 !== undefined && fb.q2 !== "" ? Number(fb.q2) : "",
      q3: fb.q3 !== undefined && fb.q3 !== "" ? Number(fb.q3) : "",
      q4: fb.q4 !== undefined ? String(fb.q4).trim() : "",
      q5: fb.q5 !== undefined ? String(fb.q5).trim() : "",
      q6: fb.q6 !== undefined && fb.q6 !== "" ? Number(fb.q6) : "",
      q7: fb.q7 !== undefined ? String(fb.q7).trim() : ""
    };
  }

  // --- Send Log via fetch POST (JSON body, CORS-safe text/plain for Google Apps Script) ---
  async function sendLog(payload, options) {
    const opts = options || {};
    const url = opts.url !== undefined ? opts.url : (CFG.appsScriptUrl || "").trim();
    const fetchImpl = opts.fetchFn || (typeof fetch === "function" ? fetch : null);
    const jsonBody = JSON.stringify(payload);

    if (!url) {
      return {
        ok: false,
        error: "Google Sheet web-app URL is not configured yet in config.js.",
        jsonBody
      };
    }
    if (!fetchImpl) {
      return {
        ok: false,
        error: "Browser fetch API is unavailable.",
        jsonBody
      };
    }

    try {
      const resp = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: jsonBody
      });
      if (!resp || !resp.ok) {
        return {
          ok: false,
          error: `Server responded with status ${resp ? resp.status : "unknown"}.`,
          jsonBody
        };
      }
      return { ok: true, jsonBody };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? err.message : "Network error while sending results.",
        jsonBody
      };
    }
  }

  // --- Render Inline Auto-Save Status + Copy Fallback into a Container ---
  function renderAutoLogStatusInto(container, res, opts) {
    if (!container || !res) return;
    const compact = opts && opts.compact;
    if (res.status === "sending") {
      container.innerHTML = `<div class="banner banner-info">Saving your game results automatically...</div>`;
      return;
    }
    if (res.ok) {
      container.innerHTML = `<div class="banner banner-success"><strong>Game results saved!</strong>${compact ? "" : " You can leave optional feedback below to add your ratings to the same record."}</div>`;
      return;
    }
    container.innerHTML = `
      <div class="banner banner-warn">
        <strong>Could not save your game results automatically</strong> (${escapeHtml(res.error || "Unknown error")}).
        Click <strong>Copy my results</strong> below and paste it to Vatsal so your game isn't lost.
        <div style="margin-top:8px; display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
          <button class="btn btn-warn btn-sm js-autolog-copy-btn" type="button">Copy my results</button>
          <span class="muted js-autolog-copy-status"></span>
        </div>
      </div>
    `;
    const btn = container.querySelector(".js-autolog-copy-btn");
    const st = container.querySelector(".js-autolog-copy-status");
    if (btn) {
      btn.setAttribute("data-log-json", res.jsonBody || "");
      btn.addEventListener("click", () => {
        copyToClipboard(res.jsonBody || "", () => {
          if (st) st.textContent = "Copied to clipboard!";
          setTimeout(() => { if (st) st.textContent = ""; }, 2000);
        });
      });
    }
  }

  function notifyAutoSendListeners(gameId, res) {
    const fns = autoSendListeners.get(gameId);
    if (!fns) return;
    fns.forEach((fn) => { try { fn(res); } catch (e) {} });
  }

  function onAutoSendUpdate(gameId, fn) {
    if (!autoSendListeners.has(gameId)) autoSendListeners.set(gameId, []);
    autoSendListeners.get(gameId).push(fn);
  }

  // --- Automatically POST Full Game Log Right When the Final Round Finishes ---
  async function autoSendGameLog(state, sendOptions) {
    const gameId = ensureGameId(state);
    if (state.initialLogSent && state.autoLogResult && state.autoLogResult.ok) {
      return state.autoLogResult;
    }

    const payload = buildLogPayload(state, null); // Feedback columns blank
    state.autoLogResult = { status: "sending", ok: false, payload, jsonBody: JSON.stringify(payload) };
    notifyAutoSendListeners(gameId, state.autoLogResult);

    const res = await sendLog(payload, sendOptions);
    const finalRes = {
      status: res.ok ? "sent" : "failed",
      ok: res.ok,
      error: res.error || "",
      payload,
      jsonBody: res.jsonBody
    };

    state.autoLogResult = finalRes;
    if (res.ok) state.initialLogSent = true;
    if (window.GameManager && typeof window.GameManager.saveState === "function" && !(sendOptions && sendOptions.skipPersist)) {
      window.GameManager.saveState(state);
    }

    notifyAutoSendListeners(gameId, finalRes);
    return finalRes;
  }

  // --- Read Feedback Form Values ---
  function readFeedbackForm(mountEl) {
    const val = (sel) => {
      const el = mountEl.querySelector(sel);
      return el ? el.value : "";
    };
    return {
      q1: val("#fb-q1"),
      q2: val("#fb-q2"),
      q3: val("#fb-q3"),
      q4: val("#fb-q4"),
      q5: val("#fb-q5"),
      q6: val("#fb-q6"),
      q7: val("#fb-q7")
    };
  }

  function showCopyFallbackBox(mountEl, jsonBody) {
    const copyBox = mountEl.querySelector("#fb-copy-fallback");
    const copyBtn = mountEl.querySelector("#btn-copy-results");
    const previewEl = mountEl.querySelector("#fb-log-preview");
    if (copyBox && copyBtn) {
      copyBox.style.display = "block";
      copyBtn.setAttribute("data-log-json", jsonBody || "");
      if (previewEl) previewEl.value = jsonBody || "";
    }
  }

  // --- Submit Feedback (POSTs again with the SAME gameId + filled feedback columns) ---
  async function submitFeedbackForm(state, mountEl, sendOptions) {
    const fb = readFeedbackForm(mountEl);
    const statusEl = mountEl.querySelector("#fb-status");
    const copyBox = mountEl.querySelector("#fb-copy-fallback");
    const submitBtn = mountEl.querySelector("#btn-submit-feedback");

    if (!fb.q1 || !fb.q2 || !fb.q3 || fb.q6 === "" || !fb.q7) {
      if (statusEl) {
        statusEl.innerHTML = `<div class="banner banner-danger">Please answer questions 1, 2, 3, 6 and 7 before sending.</div>`;
      }
      return { ok: false, validationError: true };
    }

    const payload = buildLogPayload(state, fb);
    if (submitBtn) submitBtn.disabled = true;
    if (statusEl) {
      statusEl.innerHTML = `<div class="banner banner-info">Sending your feedback...</div>`;
    }

    const res = await sendLog(payload, sendOptions);

    if (res.ok) {
      state.initialLogSent = true;
      state.feedbackSent = true;
      state.autoLogResult = { status: "sent", ok: true, error: "", payload, jsonBody: res.jsonBody };
      if (window.GameManager && typeof window.GameManager.saveState === "function" && !(sendOptions && sendOptions.skipPersist)) {
        window.GameManager.saveState(state);
      }
      if (statusEl) {
        statusEl.innerHTML = `<div class="banner banner-success"><strong>Feedback saved!</strong> Your ratings and comments have been added to your game record. Thank you for testing!</div>`;
      }
      const autoStatusEl = mountEl.querySelector("#fb-auto-status");
      if (autoStatusEl) autoStatusEl.innerHTML = "";
      if (copyBox) copyBox.style.display = "none";
      return { ok: true, payload, jsonBody: res.jsonBody };
    }

    // Failure -> show "Copy my results" button with the full log (including feedback)
    if (submitBtn) submitBtn.disabled = false;
    if (statusEl) {
      statusEl.innerHTML = `<div class="banner banner-warn"><strong>Could not send feedback automatically</strong> (${escapeHtml(res.error)}). Click <strong>Copy my results</strong> below and paste it to Vatsal instead.</div>`;
    }
    showCopyFallbackBox(mountEl, res.jsonBody);
    return { ok: false, payload, jsonBody: res.jsonBody, error: res.error };
  }

  // --- Render Feedback Form + Auto-Save Status on End Screen ---
  function renderFeedbackForm(state, mountEl) {
    if (!mountEl) return;
    const gameId = ensureGameId(state);

    const ratingOpts = (min, max) => {
      let html = `<option value="">Select (${min}–${max})</option>`;
      for (let i = min; i <= max; i++) html += `<option value="${i}">${i}</option>`;
      return html;
    };

    mountEl.innerHTML = `
      <div id="fb-auto-status" style="margin-bottom:12px;"></div>
      <p class="muted" style="margin-top:0;">Your game log is sent automatically as soon as the final quarter finishes. Share quick feedback below to attach your ratings to the same game record.</p>
      <form id="pilot-feedback-form" novalidate>
        <div class="grid-3">
          <div class="form-row">
            <label for="fb-q1">1. How easy was the game to understand? (1–5)</label>
            <select id="fb-q1" required>${ratingOpts(1, 5)}</select>
          </div>
          <div class="form-row">
            <label for="fb-q2">2. How realistic did the market feel? (1–5)</label>
            <select id="fb-q2" required>${ratingOpts(1, 5)}</select>
          </div>
          <div class="form-row">
            <label for="fb-q3">3. How useful was the coach debrief? (1–5)</label>
            <select id="fb-q3" required>${ratingOpts(1, 5)}</select>
          </div>
        </div>

        <div class="grid-2">
          <div class="form-row">
            <label for="fb-q4">4. Which part confused you most?</label>
            <textarea id="fb-q4" rows="2" placeholder="Optional — tell us what felt unclear"></textarea>
          </div>
          <div class="form-row">
            <label for="fb-q5">5. One change you would make</label>
            <textarea id="fb-q5" rows="2" placeholder="Optional — what would make this better?"></textarea>
          </div>
        </div>

        <div class="grid-2">
          <div class="form-row">
            <label for="fb-q6">6. How likely are you to recommend this to a friend preparing for internships? (0–10)</label>
            <select id="fb-q6" required>${ratingOpts(0, 10)}</select>
          </div>
          <div class="form-row">
            <label for="fb-q7">7. Have you played a business simulation before (ABG, Capsim, Markstrat or similar)?</label>
            <select id="fb-q7" required>
              <option value="">Select yes or no</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </div>
        </div>

        <div class="actions-bar">
          <span class="muted">Game ID: <code>${escapeHtml(gameId)}</code> • Suggestions recorded: ${(state.suggestions || []).length}</span>
          <button id="btn-submit-feedback" class="btn btn-primary btn-lg" type="submit">Send Feedback</button>
        </div>
      </form>

      <div id="fb-status" style="margin-top:12px;"></div>

      <div id="fb-copy-fallback" class="decision-section" style="display:none; margin-top:12px;">
        <div class="decision-section-title">Manual Backup — Copy Your Results</div>
        <p class="muted" style="margin-top:0;">Click the button below to copy your full game log, then paste it in WhatsApp or email.</p>
        <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-bottom:8px;">
          <button id="btn-copy-results" class="btn btn-warn" type="button" data-log-json="">Copy my results</button>
          <span id="fb-copy-status" class="muted"></span>
        </div>
        <textarea id="fb-log-preview" rows="3" readonly style="font-family:monospace; font-size:0.78rem;"></textarea>
      </div>
    `;

    const autoStatusEl = mountEl.querySelector("#fb-auto-status");
    const syncAutoStatus = (res) => {
      if (!res) return;
      renderAutoLogStatusInto(autoStatusEl, res, { compact: false });
      if (res.status === "failed" && res.jsonBody) {
        showCopyFallbackBox(mountEl, res.jsonBody);
      } else if (res.ok && !mountEl.querySelector("#fb-status").textContent.trim()) {
        const box = mountEl.querySelector("#fb-copy-fallback");
        if (box) box.style.display = "none";
      }
    };

    if (state.autoLogResult) {
      syncAutoStatus(state.autoLogResult);
    }
    onAutoSendUpdate(gameId, syncAutoStatus);

    const form = mountEl.querySelector("#pilot-feedback-form");
    if (form) {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        submitFeedbackForm(state, mountEl);
      });
    }

    const copyBtn = mountEl.querySelector("#btn-copy-results");
    const copyStatus = mountEl.querySelector("#fb-copy-status");
    if (copyBtn) {
      copyBtn.addEventListener("click", () => {
        const raw = copyBtn.getAttribute("data-log-json") || "";
        copyToClipboard(raw, () => {
          if (copyStatus) copyStatus.textContent = "Copied to clipboard!";
          setTimeout(() => { if (copyStatus) copyStatus.textContent = ""; }, 2000);
        });
      });
    }
  }

  return {
    LOG_COLUMNS,
    ensureGameId,
    buildLogPayload,
    sendLog,
    autoSendGameLog,
    renderAutoLogStatusInto,
    onAutoSendUpdate,
    renderFeedbackForm,
    submitFeedbackForm
  };
})();
