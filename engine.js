// engine.js — Pure, deterministic simulation round engine (no DOM or UI code)
// Relies on window.GAME_CONFIG from config.js

window.SimEngine = (function () {
  "use strict";
  const CFG = window.GAME_CONFIG;

  function createRng(seed) {
    let state = (seed >>> 0) || 1;
    return {
      next() {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      },
      nextRange(min, max) { return min + (max - min) * this.next(); },
      nextInt(min, max) { return Math.floor(this.nextRange(min, max + 1)); },
      getState() { return state >>> 0; },
      setState(s) { state = (s >>> 0) || 1; }
    };
  }

  function clip(val, min, max) { return Math.max(min, Math.min(max, val)); }

  function calcPriceScore(pricePaid, accPrice, maxPrice, beta) {
    const dc = CFG.demandAndChoice;
    if (pricePaid < accPrice) return 1 + dc.belowAcceptableBonusMax * (1 - Math.exp(-beta * (accPrice - pricePaid) / accPrice));
    const baseExp = Math.exp(-beta * (pricePaid - accPrice) / accPrice);
    if (pricePaid <= maxPrice) return baseExp;
    return baseExp * Math.exp(-dc.aboveMaximumFallRate * (pricePaid - maxPrice) / maxPrice);
  }

  function calcQualitySignal(listPrice, accPrice, maxPrice, hasSignal) {
    if (!hasSignal || maxPrice <= accPrice) return 1;
    return 1 + CFG.demandAndChoice.qualitySignalMax * clip((listPrice - accPrice) / (maxPrice - accPrice), 0, 1);
  }

  function calcProductScore(qSeen, qWanted, gamma, qualitySignal) {
    return Math.exp(-gamma * Math.abs(qSeen - qWanted)) * qualitySignal;
  }

  function calcLoyalty(pricePaid, lastPricePaid) {
    if (!lastPricePaid || lastPricePaid <= 0) return 1;
    const jump = pricePaid / lastPricePaid - 1;
    const dc = CFG.demandAndChoice;
    return jump > dc.loyaltyFreeRise ? Math.max(dc.loyaltyFloor, 1 - dc.loyaltyPenaltySlope * (jump - dc.loyaltyFreeRise)) : 1;
  }

  function calcMediaFit(mediaSplit, segmentReach, mediaCostMult) {
    const cm = mediaCostMult || { tv: 1, print: 1, digital: 1 };
    return mediaSplit.tv * segmentReach.tv * cm.tv + mediaSplit.print * segmentReach.print * cm.print + mediaSplit.digital * segmentReach.digital * cm.digital;
  }

  function calcNewAwareness(adSpend, fit, k) {
    return CFG.demandAndChoice.awarenessCeiling * (1 - Math.exp(-(adSpend * fit) / k));
  }

  function calcAwareness(lastAwareness, newAwareness) {
    const dc = CFG.demandAndChoice;
    return dc.awarenessCarryover * lastAwareness + dc.awarenessNewWeight * newAwareness;
  }

  function calcCreditMultiplier(days) {
    const d = CFG.distribution;
    return 1 + d.creditMaxEffect * ((1 - Math.exp(-days / d.creditScaleDays)) - (1 - Math.exp(-d.creditStdDays / d.creditScaleDays)));
  }

  function calcGtCoverage(salespeopleSeg, distMargin, retailMargin, creditDays, strikeMult) {
    const d = CFG.distribution;
    const spFactor = 1 - Math.exp(-salespeopleSeg / d.salespeopleScale);
    const distFactor = Math.min(Math.pow(Math.max(0, distMargin) / d.stdDistributorMargin, d.marginPower), d.marginCap);
    const retailFactor = Math.min(Math.pow(Math.max(0, retailMargin) / d.stdRetailerMargin, d.marginPower), d.marginCap);
    const raw = spFactor * distFactor * retailFactor * calcCreditMultiplier(creditDays);
    return Math.min(d.coverageCaps.GT, raw) * (strikeMult !== undefined ? strikeMult : 1);
  }

  function calcMtCoverage(mtMargin) {
    const d = CFG.distribution;
    const marginFactor = Math.min(Math.pow(Math.max(0, mtMargin) / d.stdMtMargin, d.marginPower), d.marginCap);
    return Math.min(d.coverageCaps.MT, d.baseCoverage.MT * marginFactor);
  }

  function calcUnitCost(product, quality, rawMaterialMult) {
    const cf = CFG.costsAndFinance;
    return cf.baseUnitCost[product] * (1 + cf.costPerQualityPoint * (quality - cf.baseQualityLevel)) * (rawMaterialMult !== undefined ? rawMaterialMult : 1);
  }

  function calcCapacity(plants) {
    return plants * CFG.costsAndFinance.plantGrossCapacity * CFG.costsAndFinance.plantEfficiency;
  }

  function calcOvertimeCost(producedTotal, capacity, avgUnitCost) {
    const ot = Math.max(0, producedTotal - capacity);
    if (ot <= 0) return 0;
    const cf = CFG.costsAndFinance;
    return cf.overtimeShiftFixedCost + ot * avgUnitCost * cf.overtimeUnitCostMult;
  }

  function calcBadDebts(gtReceivables, creditDays) {
    const cf = CFG.costsAndFinance;
    return gtReceivables * cf.badDebtRate * (Math.max(0, creditDays - cf.badDebtGraceDays) / cf.badDebtPeriodDays);
  }

  function getShockStrength(shock, round) {
    if (round < shock.startRound) return 0;
    const elapsed = round - shock.startRound;
    if (shock.duration === "lasting") return 1;
    if (shock.duration === "one_round") return elapsed === 0 ? 1 : 0;
    if (shock.duration === "fading") return elapsed === 0 ? 1 : (elapsed === 1 ? 0.5 : 0);
    if (shock.duration === "two_rounds") return elapsed < 2 ? 1 : 0;
    if (shock.duration === "two_rounds_then_half") return elapsed < 2 ? 1 : (elapsed === 2 ? 0.5 : 0);
    return 0;
  }

  function splitSalespeople(totalSalespeople, ruralShare, segments) {
    const ruralTotal = totalSalespeople * ruralShare;
    const urbanTotal = totalSalespeople * (1 - ruralShare);
    let ruralW = 0, urbanW = 0;
    const weights = segments.map((seg) => {
      const w = seg.baseDemand * (seg.channelShares.GT || 0);
      if (seg.isRural) ruralW += w; else urbanW += w;
      return w;
    });
    return segments.map((seg, idx) =>
      seg.isRural ? (ruralW > 0 ? ruralTotal * (weights[idx] / ruralW) : 0)
                  : (urbanW > 0 ? urbanTotal * (weights[idx] / urbanW) : 0)
    );
  }

  function stepRound(prevState, rawDecisionsByFirm, rngState, options) {
    const opts = options || {};
    const state = structuredClone(prevState);
    const rng = createRng(rngState);
    const t = state.round;
    const levelCfg = CFG.levels[state.level];
    const isEasy = state.level === "easy";
    const isHard = state.level === "hard";
    const hasEC = levelCfg.channels.includes("EC");
    const hasQC = levelCfg.channels.includes("QC");
    const segments = state.market.segments;
    const numSegs = segments.length;
    const firms = state.firms;
    const numFirms = firms.length;

    // Step 1: Apply Decision Rules
    const decisions = firms.map((firm, fIdx) => {
      const d = structuredClone(rawDecisionsByFirm[fIdx]);
      const r = CFG.decisionRanges;
      d.priceV = clip(Number(d.priceV), r.priceV.min, r.priceV.max);
      d.priceP = clip(Number(d.priceP), r.priceP.min, r.priceP.max);
      d.discountV = clip(Number(d.discountV), 0, CFG.demandAndChoice.maxDiscount);
      d.discountP = clip(Number(d.discountP), 0, CFG.demandAndChoice.maxDiscount);
      d.adBudgetV = clip(Number(d.adBudgetV), r.adBudgetV.min, r.adBudgetV.max);
      d.adBudgetP = clip(Number(d.adBudgetP), r.adBudgetP.min, r.adBudgetP.max);

      if (isEasy) {
        d.mediaSplitV = structuredClone(CFG.starting.mediaSplit);
        d.mediaSplitP = structuredClone(CFG.starting.mediaSplit);
        d.qualityV = CFG.starting.qualityV;
        d.qualityP = CFG.starting.qualityP;
      } else {
        d.qualityV = Math.round(clip(Number(d.qualityV), r.qualityV.min, r.qualityV.max));
        d.qualityP = Math.round(clip(Number(d.qualityP), r.qualityP.min, r.qualityP.max));
      }

      d.salespeopleTotal = Math.round(clip(Number(d.salespeopleTotal), r.salespeopleTotal.min, r.salespeopleTotal.max));
      d.ruralShare = clip(Number(d.ruralShare), 0, 1);
      d.gtMargin = clip(Number(d.gtMargin), r.gtMargin.min, r.gtMargin.max);
      d.mtMargin = clip(Number(d.mtMargin), r.mtMargin.min, r.mtMargin.max);
      d.retailerMargin = d.gtMargin * CFG.starting.retailerShareOfGt;
      d.distributorMargin = d.gtMargin * CFG.starting.distributorShareOfGt;

      if (!isHard) {
        d.creditDays = CFG.starting.creditDays;
        d.newPlants = 0;
        d.loanDelta = 0;
      } else {
        d.creditDays = Math.round(clip(Number(d.creditDays), r.creditDays.min, r.creditDays.max));
        d.newPlants = Math.round(clip(Number(d.newPlants), r.newPlants.min, r.newPlants.max));
        d.loanDelta = Number(d.loanDelta) || 0;
      }

      d.prodV = Math.max(0, Number(d.prodV) || 0);
      d.prodP = Math.max(0, Number(d.prodP) || 0);
      d.reportsBought = d.reportsBought || { market: false, survey: false, competitor: false };
      d.salespeopleBySeg = splitSalespeople(d.salespeopleTotal, d.ruralShare, segments);
      return d;
    });

    // Step 2: Shock Effects This Round
    const ruralDemandMult = Array(numSegs).fill(1);
    const allDemandMult = Array(numSegs).fill(1);
    const newCompReduction = Array(numSegs).fill(0);
    const accPriceMult = Array(numSegs).fill(1);
    const betaMult = Array(numSegs).fill(1);
    const segChannelShares = segments.map((s) => structuredClone(s.channelShares));
    let strikeMult = 1, taxRevMult = 1, healthScareMult = 1, rawMaterialMult = 1;
    const priceWarFirms = [];
    const mediaCostMult = { tv: 1, print: 1, digital: 1 };

    if (t >= 1 && state.shocks && state.shocks.length > 0) {
      for (const shock of state.shocks) {
        const w = getShockStrength(shock, t);
        if (w === 0) continue;
        const eff = shock.size * w;
        switch (shock.key) {
          case "weak_monsoon":
          case "good_monsoon":
            for (let s = 0; s < numSegs; s++) if (segments[s].isRural) ruralDemandMult[s] *= 1 + eff;
            break;
          case "festive_surge":
            for (let s = 0; s < numSegs; s++) allDemandMult[s] *= 1 + eff;
            break;
          case "distributor_strike":
            strikeMult *= 1 + eff;
            break;
          case "tax_increase":
          case "tax_cut":
            taxRevMult *= 1 - eff;
            break;
          case "media_inflation":
            if (isEasy) {
              mediaCostMult.tv /= 1 + eff; mediaCostMult.print /= 1 + eff; mediaCostMult.digital /= 1 + eff;
            } else if (shock.targetMedium) {
              mediaCostMult[shock.targetMedium] /= 1 + eff;
            }
            break;
          case "health_scare":
            healthScareMult *= 1 + eff;
            break;
          case "premiumisation":
            for (let s = 0; s < numSegs; s++) {
              const code = segments[s].code;
              if (code === "UM" || code === "UH") accPriceMult[s] *= 1 + eff;
              else if (code === "ULM") accPriceMult[s] *= 1 + eff * (segments[s].umWeight || 0.5);
            }
            break;
          case "economic_slowdown":
            for (let s = 0; s < numSegs; s++) betaMult[s] *= 1 + eff;
            break;
          case "new_competitor":
            if (typeof shock.targetSegIdx === "number" && shock.targetSegIdx < numSegs) {
              newCompReduction[shock.targetSegIdx] = Math.min(0.95, newCompReduction[shock.targetSegIdx] + eff);
            }
            break;
          case "qc_boom":
            if (hasQC) {
              for (let s = 0; s < numSegs; s++) {
                if (!segments[s].isRural) {
                  const cs = segChannelShares[s];
                  const pair = cs.GT + cs.MT;
                  if (pair > 0) {
                    const shift = Math.min(eff, pair * 0.9);
                    cs.GT -= shift * (cs.GT / pair);
                    cs.MT -= shift * (cs.MT / pair);
                    cs.QC += shift;
                  }
                }
              }
            }
            break;
          case "raw_material_rise":
          case "raw_material_fall":
            rawMaterialMult *= 1 + eff;
            break;
          case "price_war":
            if (typeof shock.targetFirmIdx === "number" && shock.targetFirmIdx > 0) {
              if (!priceWarFirms.includes(shock.targetFirmIdx)) priceWarFirms.push(shock.targetFirmIdx);
              const td = decisions[shock.targetFirmIdx];
              td.priceV = Math.max(1, td.priceV * (1 + eff));
              td.priceP = Math.max(1, td.priceP * (1 + eff));
            }
            break;
        }
      }
    }

    // Step 3: Quality and Unit Cost
    const qSeenV = Array(numFirms), qSeenP = Array(numFirms);
    const unitCostV = Array(numFirms), unitCostP = Array(numFirms);
    for (let f = 0; f < numFirms; f++) {
      const firm = firms[f], d = decisions[f];
      qSeenV[f] = t === 0 ? d.qualityV : d.qualityV - CFG.demandAndChoice.qualitySeenLagWeight * (d.qualityV - firm.lastQualityV);
      qSeenP[f] = t === 0 ? d.qualityP : d.qualityP - CFG.demandAndChoice.qualitySeenLagWeight * (d.qualityP - firm.lastQualityP);
      unitCostV[f] = calcUnitCost("V", d.qualityV, rawMaterialMult);
      unitCostP[f] = calcUnitCost("P", d.qualityP, rawMaterialMult);
    }

    // Step 4: Awareness
    const awarenessV = Array.from({ length: numFirms }, () => Array(numSegs).fill(0));
    const awarenessP = Array.from({ length: numFirms }, () => Array(numSegs).fill(0));
    const effAdSpendBySeg = Array(numSegs).fill(0);
    const kVal = state.market.awarenessK;

    for (let f = 0; f < numFirms; f++) {
      const firm = firms[f], d = decisions[f];
      for (let s = 0; s < numSegs; s++) {
        const reach = segments[s].mediaReach;
        const fitV = calcMediaFit(d.mediaSplitV, reach, mediaCostMult);
        const fitP = calcMediaFit(d.mediaSplitP, reach, mediaCostMult);
        effAdSpendBySeg[s] += d.adBudgetV * fitV + d.adBudgetP * fitP;
        awarenessV[f][s] = calcAwareness(firm.awarenessV[s], calcNewAwareness(d.adBudgetV, fitV, kVal));
        awarenessP[f][s] = calcAwareness(firm.awarenessP[s], calcNewAwareness(d.adBudgetP, fitP, kVal));
      }
    }

    // Step 5: Availability
    const availability = Array.from({ length: numFirms }, () => Array(numSegs).fill(0));
    const channelCov = Array.from({ length: numFirms }, () => Array(numSegs));
    for (let f = 0; f < numFirms; f++) {
      const d = decisions[f];
      const covMT = calcMtCoverage(d.mtMargin);
      const covEC = hasEC ? CFG.distribution.baseCoverage.EC : 0;
      const covQC = hasQC ? CFG.distribution.baseCoverage.QC : 0;
      for (let s = 0; s < numSegs; s++) {
        const covGT = calcGtCoverage(d.salespeopleBySeg[s], d.distributorMargin, d.retailerMargin, d.creditDays, strikeMult);
        const cs = segChannelShares[s];
        availability[f][s] = (cs.GT || 0) * covGT + (cs.MT || 0) * covMT + (cs.EC || 0) * covEC + (cs.QC || 0) * covQC;
        channelCov[f][s] = { GT: covGT, MT: covMT, EC: covEC, QC: covQC };
      }
    }

    // Step 6: Segment Demand
    const segTotalDemand = Array(numSegs).fill(0);
    const segDemandBeforeComp = Array(numSegs).fill(0);
    const roundNoise = Array(numSegs).fill(0);
    for (let s = 0; s < numSegs; s++) {
      const seg = segments[s];
      let pBarNum = 0, pBarDen = 0;
      for (let f = 0; f < numFirms; f++) {
        const d = decisions[f];
        const ppV = d.priceV * (1 - d.discountV), ppP = d.priceP * (1 - d.discountP);
        const wV = t === 0 ? 1 : firms[f].sharesV[s], wP = t === 0 ? 1 : firms[f].sharesP[s];
        pBarNum += ppV * wV + ppP * wP;
        pBarDen += wV + wP;
      }
      const pBar = pBarDen > 0 ? pBarNum / pBarDen : seg.refPrice;
      let catAd = 1;
      if (t > 0 && state.market.round0EffAdBySeg && state.market.round0EffAdBySeg[s] > 0) {
        catAd = clip(
          Math.pow(Math.max(0.01, effAdSpendBySeg[s] / state.market.round0EffAdBySeg[s]), CFG.demandAndChoice.categoryAdPower),
          CFG.demandAndChoice.categoryAdMin,
          CFG.demandAndChoice.categoryAdMax
        );
      }
      const eps = opts.fixedNoiseBySeg && typeof opts.fixedNoiseBySeg[s] === "number"
        ? opts.fixedNoiseBySeg[s]
        : rng.nextRange(-CFG.demandAndChoice.demandNoise, CFG.demandAndChoice.demandNoise);
      roundNoise[s] = eps;

      const dem = seg.baseDemand * Math.pow(1 + seg.growth, t) * (ruralDemandMult[s] * allDemandMult[s]) *
        Math.pow(pBar / seg.refPrice, CFG.demandAndChoice.overallPriceElasticity) * catAd * (1 + eps);
      segDemandBeforeComp[s] = dem;
      segTotalDemand[s] = dem * (1 - newCompReduction[s]);
    }

    // Step 7: Buyer Choice and Share
    const targetSharesV = Array.from({ length: numFirms }, () => Array(numSegs).fill(0));
    const targetSharesP = Array.from({ length: numFirms }, () => Array(numSegs).fill(0));
    const sharesV = Array.from({ length: numFirms }, () => Array(numSegs).fill(0));
    const sharesP = Array.from({ length: numFirms }, () => Array(numSegs).fill(0));
    const considerationV = Array.from({ length: numFirms }, () => Array(numSegs).fill(0));
    const considerationP = Array.from({ length: numFirms }, () => Array(numSegs).fill(0));
    const prodSegDemandV = Array.from({ length: numFirms }, () => Array(numSegs).fill(0));
    const prodSegDemandP = Array.from({ length: numFirms }, () => Array(numSegs).fill(0));
    const prodSegDemandNoLoyaltyV = Array.from({ length: numFirms }, () => Array(numSegs).fill(0));
    const prodSegDemandNoLoyaltyP = Array.from({ length: numFirms }, () => Array(numSegs).fill(0));

    for (let s = 0; s < numSegs; s++) {
      const seg = segments[s];
      const effAccV = seg.accPriceV * accPriceMult[s], effMaxV = seg.maxPriceV * accPriceMult[s];
      const effAccP = seg.accPriceP * accPriceMult[s], effMaxP = seg.maxPriceP * accPriceMult[s];
      const effBeta = seg.beta * betaMult[s];
      const pullV = Array(numFirms).fill(0), pullP = Array(numFirms).fill(0);
      const basePullArrV = Array(numFirms).fill(0), basePullArrP = Array(numFirms).fill(0);
      let pullSum = 0;

      for (let f = 0; f < numFirms; f++) {
        const firm = firms[f], d = decisions[f];
        const ppV = d.priceV * (1 - d.discountV), ppP = d.priceP * (1 - d.discountP);
        const pScoreV = calcPriceScore(ppV, effAccV, effMaxV, effBeta);
        const pScoreP = calcPriceScore(ppP, effAccP, effMaxP, effBeta);
        const qSigV = calcQualitySignal(d.priceV, effAccV, effMaxV, seg.hasQualitySignal);
        const qSigP = calcQualitySignal(d.priceP, effAccP, effMaxP, seg.hasQualitySignal);
        const prodScoreV = calcProductScore(qSeenV[f], seg.qualityWanted, seg.gamma, qSigV);
        const prodScoreP = calcProductScore(qSeenP[f], seg.qualityWanted, seg.gamma, qSigP);
        const loyV = t === 0 ? 1 : calcLoyalty(ppV, firm.lastPricePaidV);
        const loyP = t === 0 ? 1 : calcLoyalty(ppP, firm.lastPricePaidP);

        const consV = awarenessV[f][s] * availability[f][s];
        const consP = awarenessP[f][s] * availability[f][s];
        considerationV[f][s] = consV;
        considerationP[f][s] = consP;

        const basePullV = consV * pScoreV * prodScoreV * (1 + CFG.demandAndChoice.dealBoost * d.discountV);
        const basePullP = consP * pScoreP * prodScoreP * (1 + CFG.demandAndChoice.dealBoost * d.discountP);
        basePullArrV[f] = basePullV;
        basePullArrP[f] = basePullP;
        pullV[f] = basePullV * loyV;
        pullP[f] = basePullP * loyP;
        pullSum += pullV[f] + pullP[f];
      }

      for (let f = 0; f < numFirms; f++) {
        const rawShareV = pullSum > 0 ? pullV[f] / pullSum : 1 / (2 * numFirms);
        const rawShareP = pullSum > 0 ? pullP[f] / pullSum : 1 / (2 * numFirms);
        targetSharesV[f][s] = rawShareV;
        targetSharesP[f][s] = rawShareP;

        const dNoLoyV = pullSum - pullV[f] + basePullArrV[f];
        const dNoLoyP = pullSum - pullP[f] + basePullArrP[f];
        const rawNoLoyV = dNoLoyV > 0 ? basePullArrV[f] / dNoLoyV : 1 / (2 * numFirms);
        const rawNoLoyP = dNoLoyP > 0 ? basePullArrP[f] / dNoLoyP : 1 / (2 * numFirms);

        const wLast = CFG.demandAndChoice.shareSmoothingLast;
        const wNew = CFG.demandAndChoice.shareSmoothingNew;
        sharesV[f][s] = t === 0 ? rawShareV : wLast * firms[f].sharesV[s] + wNew * rawShareV;
        sharesP[f][s] = t === 0 ? rawShareP : wLast * firms[f].sharesP[s] + wNew * rawShareP;

        const noLoyV = t === 0 ? rawNoLoyV : wLast * firms[f].sharesV[s] + wNew * rawNoLoyV;
        const noLoyP = t === 0 ? rawNoLoyP : wLast * firms[f].sharesP[s] + wNew * rawNoLoyP;

        prodSegDemandV[f][s] = segTotalDemand[s] * sharesV[f][s] * healthScareMult;
        prodSegDemandP[f][s] = segTotalDemand[s] * sharesP[f][s];
        prodSegDemandNoLoyaltyV[f][s] = segTotalDemand[s] * noLoyV * healthScareMult;
        prodSegDemandNoLoyaltyP[f][s] = segTotalDemand[s] * noLoyP;
      }
    }

    const totalDemandV = Array(numFirms).fill(0), totalDemandP = Array(numFirms).fill(0);
    const buyersLostPriceRiseV = Array(numFirms).fill(0), buyersLostPriceRiseP = Array(numFirms).fill(0);
    const channelMixV = Array(numFirms), channelMixP = Array(numFirms);

    for (let f = 0; f < numFirms; f++) {
      const chV = { GT: 0, MT: 0, EC: 0, QC: 0 }, chP = { GT: 0, MT: 0, EC: 0, QC: 0 };
      let noLoySumV = 0, noLoySumP = 0;
      for (let s = 0; s < numSegs; s++) {
        totalDemandV[f] += prodSegDemandV[f][s];
        totalDemandP[f] += prodSegDemandP[f][s];
        noLoySumV += prodSegDemandNoLoyaltyV[f][s];
        noLoySumP += prodSegDemandNoLoyaltyP[f][s];
        const cs = segChannelShares[s], cov = channelCov[f][s];
        const wGT = (cs.GT || 0) * cov.GT, wMT = (cs.MT || 0) * cov.MT;
        const wEC = (cs.EC || 0) * cov.EC, wQC = (cs.QC || 0) * cov.QC;
        const wSum = wGT + wMT + wEC + wQC || 1;
        chV.GT += prodSegDemandV[f][s] * (wGT / wSum); chV.MT += prodSegDemandV[f][s] * (wMT / wSum);
        chV.EC += prodSegDemandV[f][s] * (wEC / wSum); chV.QC += prodSegDemandV[f][s] * (wQC / wSum);
        chP.GT += prodSegDemandP[f][s] * (wGT / wSum); chP.MT += prodSegDemandP[f][s] * (wMT / wSum);
        chP.EC += prodSegDemandP[f][s] * (wEC / wSum); chP.QC += prodSegDemandP[f][s] * (wQC / wSum);
      }
      const d = decisions[f];
      const ppV = d.priceV * (1 - d.discountV), ppP = d.priceP * (1 - d.discountP);
      const jumpV = t > 0 && firms[f].lastPricePaidV > 0 ? ppV / firms[f].lastPricePaidV - 1 : 0;
      const jumpP = t > 0 && firms[f].lastPricePaidP > 0 ? ppP / firms[f].lastPricePaidP - 1 : 0;
      buyersLostPriceRiseV[f] = jumpV > CFG.demandAndChoice.loyaltyFreeRise ? Math.max(0, noLoySumV - totalDemandV[f]) : 0;
      buyersLostPriceRiseP[f] = jumpP > CFG.demandAndChoice.loyaltyFreeRise ? Math.max(0, noLoySumP - totalDemandP[f]) : 0;

      const sumV = chV.GT + chV.MT + chV.EC + chV.QC || 1;
      const sumP = chP.GT + chP.MT + chP.EC + chP.QC || 1;
      channelMixV[f] = { GT: chV.GT / sumV, MT: chV.MT / sumV, EC: chV.EC / sumV, QC: chV.QC / sumV };
      channelMixP[f] = { GT: chP.GT / sumP, MT: chP.MT / sumP, EC: chP.EC / sumP, QC: chP.QC / sumP };
    }

    // Step 8: Production and Overtime
    const activePlants = Array(numFirms).fill(0), capacity = Array(numFirms).fill(0);
    const producedV = Array(numFirms).fill(0), producedP = Array(numFirms).fill(0);
    const overtimeUnits = Array(numFirms).fill(0);
    const availUnitsV = Array(numFirms).fill(0), availUnitsP = Array(numFirms).fill(0);

    for (let f = 0; f < numFirms; f++) {
      const firm = firms[f], d = decisions[f];
      let plantsNow = firm.initialPlants;
      for (const order of firm.plantOrders) if (order.arrivalRound <= t) plantsNow += order.count;
      activePlants[f] = plantsNow;
      capacity[f] = calcCapacity(plantsNow);
      const maxCap = capacity[f] * (1 + CFG.costsAndFinance.overtimeMaxRatio);

      let reqV = t === 0 ? totalDemandV[f] : d.prodV;
      let reqP = t === 0 ? totalDemandP[f] : d.prodP;
      const reqTotal = reqV + reqP;
      if (reqTotal > maxCap && reqTotal > 0) {
        const scale = maxCap / reqTotal;
        reqV *= scale;
        reqP *= scale;
      }
      producedV[f] = reqV;
      producedP[f] = reqP;
      overtimeUnits[f] = Math.max(0, reqV + reqP - capacity[f]);
      availUnitsV[f] = firm.stockUnitsV + reqV;
      availUnitsP[f] = firm.stockUnitsP + reqP;
    }

    // Step 9: Sales and Spillover
    const initialSoldV = Array(numFirms), initialSoldP = Array(numFirms);
    const unmetV = Array(numFirms), unmetP = Array(numFirms);
    const spareV = Array(numFirms), spareP = Array(numFirms);
    const spilloverV = Array(numFirms).fill(0), spilloverP = Array(numFirms).fill(0);

    for (let f = 0; f < numFirms; f++) {
      initialSoldV[f] = Math.min(totalDemandV[f], availUnitsV[f]);
      initialSoldP[f] = Math.min(totalDemandP[f], availUnitsP[f]);
      unmetV[f] = Math.max(0, totalDemandV[f] - availUnitsV[f]);
      unmetP[f] = Math.max(0, totalDemandP[f] - availUnitsP[f]);
      spareV[f] = Math.max(0, availUnitsV[f] - totalDemandV[f]);
      spareP[f] = Math.max(0, availUnitsP[f] - totalDemandP[f]);
    }

    for (let s = 0; s < numSegs; s++) {
      let shortPool = 0;
      for (let f = 0; f < numFirms; f++) {
        if (unmetV[f] > 0 && totalDemandV[f] > 0) shortPool += unmetV[f] * (prodSegDemandV[f][s] / totalDemandV[f]);
        if (unmetP[f] > 0 && totalDemandP[f] > 0) shortPool += unmetP[f] * (prodSegDemandP[f][s] / totalDemandP[f]);
      }
      shortPool *= CFG.demandAndChoice.spilloverRate;
      if (shortPool <= 0) continue;

      let eligSum = 0;
      for (let f = 0; f < numFirms; f++) {
        if (unmetV[f] === 0 && spareV[f] > 0) eligSum += prodSegDemandV[f][s];
        if (unmetP[f] === 0 && spareP[f] > 0) eligSum += prodSegDemandP[f][s];
      }
      if (eligSum <= 0) continue;

      for (let f = 0; f < numFirms; f++) {
        if (unmetV[f] === 0 && spareV[f] > 0) {
          const alloc = Math.min(spareV[f], shortPool * (prodSegDemandV[f][s] / eligSum));
          spilloverV[f] += alloc; spareV[f] -= alloc;
        }
        if (unmetP[f] === 0 && spareP[f] > 0) {
          const alloc = Math.min(spareP[f], shortPool * (prodSegDemandP[f][s] / eligSum));
          spilloverP[f] += alloc; spareP[f] -= alloc;
        }
      }
    }

    // Steps 10–13: Revenue, Costs, Profit, Cash, Carry Forward
    const roundRecords = [];
    for (let f = 0; f < numFirms; f++) {
      const firm = firms[f], d = decisions[f];
      const cf = CFG.costsAndFinance, distCfg = CFG.distribution;

      const openingStockUnitsV = firm.stockUnitsV, openingStockUnitsP = firm.stockUnitsP;
      const openingCash = firm.cash, openingReceivables = firm.receivables;
      const openingPayables = firm.payables, openingEmergencyLoan = firm.emergencyLoan;

      const soldV = initialSoldV[f] + spilloverV[f];
      const soldP = initialSoldP[f] + spilloverP[f];
      const ppV = d.priceV * (1 - d.discountV), ppP = d.priceP * (1 - d.discountP);

      const revPaidV = soldV * ppV, revPaidP = soldP * ppP;
      const revPaidTotal = revPaidV + revPaidP;
      const grossRevList = soldV * d.priceV + soldP * d.priceP;
      const discountCost = grossRevList - revPaidTotal;

      const revByChannel = {
        GT: revPaidV * channelMixV[f].GT + revPaidP * channelMixP[f].GT,
        MT: revPaidV * channelMixV[f].MT + revPaidP * channelMixP[f].MT,
        EC: revPaidV * channelMixV[f].EC + revPaidP * channelMixP[f].EC,
        QC: revPaidV * channelMixV[f].QC + revPaidP * channelMixP[f].QC
      };

      const dedGT = revByChannel.GT * d.gtMargin;
      const dedMT = revByChannel.MT * d.mtMargin;
      const dedEC = hasEC ? revByChannel.EC * distCfg.platformCommission.EC : 0;
      const dedQC = hasQC ? revByChannel.QC * distCfg.platformCommission.QC : 0;
      const tradeDeductions = dedGT + dedMT + dedEC + dedQC;
      const netRevenue = (revPaidTotal - tradeDeductions) * taxRevMult;

      const dedRateV = channelMixV[f].GT * d.gtMargin + channelMixV[f].MT * d.mtMargin +
        (hasEC ? channelMixV[f].EC * distCfg.platformCommission.EC : 0) + (hasQC ? channelMixV[f].QC * distCfg.platformCommission.QC : 0);
      const dedRateP = channelMixP[f].GT * d.gtMargin + channelMixP[f].MT * d.mtMargin +
        (hasEC ? channelMixP[f].EC * distCfg.platformCommission.EC : 0) + (hasQC ? channelMixP[f].QC * distCfg.platformCommission.QC : 0);
      const contribPerUnitV = ppV * (1 - dedRateV) * taxRevMult - unitCostV[f];
      const contribPerUnitP = ppP * (1 - dedRateP) * taxRevMult - unitCostP[f];

      const prodSpendV = producedV[f] * unitCostV[f], prodSpendP = producedP[f] * unitCostP[f];
      const prodSpendTotal = prodSpendV + prodSpendP;
      const wAvgCostV = availUnitsV[f] > 0 ? (firm.stockValueV + prodSpendV) / availUnitsV[f] : unitCostV[f];
      const wAvgCostP = availUnitsP[f] > 0 ? (firm.stockValueP + prodSpendP) / availUnitsP[f] : unitCostP[f];
      const cogs = soldV * wAvgCostV + soldP * wAvgCostP;

      const closingStockUnitsV = Math.max(0, availUnitsV[f] - soldV);
      const closingStockUnitsP = Math.max(0, availUnitsP[f] - soldP);
      const closingStockValueV = closingStockUnitsV * wAvgCostV;
      const closingStockValueP = closingStockUnitsP * wAvgCostP;
      const closingStockValueTotal = closingStockValueV + closingStockValueP;

      const totalProduced = producedV[f] + producedP[f];
      const avgProdUnitCost = totalProduced > 0 ? prodSpendTotal / totalProduced : 0;
      const overtimeCost = calcOvertimeCost(totalProduced, capacity[f], avgProdUnitCost);

      const segKey = numSegs === 4 ? 4 : 6;
      let researchCost = 0;
      if (d.reportsBought.market) researchCost += CFG.reports.fees.market[segKey];
      if (d.reportsBought.survey) researchCost += CFG.reports.fees.survey[segKey];
      if (d.reportsBought.competitor) researchCost += CFG.reports.fees.competitor[segKey];

      const marketingCost = d.adBudgetV + d.adBudgetP +
        (hasEC ? distCfg.listingFees.EC : 0) + (hasQC ? distCfg.listingFees.QC : 0) + researchCost;

      const spDiff = Math.abs(d.salespeopleTotal - firm.salespeopleTotal);
      const salesForceCost = d.salespeopleTotal * cf.salespersonSalary +
        (t === 0 ? 0 : spDiff * cf.salespersonSalary * cf.hireFireCostMult);
      const holdingCost = cf.holdingCostRate * closingStockValueTotal;

      let depreciatingPlants = firm.initialPlants;
      for (const order of firm.plantOrders) {
        if (order.arrivalRound <= t && t - order.arrivalRound < cf.plantLifeQuarters) depreciatingPlants += order.count;
      }
      const plantsRunningCost = activePlants[f] * cf.plantRunningCost;
      const plantsDepreciation = depreciatingPlants * (cf.plantPrice / cf.plantLifeQuarters);
      const plantsCost = plantsRunningCost + plantsDepreciation;
      const overheadsCost = firm.fixedOverheads;

      const netRevByChannel = {
        GT: (revByChannel.GT - dedGT) * taxRevMult,
        MT: (revByChannel.MT - dedMT) * taxRevMult,
        EC: (revByChannel.EC - dedEC) * taxRevMult,
        QC: (revByChannel.QC - dedQC) * taxRevMult
      };
      const gtDays = isHard ? d.creditDays : cf.receivableDays.GT;
      const gtReceivables = netRevByChannel.GT * (gtDays / 90);
      const newReceivables = gtReceivables +
        netRevByChannel.MT * (cf.receivableDays.MT / 90) +
        netRevByChannel.EC * (cf.receivableDays.EC / 90) +
        netRevByChannel.QC * (cf.receivableDays.QC / 90);

      const badDebtsCost = isHard ? calcBadDebts(gtReceivables, d.creditDays) : 0;
      const totalOperatingCosts = cogs + overtimeCost + marketingCost + salesForceCost + holdingCost + plantsCost + overheadsCost + badDebtsCost;
      const operatingProfit = netRevenue - totalOperatingCosts;

      let cashNow = openingCash;
      let emergencyLoan = openingEmergencyLoan;
      let emergencyLoanRepaid = 0, emergencyLoanDrawn = 0;

      if (emergencyLoan > 0 && cashNow > 0) {
        const autoRepay = Math.min(cashNow, emergencyLoan);
        cashNow -= autoRepay; emergencyLoan -= autoRepay; emergencyLoanRepaid += autoRepay;
      }

      const interestNet = firm.loans * cf.loanInterestRate + emergencyLoan * cf.emergencyLoanInterestRate - cashNow * cf.cashInterestRate;
      const profitBeforeTax = operatingProfit - interestNet;
      const tax = profitBeforeTax > 0 ? profitBeforeTax * cf.taxRate : 0;
      const netProfit = profitBeforeTax - tax;

      let loans = firm.loans, borrowing = 0, repayment = 0;
      if (isHard && t >= 1) {
        if (d.loanDelta > 0) {
          borrowing = Math.min(d.loanDelta, Math.max(0, cf.loanLimitRevenueMult * firm.lastNetRevenue - loans));
          loans += borrowing;
        } else if (d.loanDelta < 0) {
          repayment = Math.min(-d.loanDelta, loans);
          loans -= repayment;
        }
      }

      const newPayables = (prodSpendTotal + overtimeCost) * (cf.payableDays / 90);
      const cashOut = prodSpendTotal + overtimeCost + marketingCost + salesForceCost + holdingCost +
        plantsRunningCost + overheadsCost + d.newPlants * cf.plantPrice + interestNet + tax + badDebtsCost;

      if (t === 0) {
        cashNow = cashNow + netRevenue - cashOut;
      } else {
        cashNow = cashNow + netRevenue - cashOut + borrowing - repayment - (newReceivables - openingReceivables) + (newPayables - openingPayables);
      }

      if (emergencyLoan > 0 && cashNow > 0) {
        const repayEmerg = Math.min(cashNow, emergencyLoan);
        cashNow -= repayEmerg; emergencyLoan -= repayEmerg; emergencyLoanRepaid += repayEmerg;
      }
      if (cashNow < 0) {
        emergencyLoanDrawn = -cashNow;
        emergencyLoan += emergencyLoanDrawn;
        cashNow = 0;
      }

      if (d.newPlants > 0) {
        firm.plantOrders.push({ orderedRound: t, arrivalRound: t + cf.plantBuildRounds, count: d.newPlants });
      }

      firm.awarenessV = awarenessV[f]; firm.awarenessP = awarenessP[f];
      firm.sharesV = sharesV[f]; firm.sharesP = sharesP[f];
      firm.lastListPriceV = d.priceV; firm.lastListPriceP = d.priceP;
      firm.lastPricePaidV = ppV; firm.lastPricePaidP = ppP;
      firm.lastDiscountV = d.discountV; firm.lastDiscountP = d.discountP;
      firm.lastAdBudgetV = d.adBudgetV; firm.lastAdBudgetP = d.adBudgetP;
      firm.lastMediaSplitV = d.mediaSplitV; firm.lastMediaSplitP = d.mediaSplitP;
      firm.lastQualityV = d.qualityV; firm.lastQualityP = d.qualityP;
      firm.salespeopleTotal = d.salespeopleTotal; firm.ruralShare = d.ruralShare;
      firm.gtMargin = d.gtMargin; firm.mtMargin = d.mtMargin; firm.creditDays = d.creditDays;
      firm.stockUnitsV = closingStockUnitsV; firm.stockUnitsP = closingStockUnitsP;
      firm.stockValueV = closingStockValueV; firm.stockValueP = closingStockValueP;
      firm.cash = cashNow; firm.loans = loans; firm.emergencyLoan = emergencyLoan;
      firm.receivables = newReceivables; firm.payables = newPayables;
      firm.lastNetRevenue = netRevenue; firm.lastDemandV = totalDemandV[f]; firm.lastDemandP = totalDemandP[f];
      firm.lastSoldV = soldV; firm.lastSoldP = soldP;
      firm.lastOperatingProfit = operatingProfit; firm.lastTotalCosts = totalOperatingCosts;
      if (t >= 1) firm.cumProfit += netProfit;

      roundRecords.push({
        firmId: firm.id,
        firmName: firm.name,
        decisions: structuredClone(d),
        prices: { listV: d.priceV, listP: d.priceP, paidV: ppV, paidP: ppP, discountV: d.discountV, discountP: d.discountP },
        products: {
          V: { openingStock: openingStockUnitsV, demand: totalDemandV[f], produced: producedV[f], sold: soldV, short: unmetV[f], spilloverGained: spilloverV[f], stockLeft: closingStockUnitsV, unitCost: unitCostV[f], contribPerUnit: contribPerUnitV, buyersLostPriceRise: buyersLostPriceRiseV[f] },
          P: { openingStock: openingStockUnitsP, demand: totalDemandP[f], produced: producedP[f], sold: soldP, short: unmetP[f], spilloverGained: spilloverP[f], stockLeft: closingStockUnitsP, unitCost: unitCostP[f], contribPerUnit: contribPerUnitP, buyersLostPriceRise: buyersLostPriceRiseP[f] }
        },
        pnl: {
          grossRevenueList: grossRevList, discountCost, revenuePaid: revPaidTotal, tradeDeductions, netRevenue,
          cogs, overtime: overtimeCost, marketing: marketingCost, researchCost, salesForce: salesForceCost,
          holding: holdingCost, plantsRunning: plantsRunningCost, plantsDepreciation, plants: plantsCost,
          overheads: overheadsCost, badDebts: badDebtsCost, operatingProfit, interest: interestNet, tax, netProfit, cumProfit: firm.cumProfit
        },
        operations: {
          activePlants: activePlants[f], capacity: capacity[f], overtimeUnits: overtimeUnits[f],
          openingCash, cashOut, borrowing, repayment, openingReceivables, receivables: newReceivables,
          openingPayables, payables: newPayables, openingEmergencyLoan, emergencyLoanRepaid, emergencyLoanDrawn,
          cash: cashNow, loans, emergencyLoan, gtReceivables
        },
        metricsBySeg: {
          awarenessV: awarenessV[f], awarenessP: awarenessP[f], availability: availability[f],
          considerationV: considerationV[f], considerationP: considerationP[f],
          targetSharesV: targetSharesV[f], targetSharesP: targetSharesP[f],
          sharesV: sharesV[f], sharesP: sharesP[f],
          segDemandV: prodSegDemandV[f], segDemandP: prodSegDemandP[f]
        }
      });
    }

    if (t === 0) state.market.round0EffAdBySeg = effAdSpendBySeg;
    state.history[t] = {
      round: t,
      marketSizeUnits: segTotalDemand.reduce((a, b) => a + b, 0),
      segTotalDemand, segDemandBeforeComp, roundNoise, priceWarFirms, firms: roundRecords
    };
    state.round = t + 1;
    return { state, rngState: rng.getState() };
  }

  return {
    createRng, clip, calcPriceScore, calcQualitySignal, calcProductScore, calcLoyalty,
    calcMediaFit, calcNewAwareness, calcAwareness, calcCreditMultiplier, calcGtCoverage,
    calcMtCoverage, calcUnitCost, calcCapacity, calcOvertimeCost, calcBadDebts,
    getShockStrength, splitSalespeople, stepRound
  };
})();
