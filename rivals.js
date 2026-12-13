// rivals.js — Computer rivals (Bots 1, 2, 3) strategy generation and round decision AI
// Relies on window.GAME_CONFIG and window.SimEngine

window.RivalAI = (function () {
  "use strict";
  const CFG = window.GAME_CONFIG;
  const ENG = window.SimEngine;

  function drawStrategyItem(strat, key, level, rng) {
    const sr = CFG.rivals.strategyRanges;
    switch (key) {
      case "priceTilt":
        strat.priceTilt = rng.nextRange(sr.priceTilt[0], sr.priceTilt[1]);
        break;
      case "adPct":
        strat.adPct = rng.nextRange(sr.adPct[0], sr.adPct[1]);
        break;
      case "salesForceFactor":
        strat.salesForceFactor = rng.nextRange(sr.salesForceFactor[0], sr.salesForceFactor[1]);
        break;
      case "stockBuffer":
        strat.stockBuffer = rng.nextRange(sr.stockBuffer[0], sr.stockBuffer[1]);
        break;
      case "creditDays":
        strat.creditDays = level === "hard"
          ? rng.nextInt(sr.creditDays[0], sr.creditDays[1])
          : CFG.starting.creditDays;
        break;
      case "focus":
        strat.focus = sr.focusOptions[rng.nextInt(0, sr.focusOptions.length - 1)];
        break;
      case "qualityTilt":
        strat.qualityTilt = sr.qualityTiltOptions[rng.nextInt(0, sr.qualityTiltOptions.length - 1)];
        break;
      case "dealHabit":
        strat.dealHabit = sr.dealHabitOptions[rng.nextInt(0, sr.dealHabitOptions.length - 1)].key;
        break;
    }
  }

  function initRivals(level, rng) {
    const strats = {};
    const keys = ["priceTilt", "adPct", "salesForceFactor", "stockBuffer", "creditDays", "focus", "qualityTilt", "dealHabit"];
    for (let f = 1; f <= 3; f++) {
      const s = {
        priceTilt: 0,
        adPct: 0.09,
        salesForceFactor: 1.0,
        stockBuffer: 0.10,
        creditDays: CFG.starting.creditDays,
        focus: "balanced",
        qualityTilt: 0,
        dealHabit: "never",
        dirV: rng.next() < 0.5 ? 1 : -1,
        dirP: rng.next() < 0.5 ? 1 : -1,
        lastCourseChangeRound: -99,
        stance: null, // { type, startRound, endRound }
        preWarPriceV: null,
        preWarPriceP: null
      };
      for (const k of keys) drawStrategyItem(s, k, level, rng);
      strats[f] = s;
    }
    return strats;
  }

  function getDealProb(habitKey) {
    const opt = CFG.rivals.strategyRanges.dealHabitOptions.find((o) => o.key === habitKey);
    return opt ? opt.prob : 0;
  }

  function getFocusWeights(focus, segments) {
    const sr = CFG.rivals.strategyRanges;
    return segments.map((seg) => {
      if (focus === "balanced") return 1.0;
      if (focus === "urban") return seg.isRural ? sr.focusWeightOther : sr.focusWeightMatch;
      return seg.isRural ? sr.focusWeightMatch : sr.focusWeightOther;
    });
  }

  function getFirmUnitShare(historyRound, firmIdx) {
    if (!historyRound || !historyRound.marketSizeUnits) return 0.25;
    const fRec = historyRound.firms[firmIdx];
    return (fRec.products.V.demand + fRec.products.P.demand) / historyRound.marketSizeUnits;
  }

  function decideRivals(state, rngState) {
    const rng = ENG.createRng(rngState);
    const rv = CFG.rivals;
    const stCfg = rv.stances;
    const t = state.round; // Current round being decided (1..totalRounds)
    const level = state.level;
    const isEasy = level === "easy";
    const isHard = level === "hard";
    const segments = state.market.segments;
    const numSegs = segments.length;
    const hist = state.history;
    const lastR = hist[t - 1];
    const prevR = t >= 2 ? hist[t - 2] : null;
    const prev2R = t >= 3 ? hist[t - 3] : null;

    // Clone strategies so this function stays pure and snapshot-safe
    const strategies = structuredClone(state.rivalStrategies);

    // Market average list prices & revenue leader from last round (public data)
    let mktAvgV = 0, mktAvgP = 0;
    let revLeader = 0, maxRev = -Infinity;
    for (let i = 0; i < 4; i++) {
      mktAvgV += lastR.firms[i].prices.listV;
      mktAvgP += lastR.firms[i].prices.listP;
      const rev = lastR.firms[i].pnl.grossRevenueList;
      if (rev > maxRev) {
        maxRev = rev;
        revLeader = i;
      }
    }
    mktAvgV /= 4;
    mktAvgP /= 4;

    // Check active raw-material & price-war shocks for current round t
    let rawMatMult = 1.0;
    const pwThisRound = new Set();
    if (state.shocks) {
      for (const sh of state.shocks) {
        const w = ENG.getShockStrength(sh, t);
        if (w > 0) {
          if (sh.key === "raw_material_rise" || sh.key === "raw_material_fall") {
            rawMatMult *= 1 + sh.size * w;
          } else if (sh.key === "price_war" && typeof sh.targetFirmIdx === "number") {
            pwThisRound.add(sh.targetFirmIdx);
          }
        }
      }
    }
    const pwLastRound = new Set(lastR.priceWarFirms || []);

    const decisions = {};
    const newsNext = [];

    for (let f = 1; f <= 3; f++) {
      const fm = state.firms[f];
      const strat = strategies[f];
      const lr = lastR.firms[f];
      const pr = prevR ? prevR.firms[f] : null;
      const p2r = prev2R ? prev2R.firms[f] : null;

      // Active stance this round (if previously announced)
      let activeStance = null;
      if (strat.stance && t >= strat.stance.startRound && t <= strat.stance.endRound) {
        activeStance = strat.stance.type;
      }

      // Evaluate new stance trigger (announced in next round's news; acts for 2 rounds starting t+1)
      let newStanceTriggered = null;
      const hasActiveOrPending = strat.stance && strat.stance.endRound >= t;
      if (!hasActiveOrPending) {
        if (lr.pnl.operatingProfit < 0 || fm.cash < stCfg.defensiveCashCostRatio * fm.lastTotalCosts) {
          newStanceTriggered = "defensive";
        } else if (prev2R) {
          const sh0 = getFirmUnitShare(prev2R, f);
          const sh1 = getFirmUnitShare(prevR, f);
          const sh2 = getFirmUnitShare(lastR, f);
          if ((sh0 - sh1 > stCfg.aggressiveShareDropTrigger) && (sh1 - sh2 > stCfg.aggressiveShareDropTrigger)) {
            newStanceTriggered = "aggressive";
          }
        }
        if (!newStanceTriggered && prevR) {
          const d1 = pr.products.V.demand + pr.products.P.demand;
          const s1 = pr.products.V.sold + pr.products.P.sold;
          const d2 = lr.products.V.demand + lr.products.P.demand;
          const s2 = lr.products.V.sold + lr.products.P.sold;
          if (d1 > stCfg.expandingDemandSalesRatio * s1 &&
              d2 > stCfg.expandingDemandSalesRatio * s2 &&
              fm.cash > stCfg.expandingMinCash) {
            newStanceTriggered = "expanding";
          }
        }
        if (newStanceTriggered) {
          strat.stance = {
            type: newStanceTriggered,
            startRound: t + 1,
            endRound: t + stCfg.durationRounds
          };
        }
      }

      // 1. Change course when failing (share or operating profit fell 2 rounds running; 3-round cooldown)
      let courseChanged = false;
      if (prev2R && (t - strat.lastCourseChangeRound >= rv.courseChangeCooldown)) {
        const sh0 = getFirmUnitShare(prev2R, f);
        const sh1 = getFirmUnitShare(prevR, f);
        const sh2 = getFirmUnitShare(lastR, f);
        const op0 = p2r.pnl.operatingProfit;
        const op1 = pr.pnl.operatingProfit;
        const op2 = lr.pnl.operatingProfit;
        if ((sh2 < sh1 && sh1 < sh0) || (op2 < op1 && op1 < op0)) {
          const pool = ["priceTilt", "adPct", "salesForceFactor", "stockBuffer", "focus", "qualityTilt", "dealHabit"];
          if (isHard) pool.push("creditDays");
          for (let k = 0; k < rv.courseChangeRedrawCount && pool.length > 0; k++) {
            const picked = pool.splice(rng.nextInt(0, pool.length - 1), 1)[0];
            drawStrategyItem(strat, picked, level, rng);
          }
          strat.lastCourseChangeRound = t;
          courseChanged = true;
        }
      }

      // News limit: at most 1 hint per rival per round (change of course overrides stance)
      if (courseChanged) {
        newsNext.push(`${fm.name} has appointed a new marketing head.`);
      } else if (newStanceTriggered === "aggressive") {
        newsNext.push(`${fm.name}'s CEO tells analysts that market share is 'non-negotiable'.`);
      } else if (newStanceTriggered === "defensive") {
        newsNext.push(`${fm.name} announces a company-wide cost review.`);
      } else if (newStanceTriggered === "expanding") {
        newsNext.push(`${fm.name} has leased new warehouse space and is hiring factory staff.`);
      }

      // 2. Learn the price direction (once rival has 3 rounds of results: history.length >= 3)
      if (hist.length >= 3 && pr) {
        const cVNow = lr.products.V.sold * (lr.prices.paidV * rv.contribNetFactor - lr.products.V.unitCost);
        const cVPrv = pr.products.V.sold * (pr.prices.paidV * rv.contribNetFactor - pr.products.V.unitCost);
        if (cVNow < cVPrv) strat.dirV = -strat.dirV;

        const cPNow = lr.products.P.sold * (lr.prices.paidP * rv.contribNetFactor - lr.products.P.unitCost);
        const cPPrv = pr.products.P.sold * (pr.prices.paidP * rv.contribNetFactor - pr.products.P.unitCost);
        if (cPNow < cPPrv) strat.dirP = -strat.dirP;
      }

      // 3. Set target price (avoid compounding temporary price-war shock twice in round 2 of war)
      const lastPVActual = fm.lastListPriceV;
      const lastPPActual = fm.lastListPriceP;
      const in2ndWarRound = pwThisRound.has(f) && pwLastRound.has(f) && strat.preWarPriceV !== null;
      const basePV = in2ndWarRound ? strat.preWarPriceV : lastPVActual;
      const basePP = in2ndWarRound ? strat.preWarPriceP : lastPPActual;

      let tgtPV = basePV * (1 + rv.priceDirStep * strat.dirV) + rv.marketAvgPullWeight * (mktAvgV * (1 + strat.priceTilt) - basePV);
      let tgtPP = basePP * (1 + rv.priceDirStep * strat.dirP) + rv.marketAvgPullWeight * (mktAvgP * (1 + strat.priceTilt) - basePP);

      if (pr) {
        if (lr.products.V.unitCost > pr.products.V.unitCost * (1 + rv.unitCostRiseTrigger)) {
          tgtPV += rv.unitCostPassThrough * (lr.products.V.unitCost - pr.products.V.unitCost);
        }
        if (lr.products.P.unitCost > pr.products.P.unitCost * (1 + rv.unitCostRiseTrigger)) {
          tgtPP += rv.unitCostPassThrough * (lr.products.P.unitCost - pr.products.P.unitCost);
        }
      }
      if (t > 2) {
        const avgDir = (strat.dirV + strat.dirP) / 2;
        strat.priceTilt = ENG.clip(strat.priceTilt + rv.tiltDriftStep * avgDir, -rv.tiltMaxAbs, rv.tiltMaxAbs);
      }

      // 4. Set targets for other decisions
      const focusW = getFocusWeights(strat.focus, segments);
      const totAdTarget = strat.adPct * lr.pnl.grossRevenueList;
      const revV = lr.products.V.sold * lr.prices.listV;
      const revP = lr.products.P.sold * lr.prices.listP;
      const revSum = revV + revP;
      const shareAdV = revSum > 0 ? revV / revSum : 0.6;
      let tgtAdV = totAdTarget * shareAdV;
      let tgtAdP = totAdTarget * (1 - shareAdV);

      let mediaSplitV, mediaSplitP, qualityV, qualityP;
      if (isEasy) {
        mediaSplitV = structuredClone(CFG.starting.mediaSplit);
        mediaSplitP = structuredClone(CFG.starting.mediaSplit);
        qualityV = CFG.starting.qualityV;
        qualityP = CFG.starting.qualityP;
      } else {
        const computeMedia = (sharesArr) => {
          const scores = {};
          for (const med of ["tv", "print", "digital"]) {
            let sum = 0;
            for (let s = 0; s < numSegs; s++) {
              const w = sharesArr[s] * lastR.segTotalDemand[s] * focusW[s];
              const noise = rng.nextRange(1 - rv.mediaNoise, 1 + rv.mediaNoise);
              sum += w * segments[s].mediaReach[med] * noise;
            }
            scores[med] = Math.pow(Math.max(0, sum), rv.mediaScorePower);
          }
          const tot = scores.tv + scores.print + scores.digital || 1;
          return { tv: scores.tv / tot, print: scores.print / tot, digital: scores.digital / tot };
        };
        mediaSplitV = computeMedia(lr.metricsBySeg.sharesV);
        mediaSplitP = computeMedia(lr.metricsBySeg.sharesP);

        const computeQuality = (sharesArr, lastQ) => {
          let wNum = 0, wDen = 0;
          for (let s = 0; s < numSegs; s++) {
            const w = sharesArr[s] * lastR.segTotalDemand[s] * focusW[s];
            wNum += w * segments[s].qualityWanted;
            wDen += w;
          }
          const rawTarget = wDen > 0 ? Math.round(wNum / wDen) + strat.qualityTilt : lastQ;
          const clamped = ENG.clip(rawTarget, CFG.decisionRanges.qualityV.min, CFG.decisionRanges.qualityV.max);
          if (clamped > lastQ) return lastQ + rv.qualityMaxStepPerRound;
          if (clamped < lastQ) return lastQ - rv.qualityMaxStepPerRound;
          return lastQ;
        };
        qualityV = computeQuality(lr.metricsBySeg.sharesV, fm.lastQualityV);
        qualityP = computeQuality(lr.metricsBySeg.sharesP, fm.lastQualityP);
      }

      let tgtSP = CFG.starting.salespeoplePerSegment * state.market.startFactorM * numSegs * strat.salesForceFactor;
      let ruralW = 0, totalW = 0;
      for (let s = 0; s < numSegs; s++) {
        const w = lastR.segTotalDemand[s] * (segments[s].channelShares.GT || 0) * focusW[s];
        totalW += w;
        if (segments[s].isRural) ruralW += w;
      }
      const ruralShare = totalW > 0 ? ruralW / totalW : fm.ruralShare;

      // 5. Apply stance and price rules
      if (activeStance === "defensive") {
        tgtPV = Math.max(tgtPV, basePV * stCfg.defensiveMinPriceMult);
        tgtPP = Math.max(tgtPP, basePP * stCfg.defensiveMinPriceMult);
        tgtAdV *= stCfg.defensiveAdMult;
        tgtAdP *= stCfg.defensiveAdMult;
        tgtSP *= stCfg.defensiveSalespeopleMult;
      } else if (activeStance === "aggressive") {
        tgtPV *= stCfg.aggressivePriceMult;
        tgtPP *= stCfg.aggressivePriceMult;
        tgtAdV *= stCfg.aggressiveAdMult;
        tgtAdP *= stCfg.aggressiveAdMult;
      } else if (activeStance === "expanding") {
        tgtAdV *= stCfg.expandingAdMult;
        tgtAdP *= stCfg.expandingAdMult;
      }

      // Price rules between rivals (not while defensive; uses public prices)
      if (activeStance !== "defensive") {
        if (prevR) {
          const applyPeerRule = (priceKey, baseP, curTgt) => {
            let maxCut = 0;
            for (let j = 0; j < 4; j++) {
              if (j === f) continue;
              const pOld = prevR.firms[j].prices[priceKey];
              const pNew = lastR.firms[j].prices[priceKey];
              if (pOld > 0) {
                const cut = (pOld - pNew) / pOld;
                if (cut > maxCut) maxCut = cut;
              }
            }
            if (maxCut > rv.rivalCutTrigger) {
              return baseP * (1 - rv.rivalCutMatchRatio * maxCut);
            }
            if (revLeader !== f) {
              const lOld = prevR.firms[revLeader].prices[priceKey];
              const lNew = lastR.firms[revLeader].prices[priceKey];
              if (lOld > 0) {
                const rise = (lNew - lOld) / lOld;
                if (rise > rv.leaderRiseTrigger) {
                  return baseP * (1 + rv.leaderRiseFollowRatio * rise);
                }
              }
            }
            return curTgt;
          };
          tgtPV = applyPeerRule("listV", basePV, tgtPV);
          tgtPP = applyPeerRule("listP", basePP, tgtPP);
        }
        if (isHard) {
          tgtPV *= 1 + rv.hardExtraPriceDirStep * strat.dirV;
          tgtPP *= 1 + rv.hardExtraPriceDirStep * strat.dirP;
        }
      }

      // 6. Keep price floor: list price >= unitCost / (0.84 * 0.70)
      const estUcV = ENG.calcUnitCost("V", qualityV, rawMatMult);
      const estUcP = ENG.calcUnitCost("P", qualityP, rawMatMult);
      const floorV = estUcV / (rv.contribNetFactor * rv.priceFloorMarginKeep);
      const floorP = estUcP / (rv.contribNetFactor * rv.priceFloorMarginKeep);
      tgtPV = Math.max(tgtPV, floorV);
      tgtPP = Math.max(tgtPP, floorP);

      // 7. Move gradually: new = last + 0.5*(target - last), capped at ±15%, then ×(1 ± 5% noise)
      const moveGradually = (anchorVal, refLastVal, tgtVal, minVal, maxVal, floorVal) => {
        const capLo = anchorVal * (1 - rv.gradualCapPct);
        const capHi = anchorVal * (1 + rv.gradualCapPct);
        let step = anchorVal + rv.gradualMoveWeight * (tgtVal - anchorVal);
        step = ENG.clip(step, capLo, capHi);
        let noisy = step * rng.nextRange(1 - rv.gradualNoise, 1 + rv.gradualNoise);
        if (floorVal !== null && floorVal !== undefined) {
          noisy = Math.max(noisy, floorVal);
        }
        if (!pwThisRound.has(f)) {
          noisy = ENG.clip(noisy, refLastVal * (1 - rv.gradualCapPct), refLastVal * (1 + rv.gradualCapPct));
        }
        return ENG.clip(noisy, minVal, maxVal);
      };

      const dr = CFG.decisionRanges;
      const newPV = moveGradually(basePV, lastPVActual, tgtPV, dr.priceV.min, dr.priceV.max, floorV);
      const newPP = moveGradually(basePP, lastPPActual, tgtPP, dr.priceP.min, dr.priceP.max, floorP);

      if (pwThisRound.has(f)) {
        strat.preWarPriceV = newPV;
        strat.preWarPriceP = newPP;
      } else {
        strat.preWarPriceV = null;
        strat.preWarPriceP = null;
      }

      const newAdV = moveGradually(fm.lastAdBudgetV, fm.lastAdBudgetV, tgtAdV, dr.adBudgetV.min, dr.adBudgetV.max, null);
      const newAdP = moveGradually(fm.lastAdBudgetP, fm.lastAdBudgetP, tgtAdP, dr.adBudgetP.min, dr.adBudgetP.max, null);
      const newSP = Math.round(moveGradually(fm.salespeopleTotal, fm.salespeopleTotal, tgtSP, dr.salespeopleTotal.min, dr.salespeopleTotal.max, null));

      // 8. Deals
      const habitProb = getDealProb(strat.dealHabit);
      const discV = (fm.stockUnitsV > rv.clearStockThreshold * fm.lastSoldV || activeStance === "aggressive")
        ? rv.clearStockDiscount
        : (rng.next() < habitProb ? rng.nextRange(rv.habitDiscountRange[0], rv.habitDiscountRange[1]) : 0);
      const discP = (fm.stockUnitsP > rv.clearStockThreshold * fm.lastSoldP || activeStance === "aggressive")
        ? rv.clearStockDiscount
        : (rng.next() < habitProb ? rng.nextRange(rv.habitDiscountRange[0], rv.habitDiscountRange[1]) : 0);

      // 9. Production
      let activePlants = fm.initialPlants;
      for (const ord of fm.plantOrders) {
        if (ord.arrivalRound <= t) activePlants += ord.count;
      }
      const capNow = ENG.calcCapacity(activePlants);
      const stanceExtra = activeStance === "expanding" ? stCfg.expandingExtraBuffer : 0;
      let prodV = Math.max(0, fm.lastDemandV * rv.demandGrowthExpectation * (1 + strat.stockBuffer + stanceExtra) - fm.stockUnitsV);
      let prodP = Math.max(0, fm.lastDemandP * rv.demandGrowthExpectation * (1 + strat.stockBuffer + stanceExtra) - fm.stockUnitsP);

      const ranShortLast = (lr.products.V.demand > lr.products.V.sold + 1) || (lr.products.P.demand > lr.products.P.sold + 1);
      const prodCap = (ranShortLast || activeStance === "expanding")
        ? capNow * (1 + CFG.costsAndFinance.overtimeMaxRatio)
        : capNow;
      if (prodV + prodP > prodCap && prodV + prodP > 0) {
        const scale = prodCap / (prodV + prodP);
        prodV *= scale;
        prodP *= scale;
      }

      // 10. Plants (hard only): order only up to round (totalRounds - 2), cash > 4 Cr
      let newPlants = 0;
      if (isHard && t <= state.totalRounds - 2 && fm.cash > rv.hardPlantMinCash) {
        let totalPlannedPlants = fm.initialPlants;
        for (const ord of fm.plantOrders) totalPlannedPlants += ord.count;
        const nextCap = ENG.calcCapacity(totalPlannedPlants);
        const lastTotDem = fm.lastDemandV + fm.lastDemandP;
        const unitCapPerPlant = ENG.calcCapacity(1);
        const nOrd = Math.ceil((lastTotDem * rv.hardPlantDemandMult - nextCap) / unitCapPerPlant);
        newPlants = ENG.clip(nOrd, dr.newPlants.min, dr.newPlants.max);
      }

      // 11. Other settings: standard margins, strategy credit days on hard, no borrowing, repay when cash > 10 Cr
      const loanDelta = (isHard && fm.loans > 0 && fm.cash > rv.loanRepayCashThreshold) ? -fm.loans : 0;

      decisions[f] = {
        priceV: newPV,
        priceP: newPP,
        discountV: discV,
        discountP: discP,
        adBudgetV: newAdV,
        adBudgetP: newAdP,
        mediaSplitV,
        mediaSplitP,
        prodV,
        prodP,
        qualityV,
        qualityP,
        salespeopleTotal: newSP,
        ruralShare,
        gtMargin: CFG.starting.gtMargin,
        mtMargin: CFG.starting.mtMargin,
        creditDays: isHard ? strat.creditDays : CFG.starting.creditDays,
        newPlants,
        loanDelta,
        reportsBought: { market: false, survey: false, competitor: false }
      };
    }

    return {
      decisions,
      rivalStrategies: strategies,
      newsNext,
      rngState: rng.getState()
    };
  }

  return {
    initRivals,
    decideRivals
  };
})();
