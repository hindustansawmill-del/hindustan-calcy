import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { BusinessSettings, MeasurementSheet } from '../types';
import { resolveBusinessSettings, detectImageDataUrlFormat } from './businessSettings';
import { LOGO_ICON_BASE64 } from './logoBase64';
import { formatIndianCurrency } from './indianNumberWords';
import { resolveSheetPaymentSummary } from './analytics';
import { formatValue } from './calculator';
import { getRoundLogSheetVolume, isRoundLogSheet } from './roundLogCalculator';
import { resolveEffectiveDispatchStatus } from './sheetSerialization';

export interface DailyClosingRow {
  sheet: MeasurementSheet;
  ref: string;
  customer: string;
  createdBy: string;
  voucherType: 'sales' | 'purchase';
  logType: 'cut' | 'round';
  isConfirmed: boolean;
  dispatchStatus?: 'pending' | 'dispatched';
  expectedDispatchDate?: string;
  volumeText: string;
  billTotal: number;
  paidAmount: number;
  dueAmount: number;
  methodLabel: string;
  cashCollected: number;
  upiCollected: number;
  bankCollected: number;
  unspecifiedCollected: number;
}

export interface DailyClosingReportData {
  dateKey: string;
  confirmedCount: number;
  pendingCount: number;
  salesConfirmedCount: number;
  purchaseConfirmedCount: number;
  salesBilled: number;
  purchaseBilled: number;
  toDispatchCount: number;
  toDispatchBilled: number;
  toDispatchCollected: number;
  toDispatchDue: number;
  dispatchedCollected: number;
  dispatchedDue: number;
  pendingValue: number;
  totalCollected: number;
  totalDue: number;
  cashTotal: number;
  upiTotal: number;
  bankTotal: number;
  unspecifiedTotal: number;
  cashFromDispatched: number;
  upiFromDispatched: number;
  bankFromDispatched: number;
  unspecifiedFromDispatched: number;
  cashFromToDispatch: number;
  upiFromToDispatch: number;
  bankFromToDispatch: number;
  unspecifiedFromToDispatch: number;
  sawnCft: number;
  sawnSqft: number;
  roundCft: number;
  roundCbm: number;
  totalPieces: number;
  rows: DailyClosingRow[];
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function getTodayLocalDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function resolveSheetClosingDateKey(sheet: MeasurementSheet): string {
  const raw = sheet.invoiceStartedAt || sheet.createdAt || sheet.measurementDate || '';
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    return typeof sheet.measurementDate === 'string' ? sheet.measurementDate.slice(0, 10) : '';
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatShortDate(isoDate?: string): string {
  if (!isoDate) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return isoDate;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${parseInt(m[3], 10)} ${months[Math.max(0, Math.min(11, parseInt(m[2], 10) - 1))]}`;
}

function formatReadableDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatSmartVolume(s: MeasurementSheet, isRound: boolean): string {
  if (isRound) {
    const rVol = getRoundLogSheetVolume(s);
    if (rVol.value > 0) return `${formatValue(rVol.value, 2)} ${rVol.unit}`;
  }
  if ((s.totalCft || 0) > 0) return `${formatValue(s.totalCft, 2)} CFT`;
  if ((s.totalSqft || 0) > 0) return `${formatValue(s.totalSqft, 1)} SQFT`;
  if ((s.totalPieces || 0) > 0) return `${s.totalPieces} PCS`;
  return '—';
}

export function buildDailyClosingReport(
  sheets: MeasurementSheet[],
  dateKey: string
): DailyClosingReportData {
  const matching = sheets
    .filter((s) => s.sheetMode !== 'measurement' && resolveSheetClosingDateKey(s) === dateKey)
    .sort((a, b) => {
      const aMs = new Date(a.invoiceStartedAt || a.createdAt || 0).getTime();
      const bMs = new Date(b.invoiceStartedAt || b.createdAt || 0).getTime();
      return aMs - bMs;
    });

  let confirmedCount = 0;
  let pendingCount = 0;
  let salesConfirmedCount = 0;
  let purchaseConfirmedCount = 0;
  let salesBilled = 0;
  let purchaseBilled = 0;
  let toDispatchCount = 0;
  let toDispatchBilled = 0;
  let toDispatchCollected = 0;
  let toDispatchDue = 0;
  let dispatchedCollected = 0;
  let dispatchedDue = 0;
  let pendingValue = 0;
  let totalCollected = 0;
  let totalDue = 0;
  let cashTotal = 0;
  let upiTotal = 0;
  let bankTotal = 0;
  let unspecifiedTotal = 0;
  let cashFromDispatched = 0;
  let upiFromDispatched = 0;
  let bankFromDispatched = 0;
  let unspecifiedFromDispatched = 0;
  let cashFromToDispatch = 0;
  let upiFromToDispatch = 0;
  let bankFromToDispatch = 0;
  let unspecifiedFromToDispatch = 0;
  let sawnCft = 0;
  let sawnSqft = 0;
  let roundCft = 0;
  let roundCbm = 0;
  let totalPieces = 0;

  const rows: DailyClosingRow[] = matching.map((s) => {
    const pay = resolveSheetPaymentSummary(s);
    const vType: 'sales' | 'purchase' = s.voucherType === 'purchase' ? 'purchase' : 'sales';
    const isRound = isRoundLogSheet(s);
    const rVol = isRound ? getRoundLogSheetVolume(s) : null;
    const volumeText = formatSmartVolume(s, isRound);
    const dispStatus = resolveEffectiveDispatchStatus(s);

    let cashCollected = 0;
    let upiCollected = 0;
    let bankCollected = 0;
    let unspecifiedCollected = 0;
    let methodLabel = pay.paidAmount <= 0 ? 'Credit' : 'Unspecified';

    if (s.isConfirmed) {
      confirmedCount += 1;
      totalCollected = round2(totalCollected + pay.paidAmount);
      totalDue = round2(totalDue + pay.dueAmount);
      totalPieces += Number(s.totalPieces) || 0;

      if (dispStatus === 'pending') {
        toDispatchCount += 1;
        toDispatchBilled = round2(toDispatchBilled + pay.billTotal);
        toDispatchCollected = round2(toDispatchCollected + pay.paidAmount);
        toDispatchDue = round2(toDispatchDue + pay.dueAmount);
      } else {
        dispatchedCollected = round2(dispatchedCollected + pay.paidAmount);
        dispatchedDue = round2(dispatchedDue + pay.dueAmount);
        if (vType === 'purchase') {
          purchaseConfirmedCount += 1;
          purchaseBilled = round2(purchaseBilled + pay.billTotal);
        } else {
          salesConfirmedCount += 1;
          salesBilled = round2(salesBilled + pay.billTotal);
        }
      }

      if (isRound && rVol) {
        if (rVol.unit === 'CBM') roundCbm = round2(roundCbm + rVol.value);
        else roundCft = round2(roundCft + rVol.value);
      } else {
        sawnCft += Number(s.totalCft) || 0;
        sawnSqft += Number(s.totalSqft) || 0;
      }

      if (pay.paidAmount > 0) {
        if (s.paymentMethod === 'split' && s.paymentSplit) {
          cashCollected = round2(Math.max(0, s.paymentSplit.cash || 0));
          upiCollected = round2(Math.max(0, s.paymentSplit.upi || 0));
          bankCollected = round2(Math.max(0, s.paymentSplit.bank || 0));
          const splitSum = round2(cashCollected + upiCollected + bankCollected);
          if (splitSum < pay.paidAmount - 0.01) {
            unspecifiedCollected = round2(pay.paidAmount - splitSum);
          }
          const parts: string[] = [];
          if (cashCollected > 0) parts.push('Cash');
          if (upiCollected > 0) parts.push('UPI');
          if (bankCollected > 0) parts.push('Bank');
          methodLabel = parts.length > 0 ? `Split (${parts.join('+')})` : 'Split';
        } else if (s.paymentMethod === 'cash') {
          cashCollected = pay.paidAmount;
          methodLabel = 'Cash';
        } else if (s.paymentMethod === 'upi') {
          upiCollected = pay.paidAmount;
          methodLabel = 'UPI';
        } else if (s.paymentMethod === 'bank') {
          bankCollected = pay.paidAmount;
          methodLabel = 'Bank';
        } else {
          unspecifiedCollected = pay.paidAmount;
          methodLabel = 'Unspecified';
        }
      }

      cashTotal = round2(cashTotal + cashCollected);
      upiTotal = round2(upiTotal + upiCollected);
      bankTotal = round2(bankTotal + bankCollected);
      unspecifiedTotal = round2(unspecifiedTotal + unspecifiedCollected);

      if (dispStatus === 'pending') {
        cashFromToDispatch = round2(cashFromToDispatch + cashCollected);
        upiFromToDispatch = round2(upiFromToDispatch + upiCollected);
        bankFromToDispatch = round2(bankFromToDispatch + bankCollected);
        unspecifiedFromToDispatch = round2(unspecifiedFromToDispatch + unspecifiedCollected);
      } else {
        cashFromDispatched = round2(cashFromDispatched + cashCollected);
        upiFromDispatched = round2(upiFromDispatched + upiCollected);
        bankFromDispatched = round2(bankFromDispatched + bankCollected);
        unspecifiedFromDispatched = round2(unspecifiedFromDispatched + unspecifiedCollected);
      }
    } else {
      pendingCount += 1;
      pendingValue = round2(pendingValue + pay.billTotal);
      methodLabel = 'Quote';
    }

    return {
      sheet: s,
      ref: s.referenceNumber || s.sheetName,
      customer: s.customerName || 'Walk-in / Direct',
      createdBy: (s.createdByName || '').trim() || '—',
      voucherType: vType,
      logType: isRound ? 'round' : 'cut',
      isConfirmed: Boolean(s.isConfirmed),
      dispatchStatus: dispStatus,
      expectedDispatchDate: s.expectedDispatchDate,
      volumeText,
      billTotal: pay.billTotal,
      paidAmount: pay.paidAmount,
      dueAmount: pay.dueAmount,
      methodLabel,
      cashCollected,
      upiCollected,
      bankCollected,
      unspecifiedCollected
    };
  });

  return {
    dateKey,
    confirmedCount,
    pendingCount,
    salesConfirmedCount,
    purchaseConfirmedCount,
    salesBilled,
    purchaseBilled,
    toDispatchCount,
    toDispatchBilled,
    toDispatchCollected,
    toDispatchDue,
    dispatchedCollected,
    dispatchedDue,
    pendingValue,
    totalCollected,
    totalDue,
    cashTotal,
    upiTotal,
    bankTotal,
    unspecifiedTotal,
    cashFromDispatched,
    upiFromDispatched,
    bankFromDispatched,
    unspecifiedFromDispatched,
    cashFromToDispatch,
    upiFromToDispatch,
    bankFromToDispatch,
    unspecifiedFromToDispatch,
    sawnCft: round2(sawnCft),
    sawnSqft: round2(sawnSqft),
    roundCft: round2(roundCft),
    roundCbm: round2(roundCbm),
    totalPieces,
    rows
  };
}

export function downloadDailyClosingReportPdf(
  report: DailyClosingReportData,
  businessSettings?: BusinessSettings
): void {
  const biz = resolveBusinessSettings(businessSettings);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12;

  // Walnut Header Banner
  doc.setFillColor(35, 23, 16);
  doc.rect(0, 0, pageW, 27, 'F');

  const logoData = biz.logoDataUrl || LOGO_ICON_BASE64;
  if (logoData) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(margin, 4.5, 18, 18, 3, 3, 'F');
      doc.addImage(logoData, detectImageDataUrlFormat(logoData), margin + 1.2, 5.7, 15.6, 15.6);
    } catch {
      // ignore image errors
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text((biz.companyName || 'HINDUSTAN SAW MILLS AND WOOD INDUSTRIES').toUpperCase(), margin + 22, 11.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(230, 216, 196);
  const subLine = [biz.phone ? `Ph: ${biz.phone}` : '', biz.taxId ? `GSTIN: ${biz.taxId}` : '']
    .filter(Boolean)
    .join('  •  ');
  if (subLine) doc.text(subLine, margin + 22, 16.8);
  doc.setFont('helvetica', 'bold');
  doc.text('DAILY CLOSING REPORT', margin + 22, 21.6);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(formatReadableDate(report.dateKey), pageW - margin, 12.2, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(230, 216, 196);
  doc.text(
    `Generated: ${new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`,
    pageW - margin,
    17.5,
    { align: 'right' }
  );

  // KPI Grid (3 columns x 2 rows) — every figure reconciles cleanly
  const kpiTop = 32;
  const kpiGap = 3.5;
  const kpiW = (pageW - margin * 2 - kpiGap * 2) / 3;
  const kpiH = 16.5;

  const kpis: Array<{
    label: string;
    value: string;
    sub: string;
    bg: [number, number, number];
    border: [number, number, number];
    fg: [number, number, number];
  }> = [
    {
      label: 'COMPLETED SALES (DISPATCHED)',
      value: `Rs. ${formatIndianCurrency(report.salesBilled)}`,
      sub: `${report.salesConfirmedCount} bill(s) • Paid Rs. ${formatIndianCurrency(report.dispatchedCollected)}`,
      bg: [250, 247, 242],
      border: [215, 200, 180],
      fg: [35, 23, 16]
    },
    {
      label: 'YET TO DISPATCH (ORDERS)',
      value: `Rs. ${formatIndianCurrency(report.toDispatchBilled)}`,
      sub: `${report.toDispatchCount} order(s) • Adv Rs. ${formatIndianCurrency(report.toDispatchCollected)}`,
      bg: [255, 251, 235],
      border: [245, 158, 11],
      fg: [146, 64, 14]
    },
    {
      label: 'PURCHASE BILLED',
      value: `Rs. ${formatIndianCurrency(report.purchaseBilled)}`,
      sub: `${report.purchaseConfirmedCount} purchase bill(s)`,
      bg: [250, 247, 242],
      border: [215, 200, 180],
      fg: [70, 47, 32]
    },
    {
      label: 'TOTAL COLLECTED TODAY',
      value: `Rs. ${formatIndianCurrency(report.totalCollected)}`,
      sub: `Sales Rs. ${formatIndianCurrency(report.dispatchedCollected)} + Adv Rs. ${formatIndianCurrency(report.toDispatchCollected)}`,
      bg: [236, 253, 245],
      border: [110, 231, 183],
      fg: [4, 120, 87]
    },
    {
      label: 'BALANCE DUE',
      value: `Rs. ${formatIndianCurrency(report.totalDue)}`,
      sub: `Disp Rs. ${formatIndianCurrency(report.dispatchedDue)} • Ord Rs. ${formatIndianCurrency(report.toDispatchDue)}`,
      bg: [254, 242, 242],
      border: [252, 165, 165],
      fg: [185, 28, 28]
    },
    {
      label: 'PENDING ENQUIRIES (QUOTES)',
      value: `Rs. ${formatIndianCurrency(report.pendingValue)}`,
      sub: `${report.pendingCount} unconfirmed • ${report.totalPieces} pcs total`,
      bg: [245, 242, 238],
      border: [214, 205, 195],
      fg: [92, 76, 62]
    }
  ];

  kpis.forEach((k, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const x = margin + col * (kpiW + kpiGap);
    const y = kpiTop + row * (kpiH + kpiGap);
    doc.setFillColor(k.bg[0], k.bg[1], k.bg[2]);
    doc.setDrawColor(k.border[0], k.border[1], k.border[2]);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, y, kpiW, kpiH, 2.2, 2.2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.7);
    doc.setTextColor(115, 98, 82);
    doc.text(k.label, x + 2.8, y + 4.4);

    doc.setFontSize(9.5);
    doc.setTextColor(k.fg[0], k.fg[1], k.fg[2]);
    doc.text(k.value, x + 2.8, y + 10.2);

    doc.setFont('helvetica', 'normal');
    let subFs = 5.9;
    doc.setFontSize(subFs);
    while (subFs > 4.8 && doc.getTextWidth(k.sub) > kpiW - 5.2) {
      subFs = Math.round((subFs - 0.2) * 100) / 100;
      doc.setFontSize(subFs);
    }
    doc.setTextColor(102, 86, 72);
    doc.text(k.sub, x + 2.8, y + 14.2);
  });

  // 1. Payment Collection Breakdown (Cash Drawer Reconciliation)
  let curY = kpiTop + kpiH * 2 + kpiGap + 7.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(35, 23, 16);
  doc.text('1. Payment Collection Breakdown (Cash Box Summary)', margin, curY);

  const breakdownRows: Array<[string, string, string, string]> = [
    [
      'Cash',
      `Rs. ${formatIndianCurrency(report.cashFromDispatched)}`,
      `Rs. ${formatIndianCurrency(report.cashFromToDispatch)}`,
      `Rs. ${formatIndianCurrency(report.cashTotal)}`
    ],
    [
      'UPI',
      `Rs. ${formatIndianCurrency(report.upiFromDispatched)}`,
      `Rs. ${formatIndianCurrency(report.upiFromToDispatch)}`,
      `Rs. ${formatIndianCurrency(report.upiTotal)}`
    ],
    [
      'Bank Transfer / Cheque',
      `Rs. ${formatIndianCurrency(report.bankFromDispatched)}`,
      `Rs. ${formatIndianCurrency(report.bankFromToDispatch)}`,
      `Rs. ${formatIndianCurrency(report.bankTotal)}`
    ]
  ];
  if (report.unspecifiedTotal > 0.01) {
    breakdownRows.push([
      'Unspecified / Legacy',
      `Rs. ${formatIndianCurrency(report.unspecifiedFromDispatched)}`,
      `Rs. ${formatIndianCurrency(report.unspecifiedFromToDispatch)}`,
      `Rs. ${formatIndianCurrency(report.unspecifiedTotal)}`
    ]);
  }
  breakdownRows.push([
    'TOTAL COLLECTED',
    `Rs. ${formatIndianCurrency(report.dispatchedCollected)}`,
    `Rs. ${formatIndianCurrency(report.toDispatchCollected)}`,
    `Rs. ${formatIndianCurrency(report.totalCollected)}`
  ]);

  autoTable(doc, {
    startY: curY + 2,
    head: [['Payment Mode', 'Dispatched Sales', 'Advance (To Dispatch)', 'Total Collected']],
    body: breakdownRows,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.8, cellPadding: 2.1, textColor: [35, 23, 16], lineColor: [222, 212, 198], lineWidth: 0.2 },
    headStyles: { fillColor: [70, 47, 32], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.4 },
    columnStyles: {
      0: { cellWidth: 52 },
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right', fontStyle: 'bold' }
    },
    didParseCell: (hookData) => {
      if (hookData.section === 'head' && hookData.column.index > 0) {
        hookData.cell.styles.halign = 'right';
      }
      if (hookData.section === 'body' && hookData.row.index === breakdownRows.length - 1) {
        hookData.cell.styles.fillColor = [236, 253, 245];
        hookData.cell.styles.textColor = [4, 100, 72];
        hookData.cell.styles.fontStyle = 'bold';
      }
    }
  });

  curY = ((doc as any).lastAutoTable?.finalY || curY + 28) + 7;

  // Partition rows cleanly into 3 clear sections
  const dispatchedRows = report.rows.filter((r) => r.isConfirmed && r.dispatchStatus !== 'pending');
  const toDispatchRows = report.rows.filter((r) => r.isConfirmed && r.dispatchStatus === 'pending');
  const enquiryRows = report.rows.filter((r) => !r.isConfirmed);

  const ensureSpace = (neededMm: number) => {
    if (curY + neededMm > pageH - 22) {
      doc.addPage();
      curY = 14;
    }
  };

  let sectionNo = 2;

  const renderSectionTable = (opts: {
    title: string;
    subtitle: string;
    rows: DailyClosingRow[];
    headBg: [number, number, number];
    footBg: [number, number, number];
    footText: [number, number, number];
    isEnquiry?: boolean;
    isToDispatch?: boolean;
  }) => {
    if (opts.rows.length === 0) return;
    ensureSpace(26);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(opts.headBg[0], opts.headBg[1], opts.headBg[2]);
    doc.text(`${sectionNo++}. ${opts.title} (${opts.rows.length})`, margin, curY);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(120, 105, 92);
    doc.text(opts.subtitle, pageW - margin, curY, { align: 'right' });

    const sumTotal = round2(opts.rows.reduce((a, r) => a + r.billTotal, 0));
    const sumPaid = round2(opts.rows.reduce((a, r) => a + r.paidAmount, 0));
    const sumDue = round2(opts.rows.reduce((a, r) => a + r.dueAmount, 0));

    const headCols = opts.isEnquiry
      ? [['#', 'Ref', 'Customer', 'Staff', 'Type', 'Qty / Vol', 'Est. Value (Rs.)']]
      : opts.isToDispatch
        ? [['#', 'Ref', 'Customer', 'Staff', 'Qty / Vol', 'Dispatch', 'Order (Rs.)', 'Advance (Rs.)', 'Balance (Rs.)', 'Mode']]
        : [['#', 'Ref', 'Customer', 'Staff', 'Type', 'Qty / Vol', 'Total (Rs.)', 'Paid (Rs.)', 'Due (Rs.)', 'Mode']];

    const bodyRows = opts.rows.map((r, i) => {
      const typeTag = `${r.voucherType === 'purchase' ? 'Pur' : 'Sale'}/${r.logType === 'round' ? 'RL' : 'CS'}`;
      if (opts.isEnquiry) {
        return [String(i + 1), r.ref, r.customer, r.createdBy, typeTag, r.volumeText, formatIndianCurrency(r.billTotal)];
      }
      if (opts.isToDispatch) {
        const dispDate = r.expectedDispatchDate ? formatShortDate(r.expectedDispatchDate) : 'Pending';
        return [
          String(i + 1),
          r.ref,
          r.customer,
          r.createdBy,
          r.volumeText,
          dispDate,
          formatIndianCurrency(r.billTotal),
          formatIndianCurrency(r.paidAmount),
          formatIndianCurrency(r.dueAmount),
          r.methodLabel
        ];
      }
      return [
        String(i + 1),
        r.ref,
        r.customer,
        r.createdBy,
        typeTag,
        r.volumeText,
        formatIndianCurrency(r.billTotal),
        formatIndianCurrency(r.paidAmount),
        formatIndianCurrency(r.dueAmount),
        r.methodLabel
      ];
    });

    const footRow = opts.isEnquiry
      ? [['', '', 'SUBTOTAL (ENQUIRIES — NOT COUNTED IN SALES)', '', '', '', `Rs. ${formatIndianCurrency(sumTotal)}`]]
      : [[
          '',
          '',
          opts.isToDispatch ? 'SUBTOTAL (YET TO DISPATCH)' : 'SUBTOTAL (DISPATCHED)',
          '',
          '',
          '',
          formatIndianCurrency(sumTotal),
          formatIndianCurrency(sumPaid),
          formatIndianCurrency(sumDue),
          ''
        ]];

    autoTable(doc, {
      startY: curY + 2,
      head: headCols,
      body: bodyRows,
      foot: footRow,
      showFoot: 'lastPage',
      margin: { left: margin, right: margin },
      theme: 'grid',
      styles: {
        fontSize: 6.8,
        cellPadding: 1.9,
        textColor: [35, 23, 16],
        lineColor: [226, 218, 206],
        lineWidth: 0.18,
        valign: 'middle'
      },
      headStyles: {
        fillColor: opts.headBg,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 6.6
      },
      footStyles: {
        fillColor: opts.footBg,
        textColor: opts.footText,
        fontStyle: 'bold',
        fontSize: 6.8
      },
      columnStyles: opts.isEnquiry
        ? {
            0: { halign: 'center', cellWidth: 7 },
            1: { cellWidth: 23 },
            3: { cellWidth: 22 },
            4: { halign: 'center', cellWidth: 16 },
            5: { halign: 'right', cellWidth: 22 },
            6: { halign: 'right', cellWidth: 26, fontStyle: 'bold' }
          }
        : {
            0: { halign: 'center', cellWidth: 6.5 },
            1: { cellWidth: 20.5 },
            3: { cellWidth: 17 },
            4: opts.isToDispatch ? { halign: 'right', cellWidth: 17 } : { halign: 'center', cellWidth: 14 },
            5: opts.isToDispatch ? { halign: 'center', cellWidth: 15 } : { halign: 'right', cellWidth: 17.5 },
            6: { halign: 'right', cellWidth: 20 },
            7: { halign: 'right', cellWidth: 20 },
            8: { halign: 'right', cellWidth: 20 },
            9: { halign: 'center', cellWidth: 17 }
          },
      didParseCell: (hookData) => {
        if (hookData.section === 'head' || hookData.section === 'foot') {
          const rightCols = opts.isEnquiry ? [5, 6] : [6, 7, 8];
          if (rightCols.includes(hookData.column.index)) {
            hookData.cell.styles.halign = 'right';
          }
        }
      }
    });

    curY = ((doc as any).lastAutoTable?.finalY || curY + 20) + 6.5;
  };

  if (report.rows.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(120, 105, 92);
    doc.text('No bills or enquiries were recorded on this date.', margin, curY + 4);
    curY += 12;
  } else {
    renderSectionTable({
      title: 'Dispatched Sales & Purchases',
      subtitle: 'Completed & counted in daily sales',
      rows: dispatchedRows,
      headBg: [35, 23, 16],
      footBg: [236, 253, 245],
      footText: [4, 100, 72]
    });

    renderSectionTable({
      title: 'Yet to Dispatch Orders',
      subtitle: 'Advance held in cash box • Not counted in completed sales yet',
      rows: toDispatchRows,
      headBg: [180, 83, 9],
      footBg: [255, 251, 235],
      footText: [146, 64, 14],
      isToDispatch: true
    });

    renderSectionTable({
      title: 'Pending Enquiries / Quotes',
      subtitle: 'Unconfirmed follow-ups • Not counted in sales or cash',
      rows: enquiryRows,
      headBg: [110, 96, 84],
      footBg: [245, 240, 231],
      footText: [70, 47, 32],
      isEnquiry: true
    });
  }

  // Closing Sign-off Block
  ensureSpace(22);
  const sigY = Math.max(curY + 6, pageH - 28);
  const sigW = (pageW - margin * 2 - 16) / 3;
  const sigLabels = ['Cash Verified By', 'Checked By', 'Authorised Signatory'];
  doc.setDrawColor(180, 168, 152);
  doc.setLineWidth(0.25);
  sigLabels.forEach((lbl, idx) => {
    const sx = margin + idx * (sigW + 8);
    doc.line(sx, sigY + 9, sx + sigW, sigY + 9);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(92, 76, 62);
    doc.text(lbl, sx + sigW / 2, sigY + 13, { align: 'center' });
  });

  // Page Footer
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(138, 121, 105);
    doc.text(
      `${biz.companyName || 'Hindustan Saw Mills'} — Daily Closing Report (${formatReadableDate(report.dateKey)})`,
      margin,
      pageH - 6
    );
    doc.text(`Page ${p} of ${totalPages}`, pageW - margin, pageH - 6, { align: 'right' });
  }

  doc.save(`Daily_Closing_Report_${report.dateKey}.pdf`);
}
