import type {
  MeasurementItem,
  MeasurementSheet,
  MeasurementSheetSubSplit,
  RoundLogItem,
  SubInvoiceMeta
} from '../types/index.js';
import { calculateTotals, formatValue } from './calculator.js';
import {
  formatRoundLogGirthDisplay,
  formatRoundLogLengthDisplay,
  formatRoundLogMetersDisplay,
  formatRoundLogNo,
  getRoundLogGirthMeters,
  getRoundLogLengthMeters,
  isRoundLogSheet
} from './roundLogCalculator.js';

export interface SelectableLogRow {
  id: string;
  primaryTitle: string;
  woodSpecies: string;
  dimensionsText: string;
  volumeText: string;
  cft: number;
  volume: number;
  unit: 'CFT' | 'CBM' | 'SQFT';
  pieces: number;
  searchText: string;
}

export function resolveBaseInvoiceNumber(sheet: MeasurementSheet): string {
  const customNo = sheet.proformaExportData?.invoiceNo;
  if (customNo !== undefined && customNo !== null && String(customNo).trim() !== '') {
    return String(customNo).trim();
  }
  if (sheet.referenceNumber && sheet.referenceNumber.trim() !== '') {
    return sheet.referenceNumber.trim().replace(/^REF-/i, '');
  }
  return '';
}

export function getDefaultSubInvoiceNo(
  baseSheet: MeasurementSheet,
  slot: 'selected' | 'remaining'
): string {
  const base = resolveBaseInvoiceNumber(baseSheet);
  const suffix = slot === 'selected' ? 'A' : 'B';
  return base ? `${base}-${suffix}` : `SUB-${suffix}`;
}

export function getSelectableLogRows(sheet: MeasurementSheet): SelectableLogRow[] {
  const isRound = isRoundLogSheet(sheet);

  if (isRound) {
    const outputUnit: 'CFT' | 'CBM' = sheet.roundLogOutputUnit === 'CBM' ? 'CBM' : 'CFT';
    const inputUnit = sheet.roundLogInputUnit || 'girth_in_length_ft';
    const logs: RoundLogItem[] = sheet.roundLogItems || [];

    return logs.map((it, idx) => {
      const logNo = formatRoundLogNo(it) || String(idx + 1);
      const species = (it.woodType || 'ROUND LOG').trim().toUpperCase();
      const lMeters = getRoundLogLengthMeters(it.length, it.inputUnit, inputUnit);
      const gMeters = getRoundLogGirthMeters(it, inputUnit);
      const lOrig = formatRoundLogLengthDisplay(it.length, it.inputUnit, inputUnit);
      const gOrig = formatRoundLogGirthDisplay(it, inputUnit);
      const activeVol = outputUnit === 'CFT' ? (it.cft || it.volume || 0) : (it.cbm || it.volume || 0);
      const pieces = Number(it.pieces) || 1;
      const dimensionsText = `${formatRoundLogMetersDisplay(lMeters)} × ${formatRoundLogMetersDisplay(gMeters)} (${lOrig} × ${gOrig})`;
      const volumeText = `${formatValue(activeVol, 2)} ${outputUnit}`;
      const id = String(it.id || `round_${idx}`);

      return {
        id,
        primaryTitle: `Log #${logNo}`,
        woodSpecies: species,
        dimensionsText,
        volumeText,
        cft: Number(it.cft) || (outputUnit === 'CFT' ? activeVol : activeVol * 35.3147),
        volume: activeVol,
        unit: outputUnit,
        pieces,
        searchText: `${logNo} ${species} ${dimensionsText} ${volumeText}`.toLowerCase()
      };
    });
  }

  const items: MeasurementItem[] = sheet.items || [];
  return items.map((it, idx) => {
    const sn = it.serialNumber || idx + 1;
    const species = (it.woodType || 'Timber').trim();
    const isSheet = it.itemCategory === 'plywood' || it.itemCategory === 'ready_board';
    const pieces = typeof it.pieces === 'number' ? it.pieces : parseFloat(String(it.pieces)) || 0;
    const sizeText = isSheet
      ? it.itemCategory === 'plywood'
        ? `8 × 4 (${it.brand || 'Red Tag'})`
        : `${it.boardSize || `8 × ${it.widthInches || 12}`} (${it.brand || 'Mine Gold'})`
      : `${it.lengthFeet}' × ${it.widthInches}" × ${it.thicknessInches}"`;
    const dimensionsText = `${sizeText} × ${pieces} pcs`;
    const cftVal = Number(it.cft) || 0;
    const sqftVal = Number(it.sqft) || 0;
    const volumeText = isSheet
      ? `${formatValue(sqftVal, 2)} SQFT`
      : `${formatValue(cftVal, 3)} CFT`;
    const id = String(it.id || `cut_${idx}`);

    return {
      id,
      primaryTitle: `Row #${sn}`,
      woodSpecies: species,
      dimensionsText,
      volumeText,
      cft: cftVal,
      volume: isSheet ? sqftVal : cftVal,
      unit: isSheet ? 'SQFT' : 'CFT',
      pieces,
      searchText: `${sn} ${species} ${dimensionsText} ${volumeText}`.toLowerCase()
    };
  });
}

export function buildSubMeasurementSheet(
  baseSheet: MeasurementSheet,
  split: MeasurementSheetSubSplit,
  slot: 'selected' | 'remaining'
): MeasurementSheet {
  const isRound = isRoundLogSheet(baseSheet);
  const selectedSet = new Set(split.selectedItemIds || []);
  const slotMeta: SubInvoiceMeta | undefined =
    slot === 'selected' ? split.selectedMeta : split.remainingMeta;
  const parentExp = baseSheet.proformaExportData || {};

  const pickVal = (overrideVal?: string, ...fallbacks: Array<unknown>) => {
    if (overrideVal !== undefined && overrideVal.trim() !== '') return overrideVal.trim();
    for (const fb of fallbacks) {
      if (typeof fb === 'string' && fb.trim() !== '') return fb.trim();
    }
    return '';
  };

  const resolvedInvoiceNo =
    slotMeta?.invoiceNo?.trim() || getDefaultSubInvoiceNo(baseSheet, slot);
  const resolvedGstNumber = pickVal(slotMeta?.gstNumber, baseSheet.gstNumber, parentExp.gstNumber);
  const resolvedBoeNo = pickVal(slotMeta?.billOfEntryNo, baseSheet.billOfEntryNo, parentExp.billOfEntryNo);
  const resolvedBoeDate = pickVal(slotMeta?.boeDate, baseSheet.boeDate, parentExp.boeDate);
  const resolvedVehicleNo = pickVal(slotMeta?.motorVehicleNo, baseSheet.motorVehicleNo, parentExp.motorVehicleNo);
  const resolvedContainerNo = pickVal(slotMeta?.containerNo, baseSheet.containerNo, parentExp.containerNo);
  const resolvedImported =
    slotMeta?.isImported !== undefined
      ? Boolean(slotMeta.isImported)
      : Boolean(baseSheet.isImported);
  const resolvedPermitLetter = slotMeta?.transportPermitLetter ?? baseSheet.transportPermitLetter;

  if (isRound) {
    const allLogs = baseSheet.roundLogItems || [];
    const subsetLogs = allLogs.filter((it, idx) => {
      const id = String(it.id || `round_${idx}`);
      return slot === 'selected' ? selectedSet.has(id) : !selectedSet.has(id);
    });
    const outputUnit: 'CFT' | 'CBM' = baseSheet.roundLogOutputUnit === 'CBM' ? 'CBM' : 'CFT';
    const totalPieces = subsetLogs.reduce((acc, it) => acc + (Number(it.pieces) || 1), 0);
    const totalCft = subsetLogs.reduce((acc, it) => {
      const cft =
        typeof it.cft === 'number' && it.cft > 0
          ? it.cft
          : outputUnit === 'CFT'
            ? Number(it.volume) || 0
            : (Number(it.volume) || 0) * 35.3147;
      return acc + cft;
    }, 0);

    return {
      ...baseSheet,
      sheetName: `${baseSheet.customerName || baseSheet.sheetName || 'Measurement'} (${resolvedInvoiceNo})`,
      referenceNumber: `REF-${resolvedInvoiceNo}`,
      gstNumber: resolvedGstNumber,
      billOfEntryNo: resolvedBoeNo,
      boeDate: resolvedBoeDate,
      motorVehicleNo: resolvedVehicleNo,
      containerNo: resolvedContainerNo,
      isImported: resolvedImported,
      transportPermitLetter: resolvedPermitLetter,
      items: [],
      roundLogItems: subsetLogs,
      totalEntries: subsetLogs.length,
      totalPieces,
      totalCft,
      totalSqft: 0,
      proformaExportData: {
        ...parentExp,
        invoiceNo: resolvedInvoiceNo,
        gstNumber: resolvedGstNumber,
        billOfEntryNo: resolvedBoeNo,
        boeDate: resolvedBoeDate,
        motorVehicleNo: resolvedVehicleNo,
        containerNo: resolvedContainerNo,
        transportPermitLetter: resolvedPermitLetter,
        roundLogItems: subsetLogs,
        items: undefined
      }
    };
  }

  const allItems = baseSheet.items || [];
  const subsetItems = allItems
    .filter((it, idx) => {
      const id = String(it.id || `cut_${idx}`);
      return slot === 'selected' ? selectedSet.has(id) : !selectedSet.has(id);
    })
    .map((it, idx) => ({
      ...it,
      serialNumber: idx + 1
    }));

  const cutTotals = calculateTotals(subsetItems, undefined, 0, true);

  return {
    ...baseSheet,
    sheetName: `${baseSheet.customerName || baseSheet.sheetName || 'Measurement'} (${resolvedInvoiceNo})`,
    referenceNumber: `REF-${resolvedInvoiceNo}`,
    gstNumber: resolvedGstNumber,
    billOfEntryNo: resolvedBoeNo,
    boeDate: resolvedBoeDate,
    motorVehicleNo: resolvedVehicleNo,
    containerNo: resolvedContainerNo,
    isImported: resolvedImported,
    transportPermitLetter: resolvedPermitLetter,
    items: subsetItems,
    roundLogItems: undefined,
    totalEntries: cutTotals.totalEntries,
    totalPieces: cutTotals.totalPieces,
    totalCft: cutTotals.totalCft,
    totalSqft: cutTotals.totalSqft,
    proformaExportData: {
      ...parentExp,
      invoiceNo: resolvedInvoiceNo,
      gstNumber: resolvedGstNumber,
      billOfEntryNo: resolvedBoeNo,
      boeDate: resolvedBoeDate,
      motorVehicleNo: resolvedVehicleNo,
      containerNo: resolvedContainerNo,
      transportPermitLetter: resolvedPermitLetter,
      items: undefined,
      roundLogItems: undefined
    }
  };
}
