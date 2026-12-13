// config.js — All parameters and constants for Company Game (Pilot)
// Every number from the specification lives here so values can be tuned without touching formulas.

window.GAME_CONFIG = {
  // Google Apps Script Web App URL (paste your deployed URL here in Stage 5)
  appsScriptUrl: "https://script.google.com/macros/s/AKfycbz9NBliHhYSBIbrG1GqgYIJqXvroTBPwBGJg7Su4N5kfDewZlCSa66Jq7E0Ao4Bmh6v/exec",

  // Level definitions
  levels: {
    easy: {
      id: "easy",
      label: "Easy",
      defaultRounds: 3,
      segmentCount: 4,
      channels: ["GT", "MT"],
      decisionsCount: 12,
      shocksRange: [0, 0],
      inheritedMistakes: 3,
      startingPlantsOptions: [12]
    },
    medium: {
      id: "medium",
      label: "Medium",
      defaultRounds: 4,
      segmentCount: 6,
      channels: ["GT", "MT", "EC"],
      decisionsCount: 16,
      shocksRange: [1, 1],
      inheritedMistakes: 2,
      startingPlantsOptions: [12]
    },
    hard: {
      id: "hard",
      label: "Hard",
      defaultRounds: 5,
      segmentCount: 6,
      channels: ["GT", "MT", "EC", "QC"],
      decisionsCount: 19,
      shocksRange: [2, 3],
      inheritedMistakes: 2,
      startingPlantsOptions: [10, 11, 12]
    }
  },

  allowedRounds: [3, 4, 5],

  // Base 6 segments (Medium & Hard)
  baseSegments: [
    {
      code: "UL",
      name: "Urban Low",
      isRural: false,
      baseDemand: 8300000, // 83,00,000 units/quarter
      growth: 0.008,
      refPrice: 20,
      accPriceV: 19,
      maxPriceV: 26,
      accPriceP: 25,
      maxPriceP: 32,
      beta: 4.0,
      qualityWanted: 4,
      gamma: 0.15,
      hasQualitySignal: false,
      mediaReach: { tv: 0.80, print: 0.30, digital: 0.60 },
      channelShares: { GT: 0.82, MT: 0.12, EC: 0.02, QC: 0.04 }
    },
    {
      code: "UM",
      name: "Urban Middle",
      isRural: false,
      baseDemand: 8300000, // 83,00,000
      growth: 0.009,
      refPrice: 28,
      accPriceV: 22,
      maxPriceV: 30,
      accPriceP: 34,
      maxPriceP: 46,
      beta: 3.0,
      qualityWanted: 6,
      gamma: 0.25,
      hasQualitySignal: false,
      mediaReach: { tv: 0.80, print: 0.50, digital: 0.75 },
      channelShares: { GT: 0.74, MT: 0.16, EC: 0.025, QC: 0.075 }
    },
    {
      code: "UH",
      name: "Urban High",
      isRural: false,
      baseDemand: 4200000, // 42,00,000
      growth: 0.011,
      refPrice: 45,
      accPriceV: 25,
      maxPriceV: 35,
      accPriceP: 45,
      maxPriceP: 65,
      beta: 1.5,
      qualityWanted: 8,
      gamma: 0.40,
      hasQualitySignal: true,
      mediaReach: { tv: 0.60, print: 0.50, digital: 0.90 },
      channelShares: { GT: 0.58, MT: 0.24, EC: 0.045, QC: 0.135 }
    },
    {
      code: "RL",
      name: "Rural Low",
      isRural: true,
      baseDemand: 6400000, // 64,00,000
      growth: 0.017,
      refPrice: 18,
      accPriceV: 17,
      maxPriceV: 23,
      accPriceP: 21,
      maxPriceP: 27,
      beta: 4.5,
      qualityWanted: 4,
      gamma: 0.12,
      hasQualitySignal: false,
      mediaReach: { tv: 0.70, print: 0.20, digital: 0.40 },
      channelShares: { GT: 0.95, MT: 0.03, EC: 0.015, QC: 0.005 }
    },
    {
      code: "RM",
      name: "Rural Middle",
      isRural: true,
      baseDemand: 4400000, // 44,00,000
      growth: 0.019,
      refPrice: 24,
      accPriceV: 20,
      maxPriceV: 27,
      accPriceP: 27,
      maxPriceP: 35,
      beta: 3.5,
      qualityWanted: 5,
      gamma: 0.20,
      hasQualitySignal: false,
      mediaReach: { tv: 0.75, print: 0.30, digital: 0.50 },
      channelShares: { GT: 0.93, MT: 0.04, EC: 0.02, QC: 0.01 }
    },
    {
      code: "RH",
      name: "Rural High",
      isRural: true,
      baseDemand: 1900000, // 19,00,000
      growth: 0.021,
      refPrice: 38,
      accPriceV: 23,
      maxPriceV: 32,
      accPriceP: 38,
      maxPriceP: 52,
      beta: 2.0,
      qualityWanted: 7,
      gamma: 0.35,
      hasQualitySignal: true,
      mediaReach: { tv: 0.60, print: 0.40, digital: 0.65 },
      channelShares: { GT: 0.88, MT: 0.06, EC: 0.04, QC: 0.02 }
    }
  ],

  // Easy level segment merge definitions
  easySegmentGroups: [
    { code: "ULM", name: "Urban Low + Middle", isRural: false, members: ["UL", "UM"], hasQualitySignal: false },
    { code: "UH", name: "Urban High", isRural: false, members: ["UH"], hasQualitySignal: true },
    { code: "RL", name: "Rural Low", isRural: true, members: ["RL"], hasQualitySignal: false },
    { code: "RMH", name: "Rural Middle + High", isRural: true, members: ["RM", "RH"], hasQualitySignal: true }
  ],

  // Per-game random variation ranges
  variation: {
    baseDemandRange: [0.875, 1.125],
    sensitivityRange: [0.9, 1.1],
    betaMultiplier: 0.75, // All betas multiplied by 0.75
    priceFactorRange: [0.9, 1.1],
    minMaxToAcceptableRatio: 1.2,
    mediaReachRange: [0.9, 1.1],
    mediaReachCap: 0.95,
    channelShareRange: [0.9, 1.1],
    awarenessKRange: [0.875, 1.125],
    startFactorRange: [0.9, 1.1]
  },

  // Starting position (all 4 firms identical before m & mistakes)
  starting: {
    priceV: 20,
    priceP: 35,
    discountV: 0,
    discountP: 0,
    adBudgetV: 12000000, // ₹1.2 Cr
    adBudgetP: 8000000,  // ₹0.8 Cr
    mediaSplit: { tv: 0.50, print: 0.20, digital: 0.30 },
    qualityV: 5,
    qualityP: 7,
    salespeoplePerSegment: 13,
    gtMargin: 0.16,
    retailerShareOfGt: 10 / 16,
    distributorShareOfGt: 6 / 16,
    mtMargin: 0.15,
    creditDays: 12,
    cash: 100000000, // ₹10 Cr
    loans: 0,
    awarenessJitter: 0.03,
    round0MaxCapacityMult: 1.3
  },

  // Allowed input ranges per decision
  decisionRanges: {
    priceV: { min: 10, max: 40 },
    priceP: { min: 15, max: 80 },
    discountV: { min: 0, max: 0.25 },
    discountP: { min: 0, max: 0.25 },
    adBudgetV: { min: 0, max: 50000000 }, // 0 to 500 lakh
    adBudgetP: { min: 0, max: 50000000 }, // 0 to 500 lakh
    mediaSplit: { min: 0, max: 1 },
    prodV: { min: 0, max: Infinity },
    prodP: { min: 0, max: Infinity },
    qualityV: { min: 1, max: 10 },
    qualityP: { min: 1, max: 10 },
    salespeopleTotal: { min: 0, max: 300 },
    ruralShare: { min: 0, max: 1 },
    gtMargin: { min: 0.08, max: 0.30 },
    mtMargin: { min: 0.08, max: 0.30 },
    creditDays: { min: 0, max: 60 },
    newPlants: { min: 0, max: 3 },
    loanDelta: { min: -Infinity, max: Infinity }
  },

  // Demand and buyer choice parameters
  demandAndChoice: {
    overallPriceElasticity: -0.5,
    categoryAdPower: 0.05,
    categoryAdMin: 0.95,
    categoryAdMax: 1.05,
    demandNoise: 0.05,
    awarenessCeiling: 0.90,
    awarenessCap: 0.95,
    awarenessK: 4000000, // ₹40 lakh
    awarenessCarryover: 0.40,
    awarenessNewWeight: 0.60,
    shareSmoothingLast: 0.35,
    shareSmoothingNew: 0.65,
    spilloverRate: 0.50,
    loyaltyFreeRise: 0.05,
    loyaltyPenaltySlope: 1.5,
    loyaltyFloor: 0.50,
    belowAcceptableBonusMax: 0.50,
    aboveMaximumFallRate: 15,
    qualitySignalMax: 0.25,
    qualitySeenImmediateWeight: 0.40,
    qualitySeenLagWeight: 0.60,
    maxDiscount: 0.25,
    dealBoost: 1.5
  },

  // Distribution & trade channel parameters
  distribution: {
    salespeopleScale: 10,
    stdDistributorMargin: 0.06,
    stdRetailerMargin: 0.10,
    stdMtMargin: 0.15,
    marginPower: 0.25,
    marginCap: 1.2,
    coverageCaps: { GT: 0.95, MT: 0.90, EC: 0.95, QC: 0.95 },
    baseCoverage: { MT: 0.60, EC: 0.85, QC: 0.77 },
    creditMaxEffect: 0.15,
    creditScaleDays: 20,
    creditStdDays: 12,
    platformCommission: { EC: 0.15, QC: 0.20 },
    listingFees: { EC: 500000, QC: 800000 } // ₹5L, ₹8L
  },

  // Costs, production, working capital and finance
  costsAndFinance: {
    baseUnitCost: { V: 8, P: 14 },
    costPerQualityPoint: 0.08,
    baseQualityLevel: 5,
    salespersonSalary: 150000, // ₹1.5L per quarter
    hireFireCostMult: 0.50,
    holdingCostRate: 0.06,
    plantGrossCapacity: 1000000, // 10 lakh units
    plantEfficiency: 0.80,       // 8 lakh net capacity
    plantPrice: 20000000,        // ₹2 Cr
    plantLifeQuarters: 40,
    plantBuildRounds: 2,         // Ordered in round t -> active in round t+2
    plantRunningCost: 300000,    // ₹3L per quarter
    overtimeMaxRatio: 0.30,
    overtimeUnitCostMult: 0.10,
    overtimeShiftFixedCost: 500000, // ₹5L
    overheadBase: 18400000,      // ₹1.84 Cr
    overheadPlantOffset: 300000, // ₹3L per starting plant
    taxRate: 0.25,
    loanInterestRate: 0.03,
    loanLimitRevenueMult: 2,
    emergencyLoanInterestRate: 0.06,
    cashInterestRate: 0.015,
    receivableDays: { GT: 12, MT: 40, EC: 30, QC: 30 },
    payableDays: 45,
    badDebtRate: 0.03,
    badDebtGraceDays: 15,
    badDebtPeriodDays: 30
  },

  // Research reports
  reports: {
    fees: {
      market: { 4: 300000, 6: 400000 },
      survey: { 4: 200000, 6: 300000 },
      competitor: { 4: 300000, 6: 300000 }
    },
    noise: 0.10
  },

  // Shocks catalogue
  shocks: [
    {
      id: 1,
      key: "weak_monsoon",
      name: "Weak monsoon",
      minSize: -0.12,
      maxSize: -0.05,
      duration: "fading",
      hardOnly: false,
      oppositeId: 2,
      hint: "Reservoir levels in several states are well below last year's."
    },
    {
      id: 2,
      key: "good_monsoon",
      name: "Good monsoon",
      minSize: 0.03,
      maxSize: 0.08,
      duration: "fading",
      hardOnly: false,
      oppositeId: 1,
      hint: "Tractor dealers report record bookings ahead of the sowing season."
    },
    {
      id: 3,
      key: "raw_material_rise",
      name: "Raw material rise",
      minSize: 0.05,
      maxSize: 0.15,
      duration: "lasting",
      hardOnly: false,
      oppositeId: 4,
      hint: "New import tariffs announced on industrial inputs; the rupee weakens."
    },
    {
      id: 4,
      key: "raw_material_fall",
      name: "Raw material fall",
      minSize: -0.10,
      maxSize: -0.05,
      duration: "lasting",
      hardOnly: false,
      oppositeId: 3,
      hint: "Global commodity prices slide as demand cools in major economies."
    },
    {
      id: 5,
      key: "tax_increase",
      name: "Tax increase",
      minSize: 0.03,
      maxSize: 0.08,
      duration: "lasting",
      hardOnly: false,
      oppositeId: 6,
      hint: "GST council moves several household categories to a higher slab."
    },
    {
      id: 6,
      key: "tax_cut",
      name: "Tax cut",
      minSize: -0.08,
      maxSize: -0.03,
      duration: "lasting",
      hardOnly: false,
      oppositeId: 5,
      hint: "Government announces relief for everyday consumer goods."
    },
    {
      id: 7,
      key: "new_competitor",
      name: "New competitor",
      minSize: 0.03,
      maxSize: 0.10,
      duration: "lasting",
      hardOnly: false,
      oppositeId: null,
      hint: "A well-funded startup is hiring sales staff in several districts."
    },
    {
      id: 8,
      key: "qc_boom",
      name: "Quick commerce boom",
      minSize: 0.04,
      maxSize: 0.12,
      duration: "lasting",
      hardOnly: true,
      oppositeId: null,
      hint: "Delivery apps announce dark stores in 20 new cities."
    },
    {
      id: 9,
      key: "festive_surge",
      name: "Festive surge",
      minSize: 0.10,
      maxSize: 0.25,
      duration: "one_round",
      hardOnly: false,
      oppositeId: null,
      hint: "Wedding season dates cluster unusually this year; malls extend hours."
    },
    {
      id: 10,
      key: "distributor_strike",
      name: "Distributor strike",
      minSize: -0.40,
      maxSize: -0.15,
      duration: "one_round",
      hardOnly: false,
      oppositeId: null,
      hint: "Transporters' association calls a protest over new highway tolls."
    },
    {
      id: 11,
      key: "media_inflation",
      name: "Media cost inflation",
      minSize: 0.10,
      maxSize: 0.30,
      duration: "lasting",
      hardOnly: false,
      oppositeId: null,
      hint: "A major cricket tournament has booked out prime-time ad slots."
    },
    {
      id: 12,
      key: "health_scare",
      name: "Health or quality scare",
      minSize: -0.15,
      maxSize: -0.05,
      duration: "fading",
      hardOnly: false,
      oppositeId: null,
      hint: "A food safety regulator orders sampling of low-cost brands in the category."
    },
    {
      id: 13,
      key: "premiumisation",
      name: "Premiumisation",
      minSize: 0.05,
      maxSize: 0.12,
      duration: "lasting",
      hardOnly: false,
      oppositeId: null,
      hint: "Survey shows young urban buyers trading up across categories."
    },
    {
      id: 14,
      key: "economic_slowdown",
      name: "Economic slowdown",
      minSize: 0.10,
      maxSize: 0.25,
      duration: "two_rounds_then_half",
      hardOnly: false,
      oppositeId: null,
      hint: "Layoffs reported across IT firms; car sales dip for a third month."
    },
    {
      id: 15,
      key: "price_war",
      name: "Competitor price war",
      minSize: -0.20,
      maxSize: -0.10,
      duration: "two_rounds",
      hardOnly: false,
      oppositeId: null,
      hint: "Industry sources say one player is clearing stock aggressively."
    }
  ],

  // Inherited mistakes pool
  mistakes: {
    pool: [
      { key: "priceV", label: "Value price", highMult: 1.12, lowMult: 0.88, mediumHardOnly: false },
      { key: "priceP", label: "Premium price", highMult: 1.12, lowMult: 0.88, mediumHardOnly: false },
      { key: "adBudgets", label: "Ad budgets", highMult: 1.60, lowMult: 0.55, mediumHardOnly: false },
      { key: "salespeople", label: "Salespeople", highMult: 1.50, lowMult: 0.60, mediumHardOnly: false },
      { key: "mediaSplit", label: "Media split", wrongShareRange: [0.50, 0.70], mediumHardOnly: true }
    ],
    minProfitDropPct: 0.02
  },

  // Computer rivals strategy & decision rules (Stage 2)
  rivals: {
    strategyRanges: {
      priceTilt: [-0.08, 0.08],
      adPct: [0.06, 0.12],
      salesForceFactor: [0.85, 1.20],
      stockBuffer: [0.05, 0.15],
      creditDays: [8, 25],
      focusOptions: ["urban", "rural", "balanced"],
      focusWeightMatch: 1.4,
      focusWeightOther: 0.7,
      qualityTiltOptions: [-1, 0, 1],
      dealHabitOptions: [
        { key: "never", prob: 0.0 },
        { key: "occasional", prob: 0.10 },
        { key: "frequent", prob: 0.20 }
      ]
    },
    courseChangeCooldown: 3,
    courseChangeRedrawCount: 2,
    contribNetFactor: 0.84,
    priceDirStep: 0.03,
    marketAvgPullWeight: 0.30,
    unitCostRiseTrigger: 0.01,
    unitCostPassThrough: 0.50,
    tiltDriftStep: 0.02,
    tiltMaxAbs: 0.12,
    mediaNoise: 0.10,
    mediaScorePower: 3,
    qualityMaxStepPerRound: 1,
    priceFloorMarginKeep: 0.70, // unitCost / (0.84 * 0.70)
    gradualMoveWeight: 0.50,
    gradualCapPct: 0.15,
    gradualNoise: 0.05,
    clearStockThreshold: 0.20,
    clearStockDiscount: 0.10,
    habitDiscountRange: [0.05, 0.10],
    demandGrowthExpectation: 1.02,
    hardPlantDemandMult: 1.08,
    hardPlantMinCash: 40000000,   // ₹4 Cr
    loanRepayCashThreshold: 100000000, // ₹10 Cr
    rivalCutTrigger: 0.03,
    rivalCutMatchRatio: 0.50,
    leaderRiseTrigger: 0.03,
    leaderRiseFollowRatio: 0.50,
    hardExtraPriceDirStep: 0.03,
    stances: {
      durationRounds: 2,
      defensiveCashCostRatio: 0.25,
      defensiveMinPriceMult: 1.02,
      defensiveAdMult: 0.80,
      defensiveSalespeopleMult: 0.95,
      aggressiveShareDropTrigger: 0.003, // 0.3 percentage points
      aggressivePriceMult: 0.95,
      aggressiveAdMult: 1.20,
      aggressiveDiscount: 0.10,
      expandingDemandSalesRatio: 1.03,
      expandingMinCash: 50000000, // ₹5 Cr
      expandingExtraBuffer: 0.15,
      expandingAdMult: 1.10
    }
  }
};
