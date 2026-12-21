import type { MeasurementSheet, TransportPermitLetterData } from '../types';
import { getCutLogItemSectionHeading } from './calculator';
import { groupRoundLogsBySpeciesFirst, isRoundLogSheet } from './roundLogCalculator';

export const DEFAULT_PERMIT_DEPOT = 'HINDUSTAN SAW MILLS AND WOOD INDUSTRIES';
export const DEFAULT_PERMIT_CHECK_POST = 'All forest checkpost through the route';
export const DEFAULT_PERMIT_TIME_ALLOWED = '48 hours';

export interface PermitExportLike {
  destination?: string;
  motorVehicleNo?: string;
  consigneeName?: string;
  consigneeAddress?: string;
  consigneeDistrict?: string;
  consigneeState?: string;
  buyerName?: string;
  customerName?: string;
  buyerAddress?: string;
  buyerState?: string;
  logType?: 'cut' | 'round';
  roundLogOutputUnit?: MeasurementSheet['roundLogOutputUnit'];
  roundLogInputUnit?: MeasurementSheet['roundLogInputUnit'];
  roundLogItems?: MeasurementSheet['roundLogItems'];
  roundLogSlabRates?: MeasurementSheet['roundLogSlabRates'];
  items?: Array<{
    woodType?: string;
    itemCategory?: 'timber' | 'plywood' | 'ready_board';
    teakGrade?: string;
    brand?: string;
    description?: string;
    remarks?: string;
    pieces?: number | '';
    cft?: number;
  }>;
}

export interface ResolvedPermitSummary {
  privateDepot: string;
  toPlace: string;
  issuedToNameAddress: string;
  whenceLocation: string;
  route: string;
  vehicleNo: string;
  checkPost: string;
  timeAllowed: string;
  kindOfTimber: string;
  quantityText: string;
  volumeCbmText: string;
  permitCreatedDate: string;
}

export function formatPermitDate(dateInput?: Date | string): string {
  const d = dateInput ? new Date(dateInput) : new Date();
  const valid = !isNaN(d.getTime()) ? d : new Date();
  const day = String(valid.getDate()).padStart(2, '0');
  const month = String(valid.getMonth() + 1).padStart(2, '0');
  const year = valid.getFullYear();
  return `${day}/${month}/${year}`;
}

function firstNonEmpty(...vals: Array<unknown>): string {
  for (const val of vals) {
    if (typeof val === 'string' && val.trim() !== '') {
      return val.trim();
    }
  }
  return '';
}

function normalizeAddressLine(raw: string): string {
  return raw
    .replace(/\r?\n+/g, ', ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/,\s*,+/g, ', ')
    .replace(/^,\s*|,\s*$/g, '')
    .trim();
}

const KNOWN_INDIAN_STATES = new Set([
  'karnataka',
  'kerala',
  'tamil nadu',
  'tamilnadu',
  'andhra pradesh',
  'telangana',
  'maharashtra',
  'goa',
  'gujarat',
  'rajasthan',
  'madhya pradesh',
  'uttar pradesh',
  'delhi',
  'west bengal',
  'odisha',
  'bihar',
  'punjab',
  'haryana',
  'assam'
]);

/**
 * Extracts destination city/state directly from the Bill To address string.
 */
export function extractDestinationFromBillToAddress(
  billAddress?: string,
  fallbacks?: { destination?: string; customerState?: string; consigneeDistrict?: string }
): string {
  const cleanedRaw = (billAddress || '')
    .replace(/[-–]?\s*\b\d{6}\b/g, '')
    .replace(/\bindia\b/gi, '');
  const parts = cleanedRaw
    .split(/[\r\n,]+/)
    .map((p) => p.replace(/^[\s\-–]+|[\s\-–]+$/g, '').trim())
    .filter((p) => p.length > 0 && !/^\d+$/.test(p));

  if (parts.length === 1) {
    return parts[0];
  }
  if (parts.length === 2) {
    return parts.join(', ');
  }
  if (parts.length >= 3) {
    const lastLower = parts[parts.length - 1].toLowerCase();
    if (KNOWN_INDIAN_STATES.has(lastLower)) {
      return `${parts[parts.length - 2]}, ${parts[parts.length - 1]}`;
    }
    return parts[parts.length - 1];
  }

  const fbDest = firstNonEmpty(fallbacks?.destination, fallbacks?.consigneeDistrict, fallbacks?.customerState);
  return fbDest;
}

export function resolveSheetShipToText(
  sheet: MeasurementSheet,
  exp?: PermitExportLike
): string {
  const shipName = firstNonEmpty(
    sheet.consigneeName,
    exp?.consigneeName,
    sheet.customerName,
    exp?.buyerName
  );
  const shipAddressRaw = firstNonEmpty(
    sheet.consigneeAddress,
    exp?.consigneeAddress,
    sheet.customerAddress,
    exp?.buyerAddress
  );
  const shipAddress = normalizeAddressLine(shipAddressRaw);
  const district = firstNonEmpty(sheet.consigneeDistrict, exp?.consigneeDistrict);
  const state = firstNonEmpty(sheet.consigneeState, exp?.consigneeState);

  const segments: string[] = [];
  if (shipName) segments.push(shipName);
  if (shipAddress) segments.push(shipAddress);

  const combinedSoFar = segments.join(' ').toLowerCase();
  if (district && !combinedSoFar.includes(district.toLowerCase())) {
    segments.push(district);
  }
  if (
    state &&
    !combinedSoFar.includes(state.toLowerCase()) &&
    state.toLowerCase() !== district.toLowerCase()
  ) {
    segments.push(state);
  }

  return segments.join(', ');
}

export function resolveSheetBillToText(
  sheet: MeasurementSheet,
  exp?: PermitExportLike
): string {
  const billName = firstNonEmpty(
    sheet.customerName,
    exp?.buyerName,
    exp?.customerName,
    sheet.consigneeName
  );
  const billAddressRaw = firstNonEmpty(
    sheet.customerAddress,
    exp?.buyerAddress,
    sheet.consigneeAddress
  );
  const billAddress = normalizeAddressLine(billAddressRaw);
  const billState = firstNonEmpty(sheet.customerState, exp?.buyerState);

  const segments: string[] = [];
  if (billName) segments.push(billName);
  if (billAddress) segments.push(billAddress);
  const combinedSoFar = segments.join(' ').toLowerCase();
  if (billState && !combinedSoFar.includes(billState.toLowerCase())) {
    segments.push(billState);
  }

  return segments.join(', ');
}

export function resolveSheetProduceAndVolume(
  sheet: MeasurementSheet,
  exp?: PermitExportLike
): {
  kindOfTimber: string;
  quantityText: string;
  volumeCbmText: string;
  totalPieces: number;
  totalCbm: number;
} {
  const isRound = exp?.logType === 'round' || isRoundLogSheet(sheet);

  if (isRound) {
    const roundItems =
      (exp?.roundLogItems && exp.roundLogItems.length > 0 ? exp.roundLogItems : sheet.roundLogItems) || [];
    const outputUnit = exp?.roundLogOutputUnit || sheet.roundLogOutputUnit || 'CFT';
    const inputUnit = exp?.roundLogInputUnit || sheet.roundLogInputUnit || 'girth_ft_length_ft';
    const slabRates = exp?.roundLogSlabRates || sheet.roundLogSlabRates || {};
    const grouped = groupRoundLogsBySpeciesFirst(roundItems, outputUnit, inputUnit, slabRates);

    const speciesNames = Array.from(
      new Set(
        grouped.speciesSections
          .map((s) => s.woodType.trim().toUpperCase())
          .filter(Boolean)
      )
    );
    const woodNameStr = speciesNames.length > 0 ? speciesNames.join(', ') : 'TIMBER';
    const totalPieces = grouped.overallTotals.totalPieces || roundItems.length || 0;
    const totalCbm = grouped.overallTotals.totalCbm || 0;

    return {
      kindOfTimber: `Round Logs - ${woodNameStr}`,
      quantityText: `${totalPieces} ${totalPieces === 1 ? 'Log' : 'Logs'}`,
      volumeCbmText: `${totalCbm.toFixed(2)} CBM`,
      totalPieces,
      totalCbm
    };
  }

  const rawItems =
    (exp?.items && exp.items.length > 0 ? exp.items : sheet.items) || [];
  let totalPieces = 0;
  let totalCft = 0;
  const timberWoods: string[] = [];
  const boardNames: string[] = [];
  const seenTimber = new Set<string>();
  const seenBoards = new Set<string>();

  for (const it of rawItems) {
    const pcs = typeof it.pieces === 'number' ? it.pieces : parseFloat(String(it.pieces || 0)) || 0;
    if (pcs > 0) totalPieces += pcs;

    const heading = getCutLogItemSectionHeading(it).trim().toUpperCase();
    const isSheetCat =
      (it.itemCategory === 'plywood' ||
        it.itemCategory === 'ready_board' ||
        heading.includes('PLYWOOD') ||
        heading.includes('READY')) &&
      it.itemCategory !== 'timber';

    if (isSheetCat) {
      if (heading && !seenBoards.has(heading)) {
        seenBoards.add(heading);
        boardNames.push(heading);
      }
    } else {
      const cft = typeof it.cft === 'number' ? it.cft : 0;
      totalCft += cft;
      if (heading && !seenTimber.has(heading)) {
        seenTimber.add(heading);
        timberWoods.push(heading);
      }
    }
  }

  if (totalPieces === 0 && sheet.totalPieces > 0) {
    totalPieces = sheet.totalPieces;
  }
  if (totalCft === 0 && sheet.totalCft > 0) {
    totalCft = sheet.totalCft;
  }

  const totalCbm = totalCft > 0 ? Math.round((totalCft / 35.3147) * 10000) / 10000 : 0;

  const descParts: string[] = [];
  if (timberWoods.length > 0) {
    descParts.push(`Sawn Timber - ${timberWoods.join(', ')}`);
  }
  if (boardNames.length > 0) {
    descParts.push(boardNames.join(', '));
  }
  const kindOfTimber = descParts.length > 0 ? descParts.join(' | ') : 'Sawn Timber';

  return {
    kindOfTimber,
    quantityText: `${totalPieces} ${totalPieces === 1 ? 'Pc' : 'Pcs'}`,
    volumeCbmText: `${totalCbm.toFixed(4)} CBM`,
    totalPieces,
    totalCbm
  };
}

export function resolveTransportPermitSummary(
  sheet: MeasurementSheet,
  exp?: PermitExportLike,
  savedLetter?: TransportPermitLetterData
): ResolvedPermitSummary {
  const produce = resolveSheetProduceAndVolume(sheet, exp);
  const billAddr = firstNonEmpty(sheet.customerAddress, exp?.buyerAddress, sheet.consigneeAddress);
  const autoRoute = extractDestinationFromBillToAddress(billAddr, {
    destination: firstNonEmpty(sheet.consigneeDistrict, sheet.destination, exp?.destination),
    customerState: firstNonEmpty(sheet.customerState, sheet.consigneeState)
  });

  const shipToAuto = resolveSheetShipToText(sheet, exp);
  const billToAuto = resolveSheetBillToText(sheet, exp);
  const vehicleAuto = firstNonEmpty(sheet.motorVehicleNo, exp?.motorVehicleNo);

  return {
    privateDepot: firstNonEmpty(savedLetter?.privateDepot, DEFAULT_PERMIT_DEPOT),
    toPlace: firstNonEmpty(savedLetter?.toPlace, shipToAuto),
    issuedToNameAddress: firstNonEmpty(savedLetter?.issuedToNameAddress, billToAuto),
    whenceLocation: firstNonEmpty(savedLetter?.whenceLocation, DEFAULT_PERMIT_DEPOT),
    route: firstNonEmpty(savedLetter?.route, autoRoute),
    vehicleNo: firstNonEmpty(savedLetter?.vehicleNo, vehicleAuto),
    checkPost: firstNonEmpty(savedLetter?.checkPost, DEFAULT_PERMIT_CHECK_POST),
    timeAllowed: firstNonEmpty(savedLetter?.timeAllowed, DEFAULT_PERMIT_TIME_ALLOWED),
    kindOfTimber: firstNonEmpty(savedLetter?.produceDescription, produce.kindOfTimber),
    quantityText: produce.quantityText,
    volumeCbmText: produce.volumeCbmText,
    permitCreatedDate: firstNonEmpty(savedLetter?.permitCreatedDate, formatPermitDate(new Date()))
  };
}

export function buildInitialPermitLetterDraft(
  sheet: MeasurementSheet,
  exp?: PermitExportLike
): TransportPermitLetterData {
  const existing = sheet.transportPermitLetter;
  const resolved = resolveTransportPermitSummary(sheet, exp, existing);

  return {
    attached: Boolean(existing?.attached),
    passANo: existing?.passANo || '',
    privateDepot: resolved.privateDepot,
    toPlace: resolved.toPlace,
    issuedToNameAddress: resolved.issuedToNameAddress,
    whenceLocation: resolved.whenceLocation,
    whenceDate: existing?.whenceDate || '',
    route: resolved.route,
    vehicleNo: resolved.vehicleNo,
    checkPost: resolved.checkPost,
    timeAllowed: resolved.timeAllowed,
    formPassNo: existing?.formPassNo || '',
    formPassDate: existing?.formPassDate || '',
    produceDescription: resolved.kindOfTimber,
    permitCreatedDate: existing?.permitCreatedDate || formatPermitDate(new Date()),
    updatedAt: existing?.updatedAt
  };
}
