// ui.js — Screens, forms, charts, validation, glossary, suggestions, and demo runner
// Relies on window.GAME_CONFIG, window.SimEngine, window.GameManager, window.RivalAI

window.GameUI = (function () {
  "use strict";

  const CFG = window.GAME_CONFIG;
  const ENG = window.SimEngine;
  const GM = window.GameManager;

  const GLOSSARY_TERMS = [
    ["Price paid", "The actual selling price after your discount: List price × (1 − Discount %)."],
    ["Discount", "Temporary % cut off the list price (0–25%). Boosts demand and helps clear excess stock, but lowers net revenue per unit."],
    ["Awareness", "Share of buyers in a segment who know your product. Driven by ad spend and media fit, with 40% carried over from last quarter."],
    ["Availability", "How easily buyers can find your products across channels (Kirana/GT, Modern Trade, E-comm, Quick-comm)."],
    ["Consideration", "Awareness × Availability — the share of buyers who both know your brand and can find it on shelves."],
    ["Share", "Your share of total units demanded in a segment or across the whole market."],
    ["Trade margin", "Percentage of revenue paid to retailers and distributors (GT margin splits 10:6 between retailer and distributor; MT is separate)."],
    ["Contribution per unit", "Net revenue kept per unit sold after trade deductions and taxes, minus unit manufacturing cost."],
    ["Capacity", "Normal-shift quarterly output: Active plants × 8 lakh units."],
    ["Overtime", "Production above normal capacity (up to +30%). Costs ₹5 L fixed plus 10% extra unit cost on overtime units."],
    ["Working capital", "Cash tied up in day-to-day operations: Receivables (money owed by trade) minus Payables (money owed to suppliers)."],
    ["Receivables", "Sales revenue waiting to be collected from distributors and platforms based on credit days."],
    ["Payables", "Production and overtime spend owed to suppliers (paid on 45-day terms)."],
    ["Bad debts", "Uncollectible General Trade receivables on Hard level when distributor credit exceeds 15 days."],
    ["Cumulative profit", "Total net profit earned from Quarter 1 through the latest completed quarter (Quarter 0 history is excluded)."]
  ];

  // Runtime state bound to a DOM root
  let rootDoc = document;
  let activeState = null;
  let currentScreen = "start";
  let roundEnteredAt = null;
  let urlParams = { seed: null, level: null, rounds: null };
  const chartInstances = {};

  function qs(id) {
    return rootDoc.getElementById ? rootDoc.getElementById(id) : rootDoc.querySelector("#" + id);
  }

  // --- Formatting Helpers ---
  function fmtMoney(rupees) {
    const val = Number(rupees) || 0;
    const sign = val < 0 ? "−" : "";
    const abs = Math.abs(val);
    if (abs >= 10000000) {
      return `${sign}₹${(abs / 10000000).toFixed(2)} Cr`;
    }
    return `${sign}₹${(abs / 100000).toFixed(2)} L`;
  }

  function fmtUnitsL(units) {
    return `${((Number(units) || 0) / 100000).toFixed(2)} L`;
  }

  function fmtPrice(val) {
    return `₹${(Number(val) || 0).toFixed(2)}`;
  }

  function fmtPct(ratio, dec) {
    const d = dec === undefined ? 1 : dec;
    return `${((Number(ratio) || 0) * 100).toFixed(d)}%`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // --- Active Raw Material Shock Multiplier for Current Round ---
  function getActiveRawMaterialMult(state, roundNum) {
    let mult = 1;
    if (state.shocks) {
      for (const sh of state.shocks) {
        const w = ENG.getShockStrength(sh, roundNum);
        if (w > 0 && (sh.key === "raw_material_rise" || sh.key === "raw_material_fall")) {
          mult *= 1 + sh.size * w;
        }
      }
    }
    return mult;
  }

  // --- Screen Navigation ---
  function showScreen(name) {
    currentScreen = name;
    const screens = rootDoc.querySelectorAll(".screen");
    screens.forEach((el) => {
      if (el.getAttribute("data-screen") === name) el.classList.add("active");
      else el.classList.remove("active");
    });
    updateHeaderMeta();
    if (typeof window !== "undefined" && window.scrollTo && rootDoc === document) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function updateHeaderMeta() {
    const el = qs("header-meta");
    if (!el) return;
    if (!activeState || currentScreen === "start") {
      el.textContent = "FMCG Business Simulation";
      return;
    }
    const lvlLabel = CFG.levels[activeState.level].label;
    if (currentScreen === "end") {
      el.textContent = `${activeState.playerName} • ${lvlLabel} • Game Complete`;
    } else if (currentScreen === "results") {
      el.textContent = `${activeState.playerName} • ${lvlLabel} • Quarter ${activeState.round - 1} of ${activeState.totalRounds} Results`;
    } else {
      el.textContent = `${activeState.playerName} • ${lvlLabel} • Quarter ${activeState.round} of ${activeState.totalRounds}`;
    }
  }

  // --- Chart Helper (safe if Chart.js is offline or headless) ---
  function renderChart(canvasId, config) {
    if (typeof window.Chart !== "function") return null;
    const canvas = qs(canvasId);
    if (!canvas || !canvas.getContext) return null;
    if (chartInstances[canvasId]) {
      try { chartInstances[canvasId].destroy(); } catch (e) {}
    }
    try {
      chartInstances[canvasId] = new window.Chart(canvas.getContext("2d"), config);
      return chartInstances[canvasId];
    } catch (e) {
      return null;
    }
  }

  // --- Shared Component: Quarter P&L, Prices, By-Product, Spillover, Buyers Lost, Operations ---
  function renderFirmResultsHtml(state, roundIdx) {
    const hr = state.history[roundIdx];
    const pf = hr.firms[0];
    const pnl = pf.pnl;
    const pr = pf.prices;
    const pV = pf.products.V;
    const pP = pf.products.P;
    const op = pf.operations;
    const isHard = state.level === "hard";

    const totalSpillover = pV.spilloverGained + pP.spilloverGained;
    const totalLostRise = pV.buyersLostPriceRise + pP.buyersLostPriceRise;

    const pendingPlants = state.firms[0].plantOrders
      .filter((o) => o.arrivalRound > roundIdx)
      .map((o) => `+${o.count} arriving Q${o.arrivalRound}`)
      .join(", ");

    return `
      <div class="kpi-strip">
        <div class="kpi-box">
          <div class="kpi-label">Net Revenue</div>
          <div class="kpi-val">${fmtMoney(pnl.netRevenue)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Operating Profit</div>
          <div class="kpi-val ${pnl.operatingProfit < 0 ? "neg" : "pos"}">${fmtMoney(pnl.operatingProfit)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Net Profit (Q${roundIdx})</div>
          <div class="kpi-val ${pnl.netProfit < 0 ? "neg" : "pos"}">${fmtMoney(pnl.netProfit)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Cumulative Profit</div>
          <div class="kpi-val ${pnl.cumProfit < 0 ? "neg" : "pos"}">${fmtMoney(pnl.cumProfit)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Cash</div>
          <div class="kpi-val">${fmtMoney(op.cash)}</div>
        </div>
      </div>

      <div class="grid-2">
        <div data-section="pnl">
          <h3>Profit &amp; Loss Statement (Q${roundIdx})</h3>
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>Line Item</th><th class="num">Amount</th></tr>
              </thead>
              <tbody>
                <tr data-pnl-line="gross-revenue"><td>Gross revenue (at list price)</td><td class="num">${fmtMoney(pnl.grossRevenueList)}</td></tr>
                <tr data-pnl-line="discounts" class="row-discount"><td>Less: Discounts</td><td class="num">−${fmtMoney(pnl.discountCost)}</td></tr>
                <tr data-pnl-line="trade-deductions"><td>Less: Trade deductions</td><td class="num">−${fmtMoney(pnl.tradeDeductions)}</td></tr>
                <tr data-pnl-line="net-revenue" class="row-subtotal"><td>Net revenue</td><td class="num">${fmtMoney(pnl.netRevenue)}</td></tr>
                <tr><td>Cost of goods sold (COGS)</td><td class="num">${fmtMoney(pnl.cogs)}</td></tr>
                <tr><td>Overtime</td><td class="num">${fmtMoney(pnl.overtime)}</td></tr>
                <tr><td>Marketing (ads, listing, research)</td><td class="num">${fmtMoney(pnl.marketing)}</td></tr>
                <tr><td>Sales force</td><td class="num">${fmtMoney(pnl.salesForce)}</td></tr>
                <tr><td>Holding cost</td><td class="num">${fmtMoney(pnl.holding)}</td></tr>
                <tr><td>Plants (running + depreciation)</td><td class="num">${fmtMoney(pnl.plants)}</td></tr>
                <tr><td>Overheads</td><td class="num">${fmtMoney(pnl.overheads)}</td></tr>
                ${isHard || pnl.badDebts > 0 ? `<tr><td>Bad debts</td><td class="num">${fmtMoney(pnl.badDebts)}</td></tr>` : ""}
                <tr class="row-subtotal"><td>Operating profit</td><td class="num">${fmtMoney(pnl.operatingProfit)}</td></tr>
                <tr><td>Interest (net)</td><td class="num">${fmtMoney(pnl.interest)}</td></tr>
                <tr><td>Tax (25%)</td><td class="num">${fmtMoney(pnl.tax)}</td></tr>
                <tr class="row-subtotal"><td>Net profit (Q${roundIdx})</td><td class="num">${fmtMoney(pnl.netProfit)}</td></tr>
                <tr class="row-total"><td>Cumulative net profit ${roundIdx === 0 ? "(Q0 excluded)" : ""}</td><td class="num">${fmtMoney(pnl.cumProfit)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <div data-section="prices">
            <h3>Prices (List vs Paid)</h3>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr><th>Product</th><th class="num">List Price</th><th class="num">Discount</th><th class="num">Price Paid</th></tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Value (V)</td>
                    <td class="num">${fmtPrice(pr.listV)}</td>
                    <td class="num">${fmtPct(pr.discountV, 0)}</td>
                    <td class="num"><strong>${fmtPrice(pr.paidV)}</strong></td>
                  </tr>
                  <tr>
                    <td>Premium (P)</td>
                    <td class="num">${fmtPrice(pr.listP)}</td>
                    <td class="num">${fmtPct(pr.discountP, 0)}</td>
                    <td class="num"><strong>${fmtPrice(pr.paidP)}</strong></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div data-section="by-product">
            <h3>By Product (Demand, Sales &amp; Stock)</h3>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Product</th>
                    <th class="num">Demand</th>
                    <th class="num">Sold</th>
                    <th class="num">Short</th>
                    <th class="num">Stock Left</th>
                    <th class="num">Contrib/Unit</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Value (V)</td>
                    <td class="num">${fmtUnitsL(pV.demand)}</td>
                    <td class="num">${fmtUnitsL(pV.sold)}</td>
                    <td class="num">${fmtUnitsL(pV.short)}</td>
                    <td class="num">${fmtUnitsL(pV.stockLeft)}</td>
                    <td class="num">${fmtPrice(pV.contribPerUnit)}</td>
                  </tr>
                  <tr>
                    <td>Premium (P)</td>
                    <td class="num">${fmtUnitsL(pP.demand)}</td>
                    <td class="num">${fmtUnitsL(pP.sold)}</td>
                    <td class="num">${fmtUnitsL(pP.short)}</td>
                    <td class="num">${fmtUnitsL(pP.stockLeft)}</td>
                    <td class="num">${fmtPrice(pP.contribPerUnit)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div class="grid-2" style="margin-top:12px;">
            <div class="kpi-box" data-section="spillover">
              <div class="kpi-label">Extra sales from rivals' shortages</div>
              <div class="kpi-val">${fmtUnitsL(totalSpillover)}</div>
              <div class="muted" style="font-size:0.78rem;">V: ${fmtUnitsL(pV.spilloverGained)} | P: ${fmtUnitsL(pP.spilloverGained)}</div>
            </div>
            <div class="kpi-box" data-section="buyers-lost">
              <div class="kpi-label">Buyers lost to price rises (&gt;5%)</div>
              <div class="kpi-val ${totalLostRise > 0 ? "neg" : ""}">${fmtUnitsL(totalLostRise)}</div>
              <div class="muted" style="font-size:0.78rem;">V: ${fmtUnitsL(pV.buyersLostPriceRise)} | P: ${fmtUnitsL(pP.buyersLostPriceRise)}</div>
            </div>
          </div>

          <h3>Operations &amp; Balance Sheet</h3>
          <div class="kpi-strip">
            <div class="kpi-box">
              <div class="kpi-label">Capacity (${op.activePlants} plants)</div>
              <div class="kpi-val">${fmtUnitsL(op.capacity)}</div>
              ${pendingPlants ? `<div class="muted" style="font-size:0.75rem;">${escapeHtml(pendingPlants)}</div>` : ""}
            </div>
            <div class="kpi-box">
              <div class="kpi-label">Overtime Used</div>
              <div class="kpi-val">${fmtUnitsL(op.overtimeUnits)}</div>
            </div>
            <div class="kpi-box">
              <div class="kpi-label">Loans${op.emergencyLoan > 0 ? " (+Emerg)" : ""}</div>
              <div class="kpi-val ${op.emergencyLoan > 0 ? "neg" : ""}">${fmtMoney(op.loans)}${op.emergencyLoan > 0 ? ` + ${fmtMoney(op.emergencyLoan)}` : ""}</div>
            </div>
            <div class="kpi-box">
              <div class="kpi-label">Receivables / Payables</div>
              <div class="kpi-val" style="font-size:0.9rem;">${fmtMoney(op.receivables)} / ${fmtMoney(op.payables)}</div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // --- Shared Component: Free Market Overview ---
  function renderFreeOverview(state, roundIdx, mountId, chartCanvasId) {
    const mount = qs(mountId);
    if (!mount) return;
    const hr = state.history[roundIdx];
    const segs = state.market.segments;
    const totalMkt = hr.marketSizeUnits || 1;

    let ruralDem = 0, urbanDem = 0;
    for (let s = 0; s < segs.length; s++) {
      if (segs[s].isRural) ruralDem += hr.segTotalDemand[s];
      else urbanDem += hr.segTotalDemand[s];
    }
    const urbanShare = urbanDem / totalMkt;
    const ruralShare = ruralDem / totalMkt;

    const firmNames = [];
    const firmSharesPct = [];

    let rowsHtml = "";
    hr.firms.forEach((f, idx) => {
      const fDem = f.products.V.demand + f.products.P.demand;
      const share = fDem / totalMkt;
      const revBase = f.pnl.grossRevenueList || 1;
      const adPctRev = (f.decisions.adBudgetV + f.decisions.adBudgetP) / revBase;
      const sfPctRev = f.pnl.salesForce / revBase;

      firmNames.push(f.firmName);
      firmSharesPct.push(Number((share * 100).toFixed(1)));

      rowsHtml += `
        <tr class="${idx === 0 ? "row-player" : ""}">
          <td>${escapeHtml(f.firmName)}${idx === 0 ? ' <span class="badge badge-player">You</span>' : ""}</td>
          <td class="num">${fmtPct(share, 1)}</td>
          <td class="num">${fmtPrice(f.prices.paidV)}</td>
          <td class="num">${fmtPrice(f.prices.paidP)}</td>
          <td class="num">${fmtMoney(f.pnl.grossRevenueList)}</td>
          <td class="num">${fmtMoney(f.pnl.netProfit)}</td>
          <td class="num">${fmtPct(adPctRev, 1)}</td>
          <td class="num">${fmtPct(sfPctRev, 1)}</td>
        </tr>
      `;
    });

    mount.innerHTML = `
      <div class="kpi-strip">
        <div class="kpi-box">
          <div class="kpi-label">Total Market Demand (Q${roundIdx})</div>
          <div class="kpi-val">${fmtUnitsL(totalMkt)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Urban Demand Share</div>
          <div class="kpi-val">${fmtPct(urbanShare, 1)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Rural Demand Share</div>
          <div class="kpi-val">${fmtPct(ruralShare, 1)}</div>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Company</th>
              <th class="num">Unit Share</th>
              <th class="num">Paid V</th>
              <th class="num">Paid P</th>
              <th class="num">Gross Rev</th>
              <th class="num">Net Profit</th>
              <th class="num">Ad % Rev</th>
              <th class="num">Sales Force % Rev</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      <p class="muted" style="margin-top:8px;"><strong>Industry norms:</strong> ad budget 7–10% of revenue; sales force 3–6% of revenue.</p>
      <div class="chart-box"><canvas id="${chartCanvasId}"></canvas></div>
    `;

    renderChart(chartCanvasId, {
      type: "bar",
      data: {
        labels: firmNames,
        datasets: [{
          label: "Unit Share (%)",
          data: firmSharesPct,
          backgroundColor: ["#1d4ed8", "#64748b", "#94a3b8", "#cbd5e1"],
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, max: 50, title: { display: true, text: "Share (%)" } } }
      }
    });
  }

  // --- Decision Form Rendering (12 Easy / 16 Medium / 19 Hard) ---
  function getPreFilledDecisions(state) {
    const firm = state.firms[0];
    const lastRec = state.history[state.round - 1].firms[0];
    return {
      priceV: Number(firm.lastListPriceV.toFixed(2)),
      priceP: Number(firm.lastListPriceP.toFixed(2)),
      discountV: Number((firm.lastDiscountV * 100).toFixed(1)),
      discountP: Number((firm.lastDiscountP * 100).toFixed(1)),
      adBudgetV: Number((firm.lastAdBudgetV / 100000).toFixed(1)),
      adBudgetP: Number((firm.lastAdBudgetP / 100000).toFixed(1)),
      mediaSplitV: {
        tv: Math.round(firm.lastMediaSplitV.tv * 100),
        print: Math.round(firm.lastMediaSplitV.print * 100),
        digital: Math.round(firm.lastMediaSplitV.digital * 100)
      },
      mediaSplitP: {
        tv: Math.round(firm.lastMediaSplitP.tv * 100),
        print: Math.round(firm.lastMediaSplitP.print * 100),
        digital: Math.round(firm.lastMediaSplitP.digital * 100)
      },
      prodV: Number((lastRec.products.V.produced / 100000).toFixed(2)),
      prodP: Number((lastRec.products.P.produced / 100000).toFixed(2)),
      qualityV: firm.lastQualityV,
      qualityP: firm.lastQualityP,
      salespeopleTotal: firm.salespeopleTotal,
      ruralShare: Number((firm.ruralShare * 100).toFixed(1)),
      gtMargin: Number((firm.gtMargin * 100).toFixed(1)),
      mtMargin: Number((firm.mtMargin * 100).toFixed(1)),
      creditDays: firm.creditDays,
      newPlants: 0,
      loanDelta: 0
    };
  }

  function renderDecisionForm(state) {
    const mount = qs("decision-fields-mount");
    if (!mount) return;

    const lvl = state.level;
    const isEasy = lvl === "easy";
    const isHard = lvl === "hard";
    const pre = getPreFilledDecisions(state);
    const firm = state.firms[0];
    const t = state.round;

    // Ensure media split integer percentages are non-negative and add to exactly 100
    pre.mediaSplitV.tv = ENG.clip(pre.mediaSplitV.tv, 0, 100);
    pre.mediaSplitV.print = ENG.clip(pre.mediaSplitV.print, 0, 100 - pre.mediaSplitV.tv);
    pre.mediaSplitV.digital = 100 - pre.mediaSplitV.tv - pre.mediaSplitV.print;
    pre.mediaSplitP.tv = ENG.clip(pre.mediaSplitP.tv, 0, 100);
    pre.mediaSplitP.print = ENG.clip(pre.mediaSplitP.print, 0, 100 - pre.mediaSplitP.tv);
    pre.mediaSplitP.digital = 100 - pre.mediaSplitP.tv - pre.mediaSplitP.print;

    // Current active plants & capacity for round t
    let activePlantsNow = firm.initialPlants;
    for (const o of firm.plantOrders) if (o.arrivalRound <= t) activePlantsNow += o.count;
    const capNow = ENG.calcCapacity(activePlantsNow);
    const maxCapNow = capNow * (1 + CFG.costsAndFinance.overtimeMaxRatio);

    // Quality unit-cost reference table (using current round's raw-material shock)
    const rmMult = getActiveRawMaterialMult(state, t);
    let qCostsV = "", qCostsP = "";
    for (let q = 1; q <= 10; q++) {
      qCostsV += `<span class="q-pill">Q${q}: ₹${ENG.calcUnitCost("V", q, rmMult).toFixed(2)}</span>`;
      qCostsP += `<span class="q-pill">Q${q}: ₹${ENG.calcUnitCost("P", q, rmMult).toFixed(2)}</span>`;
    }

    const maxBorrowCr = Math.max(0, (CFG.costsAndFinance.loanLimitRevenueMult * firm.lastNetRevenue - firm.loans) / 10000000);
    const maxRepayCr = firm.loans / 10000000;

    let html = "";

    // Section A: Pricing & Discounts (Decisions 1-4)
    html += `
      <div class="decision-section">
        <div class="decision-section-title">Pricing &amp; Promotions</div>
        <div class="decision-grid">
          <div class="decision-item" data-decision-id="1">
            <label for="dec-priceV">1. Value (V) list price (₹/unit)</label>
            <input id="dec-priceV" type="number" step="0.5" min="10" max="40" value="${pre.priceV}" />
            <span class="decision-hint">Allowed: ₹10–₹40 (last paid: ${fmtPrice(firm.lastPricePaidV)})</span>
          </div>
          <div class="decision-item" data-decision-id="2">
            <label for="dec-priceP">2. Premium (P) list price (₹/unit)</label>
            <input id="dec-priceP" type="number" step="0.5" min="15" max="80" value="${pre.priceP}" />
            <span class="decision-hint">Allowed: ₹15–₹80 (last paid: ${fmtPrice(firm.lastPricePaidP)})</span>
          </div>
          <div class="decision-item" data-decision-id="3">
            <label for="dec-discountV">3. Value (V) discount (%)</label>
            <input id="dec-discountV" type="number" step="1" min="0" max="25" value="${pre.discountV}" />
            <span class="decision-hint">0–25% off list price</span>
          </div>
          <div class="decision-item" data-decision-id="4">
            <label for="dec-discountP">4. Premium (P) discount (%)</label>
            <input id="dec-discountP" type="number" step="1" min="0" max="25" value="${pre.discountP}" />
            <span class="decision-hint">0–25% off list price</span>
          </div>
        </div>
      </div>
    `;

    // Section B: Advertising & Media (Decisions 5-6; plus 7-8 on Medium/Hard)
    html += `
      <div class="decision-section">
        <div class="decision-section-title">Advertising${!isEasy ? " &amp; Media Mix" : ""}</div>
        <div class="decision-grid">
          <div class="decision-item" data-decision-id="5">
            <label for="dec-adBudgetV">5. Value (V) ad budget (₹ lakh)</label>
            <input id="dec-adBudgetV" type="number" step="5" min="0" max="500" value="${pre.adBudgetV}" />
            <span class="decision-hint">Allowed: ₹0–₹500 L</span>
          </div>
          <div class="decision-item" data-decision-id="6">
            <label for="dec-adBudgetP">6. Premium (P) ad budget (₹ lakh)</label>
            <input id="dec-adBudgetP" type="number" step="5" min="0" max="500" value="${pre.adBudgetP}" />
            <span class="decision-hint">Allowed: ₹0–₹500 L</span>
          </div>
          ${!isEasy ? `
          <div class="decision-item" data-decision-id="7">
            <label>7. Value (V) media split (% — must total 100)</label>
            <div class="media-triple">
              <div><label for="dec-mediaV-tv">TV %</label><input id="dec-mediaV-tv" type="number" step="1" min="0" max="100" value="${pre.mediaSplitV.tv}" /></div>
              <div><label for="dec-mediaV-print">Print %</label><input id="dec-mediaV-print" type="number" step="1" min="0" max="100" value="${pre.mediaSplitV.print}" /></div>
              <div><label for="dec-mediaV-digital">Digital %</label><input id="dec-mediaV-digital" type="number" step="1" min="0" max="100" value="${pre.mediaSplitV.digital}" /></div>
            </div>
          </div>
          <div class="decision-item" data-decision-id="8">
            <label>8. Premium (P) media split (% — must total 100)</label>
            <div class="media-triple">
              <div><label for="dec-mediaP-tv">TV %</label><input id="dec-mediaP-tv" type="number" step="1" min="0" max="100" value="${pre.mediaSplitP.tv}" /></div>
              <div><label for="dec-mediaP-print">Print %</label><input id="dec-mediaP-print" type="number" step="1" min="0" max="100" value="${pre.mediaSplitP.print}" /></div>
              <div><label for="dec-mediaP-digital">Digital %</label><input id="dec-mediaP-digital" type="number" step="1" min="0" max="100" value="${pre.mediaSplitP.digital}" /></div>
            </div>
          </div>` : ""}
        </div>
      </div>
    `;

    // Section C: Production & Quality (Decisions 9-10; plus 11-12 on Medium/Hard)
    html += `
      <div class="decision-section">
        <div class="decision-section-title">Production${!isEasy ? " &amp; Product Quality" : ""}</div>
        <div class="decision-grid">
          <div class="decision-item" data-decision-id="9">
            <label for="dec-prodV">9. Produce Value (V) (lakh units)</label>
            <input id="dec-prodV" type="number" step="0.5" min="0" value="${pre.prodV}" />
            <span class="decision-hint">Last demand: ${fmtUnitsL(firm.lastDemandV)} | Opening stock: ${fmtUnitsL(firm.stockUnitsV)}</span>
          </div>
          <div class="decision-item" data-decision-id="10">
            <label for="dec-prodP">10. Produce Premium (P) (lakh units)</label>
            <input id="dec-prodP" type="number" step="0.5" min="0" value="${pre.prodP}" />
            <span class="decision-hint">Last demand: ${fmtUnitsL(firm.lastDemandP)} | Opening stock: ${fmtUnitsL(firm.stockUnitsP)}</span>
          </div>
          ${!isEasy ? `
          <div class="decision-item" data-decision-id="11">
            <label for="dec-qualityV">11. Value (V) quality (1–10)</label>
            <input id="dec-qualityV" type="number" step="1" min="1" max="10" value="${pre.qualityV}" />
            <span class="decision-hint">Whole number 1–10 (40% seen this quarter, 100% next)</span>
          </div>
          <div class="decision-item" data-decision-id="12">
            <label for="dec-qualityP">12. Premium (P) quality (1–10)</label>
            <input id="dec-qualityP" type="number" step="1" min="1" max="10" value="${pre.qualityP}" />
            <span class="decision-hint">Whole number 1–10 (40% seen this quarter, 100% next)</span>
          </div>` : ""}
        </div>

        <div class="helper-box">
          <strong>Factory capacity:</strong> ${fmtUnitsL(capNow)} normal (${activePlantsNow} plants) |
          <strong>Overtime limit:</strong> up to ${fmtUnitsL(maxCapNow)} (+30%) |
          <strong>Overtime cost:</strong> ₹5 L fixed + 10% extra unit cost on units above ${fmtUnitsL(capNow)}.
        </div>

        ${!isEasy ? `
        <div class="helper-box" data-section="quality-costs">
          <strong>Current unit manufacturing cost by quality level${Math.abs(rmMult - 1) > 0.001 ? " (includes current raw-material prices)" : ""}:</strong>
          <div style="margin-top:4px;"><em>Value (V):</em><div class="quality-cost-strip">${qCostsV}</div></div>
          <div style="margin-top:6px;"><em>Premium (P):</em><div class="quality-cost-strip">${qCostsP}</div></div>
        </div>` : ""}
      </div>
    `;

    // Section D: Distribution & Sales Force (Decisions 13-16)
    html += `
      <div class="decision-section">
        <div class="decision-section-title">Sales Force &amp; Trade Margins</div>
        <div class="decision-grid">
          <div class="decision-item" data-decision-id="13">
            <label for="dec-salespeopleTotal">13. Total salespeople</label>
            <input id="dec-salespeopleTotal" type="number" step="1" min="0" max="300" value="${pre.salespeopleTotal}" />
            <span class="decision-hint">Whole number 0–300 (₹1.5 L/qtr salary; 50% hire/fire cost)</span>
          </div>
          <div class="decision-item" data-decision-id="14">
            <label for="dec-ruralShare">14. Rural share of salespeople (%)</label>
            <input id="dec-ruralShare" type="number" step="1" min="0" max="100" value="${pre.ruralShare}" />
            <span class="decision-hint">0–100% (rest allocated to urban segments)</span>
          </div>
          <div class="decision-item" data-decision-id="15">
            <label for="dec-gtMargin">15. General trade (GT) margin (%)</label>
            <input id="dec-gtMargin" type="number" step="0.5" min="8" max="30" value="${pre.gtMargin}" />
            <span class="decision-hint">8–30% (split 10:6 retailer:distributor)</span>
          </div>
          <div class="decision-item" data-decision-id="16">
            <label for="dec-mtMargin">16. Modern trade (MT) margin (%)</label>
            <input id="dec-mtMargin" type="number" step="0.5" min="8" max="30" value="${pre.mtMargin}" />
            <span class="decision-hint">8–30% of MT revenue</span>
          </div>
        </div>
      </div>
    `;

    // Section E: Credit, Capacity & Finance (Hard Only — Decisions 17-19)
    if (isHard) {
      html += `
        <div class="decision-section">
          <div class="decision-section-title">Credit, Capacity &amp; Finance (Hard Level)</div>
          <div class="decision-grid">
            <div class="decision-item" data-decision-id="17">
              <label for="dec-creditDays">17. Credit days to distributors</label>
              <input id="dec-creditDays" type="number" step="1" min="0" max="60" value="${pre.creditDays}" />
              <span class="decision-hint">0–60 days (standard: 12; bad debts apply above 15 days)</span>
            </div>
            <div class="decision-item" data-decision-id="18">
              <label for="dec-newPlants">18. New plants to order</label>
              <input id="dec-newPlants" type="number" step="1" min="0" max="3" value="${pre.newPlants}" />
              <span class="decision-hint">0–3 plants (₹2 Cr each now; +8 L capacity in Q${t + 2})</span>
            </div>
            <div class="decision-item" data-decision-id="19">
              <label for="dec-loanDelta">19. Loan change (₹ crore)</label>
              <input id="dec-loanDelta" type="number" step="0.5" value="${pre.loanDelta}" />
              <span class="decision-hint">+ borrows (max +₹${maxBorrowCr.toFixed(2)} Cr), − repays (max −₹${maxRepayCr.toFixed(2)} Cr)</span>
            </div>
          </div>
        </div>
      `;
    }

    mount.innerHTML = html;

    const countLabel = qs("decision-count-label");
    if (countLabel) {
      const count = mount.querySelectorAll("[data-decision-id]").length;
      countLabel.textContent = `${count} decisions for ${CFG.levels[lvl].label} level`;
    }
  }

  // --- Read Raw Form Values into Engine-Compatible Decision Object ---
  function readDecisionForm(state) {
    const lvl = state.level;
    const isEasy = lvl === "easy";
    const isHard = lvl === "hard";
    const firm = state.firms[0];

    const numVal = (id, fallback) => {
      const el = qs(id);
      if (!el) return fallback;
      const raw = el.value.trim();
      if (raw === "") return NaN;
      return Number(raw);
    };

    const tvV = isEasy ? 50 : numVal("dec-mediaV-tv", NaN);
    const prV = isEasy ? 20 : numVal("dec-mediaV-print", NaN);
    const dgV = isEasy ? 30 : numVal("dec-mediaV-digital", NaN);
    const tvP = isEasy ? 50 : numVal("dec-mediaP-tv", NaN);
    const prP = isEasy ? 20 : numVal("dec-mediaP-print", NaN);
    const dgP = isEasy ? 30 : numVal("dec-mediaP-digital", NaN);

    const pendingReports = state.pendingReports || { market: false, survey: false, competitor: false };

    return {
      priceV: numVal("dec-priceV", firm.lastListPriceV),
      priceP: numVal("dec-priceP", firm.lastListPriceP),
      discountV: numVal("dec-discountV", firm.lastDiscountV * 100) / 100,
      discountP: numVal("dec-discountP", firm.lastDiscountP * 100) / 100,
      adBudgetV: numVal("dec-adBudgetV", firm.lastAdBudgetV / 100000) * 100000,
      adBudgetP: numVal("dec-adBudgetP", firm.lastAdBudgetP / 100000) * 100000,
      mediaSplitV: { tv: tvV / 100, print: prV / 100, digital: dgV / 100 },
      mediaSplitP: { tv: tvP / 100, print: prP / 100, digital: dgP / 100 },
      mediaSplitPctRawV: { tv: tvV, print: prV, digital: dgV },
      mediaSplitPctRawP: { tv: tvP, print: prP, digital: dgP },
      prodV: numVal("dec-prodV", 0) * 100000,
      prodP: numVal("dec-prodP", 0) * 100000,
      qualityV: isEasy ? CFG.starting.qualityV : numVal("dec-qualityV", firm.lastQualityV),
      qualityP: isEasy ? CFG.starting.qualityP : numVal("dec-qualityP", firm.lastQualityP),
      salespeopleTotal: numVal("dec-salespeopleTotal", firm.salespeopleTotal),
      ruralShare: numVal("dec-ruralShare", firm.ruralShare * 100) / 100,
      gtMargin: numVal("dec-gtMargin", firm.gtMargin * 100) / 100,
      mtMargin: numVal("dec-mtMargin", firm.mtMargin * 100) / 100,
      creditDays: isHard ? numVal("dec-creditDays", firm.creditDays) : CFG.starting.creditDays,
      newPlants: isHard ? numVal("dec-newPlants", 0) : 0,
      loanDelta: isHard ? numVal("dec-loanDelta", 0) * 10000000 : 0,
      reportsBought: structuredClone(pendingReports)
    };
  }

  // --- Pre-Submit Validation (Blocks vs Warnings) ---
  function validateDecisions(state, dec) {
    const errors = [];
    const warnings = [];
    const r = CFG.decisionRanges;
    const cf = CFG.costsAndFinance;
    const isEasy = state.level === "easy";
    const isHard = state.level === "hard";
    const firm = state.firms[0];
    const t = state.round;
    const lastRec = state.history[t - 1].firms[0];

    const checkRange = (label, val, min, max, integerOnly) => {
      if (typeof val !== "number" || Number.isNaN(val) || !Number.isFinite(val)) {
        errors.push(`${label} must be a valid number.`);
        return;
      }
      if (val < min - 1e-9 || val > max + 1e-9) {
        errors.push(`${label} is out of allowed range.`);
      }
      if (integerOnly && Math.abs(val - Math.round(val)) > 1e-6) {
        errors.push(`${label} must be a whole number.`);
      }
    };

    checkRange("Value price (₹10–₹40)", dec.priceV, r.priceV.min, r.priceV.max, false);
    checkRange("Premium price (₹15–₹80)", dec.priceP, r.priceP.min, r.priceP.max, false);
    checkRange("Value discount (0–25%)", dec.discountV, r.discountV.min, r.discountV.max, false);
    checkRange("Premium discount (0–25%)", dec.discountP, r.discountP.min, r.discountP.max, false);
    checkRange("Value ad budget (₹0–₹500 L)", dec.adBudgetV, r.adBudgetV.min, r.adBudgetV.max, false);
    checkRange("Premium ad budget (₹0–₹500 L)", dec.adBudgetP, r.adBudgetP.min, r.adBudgetP.max, false);
    checkRange("Value production (≥ 0)", dec.prodV, 0, Infinity, false);
    checkRange("Premium production (≥ 0)", dec.prodP, 0, Infinity, false);
    checkRange("Salespeople (0–300)", dec.salespeopleTotal, r.salespeopleTotal.min, r.salespeopleTotal.max, true);
    checkRange("Rural share (0–100%)", dec.ruralShare, 0, 1, false);
    checkRange("General trade margin (8–30%)", dec.gtMargin, r.gtMargin.min, r.gtMargin.max, false);
    checkRange("Modern trade margin (8–30%)", dec.mtMargin, r.mtMargin.min, r.mtMargin.max, false);

    if (!isEasy) {
      checkRange("Value quality (1–10)", dec.qualityV, r.qualityV.min, r.qualityV.max, true);
      checkRange("Premium quality (1–10)", dec.qualityP, r.qualityP.min, r.qualityP.max, true);

      const checkMedia = (label, split) => {
        if (!split || Number.isNaN(split.tv) || Number.isNaN(split.print) || Number.isNaN(split.digital)) {
          errors.push(`${label} media split must contain valid numbers.`);
          return;
        }
        if (split.tv < -1e-6 || split.print < -1e-6 || split.digital < -1e-6) {
          errors.push(`${label} media split percentages cannot be negative.`);
          return;
        }
        const sum = split.tv + split.print + split.digital;
        if (Math.abs(sum - 1) > 0.005) {
          errors.push(`${label} media split must add up to 100% (currently ${(sum * 100).toFixed(1)}%).`);
        }
      };
      checkMedia("Value (V)", dec.mediaSplitV);
      checkMedia("Premium (P)", dec.mediaSplitP);
    }

    if (isHard) {
      checkRange("Credit days (0–60)", dec.creditDays, r.creditDays.min, r.creditDays.max, true);
      checkRange("New plants (0–3)", dec.newPlants, r.newPlants.min, r.newPlants.max, true);
      if (typeof dec.loanDelta !== "number" || Number.isNaN(dec.loanDelta)) {
        errors.push("Loan change must be a valid number.");
      }
    }

    if (errors.length > 0) {
      return { errors, warnings };
    }

    // --- Non-blocking Warnings ---
    let activePlants = firm.initialPlants;
    for (const o of firm.plantOrders) if (o.arrivalRound <= t) activePlants += o.count;
    const capacity = ENG.calcCapacity(activePlants);
    const maxCap = capacity * (1 + cf.overtimeMaxRatio);
    const totalProd = dec.prodV + dec.prodP;

    const rmMult = getActiveRawMaterialMult(state, t);
    const ucV = ENG.calcUnitCost("V", dec.qualityV, rmMult);
    const ucP = ENG.calcUnitCost("P", dec.qualityP, rmMult);
    const prodSpend = dec.prodV * ucV + dec.prodP * ucP;
    const avgUc = totalProd > 0 ? prodSpend / totalProd : ucV;

    // Warning 1: Production above capacity (show overtime units and cost)
    if (totalProd > capacity + 1) {
      const cappedProd = Math.min(totalProd, maxCap);
      const otUnits = Math.max(0, cappedProd - capacity);
      const otCost = ENG.calcOvertimeCost(cappedProd, capacity, avgUc);
      const scaleNote = totalProd > maxCap + 1
        ? ` Note: total exceeds the +30% overtime limit (${fmtUnitsL(maxCap)}) and will be scaled down.`
        : "";
      warnings.push({
        type: "overtime",
        text: `Production (${fmtUnitsL(totalProd)}) is above normal capacity (${fmtUnitsL(capacity)}): ${fmtUnitsL(otUnits)} overtime units costing ~${fmtMoney(otCost)}.${scaleNote}`
      });
    }

    // Warning 2: Production below last quarter's demand minus opening stock
    const neededV = Math.max(0, firm.lastDemandV - firm.stockUnitsV);
    const neededP = Math.max(0, firm.lastDemandP - firm.stockUnitsP);
    if (dec.prodV < neededV - 1000 || dec.prodP < neededP - 1000) {
      const parts = [];
      if (dec.prodV < neededV - 1000) parts.push(`V (${fmtUnitsL(dec.prodV)} vs ${fmtUnitsL(neededV)} needed)`);
      if (dec.prodP < neededP - 1000) parts.push(`P (${fmtUnitsL(dec.prodP)} vs ${fmtUnitsL(neededP)} needed)`);
      warnings.push({
        type: "underproduction",
        text: `Production is below last quarter's demand minus opening stock for ${parts.join(" and ")}. You may stock out.`
      });
    }

    // Warning 3: Price rise > 5% (price paid vs last quarter's price paid)
    const ppV = dec.priceV * (1 - dec.discountV);
    const ppP = dec.priceP * (1 - dec.discountP);
    const riseV = firm.lastPricePaidV > 0 ? ppV / firm.lastPricePaidV - 1 : 0;
    const riseP = firm.lastPricePaidP > 0 ? ppP / firm.lastPricePaidP - 1 : 0;
    if (riseV > CFG.demandAndChoice.loyaltyFreeRise + 1e-6 || riseP > CFG.demandAndChoice.loyaltyFreeRise + 1e-6) {
      const parts = [];
      if (riseV > CFG.demandAndChoice.loyaltyFreeRise + 1e-6) parts.push(`V (+${(riseV * 100).toFixed(1)}%)`);
      if (riseP > CFG.demandAndChoice.loyaltyFreeRise + 1e-6) parts.push(`P (+${(riseP * 100).toFixed(1)}%)`);
      warnings.push({
        type: "price_jump",
        text: `Price paid rose more than 5% for ${parts.join(" and ")}. Large price jumps trigger buyer churn.`
      });
    }

    // Warning 4: Projected cash below zero
    const levelCfg = CFG.levels[state.level];
    const hasEC = levelCfg.channels.includes("EC");
    const hasQC = levelCfg.channels.includes("QC");
    const segKey = state.market.segments.length === 4 ? 4 : 6;
    let resFees = 0;
    if (dec.reportsBought && dec.reportsBought.market) resFees += CFG.reports.fees.market[segKey];
    if (dec.reportsBought && dec.reportsBought.survey) resFees += CFG.reports.fees.survey[segKey];
    if (dec.reportsBought && dec.reportsBought.competitor) resFees += CFG.reports.fees.competitor[segKey];

    const estOvertime = ENG.calcOvertimeCost(Math.min(totalProd, maxCap), capacity, avgUc);
    const estMarketing = dec.adBudgetV + dec.adBudgetP +
      (hasEC ? CFG.distribution.listingFees.EC : 0) +
      (hasQC ? CFG.distribution.listingFees.QC : 0) + resFees;
    const estSalesForce = dec.salespeopleTotal * cf.salespersonSalary +
      Math.abs(dec.salespeopleTotal - firm.salespeopleTotal) * cf.salespersonSalary * cf.hireFireCostMult;
    const estCapex = dec.newPlants * cf.plantPrice;
    const estNetRev = lastRec.pnl.netRevenue;
    const estCashOut = prodSpend + estOvertime + estMarketing + estSalesForce +
      activePlants * cf.plantRunningCost + firm.fixedOverheads + estCapex + Math.max(0, lastRec.pnl.tax);

    let estBorrow = 0, estRepay = 0;
    if (isHard) {
      if (dec.loanDelta > 0) estBorrow = Math.min(dec.loanDelta, Math.max(0, cf.loanLimitRevenueMult * firm.lastNetRevenue - firm.loans));
      else if (dec.loanDelta < 0) estRepay = Math.min(-dec.loanDelta, firm.loans);
    }

    const estPayables = (prodSpend + estOvertime) * (cf.payableDays / 90);
    const estRecScale = isHard ? ((dec.creditDays - firm.creditDays) / 90) * (estNetRev * 0.75) : 0;
    const projectedCash = firm.cash - firm.emergencyLoan + estNetRev - estCashOut + estBorrow - estRepay - estRecScale + (estPayables - firm.payables);

    if (projectedCash < 0) {
      warnings.push({
        type: "negative_cash",
        text: `Projected cash may fall below zero (~${fmtMoney(projectedCash)}), triggering a 6%/quarter emergency loan.`
      });
    }

    return { errors, warnings };
  }

  // --- Research Reports Panel (Round Screen) ---
  function renderReportsSelector(state) {
    const mount = qs("round-reports-mount");
    const out = qs("round-reports-output");
    if (!mount) return;
    if (!state.pendingReports) state.pendingReports = { market: false, survey: false, competitor: false };

    const segKey = state.market.segments.length === 4 ? 4 : 6;
    const items = [
      { key: "market", title: "Market Report", fee: CFG.reports.fees.market[segKey], desc: "Per-segment awareness, availability, consideration & exact share for all firms." },
      { key: "survey", title: "Consumer Survey", fee: CFG.reports.fees.survey[segKey], desc: "Acceptable prices per segment, quality wanted & media habits (Easy hides media/quality)." },
      { key: "competitor", title: "Competitor Estimates", fee: CFG.reports.fees.competitor[segKey], desc: "Estimated rival ad budgets, TV/digital split, salespeople, GT margin & credit days." }
    ];

    mount.innerHTML = `<div class="report-options">${items.map((it) => {
      const bought = !!state.pendingReports[it.key];
      return `
        <label class="report-check ${bought ? "bought" : ""}">
          <input type="checkbox" data-report-key="${it.key}" ${bought ? "checked disabled" : ""} />
          <div>
            <strong>${it.title}</strong> — ${fmtMoney(it.fee)} ${bought ? '<span class="badge badge-rank1">Bought</span>' : ""}
            <div class="muted" style="font-size:0.8rem; margin-top:2px;">${it.desc}</div>
          </div>
        </label>
      `;
    }).join("")}</div>`;

    mount.querySelectorAll("input[data-report-key]").forEach((chk) => {
      chk.addEventListener("change", () => {
        if (!chk.checked) return;
        const key = chk.getAttribute("data-report-key");
        activeState.pendingReports[key] = true;
        GM.saveState(activeState);
        renderReportsSelector(activeState);
      });
    });

    if (out) {
      const boughtKeys = Object.keys(state.pendingReports).filter((k) => state.pendingReports[k]);
      if (boughtKeys.length === 0) {
        out.innerHTML = "";
      } else if (window.Reports && typeof window.Reports.renderBoughtReports === "function") {
        window.Reports.renderBoughtReports(state, state.round - 1, boughtKeys, out);
      } else {
        out.innerHTML = `<div class="banner banner-success" style="margin-top:12px;">Unlocked for Quarter ${state.round - 1}: <strong>${boughtKeys.join(", ")}</strong>. (Full report tables &amp; charts activate in Stage 4.)</div>`;
      }
    }
  }

  // --- Render Screen 1: Start ---
  function renderStartScreen() {
    const saved = GM.loadState();
    const resumeEl = qs("resume-banner");
    if (resumeEl) {
      if (saved && saved.round >= 1 && saved.round <= saved.totalRounds) {
        resumeEl.style.display = "block";
        resumeEl.innerHTML = `
          <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px;">
            <div><strong>Saved game found:</strong> ${escapeHtml(saved.playerName)} (${CFG.levels[saved.level].label}, Quarter ${saved.round} of ${saved.totalRounds})</div>
            <div style="display:flex; gap:8px;">
              <button id="btn-resume-game" class="btn btn-primary btn-sm" type="button">Resume Game</button>
              <button id="btn-discard-save" class="btn btn-secondary btn-sm" type="button">Discard</button>
            </div>
          </div>
        `;
        const btnRes = qs("btn-resume-game");
        if (btnRes) btnRes.addEventListener("click", () => {
          activeState = saved;
          renderRoundScreen();
        });
        const btnDisc = qs("btn-discard-save");
        if (btnDisc) btnDisc.addEventListener("click", () => {
          GM.clearState();
          resumeEl.style.display = "none";
        });
      } else {
        resumeEl.style.display = "none";
      }
    }

    const seedNote = qs("url-seed-note");
    if (seedNote) {
      if (urlParams.seed !== null) {
        seedNote.style.display = "block";
        seedNote.textContent = `Shared market link active: Seed #${urlParams.seed}` +
          (urlParams.level ? ` • Level: ${CFG.levels[urlParams.level].label}` : "");
      } else {
        seedNote.style.display = "none";
      }
    }

    showScreen("start");
  }

  // --- Render Screen 2: Round ---
  function renderRoundScreen() {
    const s = activeState;
    const t = s.round;
    roundEnteredAt = Date.now();

    const heading = qs("round-heading");
    if (heading) heading.textContent = `Quarter ${t} of ${s.totalRounds} — Briefing & News`;

    const briefNote = qs("round-briefing-note");
    if (briefNote) {
      if (t === 1) {
        briefNote.style.display = "block";
        briefNote.textContent = "The previous management made some decisions you may want to review.";
      } else {
        briefNote.style.display = "none";
      }
    }

    const newsUl = qs("round-news-list");
    if (newsUl) {
      const newsLines = GM.getRoundNews(s, t);
      newsUl.innerHTML = newsLines.map((l) => `<li>${escapeHtml(l)}</li>`).join("");
    }

    const lastTitle = qs("round-last-results-title");
    if (lastTitle) {
      lastTitle.textContent = t === 1
        ? "Last Quarter's Results (Quarter 0 — History Quarter)"
        : `Last Quarter's Results (Quarter ${t - 1})`;
    }

    const lastMount = qs("round-last-results-mount");
    if (lastMount) lastMount.innerHTML = renderFirmResultsHtml(s, t - 1);

    renderFreeOverview(s, t - 1, "round-overview-mount", "chart-round-share");
    renderReportsSelector(s);

    const formTitle = qs("decision-form-title");
    if (formTitle) formTitle.textContent = `Your Decisions for Quarter ${t}`;

    renderDecisionForm(s);

    const errEl = qs("validation-errors");
    const warnEl = qs("validation-warnings");
    const confirmBtn = qs("btn-confirm-warnings");
    if (errEl) errEl.style.display = "none";
    if (warnEl) warnEl.style.display = "none";
    if (confirmBtn) confirmBtn.style.display = "none";

    showScreen("round");
  }

  // --- Submit Current Round ---
  function submitCurrentRound(ignoreWarnings) {
    const s = activeState;
    const dec = readDecisionForm(s);
    const check = validateDecisions(s, dec);

    const errEl = qs("validation-errors");
    const warnEl = qs("validation-warnings");
    const confirmBtn = qs("btn-confirm-warnings");

    if (check.errors.length > 0) {
      if (errEl) {
        errEl.style.display = "block";
        errEl.innerHTML = `<strong>Please fix these errors before submitting:</strong><ul>${check.errors.map((e) => `<li>${escapeHtml(e)}</li>`).join("")}</ul>`;
      }
      if (warnEl) warnEl.style.display = "none";
      if (confirmBtn) confirmBtn.style.display = "none";
      return { submitted: false, errors: check.errors, warnings: check.warnings };
    }

    if (errEl) errEl.style.display = "none";

    if (check.warnings.length > 0 && !ignoreWarnings) {
      if (warnEl) {
        warnEl.style.display = "block";
        warnEl.innerHTML = `<strong>Heads up — review these warnings before confirming:</strong><ul>${check.warnings.map((w) => `<li>${escapeHtml(w.text)}</li>`).join("")}</ul>`;
      }
      if (confirmBtn) confirmBtn.style.display = "inline-flex";
      return { submitted: false, errors: [], warnings: check.warnings };
    }

    if (warnEl) warnEl.style.display = "none";
    if (confirmBtn) confirmBtn.style.display = "none";

    // Record time spent on this round
    const elapsedSec = roundEnteredAt ? Math.max(1, Math.round((Date.now() - roundEnteredAt) / 1000)) : 1;
    if (!s.roundTimesSec) s.roundTimesSec = [];
    s.roundTimesSec[s.round - 1] = elapsedSec;

    // Record reports bought for this round
    if (!s.reportsBoughtByRound) s.reportsBoughtByRound = {};
    s.reportsBoughtByRound[s.round] = structuredClone(dec.reportsBought);

    // Run engine + rivals
    const playedRound = s.round;
    const nextState = GM.playRound(s, dec);
    nextState.pendingReports = { market: false, survey: false, competitor: false };
    if (s._skipAutoLog) nextState._skipAutoLog = true;
    activeState = nextState;
    GM.saveState(activeState);

    // Automatically POST full game log as soon as the final round finishes (do not wait for feedback)
    if (playedRound >= activeState.totalRounds &&
        !activeState._skipAutoLog &&
        !activeState.initialLogSent &&
        window.GameLogger &&
        typeof window.GameLogger.autoSendGameLog === "function") {
      window.GameLogger.autoSendGameLog(activeState);
    }

    renderResultsScreen(playedRound);
    return { submitted: true, errors: [], warnings: check.warnings };
  }

  // --- Render Screen 3: Results ---
  function renderResultsScreen(playedRound) {
    const s = activeState;
    const isFinal = playedRound >= s.totalRounds;

    const heading = qs("results-heading");
    if (heading) heading.textContent = `Quarter ${playedRound} Results`;

    const btnLabel = isFinal ? "View Final Leaderboard & Debrief →" : `Continue to Quarter ${playedRound + 1} →`;
    const btnTop = qs("btn-next-round-top");
    const btnBot = qs("btn-next-round-bottom");
    if (btnTop) btnTop.textContent = btnLabel;
    if (btnBot) btnBot.textContent = btnLabel;

    const autoMount = qs("results-autolog-status");
    if (autoMount) {
      if (isFinal && window.GameLogger && s.autoLogResult) {
        window.GameLogger.renderAutoLogStatusInto(autoMount, s.autoLogResult, { compact: true });
        window.GameLogger.onAutoSendUpdate(s.gameId, (res) => {
          if (currentScreen === "results" && activeState && activeState.gameId === s.gameId) {
            window.GameLogger.renderAutoLogStatusInto(autoMount, res, { compact: true });
          }
        });
      } else {
        autoMount.innerHTML = "";
      }
    }

    const pnlMount = qs("results-pnl-mount");
    if (pnlMount) pnlMount.innerHTML = renderFirmResultsHtml(s, playedRound);

    renderFreeOverview(s, playedRound, "results-overview-mount", "chart-results-share");

    const repCard = qs("results-reports-card");
    const repMount = qs("results-reports-mount");
    const boughtObj = (s.reportsBoughtByRound && s.reportsBoughtByRound[playedRound]) || {};
    const boughtKeys = Object.keys(boughtObj).filter((k) => boughtObj[k]);
    if (repCard && repMount) {
      if (boughtKeys.length > 0) {
        repCard.style.display = "block";
        if (window.Reports && typeof window.Reports.renderBoughtReports === "function") {
          window.Reports.renderBoughtReports(s, playedRound - 1, boughtKeys, repMount);
        } else {
          repMount.innerHTML = `<p class="muted">Bought this quarter: <strong>${boughtKeys.join(", ")}</strong> (detailed report panels activate in Stage 4).</p>`;
        }
      } else {
        repCard.style.display = "none";
      }
    }

    showScreen("results");
  }

  function proceedFromResults() {
    if (!activeState) return;
    if (activeState.round > activeState.totalRounds) {
      renderEndScreen();
    } else {
      renderRoundScreen();
    }
  }

  // --- Render Screen 4: End ---
  function renderEndScreen() {
    const s = activeState;
    const ranked = [...s.firms].sort((a, b) => b.cumProfit - a.cumProfit);
    const playerRank = ranked.findIndex((f) => f.isPlayer) + 1;

    const summaryEl = qs("end-summary-line");
    if (summaryEl) {
      summaryEl.textContent = `${s.playerName} finished #${playerRank} of 4 on ${CFG.levels[s.level].label} (${s.totalRounds} quarters) with ${fmtMoney(s.firms[0].cumProfit)} cumulative net profit.`;
    }

    const seedBanner = qs("end-seed-banner");
    if (seedBanner) {
      const shareQuery = `?seed=${s.seed}&level=${s.level}&rounds=${s.totalRounds}`;
      seedBanner.innerHTML = `<strong>Game Seed:</strong> <code>${s.seed}</code> — Share this link so friends play the exact same market: <code>${escapeHtml(shareQuery)}</code>`;
    }

    const lbMount = qs("end-leaderboard-mount");
    if (lbMount) {
      const rows = ranked.map((f, idx) => {
        const rank = idx + 1;
        const lastRec = s.history[s.totalRounds].firms[f.id];
        return `
          <tr class="${f.isPlayer ? "row-player" : ""}">
            <td><strong>#${rank}</strong> ${rank === 1 ? '<span class="badge badge-rank1">Winner</span>' : ""}</td>
            <td>${escapeHtml(f.name)}${f.isPlayer ? ' <span class="badge badge-player">You</span>' : ""}</td>
            <td class="num"><strong>${fmtMoney(f.cumProfit)}</strong></td>
            <td class="num">${fmtMoney(lastRec.pnl.netProfit)}</td>
            <td class="num">${fmtMoney(lastRec.operations.cash)}</td>
          </tr>
        `;
      }).join("");

      lbMount.innerHTML = `
        <div class="table-wrap">
          <table data-section="leaderboard">
            <thead>
              <tr>
                <th>Rank</th>
                <th>Company</th>
                <th class="num">Cumulative Net Profit</th>
                <th class="num">Final Quarter Profit</th>
                <th class="num">Ending Cash</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    }

    // Bar chart of cumulative profit
    renderChart("chart-end-cum", {
      type: "bar",
      data: {
        labels: ranked.map((f) => f.name),
        datasets: [{
          label: "Cumulative Net Profit (₹ Cr)",
          data: ranked.map((f) => Number((f.cumProfit / 1e7).toFixed(2))),
          backgroundColor: ranked.map((f) => f.isPlayer ? "#1d4ed8" : "#94a3b8"),
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { title: { display: true, text: "₹ Crore" } } }
      }
    });

    // Line chart of net profit by round
    const roundLabels = [];
    for (let r = 1; r <= s.totalRounds; r++) roundLabels.push(`Q${r}`);
    const palette = ["#1d4ed8", "#0f766e", "#d97706", "#7c3aed"];
    renderChart("chart-end-round", {
      type: "line",
      data: {
        labels: roundLabels,
        datasets: s.firms.map((f, idx) => ({
          label: f.name,
          data: roundLabels.map((_, i) => Number((s.history[i + 1].firms[idx].pnl.netProfit / 1e7).toFixed(2))),
          borderColor: palette[idx],
          backgroundColor: palette[idx],
          tension: 0.25,
          borderWidth: idx === 0 ? 3 : 2
        }))
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: { y: { title: { display: true, text: "Net Profit (₹ Cr)" } } }
      }
    });

    // Hook for Stage 4 (Coach Debrief + What-If)
    const debriefMount = qs("end-debrief-mount");
    const whatifMount = qs("end-whatif-mount");
    if (window.Coach && typeof window.Coach.renderDebrief === "function") {
      window.Coach.renderDebrief(s, debriefMount);
      if (typeof window.Coach.renderWhatIf === "function") {
        window.Coach.renderWhatIf(s, whatifMount);
      }
    }

    // Hook for Stage 5 (Feedback & Google Sheet Logger)
    const fbMount = qs("end-feedback-mount");
    if (window.GameLogger && typeof window.GameLogger.renderFeedbackForm === "function") {
      window.GameLogger.renderFeedbackForm(s, fbMount);
    }

    showScreen("end");
  }

  // --- Start Game Helper ---
  function startNewGame(params) {
    activeState = GM.createGame(params);
    activeState.pendingReports = { market: false, survey: false, competitor: false };
    activeState.reportsBoughtByRound = {};
    GM.saveState(activeState);
    renderRoundScreen();
    return activeState;
  }

  // --- Glossary & Suggest-a-change Modals ---
  function populateGlossary() {
    const dl = qs("glossary-list");
    if (!dl) return;
    dl.innerHTML = GLOSSARY_TERMS.map(([term, def]) => `<dt>${escapeHtml(term)}</dt><dd>${escapeHtml(def)}</dd>`).join("");
  }

  function openModal(id) {
    const el = qs(id);
    if (el) el.classList.add("open");
  }

  function closeModal(id) {
    const el = qs(id);
    if (el) el.classList.remove("open");
  }

  function saveSuggestionNote() {
    const ta = qs("input-suggestion-text");
    const status = qs("suggest-status");
    if (!ta) return;
    const text = ta.value.trim();
    if (!text) {
      if (status) status.textContent = "Please write a note first.";
      return;
    }
    const entry = {
      round: activeState ? activeState.round : 0,
      screen: currentScreen,
      text,
      timestamp: new Date().toISOString()
    };
    if (activeState) {
      if (!activeState.suggestions) activeState.suggestions = [];
      activeState.suggestions.push(entry);
      GM.saveState(activeState);
    }
    ta.value = "";
    if (status) status.textContent = "Note saved! Thank you.";
    setTimeout(() => {
      if (status) status.textContent = "";
      closeModal("modal-suggest");
    }, 900);
  }

  // --- Parse URL Parameters (?seed=123&level=medium&rounds=4) ---
  function parseUrlParams() {
    urlParams = { seed: null, level: null, rounds: null };
    if (typeof window === "undefined" || !window.location || !window.location.search) return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.has("seed") && sp.get("seed").trim() !== "" && !Number.isNaN(Number(sp.get("seed")))) {
      urlParams.seed = Number(sp.get("seed")) >>> 0;
    }
    if (sp.has("level") && CFG.levels[sp.get("level")]) {
      urlParams.level = sp.get("level");
    }
    if (sp.has("rounds") && CFG.allowedRounds.includes(Number(sp.get("rounds")))) {
      urlParams.rounds = Number(sp.get("rounds"));
    }
  }

  // --- Wire Event Listeners & Boot ---
  function init(customRoot) {
    rootDoc = customRoot || document;
    populateGlossary();
    parseUrlParams();
    const bindTarget = rootDoc === document ? document.documentElement : rootDoc;
    if (bindTarget && bindTarget.getAttribute("data-ui-bound") === "1") {
      if (rootDoc === document) renderStartScreen();
      return;
    }
    if (bindTarget) bindTarget.setAttribute("data-ui-bound", "1");

    const levelSel = qs("select-level");
    const roundsSel = qs("select-rounds");
    if (levelSel && roundsSel) {
      if (urlParams.level) {
        levelSel.value = urlParams.level;
        roundsSel.value = String(urlParams.rounds || CFG.levels[urlParams.level].defaultRounds);
      }
      levelSel.addEventListener("change", () => {
        const defR = CFG.levels[levelSel.value].defaultRounds;
        roundsSel.value = String(defR);
      });
    }

    const startForm = qs("start-form");
    if (startForm) {
      startForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const nameEl = qs("input-player-name");
        const name = nameEl ? nameEl.value.trim() : "Player";
        const level = levelSel ? levelSel.value : "medium";
        const rounds = roundsSel ? Number(roundsSel.value) : CFG.levels[level].defaultRounds;
        startNewGame({ playerName: name || "Player", level, rounds, seed: urlParams.seed });
      });
    }

    const decForm = qs("decision-form");
    if (decForm) {
      decForm.addEventListener("submit", (e) => {
        e.preventDefault();
        submitCurrentRound(false);
      });
    }

    const confirmBtn = qs("btn-confirm-warnings");
    if (confirmBtn) {
      confirmBtn.addEventListener("click", () => submitCurrentRound(true));
    }

    const nextTop = qs("btn-next-round-top");
    const nextBot = qs("btn-next-round-bottom");
    if (nextTop) nextTop.addEventListener("click", proceedFromResults);
    if (nextBot) nextBot.addEventListener("click", proceedFromResults);

    const playAgain = qs("btn-play-again");
    if (playAgain) {
      playAgain.addEventListener("click", () => {
        GM.clearState();
        activeState = null;
        renderStartScreen();
      });
    }

    const btnGloss = qs("btn-glossary");
    if (btnGloss) btnGloss.addEventListener("click", () => openModal("modal-glossary"));

    const btnSug = qs("btn-suggest");
    if (btnSug) btnSug.addEventListener("click", () => openModal("modal-suggest"));

    const btnSaveSug = qs("btn-save-suggestion");
    if (btnSaveSug) btnSaveSug.addEventListener("click", saveSuggestionNote);

    rootDoc.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close-modal")));
    });

    if (rootDoc === document) {
      renderStartScreen();
    }
  }

  // --- Demo Game Function (used by Stage 3 check U1) ---
  // Plays a full game on the specified level using the exact same screen/form/submit functions.
  function runDemoGame(level, seed, customRoot) {
    const prevRoot = rootDoc;
    const prevState = activeState;
    const prevScreen = currentScreen;

    try {
      if (customRoot) rootDoc = customRoot;
      const totalRounds = CFG.levels[level].defaultRounds;
      startNewGame({ playerName: "DemoPlayer", level, rounds: totalRounds, seed });
      activeState._skipAutoLog = true;

      for (let r = 1; r <= totalRounds; r++) {
        // Match production to last demand minus stock in the actual DOM form inputs
        const fm = activeState.firms[0];
        const prodVEl = qs("dec-prodV");
        const prodPEl = qs("dec-prodP");
        if (prodVEl) prodVEl.value = (Math.max(0, fm.lastDemandV - fm.stockUnitsV) / 100000).toFixed(2);
        if (prodPEl) prodPEl.value = (Math.max(0, fm.lastDemandP - fm.stockUnitsP) / 100000).toFixed(2);

        const res = submitCurrentRound(true);
        if (!res.submitted) {
          throw new Error(`Demo submission failed in Q${r}: ${res.errors.join("; ")}`);
        }
        proceedFromResults();
      }

      const endActive = qs("screen-end") && qs("screen-end").classList.contains("active");
      const lbRows = rootDoc.querySelectorAll('[data-section="leaderboard"] tbody tr').length;
      const finalState = structuredClone(activeState);

      return {
        ok: endActive && lbRows === 4 && finalState.history.length === totalRounds + 1,
        roundsPlayed: finalState.history.length - 1,
        expectedRounds: totalRounds,
        leaderboardRows: lbRows,
        endScreenShown: endActive,
        finalState
      };
    } finally {
      rootDoc = prevRoot;
      activeState = prevState;
      currentScreen = prevScreen;
    }
  }

  function getActiveState() { return activeState; }
  function setActiveState(st) { activeState = st; }

  // Auto-init when loaded on index.html (skipped on tests.html where #app-root is absent)
  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", () => {
      if (document.getElementById("app-root")) {
        init(document);
      }
    });
  }

  return {
    init,
    startNewGame,
    renderStartScreen,
    renderRoundScreen,
    renderResultsScreen,
    renderEndScreen,
    renderDecisionForm,
    readDecisionForm,
    validateDecisions,
    submitCurrentRound,
    proceedFromResults,
    runDemoGame,
    getPreFilledDecisions,
    getActiveState,
    setActiveState,
    fmtMoney,
    fmtUnitsL,
    fmtPrice,
    fmtPct,
    GLOSSARY_TERMS
  };
})();
