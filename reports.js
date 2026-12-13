// reports.js — Paid research reports (Market Report, Consumer Survey, Competitor Estimates)
// Noise: ±10% on reported estimates, percentages capped at 100%, market shares exact.
// Relies on window.GAME_CONFIG and window.SimEngine

window.Reports = (function () {
  "use strict";

  const CFG = window.GAME_CONFIG;
  const ENG = window.SimEngine;
  const reportCharts = {};

  function makeReportRng(seed, reportTag, roundIdx) {
    let hash = (seed >>> 0) ^ ((roundIdx + 1) * 2654435761);
    for (let i = 0; i < reportTag.length; i++) {
      hash = Math.imul(hash ^ reportTag.charCodeAt(i), 16777619) >>> 0;
    }
    return ENG.createRng(hash || 1);
  }

  function applyNoise(val, rng, maxCap) {
    const n = CFG.reports.noise; // 0.10
    const raw = val * rng.nextRange(1 - n, 1 + n);
    if (maxCap !== undefined && maxCap !== null) {
      return ENG.clip(raw, 0, maxCap);
    }
    return Math.max(0, raw);
  }

  function applyNoiseInt(val, rng, maxCap) {
    if (val <= 0) return 0;
    const n = CFG.reports.noise;
    const lo = Math.ceil(val * (1 - n));
    const hi = Math.floor(val * (1 + n));
    let out;
    if (lo <= hi) {
      out = rng.nextInt(lo, hi);
    } else {
      out = Math.round(val);
    }
    if (maxCap !== undefined && maxCap !== null) out = Math.min(out, maxCap);
    return Math.max(0, out);
  }

  function applyNoiseDec1(val, rng, minCap, maxCap) {
    const n = CFG.reports.noise;
    const lo = val * (1 - n);
    const hi = val * (1 + n);
    let raw = rng.nextRange(lo, hi);
    let rounded = Math.round(raw * 10) / 10;
    if (rounded < lo) rounded = Math.ceil(lo * 10) / 10;
    if (rounded > hi) rounded = Math.floor(hi * 10) / 10;
    if (minCap !== undefined && minCap !== null) rounded = Math.max(minCap, rounded);
    if (maxCap !== undefined && maxCap !== null) rounded = Math.min(maxCap, rounded);
    return rounded;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtPct(r) { return `${(r * 100).toFixed(1)}%`; }
  function fmtMoneyL(r) { return `₹${(r / 100000).toFixed(1)} L`; }

  function renderChartSafe(canvasEl, key, cfg) {
    if (typeof window.Chart !== "function" || !canvasEl || !canvasEl.getContext) return null;
    if (reportCharts[key]) {
      try { reportCharts[key].destroy(); } catch (e) {}
    }
    try {
      reportCharts[key] = new window.Chart(canvasEl.getContext("2d"), cfg);
      return reportCharts[key];
    } catch (e) {
      return null;
    }
  }

  // --- 1. Market Report ---
  // Per firm & segment: awareness, availability, consideration (noisy ±10%, cap 100%), share (EXACT)
  function buildMarketReport(state, roundIdx) {
    const rng = makeReportRng(state.seed, "market", roundIdx);
    const hr = state.history[roundIdx];
    const segments = state.market.segments;
    const rows = [];

    for (let s = 0; s < segments.length; s++) {
      const seg = segments[s];
      const firmsData = hr.firms.map((fRec) => {
        const m = fRec.metricsBySeg;
        const trueAwV = m.awarenessV[s];
        const trueAwP = m.awarenessP[s];
        const trueAwAvg = (trueAwV + trueAwP) / 2;
        const trueAvail = m.availability[s];
        const trueConsV = m.considerationV[s];
        const trueConsP = m.considerationP[s];
        const trueConsAvg = (trueConsV + trueConsP) / 2;
        const exactShareV = m.sharesV[s];
        const exactShareP = m.sharesP[s];
        const exactTotalShare = exactShareV + exactShareP;

        return {
          firmId: fRec.firmId,
          firmName: fRec.firmName,
          awarenessV: applyNoise(trueAwV, rng, 1.0),
          awarenessP: applyNoise(trueAwP, rng, 1.0),
          awarenessAvg: applyNoise(trueAwAvg, rng, 1.0),
          availability: applyNoise(trueAvail, rng, 1.0),
          considerationV: applyNoise(trueConsV, rng, 1.0),
          considerationP: applyNoise(trueConsP, rng, 1.0),
          considerationAvg: applyNoise(trueConsAvg, rng, 1.0),
          shareV: exactShareV,
          shareP: exactShareP,
          totalShare: exactTotalShare,
          _true: {
            awarenessV: trueAwV,
            awarenessP: trueAwP,
            awarenessAvg: trueAwAvg,
            availability: trueAvail,
            considerationV: trueConsV,
            considerationP: trueConsP,
            considerationAvg: trueConsAvg,
            shareV: exactShareV,
            shareP: exactShareP,
            totalShare: exactTotalShare
          }
        };
      });

      rows.push({
        segIdx: s,
        segCode: seg.code,
        segName: seg.name,
        firms: firmsData
      });
    }

    return { type: "market", roundIdx, segments: rows };
  }

  // --- 2. Consumer Survey ---
  // Per segment: acceptable price V & P (noisy ±10%), quality wanted (noisy ±10%),
  // media use (high >0.65, med >0.40, else low). Easy hides media & quality columns and shows price bars.
  function buildConsumerSurvey(state, roundIdx) {
    const rng = makeReportRng(state.seed, "survey", roundIdx);
    const hr = state.history[roundIdx];
    const isEasy = state.level === "easy";
    const segments = state.market.segments;

    // Account for any active premiumisation shock in roundIdx on acceptable prices
    const accMult = Array(segments.length).fill(1);
    if (roundIdx >= 1 && state.shocks) {
      for (const sh of state.shocks) {
        const w = ENG.getShockStrength(sh, roundIdx);
        if (w > 0 && sh.key === "premiumisation") {
          for (let s = 0; s < segments.length; s++) {
            const code = segments[s].code;
            if (code === "UM" || code === "UH") accMult[s] *= 1 + sh.size * w;
            else if (code === "ULM") accMult[s] *= 1 + sh.size * w * (segments[s].umWeight || 0.5);
          }
        }
      }
    }

    const mediaTier = (reach) => (reach > 0.65 ? "High" : reach > 0.40 ? "Medium" : "Low");

    const rows = segments.map((seg, s) => {
      const trueAccV = seg.accPriceV * accMult[s];
      const trueAccP = seg.accPriceP * accMult[s];
      const noisyAccV = applyNoiseDec1(trueAccV, rng, 1, null);
      const noisyAccP = applyNoiseDec1(trueAccP, rng, 1, null);

      const row = {
        segIdx: s,
        segCode: seg.code,
        segName: seg.name,
        accPriceV: noisyAccV,
        accPriceP: noisyAccP,
        _true: {
          accPriceV: trueAccV,
          accPriceP: trueAccP
        }
      };

      if (!isEasy) {
        const noisyQ = applyNoiseDec1(seg.qualityWanted, rng, 1, 10);
        const noisyTv = applyNoise(seg.mediaReach.tv, rng, 1.0);
        const noisyPrint = applyNoise(seg.mediaReach.print, rng, 1.0);
        const noisyDigital = applyNoise(seg.mediaReach.digital, rng, 1.0);
        row.qualityWanted = noisyQ;
        row.mediaUse = {
          tv: mediaTier(noisyTv),
          print: mediaTier(noisyPrint),
          digital: mediaTier(noisyDigital)
        };
        row.mediaReachNoisy = { tv: noisyTv, print: noisyPrint, digital: noisyDigital };
        row._true.qualityWanted = seg.qualityWanted;
        row._true.mediaReach = structuredClone(seg.mediaReach);
      }
      return row;
    });

    const firmPositions = hr.firms.map((fRec) => ({
      firmId: fRec.firmId,
      firmName: fRec.firmName,
      paidV: fRec.prices.paidV,
      paidP: fRec.prices.paidP,
      qualityV: fRec.decisions.qualityV,
      qualityP: fRec.decisions.qualityP
    }));

    return {
      type: "survey",
      roundIdx,
      isEasy,
      chartType: isEasy ? "price-bars" : "positioning-map",
      segments: rows,
      firms: firmPositions
    };
  }

  // --- 3. Competitor Estimates ---
  // Per rival: ad budget, % on TV & digital, salespeople, GT margin, credit days (all noisy ±10%, % cap 100%)
  function buildCompetitorEstimates(state, roundIdx) {
    const rng = makeReportRng(state.seed, "competitor", roundIdx);
    const hr = state.history[roundIdx];
    const isHard = state.level === "hard";

    const rivals = [];
    for (let f = 1; f <= 3; f++) {
      const fRec = hr.firms[f];
      const d = fRec.decisions;
      const trueAdTotal = d.adBudgetV + d.adBudgetP;
      const wV = trueAdTotal > 0 ? d.adBudgetV / trueAdTotal : 0.5;
      const wP = 1 - wV;
      const trueTvPct = d.mediaSplitV.tv * wV + d.mediaSplitP.tv * wP;
      const trueDigPct = d.mediaSplitV.digital * wV + d.mediaSplitP.digital * wP;
      const trueSP = d.salespeopleTotal;
      const trueGt = d.gtMargin;
      const trueCredit = d.creditDays;

      rivals.push({
        firmId: fRec.firmId,
        firmName: fRec.firmName,
        adBudget: applyNoise(trueAdTotal, rng, null),
        tvPct: applyNoise(trueTvPct, rng, 1.0),
        digitalPct: applyNoise(trueDigPct, rng, 1.0),
        salespeople: applyNoiseInt(trueSP, rng, 300),
        gtMargin: applyNoise(trueGt, rng, 1.0),
        creditDays: applyNoiseInt(trueCredit, rng, 60),
        _true: {
          adBudget: trueAdTotal,
          tvPct: trueTvPct,
          digitalPct: trueDigPct,
          salespeople: trueSP,
          gtMargin: trueGt,
          creditDays: trueCredit
        }
      });
    }

    return { type: "competitor", roundIdx, isHard, rivals };
  }

  // --- DOM Rendering for Bought Reports ---
  function renderMarketReportBlock(data, container, uidPrefix) {
    const wrap = document.createElement("div");
    wrap.className = "decision-section";
    wrap.setAttribute("data-report-rendered", "market");

    let rowsHtml = "";
    data.segments.forEach((seg) => {
      seg.firms.forEach((f, idx) => {
        rowsHtml += `
          <tr class="${f.firmId === 0 ? "row-player" : ""}">
            <td>${idx === 0 ? `<strong>${escapeHtml(seg.segName)}</strong> (${seg.segCode})` : ""}</td>
            <td>${escapeHtml(f.firmName)}</td>
            <td class="num">${fmtPct(f.awarenessV)} / ${fmtPct(f.awarenessP)}</td>
            <td class="num">${fmtPct(f.availability)}</td>
            <td class="num">${fmtPct(f.considerationV)} / ${fmtPct(f.considerationP)}</td>
            <td class="num"><strong>${fmtPct(f.totalShare)}</strong> (V ${fmtPct(f.shareV)} / P ${fmtPct(f.shareP)})</td>
          </tr>
        `;
      });
    });

    const segOptions = data.segments.map((s) => `<option value="${s.segIdx}">${escapeHtml(s.segName)} (${s.segCode})</option>`).join("");
    const canvasId = `${uidPrefix}-market-funnel`;

    wrap.innerHTML = `
      <div class="decision-section-title">Market Report — Quarter ${data.roundIdx} (Estimates ±10%; Market Shares Exact)</div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Segment</th>
              <th>Company</th>
              <th class="num">Awareness (V / P)</th>
              <th class="num">Availability</th>
              <th class="num">Consideration (V / P)</th>
              <th class="num">Exact Share (Total)</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      <div style="display:flex; align-items:center; gap:10px; margin-top:12px; flex-wrap:wrap;">
        <label style="margin:0;">Funnel Chart Segment:</label>
        <select class="market-funnel-select" style="width:auto; min-width:200px;">${segOptions}</select>
      </div>
      <div class="chart-box"><canvas id="${canvasId}"></canvas></div>
    `;

    container.appendChild(wrap);

    const drawFunnel = (segIdx) => {
      const seg = data.segments[segIdx];
      if (!seg) return;
      const p0 = seg.firms[0];
      const rivals = seg.firms.slice(1);
      const avg = (fn) => rivals.reduce((a, b) => a + fn(b), 0) / rivals.length;
      const canvas = wrap.querySelector("canvas");
      renderChartSafe(canvas, canvasId, {
        type: "bar",
        data: {
          labels: ["Awareness (Avg)", "Availability", "Consideration (Avg)", "Unit Share (Exact)"],
          datasets: [
            {
              label: p0.firmName,
              data: [
                Number((p0.awarenessAvg * 100).toFixed(1)),
                Number((p0.availability * 100).toFixed(1)),
                Number((p0.considerationAvg * 100).toFixed(1)),
                Number((p0.totalShare * 100).toFixed(1))
              ],
              backgroundColor: "#1d4ed8",
              borderRadius: 5
            },
            {
              label: "Rivals Average",
              data: [
                Number((avg((r) => r.awarenessAvg) * 100).toFixed(1)),
                Number((avg((r) => r.availability) * 100).toFixed(1)),
                Number((avg((r) => r.considerationAvg) * 100).toFixed(1)),
                Number((avg((r) => r.totalShare) * 100).toFixed(1))
              ],
              backgroundColor: "#94a3b8",
              borderRadius: 5
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: { y: { beginAtZero: true, max: 100, title: { display: true, text: "%" } } }
        }
      });
    };

    const sel = wrap.querySelector(".market-funnel-select");
    if (sel) sel.addEventListener("change", () => drawFunnel(Number(sel.value)));
    drawFunnel(0);
  }

  function renderConsumerSurveyBlock(data, container, uidPrefix) {
    const wrap = document.createElement("div");
    wrap.className = "decision-section";
    wrap.setAttribute("data-report-rendered", "survey");
    wrap.setAttribute("data-chart-type", data.chartType);

    const headerCols = data.isEasy
      ? `<th>Segment</th><th class="num">Basic (V) Acceptable Price</th><th class="num">Premium (P) Acceptable Price</th>`
      : `<th>Segment</th><th class="num">Basic (V) Acceptable Price</th><th class="num">Premium (P) Acceptable Price</th><th class="num" data-col="quality">Quality Wanted (1–10)</th><th data-col="media">TV Use</th><th data-col="media">Print Use</th><th data-col="media">Digital Use</th>`;

    const rowsHtml = data.segments.map((s) => {
      if (data.isEasy) {
        return `
          <tr>
            <td><strong>${escapeHtml(s.segName)}</strong> (${s.segCode})</td>
            <td class="num">₹${s.accPriceV.toFixed(1)}</td>
            <td class="num">₹${s.accPriceP.toFixed(1)}</td>
          </tr>
        `;
      }
      return `
        <tr>
          <td><strong>${escapeHtml(s.segName)}</strong> (${s.segCode})</td>
          <td class="num">₹${s.accPriceV.toFixed(1)}</td>
          <td class="num">₹${s.accPriceP.toFixed(1)}</td>
          <td class="num" data-col="quality">${s.qualityWanted.toFixed(1)}</td>
          <td data-col="media">${s.mediaUse.tv}</td>
          <td data-col="media">${s.mediaUse.print}</td>
          <td data-col="media">${s.mediaUse.digital}</td>
        </tr>
      `;
    }).join("");

    const canvasId = `${uidPrefix}-survey-chart`;
    const chartTitle = data.isEasy
      ? "Segment Acceptable Prices vs Firms' Prices Paid (Price Bars)"
      : "Positioning Map — Segments (Acceptable Price, Quality Wanted) vs Firms (Price Paid, Quality)";

    wrap.innerHTML = `
      <div class="decision-section-title">Consumer Survey — Quarter ${data.roundIdx} (Estimates ±10%)</div>
      <div class="table-wrap">
        <table data-survey-table="true">
          <thead><tr>${headerCols}</tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      <h3 style="margin-top:12px;">${chartTitle}</h3>
      <div class="chart-box" style="height:270px;"><canvas id="${canvasId}" data-chart-type="${data.chartType}"></canvas></div>
    `;

    container.appendChild(wrap);
    const canvas = wrap.querySelector("canvas");

    if (data.isEasy) {
      // Easy: bars of each segment's acceptable price (V and P) with each firm's price paid overlaid as line/points
      const labels = data.segments.map((s) => s.segName);
      const datasets = [
        {
          type: "bar",
          label: "Acceptable Price — Basic (V)",
          data: data.segments.map((s) => s.accPriceV),
          backgroundColor: "#93c5fd",
          borderRadius: 4
        },
        {
          type: "bar",
          label: "Acceptable Price — Premium (P)",
          data: data.segments.map((s) => s.accPriceP),
          backgroundColor: "#c4b5fd",
          borderRadius: 4
        }
      ];
      const firmColors = ["#1d4ed8", "#dc2626", "#059669", "#d97706"];
      data.firms.forEach((fm, idx) => {
        datasets.push({
          type: "line",
          label: `${fm.firmName} Paid V (₹${fm.paidV.toFixed(1)})`,
          data: labels.map(() => fm.paidV),
          borderColor: firmColors[idx],
          backgroundColor: firmColors[idx],
          borderDash: idx === 0 ? [] : [4, 4],
          pointRadius: 4,
          fill: false
        });
        datasets.push({
          type: "line",
          label: `${fm.firmName} Paid P (₹${fm.paidP.toFixed(1)})`,
          data: labels.map(() => fm.paidP),
          borderColor: firmColors[idx],
          backgroundColor: firmColors[idx],
          borderDash: [2, 2],
          pointStyle: "triangle",
          pointRadius: 5,
          fill: false
        });
      });

      renderChartSafe(canvas, canvasId, {
        type: "bar",
        data: { labels, datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: { y: { beginAtZero: true, title: { display: true, text: "Price (₹)" } } }
        }
      });
    } else {
      // Medium & Hard: Positioning Map (scatter)
      const segPtsV = data.segments.map((s) => ({ x: s.accPriceV, y: s.qualityWanted, label: `${s.segCode} (V)` }));
      const segPtsP = data.segments.map((s) => ({ x: s.accPriceP, y: s.qualityWanted, label: `${s.segCode} (P)` }));
      const firmColors = ["#1d4ed8", "#dc2626", "#059669", "#d97706"];
      const datasets = [
        { label: "Segments — Value Target", data: segPtsV, backgroundColor: "#60a5fa", pointStyle: "rectRot", pointRadius: 7 },
        { label: "Segments — Premium Target", data: segPtsP, backgroundColor: "#a78bfa", pointStyle: "rectRot", pointRadius: 7 }
      ];
      data.firms.forEach((fm, idx) => {
        datasets.push({
          label: `${fm.firmName} (V & P)`,
          data: [
            { x: fm.paidV, y: fm.qualityV },
            { x: fm.paidP, y: fm.qualityP }
          ],
          backgroundColor: firmColors[idx],
          pointRadius: idx === 0 ? 7 : 5
        });
      });

      renderChartSafe(canvas, canvasId, {
        type: "scatter",
        data: { datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            x: { title: { display: true, text: "Price (₹)" } },
            y: { min: 1, max: 10, title: { display: true, text: "Quality (1–10)" } }
          }
        }
      });
    }
  }

  function renderCompetitorEstimatesBlock(data, container, uidPrefix) {
    const wrap = document.createElement("div");
    wrap.className = "decision-section";
    wrap.setAttribute("data-report-rendered", "competitor");

    const rowsHtml = data.rivals.map((r) => `
      <tr>
        <td><strong>${escapeHtml(r.firmName)}</strong></td>
        <td class="num">${fmtMoneyL(r.adBudget)}</td>
        <td class="num">${fmtPct(r.tvPct)}</td>
        <td class="num">${fmtPct(r.digitalPct)}</td>
        <td class="num">${r.salespeople}</td>
        <td class="num">${fmtPct(r.gtMargin)}</td>
        <td class="num">${r.creditDays} days</td>
      </tr>
    `).join("");

    const adCanvasId = `${uidPrefix}-comp-ads`;
    const spCanvasId = `${uidPrefix}-comp-sp`;

    wrap.innerHTML = `
      <div class="decision-section-title">Competitor Estimates — Quarter ${data.roundIdx} (Estimates ±10%)</div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Rival</th>
              <th class="num">Total Ad Budget</th>
              <th class="num">% on TV</th>
              <th class="num">% on Digital</th>
              <th class="num">Salespeople</th>
              <th class="num">GT Margin</th>
              <th class="num">Credit Days</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      <div class="grid-2" style="margin-top:12px;">
        <div>
          <h3>Estimated Ad Budget (₹ Lakh)</h3>
          <div class="chart-box" style="height:200px;"><canvas id="${adCanvasId}"></canvas></div>
        </div>
        <div>
          <h3>Estimated Salespeople</h3>
          <div class="chart-box" style="height:200px;"><canvas id="${spCanvasId}"></canvas></div>
        </div>
      </div>
    `;

    container.appendChild(wrap);
    const labels = data.rivals.map((r) => r.firmName);
    const canvases = wrap.querySelectorAll("canvas");
    renderChartSafe(canvases[0], adCanvasId, {
      type: "bar",
      data: {
        labels,
        datasets: [{ label: "Ad Budget (₹ L)", data: data.rivals.map((r) => Number((r.adBudget / 1e5).toFixed(1))), backgroundColor: "#1d4ed8", borderRadius: 5 }]
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
    });
    renderChartSafe(canvases[1], spCanvasId, {
      type: "bar",
      data: {
        labels,
        datasets: [{ label: "Salespeople", data: data.rivals.map((r) => r.salespeople), backgroundColor: "#0f766e", borderRadius: 5 }]
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
    });
  }

  function renderBoughtReports(state, roundIdx, boughtKeys, mountEl) {
    if (!mountEl) return;
    mountEl.innerHTML = "";
    const uidPrefix = `rep-r${roundIdx}-${Math.floor(Math.random() * 10000)}`;
    const built = {};

    if (boughtKeys.includes("market")) {
      built.market = buildMarketReport(state, roundIdx);
      renderMarketReportBlock(built.market, mountEl, uidPrefix);
    }
    if (boughtKeys.includes("survey")) {
      built.survey = buildConsumerSurvey(state, roundIdx);
      renderConsumerSurveyBlock(built.survey, mountEl, uidPrefix);
    }
    if (boughtKeys.includes("competitor")) {
      built.competitor = buildCompetitorEstimates(state, roundIdx);
      renderCompetitorEstimatesBlock(built.competitor, mountEl, uidPrefix);
    }
    return built;
  }

  return {
    buildMarketReport,
    buildConsumerSurvey,
    buildCompetitorEstimates,
    renderBoughtReports
  };
})();
