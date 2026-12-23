import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { BusinessSettings, MeasurementSheet } from '../types';
import { resolveBusinessSettings, detectImageDataUrlFormat } from './businessSettings';
import { LOGO_ICON_BASE64 } from './logoBase64';
import { formatIndianCurrency } from './indianNumberWords';
import { resolveSheetPaymentSummary } from './analytics';
import { formatValue } from './calculator';
import { getRoundLogSheetVolume, isRoundLogSheet } from './roundLogCalculator';

export interface DailyClosingRow {
  sheet: MeasurementSheet;
  ref: string;
  customer: string;
  createdBy: string;
  voucherType: 'sales' | 'purchase';
  logType: 'cut' | 'round';
  isConfirmed: boolean;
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
  pendingValue: number;
  totalCollected: number;
  totalDue: number;
  cashTotal: number;
  upiTotal: number;
  bankTotal: number;
  unspecifiedTotal: number;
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
  let pendingValue = 0;
  let totalCollected = 0;
  let totalDue = 0;
  let cashTotal = 0;
  let upiTotal = 0;
  let bankTotal = 0;
  let unspecifiedTotal = 0;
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
    const volumeText = isRound && rVol
      ? `${formatValue(rVol.value, 2)} ${rVol.unit}`
      : `${formatValue(s.totalCft || 0, 2)} CFT`;

    let cashCollected = 0;
    let upiCollected = 0;
    let bankCollected = 0;
    let unspecifiedCollected = 0;
    let methodLabel = pay.paidAmount <= 0 ? 'Credit / Unpaid' : 'Unspecified';

    if (s.isConfirmed) {
      confirmedCount += 1;
      totalCollected = round2(totalCollected + pay.paidAmount);
      totalDue = round2(totalDue + pay.dueAmount);
      totalPieces += Number(s.totalPieces) || 0;

      if (vType === 'purchase') {
        purchaseConfirmedCount += 1;
        purchaseBilled = round2(purchaseBilled + pay.billTotal);
      } else {
        salesConfirmedCount += 1;
        salesBilled = round2(salesBilled + pay.billTotal);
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
          if (cashCollected > 0) parts.push(`Cash`);
          if (upiCollected > 0) parts.push(`UPI`);
          if (bankCollected > 0) parts.push(`Bank`);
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
    } else {
      pendingCount += 1;
      pendingValue = round2(pendingValue + pay.billTotal);
      methodLabel = 'Pending';
    }

    return {
      sheet: s,
      ref: s.referenceNumber || s.sheetName,
      customer: s.customerName || 'Walk-in / Direct',
      createdBy: (s.createdByName || '').trim() || '—',
      voucherType: vType,
      logType: isRound ? 'round' : 'cut',
      isConfirmed: Boolean(s.isConfirmed),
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
    pendingValue,
    totalCollected,
    totalDue,
    cashTotal,
    upiTotal,
    bankTotal,
    unspecifiedTotal,
    sawnCft: round2(sawnCft),
    sawnSqft: round2(sawnSqft),
    roundCft: round2(roundCft),
    roundCbm: round2(roundCbm),
    totalPieces,
    rows
  };
}

function formatReadableDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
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
  doc.rect(0, 0, pageW, 28, 'F');

  const logoData = biz.logoDataUrl || LOGO_ICON_BASE64;
  if (logoData) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(margin, 5, 18, 18, 3, 3, 'F');
      doc.addImage(logoData, detectImageDataUrlFormat(logoData), margin + 1.2, 6.2, 15.6, 15.6);
    } catch {
      // ignore image errors
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text((biz.companyName || 'HINDUSTAN SAW MILLS AND WOOD INDUSTRIES').toUpperCase(), margin + 22, 12.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(230, 216, 196);
  const subLine = [biz.phone ? `Ph: ${biz.phone}` : '', biz.taxId ? `GSTIN: ${biz.taxId}` : '']
    .filter(Boolean)
    .join('  •  ');
  if (subLine) doc.text(subLine, margin + 22, 17.5);
  doc.text('Daily Closing Report', margin + 22, 22.3);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(formatReadableDate(report.dateKey), pageW - margin, 13, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(230, 216, 196);
  doc.text(
    `Generated: ${new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`,
    pageW - margin,
    18.5,
    { align: 'right' }
  );

  // KPI Grid (3 columns x 2 rows)
  const kpiTop = 34;
  const kpiGap = 4;
  const kpiW = (pageW - margin * 2 - kpiGap * 2) / 3;
  const kpiH = 16;

  const kpis: Array<{ label: string; value: string; sub: string; bg: [number, number, number]; fg: [number, number, number] }> = [
    {
      label: 'SALES BILLED',
      value: `Rs. ${formatIndianCurrency(report.salesBilled)}`,
      sub: `${report.salesConfirmedCount} confirmed bill(s)`,
      bg: [250, 247, 242],
      fg: [35, 23, 16]
    },
    {
      label: 'TOTAL COLLECTED',
      value: `Rs. ${formatIndianCurrency(report.totalCollected)}`,
      sub: `Cash + UPI + Bank`,
      bg: [236, 253, 245],
      fg: [4, 120, 87]
    },
    {
      label: 'BALANCE DUE',
      value: `Rs. ${formatIndianCurrency(report.totalDue)}`,
      sub: `${report.confirmedCount} total confirmed`,
      bg: [254, 242, 242],
      fg: [185, 28, 28]
    },
    {
      label: 'PURCHASE BILLED',
      value: `Rs. ${formatIndianCurrency(report.purchaseBilled)}`,
      sub: `${report.purchaseConfirmedCount} purchase bill(s)`,
      bg: [250, 247, 242],
      fg: [70, 47, 32]
    },
    {
      label: 'PENDING ENQUIRIES',
      value: `Rs. ${formatIndianCurrency(report.pendingValue)}`,
      sub: `${report.pendingCount} unconfirmed`,
      bg: [255, 247, 237],
      fg: [154, 52, 18]
    },
    {
      label: 'VOLUME MOVED',
      value: `${formatValue(report.sawnCft, 2)} CFT`,
      sub: report.roundCft > 0 || report.roundCbm > 0
        ? `Round: ${formatValue(report.roundCft, 2)} CFT | ${formatValue(report.roundCbm, 2)} CBM`
        : `${report.totalPieces} total pcs`,
      bg: [245, 240, 231],
      fg: [35, 23, 16]
    }
  ];

  kpis.forEach((k, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const x = margin + col * (kpiW + kpiGap);
    const y = kpiTop + row * (kpiH + kpiGap);
    doc.setFillColor(k.bg[0], k.bg[1], k.bg[2]);
    doc.setDrawColor(225, 215, 200);
    doc.roundedRect(x, y, kpiW, kpiH, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.4);
    doc.setTextColor(120, 102, 86);
    doc.text(k.label, x + 3, y + 4.5);
    doc.setFontSize(9.5);
    doc.setTextColor(k.fg[0], k.fg[1], k.fg[2]);
    doc.text(k.value, x + 3, y + 10.2);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(107, 91, 76);
    doc.text(k.sub, x + 3, y + 14);
  });

  // Payment Breakdown Table
  let curY = kpiTop + kpiH * 2 + kpiGap + 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(35, 23, 16);
  doc.text('Payment Collection Breakdown', margin, curY);

  const breakdownRows: Array<[string, string]> = [
    ['Cash', `Rs. ${formatIndianCurrency(report.cashTotal)}`],
    ['UPI', `Rs. ${formatIndianCurrency(report.upiTotal)}`],
    ['Bank Transfer / Cheque', `Rs. ${formatIndianCurrency(report.bankTotal)}`]
  ];
  if (report.unspecifiedTotal > 0.01) {
    breakdownRows.push(['Unspecified / Legacy', `Rs. ${formatIndianCurrency(report.unspecifiedTotal)}`]);
  }
  breakdownRows.push(['TOTAL COLLECTED', `Rs. ${formatIndianCurrency(report.totalCollected)}`]);

  autoTable(doc, {
    startY: curY + 2.5,
    head: [['Payment Mode', 'Amount Collected']],
    body: breakdownRows,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.5, textColor: [35, 23, 16], lineColor: [225, 215, 200] },
    headStyles: { fillColor: [70, 47, 32], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
    didParseCell: (hookData) => {
      if (hookData.section === 'body' && hookData.row.index === breakdownRows.length - 1) {
        hookData.cell.styles.fillColor = [245, 240, 231];
        hookData.cell.styles.fontStyle = 'bold';
      }
    }
  });

  curY = ((doc as any).lastAutoTable?.finalY || curY + 30) + 8;

  // Bills & Enquiries Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(35, 23, 16);
  doc.text(`All Bills & Enquiries (${report.rows.length})`, margin, curY);

  autoTable(doc, {
    startY: curY + 2.5,
    head: [['#', 'Ref', 'Customer', 'Created By', 'Type', 'Status', 'Volume', 'Total (Rs.)', 'Paid (Rs.)', 'Due (Rs.)', 'Method']],
    body:
      report.rows.length > 0
        ? report.rows.map((r, i) => [
            String(i + 1),
            r.ref,
            r.customer,
            r.createdBy,
            `${r.voucherType === 'purchase' ? 'Pur' : 'Sale'}/${r.logType === 'round' ? 'RL' : 'CS'}`,
            r.isConfirmed ? 'Confirmed' : 'Pending',
            r.volumeText,
            formatIndianCurrency(r.billTotal),
            formatIndianCurrency(r.paidAmount),
            formatIndianCurrency(r.dueAmount),
            r.methodLabel
          ])
        : [['—', '—', 'No bills or enquiries recorded on this date.', '—', '—', '—', '—', '0.00', '0.00', '0.00', '—']],
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 6.7, cellPadding: 1.8, textColor: [35, 23, 16], lineColor: [228, 220, 208] },
    headStyles: { fillColor: [35, 23, 16], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 6.7 },
    columnStyles: {
      0: { halign: 'center', cellWidth: 6 },
      7: { halign: 'right' },
      8: { halign: 'right' },
      9: { halign: 'right' }
    }
  });

  // Footer
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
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
