import type {
  AdditionalCharges,
  MeasurementItem,
  MeasurementSheet,
  MeasurementSheetSubSplit,
  PaymentMethodType,
  PaymentModeType,
  PaymentSplitBreakdown,
  RoundLogItem,
  SheetDiscount,
  TransportPermitLetterData
} from '../../src/types/index.js';
import {
  computeAnalyticsSummary,
  resolveSheetChargesTotal,
  resolveSheetGrandTotal,
  resolveSheetMaterialSubtotal,
  resolveSheetPaymentSummary
} from '../../src/utils/analytics.js';
import { sanitizeAndComputeSheet } from '../../src/utils/sheetSerialization.js';

export interface CrmDtoOptions {
  includeItems?: boolean;
  includeAttachments?: boolean;
  publicBaseUrl?: string;
}

export interface CrmSheetDto {
  id: string;
  referenceNumber: string;
  sheetName: string;
  projectName: string;
  measurementDate: string;
  voucherType: 'sales' | 'purchase';
  logType: 'cut' | 'round';
  roundLogOutputUnit?: 'CFT' | 'CBM';
  roundLogInputUnit?: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  invoiceStartedAt?: string;
  invoiceUrl?: string;
  notes: string;
  customer: {
    name: string;
    phone: string;
    address: string;
    gstin: string;
    state: string;
    stateCode: string;
    type: 'b2b' | 'b2c';
    destination: string;
  };
  consignee: {
    name: string;
    phone: string;
    address: string;
    gstin: string;
    district: string;
    state: string;
    stateCode: string;
  };
  transport: {
    motorVehicleNo: string;
    gstNumber: string;
    billOfEntryNo: string;
    boeDate: string;
    containerNo: string;
    termsOfDelivery: string;
    paymentTerms: string;
    buyerOrderNo: string;
    buyerOrderDate: string;
  };
  totals: {
    totalEntries: number;
    totalPieces: number;
    totalCft: number;
    totalSqft: number;
    materialSubtotal: number;
    chargesTotal: number;
    discountAmount: number;
    gstPercent: number;
    gstAmount: number;
    grandTotal: number;
  };
  payment: {
    isConfirmed: boolean;
    status: 'paid' | 'partial' | 'due';
    billTotal: number;
    advanceAmount: number;
    paidAmount: number;
    dueAmount: number;
    paymentProgressPercent: number;
    paymentMode?: PaymentModeType;
    paymentMethod?: PaymentMethodType;
    paymentSplit?: PaymentSplitBreakdown;
    paymentUpdatedAt?: string;
    paymentNote?: string;
  };
  isImported?: boolean;
  transportPermitLetter?: TransportPermitLetterData;
  subInvoiceSplit?: MeasurementSheetSubSplit;
  charges?: AdditionalCharges;
  discount?: SheetDiscount;
  gst: {
    gstPercent: number;
    customGstTaxableAmount?: number;
  };
  items?: MeasurementItem[];
  roundLogItems?: RoundLogItem[];
  roundLogSlabRates?: Record<string, number>;
  attachments: Array<{
    id: string;
    name: string;
    sourceType: 'image' | 'pdf';
    width: number;
    height: number;
    dataUrl?: string;
  }>;
  syncMeta: {
    syncOrigin: 'calcy' | 'crm';
    syncUpdatedAt?: string;
  };
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function toFiniteNumber(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function computeExplicitGst(
  sheet: MeasurementSheet,
  materialSubtotal: number,
  chargesTotal: number,
  discountAmt: number
): number {
  const gstPct = Math.max(0, sheet.gstPercent || 0);
  if (gstPct <= 0) return 0;
  const fallbackBase = Math.max(0, materialSubtotal + chargesTotal - discountAmt);
  const taxableBase =
    sheet.customGstTaxableAmount !== undefined && sheet.customGstTaxableAmount !== null
      ? Math.max(0, sheet.customGstTaxableAmount)
      : fallbackBase;
  return round2((taxableBase * gstPct) / 100);
}

/**
 * Converts a hydrated `MeasurementSheet` into a clean, CRM-ready JSON DTO.
 */
export function toCrmSheetDto(
  sheet: MeasurementSheet,
  options: CrmDtoOptions = {}
): CrmSheetDto {
  const includeItems = options.includeItems !== false;
  const includeAttachments = Boolean(options.includeAttachments);

  const payment = resolveSheetPaymentSummary(sheet);
  const materialSubtotal = resolveSheetMaterialSubtotal(sheet);
  const chargesTotal = resolveSheetChargesTotal(sheet);
  const discountAmount = Math.max(0, round2(sheet.discount?.amount || 0));
  const gstPercent = Math.max(0, sheet.gstPercent || 0);
  const gstAmount = computeExplicitGst(sheet, materialSubtotal, chargesTotal, discountAmount);
  const grandTotal = resolveSheetGrandTotal(sheet);

  const baseUrl = options.publicBaseUrl ? options.publicBaseUrl.replace(/\/+$/, '') : '';
  const invoiceUrl = baseUrl
    ? `${baseUrl}/?invoice=${encodeURIComponent(sheet.id)}`
    : `/?invoice=${encodeURIComponent(sheet.id)}`;

  const attachments = (sheet.attachedFiles || []).map((att) => ({
    id: att.id,
    name: att.name,
    sourceType: att.sourceType,
    width: att.width,
    height: att.height,
    ...(includeAttachments ? { dataUrl: att.dataUrl } : {})
  }));

  return {
    id: sheet.id,
    referenceNumber: sheet.referenceNumber || '',
    sheetName: sheet.sheetName || '',
    projectName: sheet.projectName || '',
    measurementDate: sheet.measurementDate || '',
    voucherType: sheet.voucherType === 'purchase' ? 'purchase' : 'sales',
    logType: sheet.logType === 'round' ? 'round' : 'cut',
    ...(sheet.roundLogOutputUnit ? { roundLogOutputUnit: sheet.roundLogOutputUnit } : {}),
    ...(sheet.roundLogInputUnit ? { roundLogInputUnit: sheet.roundLogInputUnit } : {}),
    createdByName: sheet.createdByName || '',
    createdAt: sheet.createdAt,
    updatedAt: sheet.updatedAt,
    ...(sheet.invoiceStartedAt ? { invoiceStartedAt: sheet.invoiceStartedAt } : {}),
    invoiceUrl,
    notes: sheet.notes || '',
    customer: {
      name: sheet.customerName || '',
      phone: sheet.customerPhone || '',
      address: sheet.customerAddress || '',
      gstin: sheet.customerGstin || '',
      state: sheet.customerState || '',
      stateCode: sheet.customerStateCode || '',
      type: sheet.customerType === 'b2b' ? 'b2b' : 'b2c',
      destination: sheet.destination || ''
    },
    consignee: {
      name: sheet.consigneeName || '',
      phone: sheet.consigneePhone || '',
      address: sheet.consigneeAddress || '',
      gstin: sheet.consigneeGstin || '',
      district: sheet.consigneeDistrict || '',
      state: sheet.consigneeState || '',
      stateCode: sheet.consigneeStateCode || ''
    },
    transport: {
      motorVehicleNo: sheet.motorVehicleNo || '',
      gstNumber: sheet.gstNumber || '',
      billOfEntryNo: sheet.billOfEntryNo || '',
      boeDate: sheet.boeDate || '',
      containerNo: sheet.containerNo || '',
      termsOfDelivery: sheet.termsOfDelivery || '',
      paymentTerms: sheet.paymentTerms || '',
      buyerOrderNo: sheet.buyerOrderNo || '',
      buyerOrderDate: sheet.buyerOrderDate || ''
    },
    totals: {
      totalEntries: sheet.totalEntries || 0,
      totalPieces: sheet.totalPieces || 0,
      totalCft: sheet.totalCft || 0,
      totalSqft: sheet.totalSqft || 0,
      materialSubtotal,
      chargesTotal,
      discountAmount,
      gstPercent,
      gstAmount,
      grandTotal
    },
    payment: {
      isConfirmed: Boolean(sheet.isConfirmed),
      status: payment.status,
      billTotal: payment.billTotal,
      advanceAmount: payment.advanceAmount,
      paidAmount: payment.paidAmount,
      dueAmount: payment.dueAmount,
      paymentProgressPercent: payment.paymentProgressPercent,
      ...(sheet.paymentMode ? { paymentMode: sheet.paymentMode } : {}),
      ...(sheet.paymentMethod ? { paymentMethod: sheet.paymentMethod } : {}),
      ...(sheet.paymentSplit ? { paymentSplit: sheet.paymentSplit } : {}),
      ...(payment.paymentUpdatedAt ? { paymentUpdatedAt: payment.paymentUpdatedAt } : {}),
      ...(payment.paymentNote ? { paymentNote: payment.paymentNote } : {})
    },
    ...(sheet.isImported !== undefined ? { isImported: Boolean(sheet.isImported) } : {}),
    ...(sheet.transportPermitLetter
      ? { transportPermitLetter: sheet.transportPermitLetter }
      : {}),
    ...(sheet.subInvoiceSplit ? { subInvoiceSplit: sheet.subInvoiceSplit } : {}),
    ...(sheet.additionalCharges ? { charges: sheet.additionalCharges } : {}),
    ...(sheet.discount ? { discount: sheet.discount } : {}),
    gst: {
      gstPercent,
      ...(sheet.customGstTaxableAmount !== undefined
        ? { customGstTaxableAmount: sheet.customGstTaxableAmount }
        : {})
    },
    ...(includeItems ? { items: sheet.items || [] } : {}),
    ...(includeItems && Array.isArray(sheet.roundLogItems)
      ? { roundLogItems: sheet.roundLogItems }
      : {}),
    ...(sheet.roundLogSlabRates ? { roundLogSlabRates: sheet.roundLogSlabRates } : {}),
    attachments,
    syncMeta: {
      syncOrigin: sheet.syncOrigin === 'crm' ? 'crm' : 'calcy',
      ...(sheet.syncUpdatedAt ? { syncUpdatedAt: sheet.syncUpdatedAt } : {})
    }
  };
}

function pickString(
  primary: unknown,
  secondary: unknown,
  fallback: string | undefined
): string | undefined {
  if (typeof primary === 'string') return primary;
  if (typeof secondary === 'string') return secondary;
  return fallback;
}

/**
 * Safely merges CRM create/patch payloads onto an existing `MeasurementSheet` (or builds a new one)
 * while preserving untouched nested snapshots (`items`, `roundLogItems`, `proformaExportData`, `attachedFiles`).
 */
export function applyCrmPayloadToSheet(
  existing: MeasurementSheet | null,
  body: Record<string, any>,
  options: { idOverride?: string; userId?: string } = {}
): {
  sheet?: MeasurementSheet;
  itemsModified: boolean;
  error?: string;
} {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { itemsModified: false, error: 'Request body must be a JSON object.' };
  }

  const nestedCustomer =
    body.customer && typeof body.customer === 'object' ? (body.customer as Record<string, any>) : {};
  const nestedConsignee =
    body.consignee && typeof body.consignee === 'object'
      ? (body.consignee as Record<string, any>)
      : {};
  const nestedTransport =
    body.transport && typeof body.transport === 'object'
      ? (body.transport as Record<string, any>)
      : {};
  const nestedPayment =
    body.payment && typeof body.payment === 'object' ? (body.payment as Record<string, any>) : {};
  const nestedGst =
    body.gst && typeof body.gst === 'object' ? (body.gst as Record<string, any>) : {};

  const itemsModified = Array.isArray(body.items);
  const hasRoundLogItems = Array.isArray(body.roundLogItems);

  const nextCustomerGstin = pickString(
    body.customerGstin,
    nestedCustomer.gstin,
    existing?.customerGstin
  );
  const rawCustomerType = pickString(
    body.customerType,
    nestedCustomer.type,
    existing?.customerType
  );
  const resolvedCustomerType: 'b2b' | 'b2c' =
    rawCustomerType === 'b2b' ||
    (rawCustomerType !== 'b2c' && Boolean(nextCustomerGstin && nextCustomerGstin.trim().length >= 15))
      ? 'b2b'
      : 'b2c';

  const resolvedVoucherType: 'sales' | 'purchase' =
    body.voucherType === 'purchase' ||
    (body.voucherType !== 'sales' && existing?.voucherType === 'purchase')
      ? 'purchase'
      : 'sales';

  const baseSheet: MeasurementSheet = existing || {
    id: options.idOverride || (typeof body.id === 'string' ? body.id : ''),
    userId: options.userId || 'crm',
    sheetName: '',
    customerName: '',
    projectName: '',
    referenceNumber: '',
    measurementDate: new Date().toISOString().split('T')[0],
    notes: '',
    items: [],
    totalEntries: 0,
    totalPieces: 0,
    totalCft: 0,
    totalSqft: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  // Validate numeric payment/charge fields before mutating
  const explicitPaid = toFiniteNumber(
    body.paidAmount !== undefined ? body.paidAmount : nestedPayment.paidAmount
  );
  const addPaymentAmount = toFiniteNumber(
    body.addPaymentAmount !== undefined ? body.addPaymentAmount : nestedPayment.addPaymentAmount
  );
  const explicitAdvance = toFiniteNumber(
    body.advanceAmount !== undefined ? body.advanceAmount : nestedPayment.advanceAmount
  );

  if (
    (body.paidAmount !== undefined || nestedPayment.paidAmount !== undefined) &&
    (explicitPaid === undefined || explicitPaid < 0)
  ) {
    return { itemsModified: false, error: 'paidAmount must be a non-negative number.' };
  }
  if (
    (body.addPaymentAmount !== undefined || nestedPayment.addPaymentAmount !== undefined) &&
    (addPaymentAmount === undefined || addPaymentAmount < 0)
  ) {
    return { itemsModified: false, error: 'addPaymentAmount must be a non-negative number.' };
  }
  if (
    (body.advanceAmount !== undefined || nestedPayment.advanceAmount !== undefined) &&
    (explicitAdvance === undefined || explicitAdvance < 0)
  ) {
    return { itemsModified: false, error: 'advanceAmount must be a non-negative number.' };
  }

  let nextPaidAmount = existing?.paidAmount;
  if (explicitPaid !== undefined) {
    nextPaidAmount = round2(explicitPaid);
  } else if (addPaymentAmount !== undefined) {
    const currentBaseline = existing
      ? resolveSheetPaymentSummary(existing).paidAmount
      : Math.max(0, explicitAdvance || 0);
    nextPaidAmount = round2(currentBaseline + addPaymentAmount);
  }

  const nextConfirmed =
    typeof body.isConfirmed === 'boolean'
      ? body.isConfirmed
      : typeof nestedPayment.isConfirmed === 'boolean'
        ? nestedPayment.isConfirmed
        : existing?.isConfirmed;

  const paymentFieldTouched =
    explicitPaid !== undefined ||
    addPaymentAmount !== undefined ||
    explicitAdvance !== undefined ||
    body.paymentNote !== undefined ||
    nestedPayment.paymentNote !== undefined ||
    body.isConfirmed !== undefined ||
    nestedPayment.isConfirmed !== undefined;

  const nextPaymentUpdatedAt =
    pickString(body.paymentUpdatedAt, nestedPayment.paymentUpdatedAt, undefined) ||
    (paymentFieldTouched ? new Date().toISOString() : existing?.paymentUpdatedAt);

  const explicitFinalGrandTotal = toFiniteNumber(body.finalGrandTotal);
  const hasChargesOrGstOrDiscEdit =
    body.additionalCharges !== undefined ||
    body.charges !== undefined ||
    body.discount !== undefined ||
    body.gstPercent !== undefined ||
    nestedGst.gstPercent !== undefined ||
    body.customGstTaxableAmount !== undefined ||
    nestedGst.customGstTaxableAmount !== undefined ||
    itemsModified ||
    hasRoundLogItems;

  const resolvedProformaExportData =
    hasChargesOrGstOrDiscEdit || explicitFinalGrandTotal !== undefined
      ? baseSheet.proformaExportData
        ? {
            ...baseSheet.proformaExportData,
            ...(explicitFinalGrandTotal !== undefined
              ? { finalGrandTotal: explicitFinalGrandTotal }
              : { finalGrandTotal: undefined })
          }
        : undefined
      : baseSheet.proformaExportData;

  const mergedPartial: Partial<MeasurementSheet> = {
    ...baseSheet,
    ...(options.idOverride ? { id: options.idOverride } : {}),
    proformaExportData: resolvedProformaExportData,
    sheetName: pickString(body.sheetName, undefined, baseSheet.sheetName),
    projectName: pickString(body.projectName, undefined, baseSheet.projectName),
    referenceNumber: pickString(body.referenceNumber, undefined, baseSheet.referenceNumber),
    measurementDate: pickString(body.measurementDate, undefined, baseSheet.measurementDate),
    notes: pickString(body.notes, undefined, baseSheet.notes),
    voucherType: resolvedVoucherType,
    customerType: resolvedCustomerType,
    customerName: pickString(body.customerName, nestedCustomer.name, baseSheet.customerName),
    customerPhone: pickString(body.customerPhone, nestedCustomer.phone, baseSheet.customerPhone),
    customerAddress: pickString(
      body.customerAddress,
      nestedCustomer.address,
      baseSheet.customerAddress
    ),
    customerGstin: nextCustomerGstin,
    customerState: pickString(body.customerState, nestedCustomer.state, baseSheet.customerState),
    customerStateCode: pickString(
      body.customerStateCode,
      nestedCustomer.stateCode,
      baseSheet.customerStateCode
    ),
    destination: pickString(body.destination, nestedCustomer.destination, baseSheet.destination),
    consigneeName: pickString(body.consigneeName, nestedConsignee.name, baseSheet.consigneeName),
    consigneePhone: pickString(
      body.consigneePhone,
      nestedConsignee.phone,
      baseSheet.consigneePhone
    ),
    consigneeAddress: pickString(
      body.consigneeAddress,
      nestedConsignee.address,
      baseSheet.consigneeAddress
    ),
    consigneeGstin: pickString(
      body.consigneeGstin,
      nestedConsignee.gstin,
      baseSheet.consigneeGstin
    ),
    consigneeDistrict: pickString(
      body.consigneeDistrict,
      nestedConsignee.district,
      baseSheet.consigneeDistrict
    ),
    consigneeState: pickString(
      body.consigneeState,
      nestedConsignee.state,
      baseSheet.consigneeState
    ),
    consigneeStateCode: pickString(
      body.consigneeStateCode,
      nestedConsignee.stateCode,
      baseSheet.consigneeStateCode
    ),
    motorVehicleNo: pickString(
      body.motorVehicleNo,
      nestedTransport.motorVehicleNo,
      baseSheet.motorVehicleNo
    ),
    gstNumber: pickString(body.gstNumber, nestedTransport.gstNumber, baseSheet.gstNumber),
    billOfEntryNo: pickString(
      body.billOfEntryNo,
      nestedTransport.billOfEntryNo,
      baseSheet.billOfEntryNo
    ),
    boeDate: pickString(body.boeDate, nestedTransport.boeDate, baseSheet.boeDate),
    containerNo: pickString(body.containerNo, nestedTransport.containerNo, baseSheet.containerNo),
    termsOfDelivery: pickString(
      body.termsOfDelivery,
      nestedTransport.termsOfDelivery,
      baseSheet.termsOfDelivery
    ),
    paymentTerms: pickString(
      body.paymentTerms,
      nestedTransport.paymentTerms,
      baseSheet.paymentTerms
    ),
    buyerOrderNo: pickString(
      body.buyerOrderNo,
      nestedTransport.buyerOrderNo,
      baseSheet.buyerOrderNo
    ),
    buyerOrderDate: pickString(
      body.buyerOrderDate,
      nestedTransport.buyerOrderDate,
      baseSheet.buyerOrderDate
    ),
    createdByName: pickString(body.createdByName, undefined, baseSheet.createdByName),
    logType: body.logType === 'round' ? 'round' : body.logType === 'cut' ? 'cut' : baseSheet.logType,
    roundLogOutputUnit:
      body.roundLogOutputUnit === 'CBM' || body.roundLogOutputUnit === 'CFT'
        ? body.roundLogOutputUnit
        : baseSheet.roundLogOutputUnit,
    roundLogInputUnit: pickString(body.roundLogInputUnit, undefined, baseSheet.roundLogInputUnit) as MeasurementSheet['roundLogInputUnit'],
    items: itemsModified ? (body.items as MeasurementItem[]) : baseSheet.items,
    roundLogItems: hasRoundLogItems
      ? (body.roundLogItems as RoundLogItem[])
      : baseSheet.roundLogItems,
    roundLogSlabRates:
      body.roundLogSlabRates && typeof body.roundLogSlabRates === 'object'
        ? (body.roundLogSlabRates as Record<string, number>)
        : baseSheet.roundLogSlabRates,
    additionalCharges:
      body.additionalCharges !== undefined
        ? body.additionalCharges
        : body.charges !== undefined
          ? body.charges
          : baseSheet.additionalCharges,
    discount: body.discount !== undefined ? body.discount : baseSheet.discount,
    gstPercent:
      body.gstPercent !== undefined
        ? toFiniteNumber(body.gstPercent)
        : nestedGst.gstPercent !== undefined
          ? toFiniteNumber(nestedGst.gstPercent)
          : baseSheet.gstPercent,
    customGstTaxableAmount:
      body.customGstTaxableAmount !== undefined
        ? toFiniteNumber(body.customGstTaxableAmount)
        : nestedGst.customGstTaxableAmount !== undefined
          ? toFiniteNumber(nestedGst.customGstTaxableAmount)
          : baseSheet.customGstTaxableAmount,
    finalGrandTotal:
      explicitFinalGrandTotal !== undefined
        ? explicitFinalGrandTotal
        : hasChargesOrGstOrDiscEdit
          ? undefined
          : baseSheet.finalGrandTotal,
    isConfirmed: nextConfirmed,
    advanceAmount:
      explicitAdvance !== undefined ? explicitAdvance : baseSheet.advanceAmount,
    paidAmount: nextPaidAmount,
    paymentUpdatedAt: nextPaymentUpdatedAt,
    paymentNote: pickString(body.paymentNote, nestedPayment.paymentNote, baseSheet.paymentNote),
    syncOrigin: 'crm',
    syncUpdatedAt: new Date().toISOString()
  };

  if (
    !existing &&
    !mergedPartial.customerName?.trim() &&
    !mergedPartial.sheetName?.trim() &&
    (!mergedPartial.items || mergedPartial.items.length === 0) &&
    (!mergedPartial.roundLogItems || mergedPartial.roundLogItems.length === 0)
  ) {
    return {
      itemsModified: false,
      error:
        'Provide at least one of customerName, sheetName, items, or roundLogItems when creating a sheet.'
    };
  }

  const computed = sanitizeAndComputeSheet(
    mergedPartial,
    options.userId || baseSheet.userId || 'crm'
  );

  // Recompute summary finalGrandTotal when line items/charges/discount/GST were edited without explicit finalGrandTotal
  if (explicitFinalGrandTotal === undefined) {
    const recomputedGrand = resolveSheetGrandTotal(computed);
    if (recomputedGrand > 0) {
      computed.finalGrandTotal = recomputedGrand;
      if (hasChargesOrGstOrDiscEdit && computed.proformaExportData) {
        computed.proformaExportData = {
          ...computed.proformaExportData,
          finalGrandTotal: recomputedGrand
        };
      }
    }
  }

  return {
    sheet: computed,
    itemsModified
  };
}

export interface CrmCustomerRecord {
  key: string;
  customerName: string;
  customerPhone: string;
  customerType: 'b2b' | 'b2c';
  address: string;
  gstin: string;
  state: string;
  stateCode: string;
  destination: string;
  totalOrders: number;
  confirmedOrders: number;
  unconfirmedOrders: number;
  confirmedBilled: number;
  paidAmount: number;
  dueAmount: number;
  unconfirmedAmount: number;
  lastDateKey: string;
  sheetIds: string[];
}

/**
 * Builds an enriched unique customer directory combining analytics totals with latest contact details.
 */
export function buildCrmCustomerList(sheets: MeasurementSheet[]): CrmCustomerRecord[] {
  const analytics = computeAnalyticsSummary(sheets);
  const contactMap = new Map<
    string,
    {
      address: string;
      gstin: string;
      state: string;
      stateCode: string;
      destination: string;
      sheetIds: string[];
      latestTs: number;
    }
  >();

  for (const s of sheets) {
    const rawName = (s.customerName || '').trim() || 'Direct / Cash Customer';
    const rawPhone = (s.customerPhone || '').trim();
    const key = `${rawName.toLowerCase()}::${rawPhone.replace(/\D/g, '').slice(-10)}`;
    const ts = new Date(s.updatedAt || s.createdAt || 0).getTime() || 0;
    const prev = contactMap.get(key);
    if (!prev) {
      contactMap.set(key, {
        address: s.customerAddress || '',
        gstin: s.customerGstin || '',
        state: s.customerState || '',
        stateCode: s.customerStateCode || '',
        destination: s.destination || '',
        sheetIds: [s.id],
        latestTs: ts
      });
    } else {
      prev.sheetIds.push(s.id);
      if (ts >= prev.latestTs) {
        prev.address = s.customerAddress || prev.address;
        prev.gstin = s.customerGstin || prev.gstin;
        prev.state = s.customerState || prev.state;
        prev.stateCode = s.customerStateCode || prev.stateCode;
        prev.destination = s.destination || prev.destination;
        prev.latestTs = ts;
      } else {
        if (!prev.address && s.customerAddress) prev.address = s.customerAddress;
        if (!prev.gstin && s.customerGstin) prev.gstin = s.customerGstin;
      }
    }
  }

  return analytics.customerLedger.map((entry) => {
    const contact = contactMap.get(entry.key);
    return {
      ...entry,
      address: contact?.address || '',
      gstin: contact?.gstin || '',
      state: contact?.state || '',
      stateCode: contact?.stateCode || '',
      destination: contact?.destination || '',
      sheetIds: contact?.sheetIds || []
    };
  });
}
