// Quarter Girth (Hoppus) Rule Calculator for Round Timber Logs
// Built for Hindustan Saw Mill & Wood Industries

import type {
  RoundLogOutputUnit,
  RoundLogInputUnitType,
  RoundLogItem,
  RoundLogTotals,
  GirthSlabType,
  MeasurementSheet
} from '../types/index.js';

export {
  type RoundLogOutputUnit,
  type RoundLogInputUnitType,
  type RoundLogItem,
  type RoundLogTotals,
  type GirthSlabType
};

export interface GirthSlabInfo {
  id: GirthSlabType;
  label: string; // 'Upto 23"', 'Above 24"', 'Above 36"', 'Above 48"', 'Above 60"', or custom 'Above <N>"'
  shortLabel: string;
  minGirthIn: number;
  maxGirthIn: number;
}

export const GIRTH_SLAB_LIST: GirthSlabInfo[] = [
  { id: 'upto_23', label: 'Upto 23"', shortLabel: '<=23"', minGirthIn: 0, maxGirthIn: 23 },
  { id: 'above_24', label: 'Above 24"', shortLabel: '24"-35"', minGirthIn: 24, maxGirthIn: 35.99 },
  { id: 'above_36', label: 'Above 36"', shortLabel: '36"-47"', minGirthIn: 36, maxGirthIn: 47.99 },
  { id: 'above_48', label: 'Above 48"', shortLabel: '48"-59"', minGirthIn: 48, maxGirthIn: 59.99 },
  { id: 'above_60', label: 'Above 60"', shortLabel: '>=60"', minGirthIn: 60, maxGirthIn: Infinity }
];

/** Builds a GirthSlabInfo object for a numeric custom "Above N\"" threshold. */
export function buildCustomAboveSlabInfo(threshold: number): GirthSlabInfo {
  const rounded = Math.round(threshold * 100) / 100;
  const numStr = Number.isInteger(rounded) ? String(rounded) : String(rounded);
  const id = `above_${numStr}` as GirthSlabType;
  const canonical = GIRTH_SLAB_LIST.find((s) => s.id === id);
  if (canonical) return canonical;
  return {
    id: id as `above_${number}`,
    label: `Above ${numStr}"`,
    shortLabel: `>=${numStr}"`,
    minGirthIn: rounded,
    maxGirthIn: Infinity
  };
}

/** Resolves GirthSlabInfo from a slabId string (standard or custom above_<number>). */
export function parseGirthSlabInfo(slabId: string, fallbackLabel?: string): GirthSlabInfo {
  const canonical = GIRTH_SLAB_LIST.find((s) => s.id === slabId);
  if (canonical) return canonical;
  const m = /^above_(\d+(?:\.\d+)?)$/.exec(String(slabId).trim());
  if (m) {
    return buildCustomAboveSlabInfo(parseFloat(m[1]));
  }
  return {
    id: slabId as GirthSlabType,
    label: fallbackLabel || slabId,
    shortLabel: fallbackLabel || slabId,
    minGirthIn: 999,
    maxGirthIn: Infinity
  };
}

/**
 * Returns the ordered slab list combining the standard 5 slabs with any custom "Above N\""
 * slabs present on the given round log items, sorted ascending by girth threshold.
 */
export function getEffectiveSlabList(items: RoundLogItem[]): GirthSlabInfo[] {
  const map = new Map<string, GirthSlabInfo>();
  for (const s of GIRTH_SLAB_LIST) {
    map.set(s.id, s);
  }
  for (const it of items || []) {
    if (typeof it.customAboveGirth === 'number' && Number.isFinite(it.customAboveGirth) && it.customAboveGirth > 0) {
      const info = buildCustomAboveSlabInfo(it.customAboveGirth);
      map.set(info.id, info);
    }
    const candidateId = it.slabId || (typeof it.slabOverride === 'string' ? it.slabOverride : undefined);
    if (candidateId && !map.has(candidateId)) {
      map.set(candidateId, parseGirthSlabInfo(candidateId, it.slabLabel));
    }
  }
  return Array.from(map.values()).sort((a, b) => a.minGirthIn - b.minGirthIn);
}

/**
 * Categorizes normalized girth in inches (G_in) into the standard or custom timber girth slab.
 */
export function getGirthSlab(
  girthInches: number,
  customAboveOrSlabId?: number | string
): GirthSlabInfo {
  if (typeof customAboveOrSlabId === 'number' && Number.isFinite(customAboveOrSlabId) && customAboveOrSlabId > 0) {
    return buildCustomAboveSlabInfo(customAboveOrSlabId);
  }
  if (typeof customAboveOrSlabId === 'string' && /^above_\d+(?:\.\d+)?$/.test(customAboveOrSlabId.trim())) {
    return buildCustomAboveSlabInfo(parseFloat(customAboveOrSlabId.trim().slice(6)));
  }
  if (girthInches <= 23) {
    return GIRTH_SLAB_LIST[0]; // Upto 23"
  } else if (girthInches < 36) {
    return GIRTH_SLAB_LIST[1]; // Above 24" (> 23 && < 36)
  } else if (girthInches < 48) {
    return GIRTH_SLAB_LIST[2]; // Above 36" (>= 36 && < 48)
  } else if (girthInches < 60) {
    return GIRTH_SLAB_LIST[3]; // Above 48" (>= 48 && < 60)
  } else {
    return GIRTH_SLAB_LIST[4]; // Above 60" (>= 60)
  }
}

/** Resolves effective slabId preserving any customAboveGirth or explicit slabOverride. */
function normalizeRoundLogSlabId(
  slabId: GirthSlabType | undefined,
  customAboveGirth?: number,
  slabOverride?: string
): GirthSlabType | undefined {
  if (typeof customAboveGirth === 'number' && Number.isFinite(customAboveGirth) && customAboveGirth > 0) {
    return buildCustomAboveSlabInfo(customAboveGirth).id;
  }
  if (typeof slabOverride === 'string' && /^above_\d+(?:\.\d+)?$/.test(slabOverride.trim())) {
    return buildCustomAboveSlabInfo(parseFloat(slabOverride.trim().slice(6))).id;
  }
  return slabId;
}

export const ROUND_LOG_INPUT_UNIT_OPTIONS: {
  id: RoundLogInputUnitType;
  label: string;
  pillLabel: string;
  girthUnit: string;
  lengthUnit: string;
  shortLabel: string;
  formulaDisplayCFT: string;
  formulaDisplayCBM: string;
}[] = [
  {
    id: 'girth_in_length_ft',
    label: 'Girth in inch × Length in ft',
    pillLabel: 'in × ft',
    girthUnit: 'in',
    lengthUnit: 'ft',
    shortLabel: 'G (in) × L (ft)',
    formulaDisplayCFT: 'CFT = ((G × G × L) ÷ 2304) × Pcs',
    formulaDisplayCBM: 'CBM = ((G × G × L) ÷ 81364.9921) × Pcs'
  },
  {
    id: 'girth_ft_length_ft',
    label: 'Girth in ft × Length in ft',
    pillLabel: 'ft × ft',
    girthUnit: 'ft',
    lengthUnit: 'ft',
    shortLabel: 'G (ft, in) × L (ft)',
    formulaDisplayCFT: 'CFT = ((G_total_ft² × L) ÷ 16) × Pcs',
    formulaDisplayCBM: 'CBM = ((G_total_ft² × L) ÷ 565.0347) × Pcs'
  },
  {
    id: 'girth_m_length_m',
    label: 'Girth in meter × Length in meter',
    pillLabel: 'm × m',
    girthUnit: 'm',
    lengthUnit: 'm',
    shortLabel: 'G (m) × L (m)',
    formulaDisplayCFT: 'CFT = (((G × G × L) ÷ 16) × 35.3147) × Pcs',
    formulaDisplayCBM: 'CBM = ((G × G × L) ÷ 16) × Pcs'
  },
  {
    id: 'girth_cm_length_cm',
    label: 'Girth in centimeter × Length in centimeter',
    pillLabel: 'cm × cm',
    girthUnit: 'cm',
    lengthUnit: 'cm',
    shortLabel: 'G (cm) × L (cm)',
    formulaDisplayCFT: 'CFT = ((G × G × L) ÷ 453069.5455) × Pcs',
    formulaDisplayCBM: 'CBM = ((G × G × L) ÷ 16000000) × Pcs'
  }
];

export function getRoundLogUnitConfig(inputUnit: RoundLogInputUnitType) {
  const found = ROUND_LOG_INPUT_UNIT_OPTIONS.find(opt => opt.id === inputUnit);
  return found || ROUND_LOG_INPUT_UNIT_OPTIONS[0];
}

export function getRoundLogUnitFormulaDescription(
  outputUnit: RoundLogOutputUnit,
  inputUnit: RoundLogInputUnitType
): string {
  const config = getRoundLogUnitConfig(inputUnit);
  return outputUnit === 'CFT' ? config.formulaDisplayCFT : config.formulaDisplayCBM;
}

export interface NormalizedRoundLogCalc {
  girthInches: number; // G_in
  girthFtInStr: string; // e.g. "5' 10\""
  cft: number; // total CFT volume for all pieces
  cbm: number; // total CBM volume for all pieces
  volume: number; // in outputUnit
  slab: GirthSlabInfo;
  pieces: number;
}

/** Formats girth in inches into clean `ft' in"` string with proper 12-inch rollover. */
export function formatRoundLogFtInGirth(girthInches: number, wholeInchesOnly = false): string {
  const gIn = Number.isFinite(girthInches) && girthInches > 0 ? girthInches : 0;
  if (wholeInchesOnly) {
    const whole = Math.round(gIn);
    const ft = Math.floor(whole / 12);
    const remIn = whole % 12;
    return `${ft}' ${remIn}"`;
  }
  let ft = Math.floor(gIn / 12);
  let remIn = Math.round((gIn % 12) * 10) / 10;
  if (remIn >= 12) {
    ft += Math.floor(remIn / 12);
    remIn = Math.round((remIn % 12) * 10) / 10;
  }
  return `${ft}' ${remIn}"`;
}

/**
 * Computes normalized dimensions, girth in inches, ft|in string, CFT, CBM, and girth slab
 * based on the exact user-specified formulas.
 */
export function computeRoundLogDimensions(params: {
  girth: number; // primary numeric value or feet part
  girthInPart?: number; // inch part when inputUnit is girth_ft_length_ft
  length: number;
  pieces: number;
  inputUnit: RoundLogInputUnitType;
  outputUnit: RoundLogOutputUnit;
  slabOverride?: number | string;
  customAboveGirth?: number;
}): NormalizedRoundLogCalc {
  const { girth, girthInPart = 0, length, pieces, inputUnit, outputUnit, slabOverride, customAboveGirth } = params;
  const p = pieces > 0 ? pieces : 1;
  const l = length > 0 ? length : 0;

  let gIn = 0;
  let gFtInStr = '';
  let cft = 0;
  let cbm = 0;

  switch (inputUnit) {
    case 'girth_ft_length_ft': {
      const gFt = girth > 0 ? girth : 0;
      const gInP = girthInPart > 0 ? girthInPart : 0;
      gIn = Math.round(((gFt * 12) + gInP) * 100) / 100;
      gFtInStr = `${gFt}' ${gInP}"`;
      const gTotalFt = gFt + (gInP / 12);
      cft = ((gTotalFt * gTotalFt * l) / 16) * p;
      cbm = ((gTotalFt * gTotalFt * l) / 565.0347) * p;
      break;
    }
    case 'girth_in_length_ft': {
      gIn = girth > 0 ? girth : 0;
      gFtInStr = formatRoundLogFtInGirth(gIn, false);
      cft = ((gIn * gIn * l) / 2304) * p;
      cbm = ((gIn * gIn * l) / 81364.9921) * p;
      break;
    }
    case 'girth_m_length_m': {
      const gM = girth > 0 ? girth : 0;
      gIn = Math.round(gM * 39.3701 * 100) / 100;
      gFtInStr = formatRoundLogFtInGirth(gIn, true);
      cbm = ((gM * gM * l) / 16) * p;
      cft = (((gM * gM * l) / 16) * 35.3147) * p;
      break;
    }
    case 'girth_cm_length_cm': {
      const gCm = girth > 0 ? girth : 0;
      gIn = Math.round((gCm / 2.54) * 100) / 100;
      gFtInStr = formatRoundLogFtInGirth(gIn, true);
      cbm = ((gCm * gCm * l) / 16000000) * p;
      cft = ((gCm * gCm * l) / 453069.5455) * p;
      break;
    }
  }

  const roundedCft = Math.round(cft * 10000) / 10000;
  const roundedCbm = Math.round(cbm * 10000) / 10000;
  const volume = outputUnit === 'CFT' ? roundedCft : roundedCbm;
  const slab = getGirthSlab(gIn, customAboveGirth ?? slabOverride);

  return {
    girthInches: gIn,
    girthFtInStr: gFtInStr,
    cft: roundedCft,
    cbm: roundedCbm,
    volume,
    slab,
    pieces: p
  };
}

/**
 * Calculates Quarter Girth (Hoppus) rule volume for round logs.
 * Preserves backwards compatibility for direct row recalculations.
 */
export function calculateRoundLogRow(
  girth: number | '',
  length: number | '',
  pieces: number | '',
  outputUnit: RoundLogOutputUnit = 'CFT',
  inputUnit: RoundLogInputUnitType = 'girth_in_length_ft',
  girthInPart: number | '' = 0,
  slabOverride?: number | string
): { volume: number; cft: number; cbm: number; girthInches: number; girthFtInStr: string; slab: GirthSlabInfo } {
  const g = typeof girth === 'number' ? girth : parseFloat(String(girth)) || 0;
  const gInP = typeof girthInPart === 'number' ? girthInPart : parseFloat(String(girthInPart)) || 0;
  const l = typeof length === 'number' ? length : parseFloat(String(length)) || 0;
  const pRaw = typeof pieces === 'number' ? pieces : parseFloat(String(pieces)) || 0;
  const p = pRaw > 0 ? pRaw : 1;

  if (g <= 0 || l <= 0 || p <= 0) {
    return {
      volume: 0,
      cft: 0,
      cbm: 0,
      girthInches: 0,
      girthFtInStr: '0\' 0"',
      slab: GIRTH_SLAB_LIST[0]
    };
  }

  const computed = computeRoundLogDimensions({
    girth: g,
    girthInPart: gInP,
    length: l,
    pieces: p,
    inputUnit,
    outputUnit,
    slabOverride
  });

  return {
    volume: computed.volume,
    cft: computed.cft,
    cbm: computed.cbm,
    girthInches: computed.girthInches,
    girthFtInStr: computed.girthFtInStr,
    slab: computed.slab
  };
}

export function calculateRoundLogTotals(
  items: RoundLogItem[],
  outputUnit: RoundLogOutputUnit = 'CFT'
): RoundLogTotals {
  let totalPieces = 0;
  let totalVolume = 0;
  let totalCft = 0;
  let totalCbm = 0;
  let totalAmount = 0;

  for (const it of items) {
    const g = typeof it.girth === 'number' ? it.girth : 0;
    const gInP = typeof it.girthInPart === 'number' ? it.girthInPart : 0;
    const l = typeof it.length === 'number' ? it.length : 0;
    const vol = typeof it.volume === 'number' ? it.volume : 0;
    const hasValidDims = vol > 0 || (l > 0 && (g > 0 || gInP > 0));
    if (!hasValidDims) continue;

    const p = typeof it.pieces === 'number' && it.pieces > 0 ? it.pieces : 1;
    const cft = typeof it.cft === 'number' && it.cft > 0 ? it.cft : (it.outputUnit === 'CFT' ? vol : vol * 35.3147);
    const cbm = typeof it.cbm === 'number' && it.cbm > 0 ? it.cbm : (it.outputUnit === 'CBM' ? vol : vol / 35.3147);
    const activeVol = outputUnit === 'CFT' ? cft : cbm;
    const amt = typeof it.amount === 'number' ? it.amount : 0;

    totalPieces += p;
    totalVolume += activeVol;
    totalCft += cft;
    totalCbm += cbm;
    totalAmount += amt;
  }

  return {
    totalEntries: items.filter((it) => {
      const g = typeof it.girth === 'number' ? it.girth : 0;
      const gInP = typeof it.girthInPart === 'number' ? it.girthInPart : 0;
      const l = typeof it.length === 'number' ? it.length : 0;
      const vol = typeof it.volume === 'number' ? it.volume : 0;
      return vol > 0 || (l > 0 && (g > 0 || gInP > 0));
    }).length,
    totalPieces,
    totalVolume: Math.round(totalVolume * 10000) / 10000,
    totalCft: Math.round(totalCft * 10000) / 10000,
    totalCbm: Math.round(totalCbm * 10000) / 10000,
    outputUnit,
    totalAmount: Math.round(totalAmount * 100) / 100
  };
}

export interface SpeciesSlabBreakdown {
  slabId: GirthSlabType;
  slabLabel: string;
  pieces: number;
  cft: number;
  cbm: number;
  volume: number;
  items: RoundLogItem[];
  rate?: number;
  subtotal: number;
}

export interface SpeciesRoundGroup {
  woodType: string;
  items: RoundLogItem[];
  totalPieces: number;
  totalCft: number;
  totalCbm: number;
  totalVolume: number;
  totalAmount: number;
  slabs: Record<GirthSlabType, SpeciesSlabBreakdown>;
  activeSlabs: SpeciesSlabBreakdown[];
}

export interface OverallSlabTotals {
  totalPieces: number;
  totalCft: number;
  totalCbm: number;
  totalVolume: number;
  totalAmount: number;
  slabs: Record<GirthSlabType, { pieces: number; cft: number; cbm: number; volume: number }>;
}

/**
 * Groups round logs by wood species and decomposes each species into the 5 standard girth slabs.
 */
export function groupRoundLogsBySpeciesAndSlab(
  items: RoundLogItem[],
  outputUnit: RoundLogOutputUnit = 'CFT',
  inputUnit: RoundLogInputUnitType = 'girth_in_length_ft',
  slabRates: Record<string, number> = {}
): {
  speciesGroups: SpeciesRoundGroup[];
  overallTotals: OverallSlabTotals;
} {
  const effectiveSlabs = getEffectiveSlabList(items);
  const speciesMap = new Map<string, RoundLogItem[]>();

  for (const it of items) {
    const wt = (it.woodType || 'ROUND LOG').trim().toUpperCase();
    if (!speciesMap.has(wt)) {
      speciesMap.set(wt, []);
    }
    speciesMap.get(wt)!.push(it);
  }

  const overallSlabAcc: Record<string, { pieces: number; cft: number; cbm: number; volume: number }> = {};
  for (const sDef of effectiveSlabs) {
    overallSlabAcc[sDef.id] = { pieces: 0, cft: 0, cbm: 0, volume: 0 };
  }

  const overallTotals: OverallSlabTotals = {
    totalPieces: 0,
    totalCft: 0,
    totalCbm: 0,
    totalVolume: 0,
    totalAmount: 0,
    slabs: overallSlabAcc as OverallSlabTotals['slabs']
  };

  const speciesGroups: SpeciesRoundGroup[] = [];

  speciesMap.forEach((spItems, woodType) => {
    const slabsAcc: Record<string, SpeciesSlabBreakdown> = {};
    for (const sDef of effectiveSlabs) {
      slabsAcc[sDef.id] = {
        slabId: sDef.id,
        slabLabel: sDef.label,
        pieces: 0,
        cft: 0,
        cbm: 0,
        volume: 0,
        items: [],
        subtotal: 0
      };
    }

    let spTotalPieces = 0;
    let spTotalCft = 0;
    let spTotalCbm = 0;
    let spTotalVolume = 0;
    let spTotalAmount = 0;

    for (const it of spItems) {
      // Ensure row has normalized dimensions and slab
      const g = typeof it.girth === 'number' ? it.girth : 0;
      const gInP = typeof it.girthInPart === 'number' ? it.girthInPart : 0;
      const l = typeof it.length === 'number' ? it.length : 0;
      const p = typeof it.pieces === 'number' && it.pieces > 0 ? it.pieces : 1;

      let cftVal = typeof it.cft === 'number' && it.cft > 0 ? it.cft : 0;
      let cbmVal = typeof it.cbm === 'number' && it.cbm > 0 ? it.cbm : 0;
      let slabIdVal = normalizeRoundLogSlabId(it.slabId, it.customAboveGirth, it.slabOverride);
      const missingGirth = !it.girthFtInStr || !(typeof it.girthInches === 'number' && it.girthInches > 0);

      if (!slabIdVal || (cftVal === 0 && cbmVal === 0) || missingGirth) {
        const computed = computeRoundLogDimensions({
          girth: g,
          girthInPart: gInP,
          length: l,
          pieces: p,
          inputUnit: it.inputUnit || inputUnit,
          outputUnit: it.outputUnit || outputUnit,
          customAboveGirth: it.customAboveGirth,
          slabOverride: it.slabOverride
        });
        if (cftVal === 0) cftVal = computed.cft;
        if (cbmVal === 0) cbmVal = computed.cbm;
        if (!slabIdVal) slabIdVal = computed.slab.id;
        it.cft = cftVal;
        it.cbm = cbmVal;
        if (!(typeof it.girthInches === 'number' && it.girthInches > 0)) it.girthInches = computed.girthInches;
        if (!it.girthFtInStr) it.girthFtInStr = computed.girthFtInStr;
        it.slabId = slabIdVal;
        it.slabLabel = it.slabLabel || computed.slab.label;
      }
      if (cftVal > 0 && cbmVal === 0) cbmVal = Math.round((cftVal / 35.3147) * 10000) / 10000;
      if (cbmVal > 0 && cftVal === 0) cftVal = Math.round((cbmVal * 35.3147) * 10000) / 10000;
      it.cft = cftVal;
      it.cbm = cbmVal;
      it.volume = outputUnit === 'CFT' ? cftVal : cbmVal;

      const safeSlabId = slabIdVal || 'above_48';
      if (!slabsAcc[safeSlabId]) {
        const info = parseGirthSlabInfo(safeSlabId, it.slabLabel);
        slabsAcc[safeSlabId] = {
          slabId: info.id,
          slabLabel: info.label,
          pieces: 0,
          cft: 0,
          cbm: 0,
          volume: 0,
          items: [],
          subtotal: 0
        };
      }
      if (!overallSlabAcc[safeSlabId]) {
        overallSlabAcc[safeSlabId] = { pieces: 0, cft: 0, cbm: 0, volume: 0 };
      }

      const activeVol = outputUnit === 'CFT' ? cftVal : cbmVal;
      const targetSlab = slabsAcc[safeSlabId];
      targetSlab.pieces += p;
      targetSlab.cft += cftVal;
      targetSlab.cbm += cbmVal;
      targetSlab.volume += activeVol;
      targetSlab.items.push(it);

      spTotalPieces += p;
      spTotalCft += cftVal;
      spTotalCbm += cbmVal;
      spTotalVolume += activeVol;

      // Slab key rate
      const rateKey = `${woodType}__${safeSlabId}`;
      const slabRate = slabRates[rateKey] ?? (typeof it.rate === 'number' ? it.rate : 0);
      const rowAmt = slabRate > 0 ? Math.round(activeVol * slabRate * 100) / 100 : (it.amount || 0);
      spTotalAmount += rowAmt;

      // Overall slab accumulation
      overallSlabAcc[safeSlabId].pieces += p;
      overallSlabAcc[safeSlabId].cft += cftVal;
      overallSlabAcc[safeSlabId].cbm += cbmVal;
      overallSlabAcc[safeSlabId].volume += activeVol;
    }

    // Assign rates and subtotals per slab (in ascending threshold order)
    const activeSlabs: SpeciesSlabBreakdown[] = [];
    const orderedSlabIds = Array.from(
      new Set([...effectiveSlabs.map((s) => s.id), ...Object.keys(slabsAcc)])
    ).sort((a, b) => parseGirthSlabInfo(a).minGirthIn - parseGirthSlabInfo(b).minGirthIn);

    orderedSlabIds.forEach((sId) => {
      const s = slabsAcc[sId];
      if (!s) return;
      s.cft = Math.round(s.cft * 10000) / 10000;
      s.cbm = Math.round(s.cbm * 10000) / 10000;
      s.volume = Math.round(s.volume * 10000) / 10000;

      const rateKey = `${woodType}__${sId}`;
      const slabRate = slabRates[rateKey];
      if (slabRate !== undefined) {
        s.rate = slabRate;
      } else if (s.items.length > 0 && typeof s.items[0].rate === 'number' && s.items[0].rate > 0) {
        s.rate = s.items[0].rate;
      }
      s.subtotal = s.rate && s.rate > 0 ? Math.round(s.volume * s.rate * 100) / 100 : 0;

      if (s.items.length > 0) {
        activeSlabs.push(s);
      }
    });

    overallTotals.totalPieces += spTotalPieces;
    overallTotals.totalCft += spTotalCft;
    overallTotals.totalCbm += spTotalCbm;
    overallTotals.totalVolume += spTotalVolume;
    overallTotals.totalAmount += spTotalAmount;

    speciesGroups.push({
      woodType,
      items: spItems,
      totalPieces: spTotalPieces,
      totalCft: Math.round(spTotalCft * 10000) / 10000,
      totalCbm: Math.round(spTotalCbm * 10000) / 10000,
      totalVolume: Math.round(spTotalVolume * 10000) / 10000,
      totalAmount: Math.round(spTotalAmount * 100) / 100,
      slabs: slabsAcc as SpeciesRoundGroup['slabs'],
      activeSlabs
    });
  });

  overallTotals.totalCft = Math.round(overallTotals.totalCft * 10000) / 10000;
  overallTotals.totalCbm = Math.round(overallTotals.totalCbm * 10000) / 10000;
  overallTotals.totalVolume = Math.round(overallTotals.totalVolume * 10000) / 10000;
  overallTotals.totalAmount = Math.round(overallTotals.totalAmount * 100) / 100;

  Object.values(overallSlabAcc).forEach((s) => {
    s.cft = Math.round(s.cft * 10000) / 10000;
    s.cbm = Math.round(s.cbm * 10000) / 10000;
    s.volume = Math.round(s.volume * 10000) / 10000;
  });

  return { speciesGroups, overallTotals };
}

export interface RoundLogSlabSpeciesGroup {
  woodType: string;
  items: RoundLogItem[];
  totalPieces: number;
  totalVolume: number;
  totalCft: number;
  totalCbm: number;
  rate: number;
  subtotal: number;
}

export interface RoundLogSlabSection {
  slabId: GirthSlabType;
  slabTitle: string; // 'UPTO 23"', 'ABOVE 24"', 'ABOVE 36"', 'ABOVE 48"', 'ABOVE 60"'
  slabRangeLabel: string;
  speciesGroups: RoundLogSlabSpeciesGroup[];
  totalPieces: number;
  totalVolume: number;
  totalCft: number;
  totalCbm: number;
  totalAmount: number;
}

/**
 * Groups round logs vertically by Girth Slab first (in ascending order of girth:
 * Upto 23", Above 24", Above 36", Above 48", Above 60"), and by Wood Species inside each Girth Slab section.
 * Only includes sections that have at least 1 log.
 */
export function groupRoundLogsBySlabFirst(
  items: RoundLogItem[],
  outputUnit: RoundLogOutputUnit = 'CFT',
  inputUnit: RoundLogInputUnitType = 'girth_in_length_ft',
  slabRates: Record<string, number> = {}
): {
  slabSections: RoundLogSlabSection[];
  overallTotals: {
    totalPieces: number;
    totalVolume: number;
    totalCft: number;
    totalCbm: number;
    totalAmount: number;
  };
} {
  // Ensure all items have normalized slabId, volume, cft, cbm
  const normalizedItems = (items || []).map((it) => {
    const g = typeof it.girth === 'number' ? it.girth : 0;
    const gInP = typeof it.girthInPart === 'number' ? it.girthInPart : 0;
    const l = typeof it.length === 'number' ? it.length : 0;
    const p = typeof it.pieces === 'number' && it.pieces > 0 ? it.pieces : 1;
    const itemInputUnit = it.inputUnit || inputUnit;

    let slabId = normalizeRoundLogSlabId(it.slabId, it.customAboveGirth, it.slabOverride);
    let cft = typeof it.cft === 'number' && it.cft > 0 ? it.cft : 0;
    let cbm = typeof it.cbm === 'number' && it.cbm > 0 ? it.cbm : 0;
    let gInches = it.girthInches;
    let gFtInStr = it.girthFtInStr;

    if (!slabId || (cft === 0 && cbm === 0) || !gFtInStr || !(typeof gInches === 'number' && gInches > 0)) {
      const comp = computeRoundLogDimensions({
        girth: g,
        girthInPart: gInP,
        length: l,
        pieces: p,
        inputUnit: itemInputUnit,
        outputUnit,
        customAboveGirth: it.customAboveGirth,
        slabOverride: it.slabOverride
      });
      if (!slabId) slabId = comp.slab.id;
      if (cft === 0) cft = comp.cft;
      if (cbm === 0) cbm = comp.cbm;
      if (!(typeof gInches === 'number' && gInches > 0)) gInches = comp.girthInches;
      if (!gFtInStr) gFtInStr = comp.girthFtInStr;
    }
    if (cft > 0 && cbm === 0) cbm = Math.round((cft / 35.3147) * 10000) / 10000;
    if (cbm > 0 && cft === 0) cft = Math.round((cbm * 35.3147) * 10000) / 10000;

    return {
      ...it,
      slabId,
      cft,
      cbm,
      volume: outputUnit === 'CFT' ? cft : cbm,
      girthInches: gInches,
      gFtInStr: gFtInStr
    };
  });

  const SLAB_DEFS = getEffectiveSlabList(normalizedItems).map((s) => ({
    id: s.id,
    title: s.label.toUpperCase(),
    rangeLabel: s.minGirthIn === 0 ? `G_in ≤ ${s.maxGirthIn}"` : s.maxGirthIn === Infinity ? `G_in ≥ ${s.minGirthIn}"` : `${s.minGirthIn}" ≤ G_in ≤ ${s.maxGirthIn}"`
  }));

  const slabSections: RoundLogSlabSection[] = [];
  const overallTotals = {
    totalPieces: 0,
    totalVolume: 0,
    totalCft: 0,
    totalCbm: 0,
    totalAmount: 0
  };

  for (const slabDef of SLAB_DEFS) {
    const slabItems = normalizedItems.filter((it) => it.slabId === slabDef.id);
    if (slabItems.length === 0) continue; // Only render sections that contain at least 1 log

    const speciesMap = new Map<string, RoundLogItem[]>();
    for (const it of slabItems) {
      const wt = (it.woodType || 'ROUND LOG').trim().toUpperCase();
      if (!speciesMap.has(wt)) {
        speciesMap.set(wt, []);
      }
      speciesMap.get(wt)!.push(it);
    }

    const speciesGroups: RoundLogSlabSpeciesGroup[] = [];
    let slabPieces = 0;
    let slabVolume = 0;
    let slabCft = 0;
    let slabCbm = 0;
    let slabAmount = 0;

    speciesMap.forEach((spItems, woodType) => {
      // Find matching slab rate: check woodType__slabId with case-insensitivity
      const exactKey = `${woodType}__${slabDef.id}`;
      let rate = slabRates[exactKey];
      if (rate === undefined) {
        const foundKey = Object.keys(slabRates).find(
          (k) => k.trim().toUpperCase() === exactKey.trim().toUpperCase()
        );
        if (foundKey) {
          rate = slabRates[foundKey];
        }
      }
      if (rate === undefined && spItems.length > 0 && typeof spItems[0].rate === 'number' && spItems[0].rate > 0) {
        rate = spItems[0].rate;
      }
      const finalRate = rate && rate > 0 ? rate : 0;

      let spPieces = 0;
      let spCft = 0;
      let spCbm = 0;
      let spVolume = 0;
      let spAmount = 0;

      for (const it of spItems) {
        const p = typeof it.pieces === 'number' && it.pieces > 0 ? it.pieces : 1;
        const itCft = typeof it.cft === 'number' ? it.cft : 0;
        const itCbm = typeof it.cbm === 'number' ? it.cbm : 0;
        const activeVol = outputUnit === 'CFT' ? itCft : itCbm;
        const itRate = finalRate > 0 ? finalRate : (typeof it.rate === 'number' ? it.rate : 0);
        const itAmount = it.amount && it.amount > 0 ? it.amount : (itRate > 0 ? Math.round(activeVol * itRate * 100) / 100 : 0);

        it.rate = itRate;
        it.amount = itAmount;

        spPieces += p;
        spCft += itCft;
        spCbm += itCbm;
        spVolume += activeVol;
        spAmount += itAmount;
      }

      const spSubtotal = finalRate > 0 ? Math.round(spVolume * finalRate * 100) / 100 : Math.round(spAmount * 100) / 100;

      speciesGroups.push({
        woodType,
        items: spItems,
        totalPieces: spPieces,
        totalVolume: Math.round(spVolume * 10000) / 10000,
        totalCft: Math.round(spCft * 10000) / 10000,
        totalCbm: Math.round(spCbm * 10000) / 10000,
        rate: finalRate,
        subtotal: spSubtotal
      });

      slabPieces += spPieces;
      slabVolume += spVolume;
      slabCft += spCft;
      slabCbm += spCbm;
      slabAmount += spSubtotal;
    });

    slabSections.push({
      slabId: slabDef.id,
      slabTitle: slabDef.title,
      slabRangeLabel: slabDef.rangeLabel,
      speciesGroups,
      totalPieces: slabPieces,
      totalVolume: Math.round(slabVolume * 10000) / 10000,
      totalCft: Math.round(slabCft * 10000) / 10000,
      totalCbm: Math.round(slabCbm * 10000) / 10000,
      totalAmount: Math.round(slabAmount * 100) / 100
    });

    overallTotals.totalPieces += slabPieces;
    overallTotals.totalVolume += slabVolume;
    overallTotals.totalCft += slabCft;
    overallTotals.totalCbm += slabCbm;
    overallTotals.totalAmount += slabAmount;
  }

  overallTotals.totalVolume = Math.round(overallTotals.totalVolume * 10000) / 10000;
  overallTotals.totalCft = Math.round(overallTotals.totalCft * 10000) / 10000;
  overallTotals.totalCbm = Math.round(overallTotals.totalCbm * 10000) / 10000;
  overallTotals.totalAmount = Math.round(overallTotals.totalAmount * 100) / 100;

  return { slabSections, overallTotals };
}

/** Converts a 1-based sub-log index (1, 2, ..., 27) into alphabetical suffix ('a', 'b', ..., 'aa'). */
export function indexToAlphaSuffix(n: number): string {
  if (n <= 0 || !Number.isFinite(n)) return 'a';
  let num = Math.floor(n);
  let res = '';
  while (num > 0) {
    num--;
    res = String.fromCharCode(97 + (num % 26)) + res;
    num = Math.floor(num / 26);
  }
  return res;
}

/** Formats round log number cleanly (e.g. "6", "6(a)", "6(b)"). */
export function formatRoundLogNo(item: {
  serialNumber?: number;
  isSubLog?: boolean;
  subLogSuffix?: string;
  logNumberLabel?: string;
}): string {
  if (item.logNumberLabel) return item.logNumberLabel;
  const base = item.serialNumber || 1;
  if (item.isSubLog) {
    return `${base}(${item.subLogSuffix || 'a'})`;
  }
  return String(base);
}

/** Formats round log length cleanly (e.g., "7'" instead of "7 ft" for feet). */
export function formatRoundLogLengthDisplay(
  length: number | string,
  inputUnit?: RoundLogInputUnitType,
  fallbackInputUnit: RoundLogInputUnitType = 'girth_in_length_ft'
): string {
  const rowCfg = getRoundLogUnitConfig(inputUnit || fallbackInputUnit);
  return rowCfg.lengthUnit === 'ft' ? `${length}'` : `${length} ${rowCfg.lengthUnit}`;
}

/** Converts a round log entry's length to meters. */
export function getRoundLogLengthMeters(
  length: number | string,
  inputUnit?: RoundLogInputUnitType,
  fallbackInputUnit: RoundLogInputUnitType = 'girth_in_length_ft'
): number {
  const num = typeof length === 'number' ? length : parseFloat(String(length)) || 0;
  if (!Number.isFinite(num) || num <= 0) return 0;
  const effectiveUnit = inputUnit || fallbackInputUnit;
  if (effectiveUnit === 'girth_m_length_m') return num;
  if (effectiveUnit === 'girth_cm_length_cm') return num / 100;
  return num * 0.3048;
}

/** Converts a round log entry's girth to meters. */
export function getRoundLogGirthMeters(
  item: {
    girth?: number | string;
    girthFt?: number | string;
    girthInPart?: number | string;
    girthInches?: number;
    girthFtInStr?: string;
    inputUnit?: RoundLogInputUnitType;
  },
  fallbackInputUnit: RoundLogInputUnitType = 'girth_ft_length_ft'
): number {
  const effectiveUnit = item.inputUnit || fallbackInputUnit;
  const gNum = typeof item.girth === 'number' ? item.girth : parseFloat(String(item.girth)) || 0;

  if (effectiveUnit === 'girth_m_length_m' && gNum > 0) {
    return gNum;
  }
  if (effectiveUnit === 'girth_cm_length_cm' && gNum > 0) {
    return gNum / 100;
  }

  if (typeof item.girthInches === 'number' && Number.isFinite(item.girthInches) && item.girthInches > 0) {
    return item.girthInches * 0.0254;
  }

  const gFtNum =
    typeof item.girthFt === 'number'
      ? item.girthFt
      : item.girthFt !== undefined && item.girthFt !== ''
        ? parseFloat(String(item.girthFt))
        : NaN;
  const gInPart =
    typeof item.girthInPart === 'number'
      ? item.girthInPart
      : parseFloat(String(item.girthInPart)) || 0;

  if (effectiveUnit === 'girth_ft_length_ft') {
    const baseFt = Number.isFinite(gFtNum) ? gFtNum : gNum;
    const totalIn = baseFt * 12 + gInPart;
    if (totalIn > 0) return totalIn * 0.0254;
  } else if (effectiveUnit === 'girth_in_length_ft' && gNum > 0) {
    return gNum * 0.0254;
  }

  if (item.girthFtInStr) {
    const m = item.girthFtInStr.trim().match(/^(\d+)\s*'\s*([\d.]+)\s*"$/);
    if (m) {
      const totalIn = (parseInt(m[1], 10) || 0) * 12 + (parseFloat(m[2]) || 0);
      if (totalIn > 0) return totalIn * 0.0254;
    }
  }

  return 0;
}

/** Formats a meter value cleanly as `<0.00> m` for round log measurement sheets. */
export function formatRoundLogMetersDisplay(meters: number): string {
  const safe = Number.isFinite(meters) && meters > 0 ? meters : 0;
  return `${safe.toFixed(2)} m`;
}

/** Determines whether a saved sheet represents Round Logs vs Sawn Sizes. */
export function isRoundLogSheet(sheet: MeasurementSheet): boolean {
  return (
    sheet.logType === 'round' ||
    (Array.isArray(sheet.roundLogItems) &&
      sheet.roundLogItems.length > 0 &&
      (!sheet.items || sheet.items.length === 0))
  );
}

/** Returns the primary display volume and unit (CFT or CBM) for a round log sheet. */
export function getRoundLogSheetVolume(sheet: MeasurementSheet): { value: number; unit: 'CFT' | 'CBM' } {
  const unit: 'CFT' | 'CBM' = sheet.roundLogOutputUnit === 'CBM' ? 'CBM' : 'CFT';
  if (unit === 'CBM') {
    if (Array.isArray(sheet.roundLogItems) && sheet.roundLogItems.length > 0) {
      const vol = sheet.roundLogItems.reduce((acc, it) => acc + (Number(it.cbm ?? it.volume) || 0), 0);
      return { value: vol, unit };
    }
    return { value: (sheet.totalCft || 0) / 35.3147, unit };
  }
  return { value: sheet.totalCft || 0, unit };
}

/** Formats round log girth consistently as `ft' in"` across all input/output units (including CBM / metric entries). */
export function formatRoundLogGirthDisplay(
  item: {
    girth?: number | string;
    girthFt?: number | string;
    girthInPart?: number | string;
    girthInches?: number;
    girthFtInStr?: string;
    inputUnit?: RoundLogInputUnitType;
  },
  fallbackInputUnit: RoundLogInputUnitType = 'girth_ft_length_ft'
): string {
  const effectiveInputUnit = item.inputUnit || fallbackInputUnit;
  const isMetricInput = effectiveInputUnit === 'girth_m_length_m' || effectiveInputUnit === 'girth_cm_length_cm';

  if (typeof item.girthInches === 'number' && item.girthInches > 0) {
    if (isMetricInput || !item.girthFtInStr) {
      return formatRoundLogFtInGirth(item.girthInches, isMetricInput);
    }
  }

  if (item.girthFtInStr) {
    if (isMetricInput) {
      const m = item.girthFtInStr.trim().match(/^(\d+)\s*'\s*([\d.]+)\s*"$/);
      if (m) {
        const totalIn = (parseInt(m[1], 10) || 0) * 12 + (parseFloat(m[2]) || 0);
        return formatRoundLogFtInGirth(totalIn, true);
      }
    }
    return item.girthFtInStr;
  }

  const gFtNum = typeof item.girthFt === 'number' ? item.girthFt : (item.girthFt !== undefined && item.girthFt !== '' ? parseFloat(String(item.girthFt)) : NaN);
  const gNum = typeof item.girth === 'number' ? item.girth : parseFloat(String(item.girth)) || 0;
  const gInP = typeof item.girthInPart === 'number' ? item.girthInPart : parseFloat(String(item.girthInPart)) || 0;
  const primaryGirth = Number.isFinite(gFtNum) ? gFtNum : gNum;
  if (primaryGirth > 0 || gInP > 0) {
    return computeRoundLogDimensions({
      girth: primaryGirth,
      girthInPart: gInP,
      length: 1,
      pieces: 1,
      inputUnit: effectiveInputUnit,
      outputUnit: 'CFT'
    }).girthFtInStr;
  }
  return item.girth !== undefined ? String(item.girth) : '';
}

export interface RoundLogAverageMetrics {
  avgLength: number;
  avgLengthText: string;
  avgGirthInches: number;
  avgGirthText: string;
}

/**
 * Computes weighted average length and average girth across valid round log entries.
 */
export function computeRoundLogAverages(
  items: RoundLogItem[],
  fallbackInputUnit: RoundLogInputUnitType = 'girth_in_length_ft'
): RoundLogAverageMetrics | null {
  let totalPieces = 0;
  let totalLength = 0;
  let totalGirthIn = 0;

  for (const it of items || []) {
    const l = typeof it.length === 'number' ? it.length : parseFloat(String(it.length)) || 0;
    const g = typeof it.girth === 'number' ? it.girth : parseFloat(String(it.girth)) || 0;
    const gInP = typeof it.girthInPart === 'number' ? it.girthInPart : parseFloat(String(it.girthInPart)) || 0;
    if (l <= 0 || (g <= 0 && gInP <= 0)) continue;

    const p = typeof it.pieces === 'number' && it.pieces > 0 ? it.pieces : 1;
    let gIn = typeof it.girthInches === 'number' && it.girthInches > 0 ? it.girthInches : 0;
    if (gIn <= 0) {
      gIn = computeRoundLogDimensions({
        girth: g,
        girthInPart: gInP,
        length: l,
        pieces: p,
        inputUnit: it.inputUnit || fallbackInputUnit,
        outputUnit: it.outputUnit || 'CFT'
      }).girthInches;
    }

    totalPieces += p;
    totalLength += l * p;
    totalGirthIn += gIn * p;
  }

  if (totalPieces <= 0) return null;

  const avgLength = totalLength / totalPieces;
  const avgGirthInches = totalGirthIn / totalPieces;

  return {
    avgLength,
    avgLengthText: formatRoundLogLengthDisplay(avgLength.toFixed(2), fallbackInputUnit, fallbackInputUnit),
    avgGirthInches,
    avgGirthText: formatRoundLogFtInGirth(avgGirthInches, true)
  };
}

/** Formats a wood species invoice banner with its total log count in brackets. */
export function formatRoundLogSpeciesHeading(woodType: string, totalLogs: number): string {
  return `${woodType.toUpperCase()} (${totalLogs} ${totalLogs === 1 ? 'Log' : 'Logs'})`;
}

/** Formats a girth slab invoice banner with its total log count in brackets. */
export function formatRoundLogSlabHeading(slabTitle: string, totalLogs: number): string {
  const base = slabTitle.endsWith('Logs') ? slabTitle : `${slabTitle} Logs`;
  return `${base} (${totalLogs} ${totalLogs === 1 ? 'Log' : 'Logs'})`;
}

/** Returns a shallow copy sorted ascending by numeric length, then ascending by girth for equal lengths. */
function sortRoundLogsByLengthAsc(items: RoundLogItem[]): RoundLogItem[] {
  return [...items].sort((a, b) => {
    const lenDiff = (Number(a.length) || 0) - (Number(b.length) || 0);
    if (lenDiff !== 0) return lenDiff;
    const gA = typeof a.girthInches === 'number' && a.girthInches > 0 ? a.girthInches : (Number(a.girth) || 0);
    const gB = typeof b.girthInches === 'number' && b.girthInches > 0 ? b.girthInches : (Number(b.girth) || 0);
    return gA - gB;
  });
}

/**
 * Re-indexes Round Log item serial numbers sequentially per wood species.
 * Main logs increment 1, 2, 3...; sub-logs under the current main log keep that parent number
 * and receive alphabetical suffixes: N(a), N(b), N(c)...
 */
export function reindexRoundLogsPerSpecies(items: RoundLogItem[]): RoundLogItem[] {
  const speciesCounters = new Map<string, { main: number; sub: number }>();

  return items.map((item) => {
    const rawWood = (item.woodType || 'Mahagony').trim();
    const woodKey = rawWood.toUpperCase();
    const state = speciesCounters.get(woodKey) || { main: 0, sub: 0 };

    if (item.isSubLog) {
      if (state.main === 0) {
        state.main = 1;
      }
      state.sub += 1;
      speciesCounters.set(woodKey, state);
      const suffix = indexToAlphaSuffix(state.sub);
      return {
        ...item,
        isSubLog: true,
        serialNumber: state.main,
        subLogSuffix: suffix,
        logNumberLabel: `${state.main}(${suffix})`
      };
    }

    state.main += 1;
    state.sub = 0;
    speciesCounters.set(woodKey, state);
    return {
      ...item,
      isSubLog: false,
      serialNumber: state.main,
      subLogSuffix: undefined,
      logNumberLabel: String(state.main)
    };
  });
}

export interface RoundLogSpeciesSlabGroup {
  slabId: GirthSlabType;
  slabTitle: string; // 'Upto 23"', 'Above 24"', 'Above 36"', 'Above 48"', 'Above 60"'
  slabRangeLabel: string;
  items: RoundLogItem[];
  totalPieces: number;
  totalVolume: number;
  totalCft: number;
  totalCbm: number;
  rate: number;
  subtotal: number;
}

export interface RoundLogSpeciesSection {
  woodType: string;
  slabGroups: RoundLogSpeciesSlabGroup[];
  totalPieces: number;
  totalVolume: number;
  totalCft: number;
  totalCbm: number;
  totalAmount: number;
}

/**
 * Groups round logs with Wood Species as the main parent section,
 * and Girth Slabs (in ascending order) as sub-sections nested inside each wood species.
 * Only includes slabs that have logs for that wood species.
 * Logs within each species maintain their independent sequential numbering (Log 1, Log 2...).
 */
export function groupRoundLogsBySpeciesFirst(
  items: RoundLogItem[],
  outputUnit: RoundLogOutputUnit = 'CFT',
  inputUnit: RoundLogInputUnitType = 'girth_in_length_ft',
  slabRates: Record<string, number> = {}
): {
  speciesSections: RoundLogSpeciesSection[];
  overallTotals: {
    totalPieces: number;
    totalVolume: number;
    totalCft: number;
    totalCbm: number;
    totalAmount: number;
  };
  averages: RoundLogAverageMetrics | null;
} {
  // 1. Reindex per wood species first so serialNumber / N(a) stay exact, then keep valid entered logs
  const reindexedItems = reindexRoundLogsPerSpecies(items || []);
  const validReindexed = reindexedItems.filter((it) => {
    const g = typeof it.girth === 'number' ? it.girth : 0;
    const gInP = typeof it.girthInPart === 'number' ? it.girthInPart : 0;
    const l = typeof it.length === 'number' ? it.length : 0;
    return l > 0 && (g > 0 || gInP > 0);
  });

  // 2. Normalize dimensions
  const normalizedItems = validReindexed.map((it) => {
    const g = typeof it.girth === 'number' ? it.girth : 0;
    const gInP = typeof it.girthInPart === 'number' ? it.girthInPart : 0;
    const l = typeof it.length === 'number' ? it.length : 0;
    const p = typeof it.pieces === 'number' && it.pieces > 0 ? it.pieces : 1;
    const itemInputUnit = it.inputUnit || inputUnit;

    let slabId = normalizeRoundLogSlabId(it.slabId, it.customAboveGirth, it.slabOverride);
    let cft = typeof it.cft === 'number' && it.cft > 0 ? it.cft : 0;
    let cbm = typeof it.cbm === 'number' && it.cbm > 0 ? it.cbm : 0;
    let gInches = it.girthInches;
    let gFtInStr = it.girthFtInStr;

    if (!slabId || (cft === 0 && cbm === 0) || !gFtInStr || !(typeof gInches === 'number' && gInches > 0)) {
      const comp = computeRoundLogDimensions({
        girth: g,
        girthInPart: gInP,
        length: l,
        pieces: p,
        inputUnit: itemInputUnit,
        outputUnit,
        customAboveGirth: it.customAboveGirth,
        slabOverride: it.slabOverride
      });
      if (!slabId) slabId = comp.slab.id;
      if (cft === 0) cft = comp.cft;
      if (cbm === 0) cbm = comp.cbm;
      if (!(typeof gInches === 'number' && gInches > 0)) gInches = comp.girthInches;
      if (!gFtInStr) gFtInStr = comp.girthFtInStr;
    }
    if (cft > 0 && cbm === 0) cbm = Math.round((cft / 35.3147) * 10000) / 10000;
    if (cbm > 0 && cft === 0) cft = Math.round((cbm * 35.3147) * 10000) / 10000;

    return {
      ...it,
      slabId,
      cft,
      cbm,
      volume: outputUnit === 'CFT' ? cft : cbm,
      girthInches: gInches,
      gFtInStr: gFtInStr
    };
  });

  const SLAB_DEFS = getEffectiveSlabList(normalizedItems).map((s) => ({
    id: s.id,
    title: s.label,
    rangeLabel: s.minGirthIn === 0 ? `≤${s.maxGirthIn}"` : s.maxGirthIn === Infinity ? `≥${s.minGirthIn}"` : `${s.minGirthIn}"–${s.maxGirthIn}"`
  }));

  // 3. Group by Wood Species (preserving appearance order)
  const woodOrder: string[] = [];
  const woodMap = new Map<string, RoundLogItem[]>();

  for (const it of normalizedItems) {
    const rawWood = (it.woodType || 'Mahagony').trim();
    const woodKey = rawWood.toUpperCase();
    if (!woodMap.has(woodKey)) {
      woodOrder.push(rawWood);
      woodMap.set(woodKey, []);
    }
    woodMap.get(woodKey)!.push(it);
  }

  const speciesSections: RoundLogSpeciesSection[] = [];
  const overallTotals = {
    totalPieces: 0,
    totalVolume: 0,
    totalCft: 0,
    totalCbm: 0,
    totalAmount: 0
  };

  for (const displayWood of woodOrder) {
    const woodKey = displayWood.toUpperCase();
    const woodItems = woodMap.get(woodKey) || [];
    if (woodItems.length === 0) continue;

    const slabGroups: RoundLogSpeciesSlabGroup[] = [];
    let spPieces = 0;
    let spVolume = 0;
    let spCft = 0;
    let spCbm = 0;
    let spAmount = 0;

    for (const slabDef of SLAB_DEFS) {
      const itemsInSlab = sortRoundLogsByLengthAsc(
        woodItems.filter((it) => it.slabId === slabDef.id)
      );
      if (itemsInSlab.length === 0) continue; // Only show slabs that have logs for this wood

      // Find matching slab rate
      const exactKey = `${woodKey}__${slabDef.id}`;
      let rate = slabRates[exactKey];
      if (rate === undefined) {
        const foundKey = Object.keys(slabRates).find(
          (k) => k.trim().toUpperCase() === exactKey.trim().toUpperCase()
        );
        if (foundKey) {
          rate = slabRates[foundKey];
        }
      }
      if (rate === undefined && itemsInSlab.length > 0 && typeof itemsInSlab[0].rate === 'number' && itemsInSlab[0].rate > 0) {
        rate = itemsInSlab[0].rate;
      }
      const finalRate = rate && rate > 0 ? rate : 0;

      let slabGroupPieces = 0;
      let slabGroupCft = 0;
      let slabGroupCbm = 0;
      let slabGroupVolume = 0;
      let slabGroupAmount = 0;

      for (const it of itemsInSlab) {
        const p = typeof it.pieces === 'number' && it.pieces > 0 ? it.pieces : 1;
        const itCft = typeof it.cft === 'number' ? it.cft : 0;
        const itCbm = typeof it.cbm === 'number' ? it.cbm : 0;
        const activeVol = outputUnit === 'CFT' ? itCft : itCbm;
        const itRate = finalRate > 0 ? finalRate : (typeof it.rate === 'number' ? it.rate : 0);
        const itAmount = it.amount && it.amount > 0 ? it.amount : (itRate > 0 ? Math.round(activeVol * itRate * 100) / 100 : 0);

        it.rate = itRate;
        it.amount = itAmount;

        slabGroupPieces += p;
        slabGroupCft += itCft;
        slabGroupCbm += itCbm;
        slabGroupVolume += activeVol;
        slabGroupAmount += itAmount;
      }

      const slabSubtotal = finalRate > 0
        ? Math.round(slabGroupVolume * finalRate * 100) / 100
        : Math.round(slabGroupAmount * 100) / 100;

      slabGroups.push({
        slabId: slabDef.id,
        slabTitle: slabDef.title,
        slabRangeLabel: slabDef.rangeLabel,
        items: itemsInSlab,
        totalPieces: slabGroupPieces,
        totalVolume: Math.round(slabGroupVolume * 10000) / 10000,
        totalCft: Math.round(slabGroupCft * 10000) / 10000,
        totalCbm: Math.round(slabGroupCbm * 10000) / 10000,
        rate: finalRate,
        subtotal: slabSubtotal
      });

      spPieces += slabGroupPieces;
      spVolume += slabGroupVolume;
      spCft += slabGroupCft;
      spCbm += slabGroupCbm;
      spAmount += slabSubtotal;
    }

    speciesSections.push({
      woodType: displayWood.toUpperCase(),
      slabGroups,
      totalPieces: spPieces,
      totalVolume: Math.round(spVolume * 10000) / 10000,
      totalCft: Math.round(spCft * 10000) / 10000,
      totalCbm: Math.round(spCbm * 10000) / 10000,
      totalAmount: Math.round(spAmount * 100) / 100
    });

    overallTotals.totalPieces += spPieces;
    overallTotals.totalVolume += spVolume;
    overallTotals.totalCft += spCft;
    overallTotals.totalCbm += spCbm;
    overallTotals.totalAmount += spAmount;
  }

  overallTotals.totalVolume = Math.round(overallTotals.totalVolume * 10000) / 10000;
  overallTotals.totalCft = Math.round(overallTotals.totalCft * 10000) / 10000;
  overallTotals.totalCbm = Math.round(overallTotals.totalCbm * 10000) / 10000;
  overallTotals.totalAmount = Math.round(overallTotals.totalAmount * 100) / 100;

  const averages = computeRoundLogAverages(normalizedItems, inputUnit);

  return { speciesSections, overallTotals, averages };
}
