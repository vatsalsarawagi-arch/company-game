// coach.js — End-of-game coach debrief (fixed templates, no AI) and What-If replay
// Never reveals hidden settings: acceptable/maximum prices, media reach, formulas, parameters, or rival strategies.
// Relies on window.GAME_CONFIG and window.SimEngine

window.Coach = (function () {
  "use strict";

  const CFG = window.GAME_CONFIG;
  const ENG = window.SimEngine;

  const DECISION_GROUPS = [
    { key: "prices", label: "Prices", p4: "Price", levels: ["easy", "medium", "hard"] },
    { key: "discounts", label: "Discounts", p4: "Promotion", levels: ["easy", "medium", "hard"] },
    { key: "adBudget", label: "Ad budget", p4: "Promotion", levels: ["easy", "medium", "hard"] },
    { key: "mediaSplit", label: "Media split", p4: "Promotion", levels: ["medium", "hard"] },
    { key: "salesForce", label: "Sales force", p4: "Place", levels: ["easy", "medium", "hard"] },
    { key: "tradeMargins", label: "Trade margins", p4: "Place", levels: ["easy", "medium", "hard"] },
    { key: "creditDays", label: "Credit days", p4: "Place", levels: ["hard"] },
    { key: "quality", label: "Quality", p4: "Product", levels: ["medium", "hard"] },
    { key: "production", label: "Production", p4: "Supply", levels: ["easy", "medium", "hard"] }
  ];

  const CHECKLIST_LINES = {
    stock_out: "Compare last round's demand with what you could supply before setting production.",
    demand_created: "Your own marketing raised demand; adjust production whenever you change marketing.",
    excess_stock: "Check unsold stock and its holding cost before producing more.",
    price_jump: "Keep price rises gradual; check how many buyers you lost after the last rise.",
    ad_level: "Check your ad budget as a share of revenue and what last round's change did to awareness.",
    bad_debts: "Weigh the extra push from longer credit against bad debts and cash tied up.",
    emergency_loan: "Project cash for the quarter before committing spend.",
    discount_short: "Don't discount a product you can't supply.",
    no_research: "Decide which question you need answered, then buy the one report that answers it.",
    mistake_unfixed: "Review every inherited decision in round 1; don't assume last quarter's settings were right."
  };

  const ALLOWED_WHATIF_INPUTS = ["price", "adBudget", "production"];

  function fmtSignedMoney(rupees) {
    const val = Number(rupees) || 0;
    const sign = val >= 0 ? "+" : "−";
    const abs = Math.abs(val);
    if (abs >= 10000000) return `${sign}₹${(abs / 10000000).toFixed(2)} Cr`;
    return `${sign}₹${(abs / 100000).toFixed(1)} lakh`;
  }

  function fmtMoney(rupees) {
    const val = Number(rupees) || 0;
    const sign = val < 0 ? "−" : "";
    const abs = Math.abs(val);
    if (abs >= 10000000) return `${sign}₹${(abs / 10000000).toFixed(2)} Cr`;
    return `${sign}₹${(abs / 100000).toFixed(2)} L`;
  }

  function fmtUnitsL(u) { return `${((Number(u) || 0) / 100000).toFixed(2)} L`; }
  function fmtPct(r) { return `${((Number(r) || 0) * 100).toFixed(1)}%`; }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // --- Deterministic Replay From Any Round (keeping rivals' recorded decisions fixed) ---
  function replayFromRound(state, startRound, modifyPlayerDecisionFn) {
    const snap = state.roundSnapshots && state.roundSnapshots[startRound];
    if (!snap) throw new Error(`Missing snapshot for round ${startRound}`);

    let simState = structuredClone(snap.state);
    for (let k = startRound; k <= state.totalRounds; k++) {
      const rData = state.roundReplayData && state.roundReplayData[k];
      let allDecs, stepRngState;
      if (rData) {
        allDecs = structuredClone(rData.rawDecisions);
        stepRngState = rData.stepRngState;
      } else {
        allDecs = state.history[k].firms.map((f) => structuredClone(f.decisions));
        stepRngState = simState.rngState;
      }

      if (k === startRound && typeof modifyPlayerDecisionFn === "function") {
        modifyPlayerDecisionFn(allDecs[0], simState, state.history[k]);
      }

      const opts = state.history[k] && state.history[k].roundNoise
        ? { fixedNoiseBySeg: state.history[k].roundNoise }
        : undefined;

      const res = ENG.stepRound(simState, allDecs, stepRngState, opts);
      simState = res.state;
      simState.rngState = res.rngState;
    }
    return simState;
  }

  // --- Check if Player Changed a Decision Group vs Previous Round ---
  function didGroupChange(cur, prev, groupKey) {
    const diff = (a, b, tol) => Math.abs((Number(a) || 0) - (Number(b) || 0)) > (tol || 1e-6);
    switch (groupKey) {
      case "prices":
        return diff(cur.priceV, prev.priceV, 1e-4) || diff(cur.priceP, prev.priceP, 1e-4);
      case "discounts":
        return diff(cur.discountV, prev.discountV, 1e-5) || diff(cur.discountP, prev.discountP, 1e-5);
      case "adBudget":
        return diff(cur.adBudgetV, prev.adBudgetV, 1) || diff(cur.adBudgetP, prev.adBudgetP, 1);
      case "mediaSplit":
        return diff(cur.mediaSplitV.tv, prev.mediaSplitV.tv, 1e-4) ||
          diff(cur.mediaSplitV.print, prev.mediaSplitV.print, 1e-4) ||
          diff(cur.mediaSplitP.tv, prev.mediaSplitP.tv, 1e-4) ||
          diff(cur.mediaSplitP.print, prev.mediaSplitP.print, 1e-4);
      case "salesForce":
        return diff(cur.salespeopleTotal, prev.salespeopleTotal, 0.5) || diff(cur.ruralShare, prev.ruralShare, 1e-4);
      case "tradeMargins":
        return diff(cur.gtMargin, prev.gtMargin, 1e-4) || diff(cur.mtMargin, prev.mtMargin, 1e-4);
      case "creditDays":
        return diff(cur.creditDays, prev.creditDays, 0.5);
      case "quality":
        return diff(cur.qualityV, prev.qualityV, 0.5) || diff(cur.qualityP, prev.qualityP, 0.5);
      case "production":
        return true; // Always evaluated vs exact demand minus opening stock
      default:
        return false;
    }
  }

  function applyRevertGroup(targetDec, prevDec, groupKey, actualRoundRec) {
    switch (groupKey) {
      case "prices":
        targetDec.priceV = prevDec.priceV;
        targetDec.priceP = prevDec.priceP;
        break;
      case "discounts":
        targetDec.discountV = prevDec.discountV;
        targetDec.discountP = prevDec.discountP;
        break;
      case "adBudget":
        targetDec.adBudgetV = prevDec.adBudgetV;
        targetDec.adBudgetP = prevDec.adBudgetP;
        break;
      case "mediaSplit":
        targetDec.mediaSplitV = structuredClone(prevDec.mediaSplitV);
        targetDec.mediaSplitP = structuredClone(prevDec.mediaSplitP);
        break;
      case "salesForce":
        targetDec.salespeopleTotal = prevDec.salespeopleTotal;
        targetDec.ruralShare = prevDec.ruralShare;
        break;
      case "tradeMargins":
        targetDec.gtMargin = prevDec.gtMargin;
        targetDec.mtMargin = prevDec.mtMargin;
        break;
      case "creditDays":
        targetDec.creditDays = prevDec.creditDays;
        break;
      case "quality":
        targetDec.qualityV = prevDec.qualityV;
        targetDec.qualityP = prevDec.qualityP;
        break;
      case "production": {
        const pf = actualRoundRec.firms[0];
        targetDec.prodV = Math.max(0, pf.products.V.demand - pf.products.V.openingStock);
        targetDec.prodP = Math.max(0, pf.products.P.demand - pf.products.P.openingStock);
        break;
      }
    }
  }

  // --- C1 Helper: Replay with Decision Group Unchanged (must return exact 0 profit diff) ---
  function replayNoChangeDiff(state, roundNum, groupKey) {
    const replayed = replayFromRound(state, roundNum, () => {
      // Intentionally leave groupKey untouched
    });
    return state.firms[0].cumProfit - replayed.firms[0].cumProfit;
  }

  // --- Evaluate Inherited Mistakes Fixed (Half-way Rule) ---
  function evaluateMistakes(state) {
    const finalDec = state.history[state.totalRounds].firms[0].decisions;
    const list = state.inheritedMistakes || [];

    return list.map((m) => {
      let progress = 0;
      let description = "";

      if (m.key === "priceV") {
        const denom = m.normalValue - m.mistakenValue;
        progress = Math.abs(denom) > 1e-6 ? (finalDec.priceV - m.mistakenValue) / denom : 1;
        description = `Inherited ${m.direction === "high" ? "high" : "low"} Value (V) price`;
      } else if (m.key === "priceP") {
        const denom = m.normalValue - m.mistakenValue;
        progress = Math.abs(denom) > 1e-6 ? (finalDec.priceP - m.mistakenValue) / denom : 1;
        description = `Inherited ${m.direction === "high" ? "high" : "low"} Premium (P) price`;
      } else if (m.key === "adBudgets") {
        const mTot = m.mistakenValue.V + m.mistakenValue.P;
        const nTot = m.normalValue.V + m.normalValue.P;
        const fTot = finalDec.adBudgetV + finalDec.adBudgetP;
        const denom = nTot - mTot;
        progress = Math.abs(denom) > 1e-6 ? (fTot - mTot) / denom : 1;
        description = `Inherited ${m.direction === "high" ? "oversized" : "undersized"} ad budgets`;
      } else if (m.key === "salespeople") {
        const denom = m.normalValue - m.mistakenValue;
        progress = Math.abs(denom) > 1e-6 ? (finalDec.salespeopleTotal - m.mistakenValue) / denom : 1;
        description = `Inherited ${m.direction === "high" ? "oversized" : "undersized"} sales force`;
      } else if (m.key === "mediaSplit") {
        const wm = m.worstMedium;
        const mShare = m.badSplit[wm];
        const nShare = m.normalValue[wm];
        const fShare = (finalDec.mediaSplitV[wm] + finalDec.mediaSplitP[wm]) / 2;
        const denom = nShare - mShare;
        progress = Math.abs(denom) > 1e-6 ? (fShare - mShare) / denom : 1;
        description = "Inherited mismatched media split";
      }

      return {
        key: m.key,
        label: m.label,
        direction: m.direction,
        description,
        fixed: progress >= 0.5 - 1e-9,
        progress
      };
    });
  }

  // --- Build Complete 8-Section Debrief Data ---
  function buildDebrief(state) {
    const level = state.level;
    const totalRounds = state.totalRounds;
    const actualCumProfit = state.firms[0].cumProfit;

    // 1. Result
    const ranked = [...state.firms].sort((a, b) => b.cumProfit - a.cumProfit);
    const playerRank = ranked.findIndex((f) => f.isPlayer) + 1;
    const winner = ranked[0];
    const playerWon = playerRank === 1;

    // 2. Rupee impacts per round & decision group -> 4P Scorecard
    const activeGroups = DECISION_GROUPS.filter((g) => g.levels.includes(level));
    const impacts = [];
    const scorecard = { Product: 0, Price: 0, Place: 0, Promotion: 0, Supply: 0 };

    for (let r = 1; r <= totalRounds; r++) {
      const curDec = state.history[r].firms[0].decisions;
      const prevDec = state.history[r - 1].firms[0].decisions;

      for (const grp of activeGroups) {
        if (!didGroupChange(curDec, prevDec, grp.key)) continue;

        const replayed = replayFromRound(state, r, (playerDec, _simSt, actualHR) => {
          applyRevertGroup(playerDec, prevDec, grp.key, actualHR);
        });
        const impact = actualCumProfit - replayed.firms[0].cumProfit;
        scorecard[grp.p4] += impact;

        const text = grp.key === "production"
          ? `Production in quarter ${r}: ${fmtSignedMoney(impact)} compared with producing exactly quarter ${r}'s demand minus opening stock.`
          : `${grp.label} in quarter ${r}: ${fmtSignedMoney(impact)} compared with keeping quarter ${r - 1}'s ${grp.label.toLowerCase()}.`;

        impacts.push({
          round: r,
          groupKey: grp.key,
          groupLabel: grp.label,
          p4: grp.p4,
          impact,
          baseline: grp.key === "production" ? "exact_demand_minus_opening_stock" : "previous_round",
          text
        });
      }
    }

    // 3. What you did right: top 3 positive impacts + fixed inherited mistakes
    const mistakeResults = evaluateMistakes(state);
    const fixedMistakes = mistakeResults.filter((m) => m.fixed);
    const unfixedMistakes = mistakeResults.filter((m) => !m.fixed);

    const topHelped = impacts
      .filter((i) => i.impact > 1000)
      .sort((a, b) => b.impact - a.impact)
      .slice(0, 3);

    // 4. What cost you most: top 3 largest negative impacts
    const topCost = impacts
      .filter((i) => i.impact < -1000)
      .sort((a, b) => a.impact - b.impact)
      .slice(0, 3);

    // 5. How the winner differed (ONLY if player did not win; public data only)
    let winnerComparison = null;
    if (!playerWon) {
      const avgFirmMetrics = (firmIdx) => {
        let sumPaidV = 0, sumPaidP = 0, sumShare = 0, sumAdPct = 0, sumRev = 0, sumShort = 0;
        for (let r = 1; r <= totalRounds; r++) {
          const hr = state.history[r];
          const fr = hr.firms[firmIdx];
          sumPaidV += fr.prices.paidV;
          sumPaidP += fr.prices.paidP;
          sumShare += (fr.products.V.demand + fr.products.P.demand) / (hr.marketSizeUnits || 1);
          const rev = fr.pnl.grossRevenueList || 1;
          sumAdPct += (fr.decisions.adBudgetV + fr.decisions.adBudgetP) / rev;
          sumRev += fr.pnl.grossRevenueList;
          sumShort += fr.products.V.short + fr.products.P.short;
        }
        return {
          paidV: sumPaidV / totalRounds,
          paidP: sumPaidP / totalRounds,
          share: sumShare / totalRounds,
          adPctRev: sumAdPct / totalRounds,
          revenue: sumRev / totalRounds,
          unitsShort: sumShort / totalRounds
        };
      };

      const pAvg = avgFirmMetrics(0);
      const wAvg = avgFirmMetrics(winner.id);

      // Identify the biggest relative gap across public metrics
      const gaps = [
        {
          label: "Value (V) price paid",
          rel: Math.abs(pAvg.paidV - wAvg.paidV) / Math.max(1, wAvg.paidV),
          line: `${winner.name} averaged ₹${wAvg.paidV.toFixed(2)} on Value (V) vs your ₹${pAvg.paidV.toFixed(2)}.`
        },
        {
          label: "Premium (P) price paid",
          rel: Math.abs(pAvg.paidP - wAvg.paidP) / Math.max(1, wAvg.paidP),
          line: `${winner.name} averaged ₹${wAvg.paidP.toFixed(2)} on Premium (P) vs your ₹${pAvg.paidP.toFixed(2)}.`
        },
        {
          label: "market share",
          rel: Math.abs(pAvg.share - wAvg.share) / Math.max(0.01, wAvg.share),
          line: `${winner.name} held ${fmtPct(wAvg.share)} average share vs your ${fmtPct(pAvg.share)}.`
        },
        {
          label: "ad spend as % of revenue",
          rel: Math.abs(pAvg.adPctRev - wAvg.adPctRev) / Math.max(0.01, wAvg.adPctRev),
          line: `${winner.name} spent ${fmtPct(wAvg.adPctRev)} of revenue on ads vs your ${fmtPct(pAvg.adPctRev)}.`
        },
        {
          label: "quarterly revenue",
          rel: Math.abs(pAvg.revenue - wAvg.revenue) / Math.max(1, wAvg.revenue),
          line: `${winner.name} averaged ${fmtMoney(wAvg.revenue)} quarterly gross revenue vs your ${fmtMoney(pAvg.revenue)}.`
        },
        {
          label: "unmet demand (units short)",
          rel: Math.abs(pAvg.unitsShort - wAvg.unitsShort) / Math.max(100000, pAvg.unitsShort + wAvg.unitsShort),
          line: `${winner.name} averaged ${fmtUnitsL(wAvg.unitsShort)} units short per quarter vs your ${fmtUnitsL(pAvg.unitsShort)}.`
        }
      ];
      gaps.sort((a, b) => b.rel - a.rel);

      winnerComparison = {
        winnerName: winner.name,
        playerAvg: pAvg,
        winnerAvg: wAvg,
        biggestGapLine: `Biggest gap — ${gaps[0].label}: ${gaps[0].line}`
      };
    }

    // 6. Things to notice (the 10 spec checks)
    const notices = [];
    const firedCheckKeys = new Set();
    let anyReportBought = false;

    for (let r = 1; r <= totalRounds; r++) {
      const hr = state.history[r];
      const prevHr = state.history[r - 1];
      const fr = hr.firms[0];
      const prevFr = prevHr.firms[0];
      const d = fr.decisions;
      const pd = prevFr.decisions;

      if (d.reportsBought && (d.reportsBought.market || d.reportsBought.survey || d.reportsBought.competitor)) {
        anyReportBought = true;
      }

      const shortV = fr.products.V.demand > 1.03 * fr.products.V.sold;
      const shortP = fr.products.P.demand > 1.03 * fr.products.P.sold;

      // Check 1: Stock-out
      if (shortV || shortP) {
        firedCheckKeys.add("stock_out");
        const which = [shortV ? "Value (V)" : null, shortP ? "Premium (P)" : null].filter(Boolean).join(" & ");
        notices.push({ round: r, key: "stock_out", text: `Quarter ${r}: Stock-out on ${which} — demand exceeded available supply by over 3%.` });
      }

      // Check 2: Demand you created (demand rose > 10% where player changed price/discount/ads/media AND ran short)
      const changedMkt = didGroupChange(d, pd, "prices") || didGroupChange(d, pd, "discounts") ||
        didGroupChange(d, pd, "adBudget") || (level !== "easy" && didGroupChange(d, pd, "mediaSplit"));
      const prevDemTot = prevFr.products.V.demand + prevFr.products.P.demand;
      const curDemTot = fr.products.V.demand + fr.products.P.demand;
      const demRose10V = prevFr.products.V.demand > 0 && fr.products.V.demand > 1.10 * prevFr.products.V.demand;
      const demRose10P = prevFr.products.P.demand > 0 && fr.products.P.demand > 1.10 * prevFr.products.P.demand;
      const demRose10Tot = prevDemTot > 0 && curDemTot > 1.10 * prevDemTot;
      if (changedMkt && ((demRose10V && shortV) || (demRose10P && shortP) || (demRose10Tot && (shortV || shortP)))) {
        firedCheckKeys.add("demand_created");
        notices.push({ round: r, key: "demand_created", text: `Quarter ${r}: Demand rose over 10% after your marketing changes, and you ran short of stock.` });
      }

      // Check 3: Excess stock (> 20% of units sold)
      const excessV = fr.products.V.stockLeft > 0.20 * Math.max(1, fr.products.V.sold);
      const excessP = fr.products.P.stockLeft > 0.20 * Math.max(1, fr.products.P.sold);
      if (excessV || excessP) {
        firedCheckKeys.add("excess_stock");
        const which = [excessV ? "Value (V)" : null, excessP ? "Premium (P)" : null].filter(Boolean).join(" & ");
        notices.push({ round: r, key: "excess_stock", text: `Quarter ${r}: Excess closing stock on ${which} (over 20% of units sold), adding holding costs.` });
      }

      // Check 4: Price jump (> 5% strictly)
      const jumpV = prevFr.prices.paidV > 0 ? fr.prices.paidV / prevFr.prices.paidV - 1 : 0;
      const jumpP = prevFr.prices.paidP > 0 ? fr.prices.paidP / prevFr.prices.paidP - 1 : 0;
      if (jumpV > 0.05 + 1e-9 || jumpP > 0.05 + 1e-9) {
        firedCheckKeys.add("price_jump");
        const parts = [];
        if (jumpV > 0.05 + 1e-9) parts.push(`Value (V) +${(jumpV * 100).toFixed(1)}%`);
        if (jumpP > 0.05 + 1e-9) parts.push(`Premium (P) +${(jumpP * 100).toFixed(1)}%`);
        notices.push({ round: r, key: "price_jump", text: `Quarter ${r}: Price paid jumped more than 5% (${parts.join(", ")}), causing buyer churn.` });
      }

      // Check 5: Ad level (< 5% or > 13% of revenue)
      const adRatio = (d.adBudgetV + d.adBudgetP) / Math.max(1, fr.pnl.grossRevenueList);
      if (adRatio < 0.05 || adRatio > 0.13) {
        firedCheckKeys.add("ad_level");
        const side = adRatio < 0.05 ? "below 5%" : "above 13%";
        notices.push({ round: r, key: "ad_level", text: `Quarter ${r}: Ad budget was ${fmtPct(adRatio)} of revenue (${side} typical range).` });
      }

      // Check 6: Bad debts > 0
      if (fr.pnl.badDebts > 0.5) {
        firedCheckKeys.add("bad_debts");
        notices.push({ round: r, key: "bad_debts", text: `Quarter ${r}: Extended distributor credit resulted in ${fmtMoney(fr.pnl.badDebts)} of bad debts.` });
      }

      // Check 7: Emergency loan used
      if (fr.operations.emergencyLoanDrawn > 0.5 || fr.operations.emergencyLoan > 0.5) {
        firedCheckKeys.add("emergency_loan");
        notices.push({ round: r, key: "emergency_loan", text: `Quarter ${r}: Cash shortfall triggered a high-interest emergency loan.` });
      }

      // Check 8: Discount while short
      const discShortV = d.discountV > 1e-5 && shortV;
      const discShortP = d.discountP > 1e-5 && shortP;
      if (discShortV || discShortP) {
        firedCheckKeys.add("discount_short");
        const which = [discShortV ? "Value (V)" : null, discShortP ? "Premium (P)" : null].filter(Boolean).join(" & ");
        notices.push({ round: r, key: "discount_short", text: `Quarter ${r}: You ran a discount on ${which} while running out of stock.` });
      }
    }

    // Check 9: No research bought all game
    if (!anyReportBought) {
      firedCheckKeys.add("no_research");
      notices.push({ round: null, key: "no_research", text: "All game: You did not buy any research report to check market conditions or rivals." });
    }

    // Check 10: Inherited mistake not fixed
    for (const um of unfixedMistakes) {
      firedCheckKeys.add("mistake_unfixed");
      notices.push({ round: null, key: "mistake_unfixed", text: `All game: ${um.description} was never corrected at least half-way back.` });
    }

    // 7. Market events (words only, NO sizes)
    const marketEvents = (state.shocks || [])
      .filter((sh) => sh.startRound <= totalRounds)
      .sort((a, b) => a.startRound - b.startRound)
      .map((sh) => ({
        round: sh.startRound,
        name: sh.name,
        text: `Quarter ${sh.startRound}: ${sh.name}.`
      }));

    // 8. Before you finalise next time (one checklist line per check that fired)
    const checklist = Array.from(firedCheckKeys).map((k) => ({
      key: k,
      text: CHECKLIST_LINES[k]
    }));

    return {
      result: {
        playerRank,
        playerWon,
        playerProfit: actualCumProfit,
        standings: ranked.map((f, i) => ({ rank: i + 1, name: f.name, isPlayer: f.isPlayer, cumProfit: f.cumProfit }))
      },
      scorecard,
      impacts,
      whatYouDidRight: {
        topHelped,
        fixedMistakes
      },
      whatCostMost: topCost,
      howWinnerDiffered: winnerComparison,
      thingsToNotice: notices,
      marketEvents,
      checklist,
      mistakesSummary: mistakeResults
    };
  }

  // --- What-If Replay (strictly limited to price, adBudget, production) ---
  function runWhatIf(state, params) {
    const round = Number(params && params.round);
    const product = params && params.product;
    const input = params && params.input;
    const newValue = Number(params && params.newValue);

    if (!ALLOWED_WHATIF_INPUTS.includes(input)) {
      return { ok: false, error: `Unsupported what-if input "${input}". Only price, adBudget, and production are allowed.` };
    }
    if (product !== "V" && product !== "P") {
      return { ok: false, error: "Product must be V or P." };
    }
    if (!Number.isInteger(round) || round < 1 || round > state.totalRounds) {
      return { ok: false, error: `Round must be between 1 and ${state.totalRounds}.` };
    }
    if (Number.isNaN(newValue) || !Number.isFinite(newValue)) {
      return { ok: false, error: "Please enter a valid number." };
    }

    const r = CFG.decisionRanges;
    if (input === "price") {
      const lim = product === "V" ? r.priceV : r.priceP;
      if (newValue < lim.min || newValue > lim.max) {
        return { ok: false, error: `Price for ${product} must be between ₹${lim.min} and ₹${lim.max}.` };
      }
    } else if (input === "adBudget") {
      const lim = product === "V" ? r.adBudgetV : r.adBudgetP;
      if (newValue < lim.min || newValue > lim.max) {
        return { ok: false, error: "Ad budget must be between ₹0 and ₹500 lakh." };
      }
    } else if (input === "production") {
      if (newValue < 0) {
        return { ok: false, error: "Production cannot be negative." };
      }
    }

    const replayed = replayFromRound(state, round, (playerDec) => {
      if (input === "price") {
        if (product === "V") playerDec.priceV = newValue;
        else playerDec.priceP = newValue;
      } else if (input === "adBudget") {
        if (product === "V") playerDec.adBudgetV = newValue;
        else playerDec.adBudgetP = newValue;
      } else if (input === "production") {
        if (product === "V") playerDec.prodV = newValue;
        else playerDec.prodP = newValue;
      }
    });

    const calcTotals = (st) => {
      let units = 0, shareSum = 0;
      for (let k = 1; k <= st.totalRounds; k++) {
        const hr = st.history[k];
        const fr = hr.firms[0];
        units += fr.products.V.sold + fr.products.P.sold;
        shareSum += (fr.products.V.demand + fr.products.P.demand) / (hr.marketSizeUnits || 1);
      }
      return {
        cumProfit: st.firms[0].cumProfit,
        avgShare: shareSum / st.totalRounds,
        totalUnits: units
      };
    };

    const act = calcTotals(state);
    const rep = calcTotals(replayed);

    return {
      ok: true,
      round,
      product,
      input,
      newValue,
      actualCumProfit: act.cumProfit,
      replayedCumProfit: rep.cumProfit,
      profitDelta: rep.cumProfit - act.cumProfit,
      actualAvgShare: act.avgShare,
      replayedAvgShare: rep.avgShare,
      shareDelta: rep.avgShare - act.avgShare,
      actualTotalUnits: act.totalUnits,
      replayedTotalUnits: rep.totalUnits,
      unitsDelta: rep.totalUnits - act.totalUnits
    };
  }

  // --- Render 8-Section Debrief into DOM ---
  function renderDebrief(state, mountEl) {
    const data = buildDebrief(state);
    if (!mountEl) return data;

    const r = data.result;
    const vsLines = r.standings
      .filter((s) => !s.isPlayer)
      .map((s) => `${escapeHtml(s.name)}: ${fmtMoney(s.cumProfit)} (gap ${fmtSignedMoney(r.playerProfit - s.cumProfit)})`)
      .join(" | ");

    // Section 1: Result
    let html = `
      <div class="decision-section" data-debrief-section="1-result">
        <div class="decision-section-title">1. Result</div>
        <p style="margin:4px 0;"><strong>Rank #${r.playerRank} of 4</strong> with cumulative net profit of <strong>${fmtMoney(r.playerProfit)}</strong>.</p>
        <p class="muted" style="margin:4px 0;">Vs rivals: ${vsLines}</p>
      </div>
    `;

    // Section 2: 4P Scorecard
    const sc = data.scorecard;
    html += `
      <div class="decision-section" data-debrief-section="2-scorecard">
        <div class="decision-section-title">2. 4P Scorecard (Total Profit Impact)</div>
        <div class="kpi-strip">
          ${["Product", "Price", "Place", "Promotion", "Supply"].map((p) => `
            <div class="kpi-box">
              <div class="kpi-label">${p}</div>
              <div class="kpi-val ${sc[p] < -1000 ? "neg" : sc[p] > 1000 ? "pos" : ""}">${fmtSignedMoney(sc[p])}</div>
            </div>
          `).join("")}
        </div>
      </div>
    `;

    // Section 3: What you did right
    const rightItems = [];
    data.whatYouDidRight.topHelped.forEach((it) => rightItems.push(`<li>${escapeHtml(it.text)}</li>`));
    data.whatYouDidRight.fixedMistakes.forEach((m) => rightItems.push(`<li>Fixed inherited issue: ${escapeHtml(m.description)}.</li>`));
    html += `
      <div class="decision-section" data-debrief-section="3-what-you-did-right">
        <div class="decision-section-title">3. What You Did Right</div>
        ${rightItems.length > 0 ? `<ul class="news-list">${rightItems.join("")}</ul>` : `<p class="muted">No positive decision gains or fixed inherited issues recorded this game.</p>`}
      </div>
    `;

    // Section 4: What cost you most
    const costItems = data.whatCostMost.map((it) => `<li>${escapeHtml(it.text)}</li>`);
    html += `
      <div class="decision-section" data-debrief-section="4-what-cost-you-most">
        <div class="decision-section-title">4. What Cost You Most</div>
        ${costItems.length > 0 ? `<ul class="news-list">${costItems.join("")}</ul>` : `<p class="muted">No major negative decision impacts detected.</p>`}
      </div>
    `;

    // Section 5: How the winner differed (ONLY if player did NOT win)
    if (data.howWinnerDiffered) {
      const cmp = data.howWinnerDiffered;
      const pA = cmp.playerAvg, wA = cmp.winnerAvg;
      html += `
        <div class="decision-section" data-debrief-section="5-how-winner-differed">
          <div class="decision-section-title">5. How the Winner Differed (${escapeHtml(cmp.winnerName)})</div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>Average Per Quarter (Public Data)</th><th class="num">You</th><th class="num">${escapeHtml(cmp.winnerName)}</th></tr>
              </thead>
              <tbody>
                <tr><td>Value (V) price paid</td><td class="num">₹${pA.paidV.toFixed(2)}</td><td class="num">₹${wA.paidV.toFixed(2)}</td></tr>
                <tr><td>Premium (P) price paid</td><td class="num">₹${pA.paidP.toFixed(2)}</td><td class="num">₹${wA.paidP.toFixed(2)}</td></tr>
                <tr><td>Unit market share</td><td class="num">${fmtPct(pA.share)}</td><td class="num">${fmtPct(wA.share)}</td></tr>
                <tr><td>Ad budget % of revenue</td><td class="num">${fmtPct(pA.adPctRev)}</td><td class="num">${fmtPct(wA.adPctRev)}</td></tr>
                <tr><td>Quarterly gross revenue</td><td class="num">${fmtMoney(pA.revenue)}</td><td class="num">${fmtMoney(wA.revenue)}</td></tr>
                <tr><td>Units short per quarter</td><td class="num">${fmtUnitsL(pA.unitsShort)}</td><td class="num">${fmtUnitsL(wA.unitsShort)}</td></tr>
              </tbody>
            </table>
          </div>
          <p style="margin:10px 0 0;"><strong>${escapeHtml(cmp.biggestGapLine)}</strong></p>
        </div>
      `;
    }

    // Section 6: Things to notice
    const sec6Num = data.howWinnerDiffered ? "6" : "5";
    const sec7Num = data.howWinnerDiffered ? "7" : "6";
    const sec8Num = data.howWinnerDiffered ? "8" : "7";

    html += `
      <div class="decision-section" data-debrief-section="6-things-to-notice">
        <div class="decision-section-title">${sec6Num}. Things to Notice</div>
        ${data.thingsToNotice.length > 0
          ? `<ul class="news-list">${data.thingsToNotice.map((n) => `<li data-notice-key="${n.key}">${escapeHtml(n.text)}</li>`).join("")}</ul>`
          : `<p class="muted">Clean execution — none of the warning checks triggered.</p>`}
      </div>
    `;

    // Section 7: Market events (words only, no sizes)
    html += `
      <div class="decision-section" data-debrief-section="7-market-events">
        <div class="decision-section-title">${sec7Num}. Market Events</div>
        ${data.marketEvents.length > 0
          ? `<ul class="news-list">${data.marketEvents.map((e) => `<li>${escapeHtml(e.text)}</li>`).join("")}</ul>`
          : `<p class="muted">No major market shocks occurred during this game.</p>`}
      </div>
    `;

    // Section 8: Before you finalise next time
    html += `
      <div class="decision-section" data-debrief-section="8-checklist">
        <div class="decision-section-title">${sec8Num}. Before You Finalise Next Time</div>
        ${data.checklist.length > 0
          ? `<ul class="news-list">${data.checklist.map((c) => `<li>${escapeHtml(c.text)}</li>`).join("")}</ul>`
          : `<p class="muted">Keep up the disciplined review before submitting each quarter.</p>`}
      </div>
    `;

    mountEl.innerHTML = html;
    return data;
  }

  // --- Render What-If Interactive Panel ---
  function renderWhatIf(state, mountEl) {
    if (!mountEl) return;

    const roundOpts = [];
    for (let r = 1; r <= state.totalRounds; r++) {
      roundOpts.push(`<option value="${r}">Quarter ${r}</option>`);
    }

    mountEl.innerHTML = `
      <p class="muted" style="margin-top:0;">Pick a quarter, a product, and one lever (price, ad budget, or production) to replay from that quarter with rivals' moves held fixed.</p>
      <div class="grid-3">
        <div class="form-row">
          <label for="whatif-round">Quarter</label>
          <select id="whatif-round">${roundOpts.join("")}</select>
        </div>
        <div class="form-row">
          <label for="whatif-product">Product</label>
          <select id="whatif-product">
            <option value="V">Value (V)</option>
            <option value="P">Premium (P)</option>
          </select>
        </div>
        <div class="form-row">
          <label for="whatif-input">Decision lever</label>
          <select id="whatif-input">
            <option value="price">List price (₹/unit)</option>
            <option value="adBudget">Ad budget (₹ lakh)</option>
            <option value="production">Production (lakh units)</option>
          </select>
        </div>
      </div>
      <div class="actions-bar" style="margin-top:6px;">
        <div style="flex:1; min-width:200px;">
          <label for="whatif-value" id="whatif-value-label">New value</label>
          <input id="whatif-value" type="number" step="0.5" value="20" />
        </div>
        <button id="btn-run-whatif" class="btn btn-primary" type="button" style="margin-top:20px;">Run What-If Replay</button>
      </div>
      <div id="whatif-output" style="margin-top:12px;"></div>
    `;

    const selRound = mountEl.querySelector("#whatif-round");
    const selProd = mountEl.querySelector("#whatif-product");
    const selInput = mountEl.querySelector("#whatif-input");
    const inpVal = mountEl.querySelector("#whatif-value");
    const lblVal = mountEl.querySelector("#whatif-value-label");
    const outEl = mountEl.querySelector("#whatif-output");
    const btnRun = mountEl.querySelector("#btn-run-whatif");

    const syncDefault = () => {
      const r = Number(selRound.value);
      const p = selProd.value;
      const inp = selInput.value;
      const d = state.history[r].firms[0].decisions;
      if (inp === "price") {
        lblVal.textContent = `New ${p === "V" ? "Value (V)" : "Premium (P)"} list price (₹/unit)`;
        inpVal.value = Number((p === "V" ? d.priceV : d.priceP).toFixed(2));
      } else if (inp === "adBudget") {
        lblVal.textContent = `New ${p === "V" ? "Value (V)" : "Premium (P)"} ad budget (₹ lakh)`;
        inpVal.value = Number(((p === "V" ? d.adBudgetV : d.adBudgetP) / 100000).toFixed(1));
      } else {
        lblVal.textContent = `New ${p === "V" ? "Value (V)" : "Premium (P)"} production (lakh units)`;
        inpVal.value = Number(((p === "V" ? d.prodV : d.prodP) / 100000).toFixed(2));
      }
    };

    selRound.addEventListener("change", syncDefault);
    selProd.addEventListener("change", syncDefault);
    selInput.addEventListener("change", syncDefault);
    syncDefault();

    btnRun.addEventListener("click", () => {
      const inp = selInput.value;
      const rawNum = Number(inpVal.value);
      const scaled = inp === "price" ? rawNum : rawNum * 100000;
      const res = runWhatIf(state, {
        round: Number(selRound.value),
        product: selProd.value,
        input: inp,
        newValue: scaled
      });
      if (!res.ok) {
        outEl.innerHTML = `<div class="banner banner-danger">${escapeHtml(res.error)}</div>`;
        return;
      }
      outEl.innerHTML = `
        <div class="banner ${res.profitDelta >= 0 ? "banner-success" : "banner-warn"}">
          <strong>What-If Result (Quarter ${res.round}, ${res.product}, ${res.input}):</strong>
          <div class="kpi-strip" style="margin-top:8px;">
            <div class="kpi-box">
              <div class="kpi-label">Cumulative Profit Change</div>
              <div class="kpi-val ${res.profitDelta < 0 ? "neg" : "pos"}">${fmtSignedMoney(res.profitDelta)}</div>
              <div class="muted" style="font-size:0.78rem;">New total: ${fmtMoney(res.replayedCumProfit)}</div>
            </div>
            <div class="kpi-box">
              <div class="kpi-label">Avg Unit Share Change</div>
              <div class="kpi-val">${res.shareDelta >= 0 ? "+" : ""}${(res.shareDelta * 100).toFixed(2)} pts</div>
              <div class="muted" style="font-size:0.78rem;">New avg: ${fmtPct(res.replayedAvgShare)}</div>
            </div>
            <div class="kpi-box">
              <div class="kpi-label">Total Units Sold Change</div>
              <div class="kpi-val">${res.unitsDelta >= 0 ? "+" : "−"}${fmtUnitsL(Math.abs(res.unitsDelta))}</div>
              <div class="muted" style="font-size:0.78rem;">New total: ${fmtUnitsL(res.replayedTotalUnits)}</div>
            </div>
          </div>
        </div>
      `;
    });
  }

  return {
    DECISION_GROUPS,
    ALLOWED_WHATIF_INPUTS,
    replayFromRound,
    replayNoChangeDiff,
    evaluateMistakes,
    buildDebrief,
    runWhatIf,
    renderDebrief,
    renderWhatIf
  };
})();
