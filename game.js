// game.js — Game setup, per-game variation, shocks, news, inherited mistakes, and persistence
// Relies on window.GAME_CONFIG and window.SimEngine

window.GameManager = (function () {
  "use strict";
  const CFG = window.GAME_CONFIG;
  const ENG = window.SimEngine;
  const STORAGE_KEY = "company_game_pilot_state_v1";

  function buildMarket(level, rng) {
    const v = CFG.variation;
    const activeChannels = CFG.levels[level].channels;

    const variedBase = CFG.baseSegments.map((seg) => {
      const baseDemand = seg.baseDemand * rng.nextRange(v.baseDemandRange[0], v.baseDemandRange[1]);
      const beta = seg.beta * rng.nextRange(v.sensitivityRange[0], v.sensitivityRange[1]) * v.betaMultiplier;
      const gamma = seg.gamma * rng.nextRange(v.sensitivityRange[0], v.sensitivityRange[1]);
      const pfV = rng.nextRange(v.priceFactorRange[0], v.priceFactorRange[1]);
      const accPriceV = seg.accPriceV * pfV;
      const maxPriceV = Math.max(seg.maxPriceV * pfV, accPriceV * v.minMaxToAcceptableRatio);
      const pfP = rng.nextRange(v.priceFactorRange[0], v.priceFactorRange[1]);
      const accPriceP = seg.accPriceP * pfP;
      const maxPriceP = Math.max(seg.maxPriceP * pfP, accPriceP * v.minMaxToAcceptableRatio);
      const mediaReach = {
        tv: Math.min(v.mediaReachCap, seg.mediaReach.tv * rng.nextRange(v.mediaReachRange[0], v.mediaReachRange[1])),
        print: Math.min(v.mediaReachCap, seg.mediaReach.print * rng.nextRange(v.mediaReachRange[0], v.mediaReachRange[1])),
        digital: Math.min(v.mediaReachCap, seg.mediaReach.digital * rng.nextRange(v.mediaReachRange[0], v.mediaReachRange[1]))
      };
      const rawCh = {
        GT: seg.channelShares.GT * rng.nextRange(v.channelShareRange[0], v.channelShareRange[1]),
        MT: seg.channelShares.MT * rng.nextRange(v.channelShareRange[0], v.channelShareRange[1]),
        EC: seg.channelShares.EC * rng.nextRange(v.channelShareRange[0], v.channelShareRange[1]),
        QC: seg.channelShares.QC * rng.nextRange(v.channelShareRange[0], v.channelShareRange[1])
      };
      const chSum = rawCh.GT + rawCh.MT + rawCh.EC + rawCh.QC;
      return {
        ...seg, baseDemand, beta, gamma, accPriceV, maxPriceV, accPriceP, maxPriceP, mediaReach,
        channelShares: { GT: rawCh.GT / chSum, MT: rawCh.MT / chSum, EC: rawCh.EC / chSum, QC: rawCh.QC / chSum }
      };
    });

    let segments;
    if (level === "easy") {
      segments = CFG.easySegmentGroups.map((grp) => {
        const members = grp.members.map((code) => variedBase.find((s) => s.code === code));
        const totalSize = members.reduce((sum, m) => sum + m.baseDemand, 0);
        const wAvg = (fn) => members.reduce((sum, m) => sum + fn(m) * m.baseDemand, 0) / totalSize;
        const umObj = members.find((m) => m.code === "UM");
        return {
          code: grp.code, name: grp.name, isRural: grp.isRural, baseDemand: totalSize,
          growth: wAvg((m) => m.growth), refPrice: wAvg((m) => m.refPrice),
          accPriceV: wAvg((m) => m.accPriceV), maxPriceV: wAvg((m) => m.maxPriceV),
          accPriceP: wAvg((m) => m.accPriceP), maxPriceP: wAvg((m) => m.maxPriceP),
          beta: wAvg((m) => m.beta), qualityWanted: wAvg((m) => m.qualityWanted),
          gamma: wAvg((m) => m.gamma), hasQualitySignal: grp.hasQualitySignal,
          umWeight: umObj ? umObj.baseDemand / totalSize : 0,
          mediaReach: { tv: wAvg((m) => m.mediaReach.tv), print: wAvg((m) => m.mediaReach.print), digital: wAvg((m) => m.mediaReach.digital) },
          channelShares: { GT: wAvg((m) => m.channelShares.GT), MT: wAvg((m) => m.channelShares.MT), EC: wAvg((m) => m.channelShares.EC), QC: wAvg((m) => m.channelShares.QC) }
        };
      });
    } else {
      segments = variedBase;
    }

    segments.forEach((seg) => {
      let activeSum = 0;
      for (const ch of activeChannels) activeSum += seg.channelShares[ch] || 0;
      const normalized = { GT: 0, MT: 0, EC: 0, QC: 0 };
      for (const ch of activeChannels) normalized[ch] = activeSum > 0 ? (seg.channelShares[ch] || 0) / activeSum : 0;
      seg.channelShares = normalized;
    });

    return {
      segments,
      awarenessK: CFG.demandAndChoice.awarenessK * rng.nextRange(v.awarenessKRange[0], v.awarenessKRange[1]),
      startFactorM: rng.nextRange(v.startFactorRange[0], v.startFactorRange[1]),
      round0EffAdBySeg: null
    };
  }

  function drawShocks(level, totalRounds, rng) {
    const levelCfg = CFG.levels[level];
    const [minS, maxS] = levelCfg.shocksRange;
    const targetCount = minS === maxS ? minS : rng.nextInt(minS, maxS);
    if (targetCount <= 0 || totalRounds < 2) return [];

    const availableRounds = [];
    for (let r = 2; r <= totalRounds; r++) availableRounds.push(r);
    const actualCount = Math.min(targetCount, availableRounds.length);
    const eligible = CFG.shocks.filter((s) => !s.hardOnly || level === "hard");
    const chosenShocks = [], usedIds = new Set();

    for (let i = 0; i < actualCount; i++) {
      const startRound = availableRounds.splice(rng.nextInt(0, availableRounds.length - 1), 1)[0];
      const candidates = eligible.filter((s) => !usedIds.has(s.id) && (!s.oppositeId || !usedIds.has(s.oppositeId)));
      if (candidates.length === 0) break;
      const tpl = candidates[rng.nextInt(0, candidates.length - 1)];
      usedIds.add(tpl.id);
      const shockObj = {
        id: tpl.id, key: tpl.key, name: tpl.name, size: rng.nextRange(tpl.minSize, tpl.maxSize),
        duration: tpl.duration, startRound, hint: tpl.hint
      };
      if (tpl.key === "new_competitor") shockObj.targetSegIdx = rng.nextInt(0, levelCfg.segmentCount - 1);
      else if (tpl.key === "media_inflation") shockObj.targetMedium = rng.next() < 0.5 ? "tv" : "digital";
      else if (tpl.key === "price_war") shockObj.targetFirmIdx = rng.nextInt(1, 3);
      chosenShocks.push(shockObj);
    }
    chosenShocks.sort((a, b) => a.startRound - b.startRound);
    return chosenShocks;
  }

  function createStartingFirms(playerName, level, market, startingPlants, rng) {
    const s = CFG.starting, m = market.startFactorM, segments = market.segments, numSegs = segments.length;
    let ruralW = 0, totalW = 0;
    segments.forEach((seg) => {
      const w = seg.baseDemand * (seg.channelShares.GT || 0);
      totalW += w; if (seg.isRural) ruralW += w;
    });
    const initialRuralShare = totalW > 0 ? ruralW / totalW : 0.4;
    const initialSalespeople = Math.round(s.salespeoplePerSegment * numSegs * m);
    const fixedOverheads = CFG.costsAndFinance.overheadBase - startingPlants * CFG.costsAndFinance.overheadPlantOffset;

    const baseAwV = segments.map((seg) => ENG.clip(
      ENG.calcNewAwareness(s.adBudgetV * m, ENG.calcMediaFit(s.mediaSplit, seg.mediaReach), market.awarenessK) + rng.nextRange(-s.awarenessJitter, s.awarenessJitter),
      0.05, CFG.demandAndChoice.awarenessCap
    ));
    const baseAwP = segments.map((seg) => ENG.clip(
      ENG.calcNewAwareness(s.adBudgetP * m, ENG.calcMediaFit(s.mediaSplit, seg.mediaReach), market.awarenessK) + rng.nextRange(-s.awarenessJitter, s.awarenessJitter),
      0.05, CFG.demandAndChoice.awarenessCap
    ));

    return [playerName || "Player", "Bot 1", "Bot 2", "Bot 3"].map((name, idx) => ({
      id: idx, name, isPlayer: idx === 0, initialPlants: startingPlants, plantOrders: [], fixedOverheads,
      cash: s.cash * m, loans: 0, emergencyLoan: 0, receivables: 0, payables: 0, cumProfit: 0,
      stockUnitsV: 0, stockUnitsP: 0, stockValueV: 0, stockValueP: 0,
      awarenessV: [...baseAwV], awarenessP: [...baseAwP],
      sharesV: Array(numSegs).fill(1 / 8), sharesP: Array(numSegs).fill(1 / 8),
      lastListPriceV: s.priceV, lastListPriceP: s.priceP, lastPricePaidV: s.priceV, lastPricePaidP: s.priceP,
      lastDiscountV: s.discountV, lastDiscountP: s.discountP,
      lastAdBudgetV: s.adBudgetV * m, lastAdBudgetP: s.adBudgetP * m,
      lastMediaSplitV: structuredClone(s.mediaSplit), lastMediaSplitP: structuredClone(s.mediaSplit),
      lastQualityV: s.qualityV, lastQualityP: s.qualityP,
      salespeopleTotal: initialSalespeople, ruralShare: initialRuralShare,
      gtMargin: s.gtMargin, mtMargin: s.mtMargin, creditDays: s.creditDays,
      lastNetRevenue: 0, lastDemandV: 0, lastDemandP: 0, lastSoldV: 0, lastSoldP: 0,
      lastOperatingProfit: 0, lastTotalCosts: 0
    }));
  }

  function getDecisionsFromFirm(firm) {
    return {
      priceV: firm.lastListPriceV, priceP: firm.lastListPriceP,
      discountV: firm.lastDiscountV, discountP: firm.lastDiscountP,
      adBudgetV: firm.lastAdBudgetV, adBudgetP: firm.lastAdBudgetP,
      mediaSplitV: structuredClone(firm.lastMediaSplitV), mediaSplitP: structuredClone(firm.lastMediaSplitP),
      prodV: firm.lastDemandV || 0, prodP: firm.lastDemandP || 0,
      qualityV: firm.lastQualityV, qualityP: firm.lastQualityP,
      salespeopleTotal: firm.salespeopleTotal, ruralShare: firm.ruralShare,
      gtMargin: firm.gtMargin, mtMargin: firm.mtMargin, creditDays: firm.creditDays,
      newPlants: 0, loanDelta: 0, reportsBought: { market: false, survey: false, competitor: false }
    };
  }

  function applyMistakeToFirms(firms, spec) {
    const updated = structuredClone(firms);
    updated.forEach((f) => {
      if (spec.key === "priceV") {
        f.lastListPriceV = ENG.clip(f.lastListPriceV * spec.mult, CFG.decisionRanges.priceV.min, CFG.decisionRanges.priceV.max);
        f.lastPricePaidV = f.lastListPriceV;
      } else if (spec.key === "priceP") {
        f.lastListPriceP = ENG.clip(f.lastListPriceP * spec.mult, CFG.decisionRanges.priceP.min, CFG.decisionRanges.priceP.max);
        f.lastPricePaidP = f.lastListPriceP;
      } else if (spec.key === "adBudgets") {
        f.lastAdBudgetV *= spec.mult; f.lastAdBudgetP *= spec.mult;
      } else if (spec.key === "salespeople") {
        f.salespeopleTotal = Math.round(ENG.clip(f.salespeopleTotal * spec.mult, 1, CFG.decisionRanges.salespeopleTotal.max));
      } else if (spec.key === "mediaSplit") {
        f.lastMediaSplitV = structuredClone(spec.badSplit); f.lastMediaSplitP = structuredClone(spec.badSplit);
      }
    });
    return updated;
  }

  function revertMistakeOnFirm0(firms, spec) {
    const updated = structuredClone(firms);
    const f = updated[0];
    if (spec.key === "priceV") { f.lastListPriceV = spec.normalValue; f.lastPricePaidV = spec.normalValue; }
    else if (spec.key === "priceP") { f.lastListPriceP = spec.normalValue; f.lastPricePaidP = spec.normalValue; }
    else if (spec.key === "adBudgets") { f.lastAdBudgetV = spec.normalValue.V; f.lastAdBudgetP = spec.normalValue.P; }
    else if (spec.key === "salespeople") { f.salespeopleTotal = spec.normalValue; }
    else if (spec.key === "mediaSplit") { f.lastMediaSplitV = structuredClone(spec.normalValue); f.lastMediaSplitP = structuredClone(spec.normalValue); }
    return updated;
  }

  function evaluateTwoQuarterProfit(baseState, firmsCandidate, rngSeed) {
    const testState = structuredClone(baseState);
    testState.firms = structuredClone(firmsCandidate);
    testState.round = 0;
    testState.history = [];
    const res0 = ENG.stepRound(testState, testState.firms.map(getDecisionsFromFirm), rngSeed);
    const res1 = ENG.stepRound(res0.state, res0.state.firms.map(getDecisionsFromFirm), res0.rngState);
    return res1.state.history[0].firms[0].pnl.netProfit + res1.state.history[1].firms[0].pnl.netProfit;
  }

  function areMistakesHarmful(baseState, cleanFirms, candFirms, candMistakes, testSeed) {
    const minDrop = CFG.mistakes.minProfitDropPct;
    const newest = candMistakes[candMistakes.length - 1];
    const aloneFirms = applyMistakeToFirms(cleanFirms, newest);
    const pAloneW = evaluateTwoQuarterProfit(baseState, aloneFirms, testSeed);
    const pAloneWo = evaluateTwoQuarterProfit(baseState, revertMistakeOnFirm0(aloneFirms, newest), testSeed);
    if (pAloneWo - pAloneW < Math.abs(pAloneWo) * minDrop) return false;

    const pWithAll = evaluateTwoQuarterProfit(baseState, candFirms, testSeed);
    for (const m of candMistakes) {
      const pWoOne = evaluateTwoQuarterProfit(baseState, revertMistakeOnFirm0(candFirms, m), testSeed);
      if (pWoOne - pWithAll < Math.abs(pWoOne) * minDrop) return false;
    }
    return true;
  }

  function selectInheritedMistakes(baseState, rng) {
    const targetCount = CFG.levels[baseState.level].inheritedMistakes;
    const isEasy = baseState.level === "easy";
    const pool = CFG.mistakes.pool.filter((m) => !isEasy || !m.mediumHardOnly);
    const shuffled = [...pool];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = rng.nextInt(0, i);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    const topSegs = [...baseState.market.segments].sort((a, b) => b.baseDemand - a.baseDemand).slice(0, 3);
    const reachTotals = { tv: 0, print: 0, digital: 0 };
    topSegs.forEach((s) => {
      reachTotals.tv += s.mediaReach.tv * s.baseDemand;
      reachTotals.print += s.mediaReach.print * s.baseDemand;
      reachTotals.digital += s.mediaReach.digital * s.baseDemand;
    });
    const worstMedium = Object.keys(reachTotals).sort((a, b) => reachTotals[a] - reachTotals[b])[0];
    const otherMedia = Object.keys(reachTotals).filter((m) => m !== worstMedium);

    const testSeed = rng.getState();
    const cleanFirms = structuredClone(baseState.firms);
    let currentFirms = structuredClone(baseState.firms);
    const appliedMistakes = [];

    for (const item of shuffled) {
      if (appliedMistakes.length >= targetCount) break;
      if (item.key === "mediaSplit") {
        const wrongPct = rng.nextInt(Math.round(item.wrongShareRange[0] * 100), Math.round(item.wrongShareRange[1] * 100));
        const remPct = 100 - wrongPct;
        const pctA = Math.round(remPct * rng.nextRange(0.2, 0.8));
        const badSplit = { [worstMedium]: wrongPct / 100, [otherMedia[0]]: pctA / 100, [otherMedia[1]]: (remPct - pctA) / 100 };
        const spec = { key: item.key, label: item.label, direction: "wrong_mix", worstMedium, badSplit, normalValue: structuredClone(CFG.starting.mediaSplit), mistakenValue: badSplit };
        const candFirms = applyMistakeToFirms(currentFirms, spec);
        if (areMistakesHarmful(baseState, cleanFirms, candFirms, [...appliedMistakes, spec], testSeed)) {
          currentFirms = candFirms; appliedMistakes.push(spec);
        }
      } else {
        const dirs = rng.next() < 0.5 ? ["high", "low"] : ["low", "high"];
        for (const dir of dirs) {
          const mult = dir === "high" ? item.highMult : item.lowMult;
          const normalValue = item.key === "priceV" ? cleanFirms[0].lastListPriceV
            : item.key === "priceP" ? cleanFirms[0].lastListPriceP
            : item.key === "adBudgets" ? { V: cleanFirms[0].lastAdBudgetV, P: cleanFirms[0].lastAdBudgetP }
            : cleanFirms[0].salespeopleTotal;
          const spec = { key: item.key, label: item.label, direction: dir, mult, normalValue };
          const candFirms = applyMistakeToFirms(currentFirms, spec);
          spec.mistakenValue = item.key === "priceV" ? candFirms[0].lastListPriceV
            : item.key === "priceP" ? candFirms[0].lastListPriceP
            : item.key === "adBudgets" ? { V: candFirms[0].lastAdBudgetV, P: candFirms[0].lastAdBudgetP }
            : candFirms[0].salespeopleTotal;
          if (areMistakesHarmful(baseState, cleanFirms, candFirms, [...appliedMistakes, spec], testSeed)) {
            currentFirms = candFirms; appliedMistakes.push(spec); break;
          }
        }
      }
    }
    return { firms: currentFirms, appliedMistakes, testSeed };
  }


  function generateGameId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return "g-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10) + "-" + Math.random().toString(36).slice(2, 6);
  }

  function createGame(params) {
    const playerName = (params && params.playerName ? String(params.playerName).trim() : "") || "Player";
    const level = params && CFG.levels[params.level] ? params.level : "medium";
    const levelCfg = CFG.levels[level];
    const totalRounds = params && CFG.allowedRounds.includes(Number(params.rounds)) ? Number(params.rounds) : levelCfg.defaultRounds;
    const seed = params && params.seed !== undefined && params.seed !== null && params.seed !== ""
      ? Number(params.seed) >>> 0 : (Math.floor(Math.random() * 900000) + 100000) >>> 0;

    const rng = ENG.createRng(seed);
    const market = buildMarket(level, rng);
    const plantOpts = levelCfg.startingPlantsOptions;
    const startingPlants = plantOpts[rng.nextInt(0, plantOpts.length - 1)];
    const shocks = drawShocks(level, totalRounds, rng);
    const initialFirms = createStartingFirms(playerName, level, market, startingPlants, rng);

    const gameId = (params && params.gameId) ? String(params.gameId) : generateGameId();
    const baseState = {
      gameId, seed, playerName, level, totalRounds, round: 0, market, shocks, firms: initialFirms,
      inheritedMistakes: [], mistakeTestSeed: null, preRound0Firms: null,
      history: [], roundSnapshots: {}, roundReplayData: {}, suggestions: [], roundTimesSec: [],
      rivalStrategies: null, rivalNews: {}, initialLogSent: false, autoLogResult: null,
      rngState: rng.getState()
    };

    const mistakeOutcome = selectInheritedMistakes(baseState, rng);
    baseState.firms = mistakeOutcome.firms;
    baseState.inheritedMistakes = mistakeOutcome.appliedMistakes;
    baseState.mistakeTestSeed = mistakeOutcome.testSeed;
    baseState.preRound0Firms = structuredClone(mistakeOutcome.firms);
    baseState.rngState = rng.getState();

    const r0Result = ENG.stepRound(baseState, baseState.firms.map(getDecisionsFromFirm), baseState.rngState);
    const readyState = r0Result.state;
    if (window.RivalAI && typeof window.RivalAI.initRivals === "function") {
      const rivalRng = ENG.createRng(r0Result.rngState);
      readyState.rivalStrategies = window.RivalAI.initRivals(level, rivalRng);
      readyState.rngState = rivalRng.getState();
    } else {
      readyState.rngState = r0Result.rngState;
    }
    readyState.roundSnapshots[1] = { state: structuredClone(readyState), rngState: readyState.rngState };
    return readyState;
  }

  function getRoundNews(state, roundNum) {
    const lines = [];
    if (state.shocks) for (const s of state.shocks) if (s.startRound === roundNum) lines.push(s.hint);
    if (state.rivalNews && state.rivalNews[roundNum]) for (const line of state.rivalNews[roundNum]) lines.push(line);
    return lines.length > 0 ? lines : ["Nothing notable this quarter."];
  }

  function saveState(state) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {} }
  function loadState() { try { const r = localStorage.getItem(STORAGE_KEY); return r ? JSON.parse(r) : null; } catch (e) { return null; } }
  function clearState() { try { localStorage.removeItem(STORAGE_KEY); } catch (e) {} }


  function playRound(state, playerDecision) {
    if (!window.RivalAI) throw new Error("RivalAI (rivals.js) is not loaded.");
    const currentRound = state.round;
    const rivalOut = window.RivalAI.decideRivals(state, state.rngState);
    const preStepState = structuredClone(state);
    preStepState.rivalStrategies = rivalOut.rivalStrategies;
    if (!preStepState.rivalNews) preStepState.rivalNews = {};
    preStepState.rivalNews[currentRound + 1] = rivalOut.newsNext;

    const allDecisions = [
      playerDecision,
      rivalOut.decisions[1],
      rivalOut.decisions[2],
      rivalOut.decisions[3]
    ];

    if (!preStepState.roundReplayData) preStepState.roundReplayData = {};
    preStepState.roundReplayData[currentRound] = {
      rawDecisions: structuredClone(allDecisions),
      stepRngState: rivalOut.rngState
    };

    const stepRes = ENG.stepRound(preStepState, allDecisions, rivalOut.rngState);
    const nextState = stepRes.state;
    nextState.rngState = stepRes.rngState;

    if (nextState.round <= nextState.totalRounds) {
      nextState.roundSnapshots[nextState.round] = {
        state: structuredClone(nextState),
        rngState: nextState.rngState
      };
    }
    return nextState;
  }

  return {
    generateGameId, createGame, playRound, getDecisionsFromFirm, revertMistakeOnFirm0, evaluateTwoQuarterProfit,
    getRoundNews, saveState, loadState, clearState
  };
})();
