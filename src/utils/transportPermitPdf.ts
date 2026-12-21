import type jsPDF from 'jspdf';
import type { BusinessSettings, MeasurementSheet, TransportPermitLetterData } from '../types';
import { HSM_TIMBER_MARK_STAMP_BASE64 } from './hsmStampBase64';
import {
  DEFAULT_PERMIT_STATION,
  formatPermitDate,
  formatPermitTime,
  resolveTransportPermitSummary,
  type PermitExportLike
} from './transportPermitLetter';

function drawUnderlinedLineValue(
  doc: jsPDF,
  startX: number,
  endX: number,
  baselineY: number,
  value: string,
  fontSize = 10.6
): number {
  const lineW = Math.max(20, endX - startX);
  const cleaned = value.replace(/\s+/g, ' ').trim();

  if (!cleaned) {
    doc.setLineWidth(0.26);
    doc.line(startX, baselineY + 1.1, endX, baselineY + 1.1);
    return baselineY;
  }

  doc.setFont('times', 'bold');
  doc.setFontSize(fontSize);

  const words = cleaned.split(' ');
  const firstLineParts: string[] = [];
  const restParts: string[] = [];
  let onFirstLine = true;

  for (const word of words) {
    const candidate = [...firstLineParts, word].join(' ');
    if (onFirstLine && doc.getTextWidth(candidate) <= lineW - 3) {
      firstLineParts.push(word);
    } else {
      onFirstLine = false;
      restParts.push(word);
    }
  }

  const firstLineText = firstLineParts.join(' ');
  doc.setLineWidth(0.26);
  doc.line(startX, baselineY + 1.1, endX, baselineY + 1.1);
  if (firstLineText) {
    doc.text(firstLineText, startX + 1.5, baselineY);
  }

  let curY = baselineY;
  if (restParts.length > 0) {
    const remText = restParts.join(' ');
    const fullRowStart = 22.5;
    const fullRowW = endX - fullRowStart - 2;
    const wrappedRest: string[] = doc.splitTextToSize(remText, fullRowW);
    for (const rLine of wrappedRest) {
      curY += 5.8;
      doc.setLineWidth(0.26);
      doc.line(fullRowStart, curY + 1.1, endX, curY + 1.1);
      doc.setFont('times', 'bold');
      doc.setFontSize(fontSize);
      doc.text(rLine, fullRowStart + 1.0, curY);
    }
  }

  return curY;
}

export function appendTransportPermitLetterPage(
  doc: jsPDF,
  sheet: MeasurementSheet,
  biz: BusinessSettings,
  invoiceData?: PermitExportLike,
  letterData?: TransportPermitLetterData
): void {
  if (!letterData?.attached) return;

  doc.addPage();
  const leftX = 14;
  const labelX = 22.5;
  const rightX = 196;
  const pageCenterX = 105;

  const summary = resolveTransportPermitSummary(sheet, invoiceData, letterData);

  const companyName = (biz.companyName || 'HINDUSTAN SAW MILLS AND WOOD INDUSTRIES').toUpperCase();
  const rawAddr = (biz.address || '#99/C INDUSTRIAL SUBURB 2ND STAGE, VISHVESHWARA NAGAR, MYSORE - 570008').trim();
  const singleLineAddr =
    rawAddr
      .split(/\r?\n/)
      .map((l) => l.replace(/,+$/, '').trim().toUpperCase())
      .filter(Boolean)
      .join(', ') ||
    '#99/C INDUSTRIAL SUBURB 2ND STAGE, VISHVESHWARA NAGAR, MYSORE - 570008';

  // Header Section (Single-line address, no Karnataka Forest Rules line, no top-right Pass No.)
  doc.setTextColor(0, 0, 0);
  doc.setFont('times', 'bold');
  doc.setFontSize(16.0);
  doc.text(companyName, pageCenterX, 18.0, { align: 'center' });

  // Fit address cleanly onto a single centered line inside usable page width (182mm)
  doc.setFont('times', 'bold');
  let addrFontSize = 10.2;
  doc.setFontSize(addrFontSize);
  while (doc.getTextWidth(singleLineAddr) > 180 && addrFontSize > 7.5) {
    addrFontSize -= 0.3;
    doc.setFontSize(addrFontSize);
  }
  doc.text(singleLineAddr, pageCenterX, 24.0, { align: 'center' });

  doc.setFont('times', 'bold');
  doc.setFontSize(11.8);
  doc.text('To the Range Forest Officer, Respected Sir,', pageCenterX, 32.0, { align: 'center' });
  doc.text('Sub: Request to issue for Form No. 29 [Rule 145 (4)]', pageCenterX, 38.2, { align: 'center' });

  // Subtitle
  const subY = 46.0;
  doc.setFont('times', 'normal');
  doc.setFontSize(11.0);
  doc.text(
    'For the removal of timber and other forest produce from private markets',
    pageCenterX,
    subY,
    { align: 'center' }
  );
  doc.text(
    'or private depots or imported from outside the state.',
    pageCenterX,
    subY + 5.0,
    { align: 'center' }
  );

  // Numbered Rows 1 to 10 (Large readable fonts)
  let curY = subY + 12.6;
  const labelFontSize = 11.2;
  const valueFontSize = 10.8;

  const drawField = (
    numLabel: string,
    labelLines: string[],
    value: string,
    gapAfter = 6.8
  ) => {
    doc.setFont('times', 'normal');
    doc.setFontSize(labelFontSize);
    doc.text(numLabel, leftX, curY);

    let lineY = curY;
    for (let i = 0; i < labelLines.length; i++) {
      doc.setFont('times', 'normal');
      doc.setFontSize(labelFontSize);
      doc.text(labelLines[i], labelX, lineY);
      if (i < labelLines.length - 1) {
        lineY += 5.2;
      }
    }

    const lastLabelW = doc.getTextWidth(labelLines[labelLines.length - 1] || '');
    const valueStartX = labelX + lastLabelW + 2.4;
    const endedY = drawUnderlinedLineValue(doc, valueStartX, rightX, lineY, value, valueFontSize);
    curY = endedY + gapAfter;
  };

  // 1. Private depot
  drawField(
    '1.',
    [
      'The private depot from which or the place',
      'from which the forest produce is removed'
    ],
    summary.privateDepot
  );

  // 2. To what place (Ship To)
  drawField('2.', ['To what place to be removed'], summary.toPlace);

  // 3. Name & Address of the person to whom the pass is issued (Bill To)
  drawField(
    '3.',
    ['Name & Address of the person to whom the pass is issued :'],
    summary.issuedToNameAddress
  );

  // 4. Whence obtained (location default + unified manual date)
  const resolvedEntryDate = (letterData.whenceDate || letterData.formPassDate || '').trim();
  const whenceDisplay = resolvedEntryDate
    ? `${summary.whenceLocation}, Dated: ${resolvedEntryDate}`
    : summary.whenceLocation;
  drawField('4.', ['Whence obtained'], whenceDisplay, 6.6);

  // 5. Marks on timber or forest produce (small visible HSM stamp resting cleanly above underline)
  const stampSize = 11.4;
  const markRowY = curY + 6.4;
  doc.setFont('times', 'normal');
  doc.setFontSize(labelFontSize);
  doc.text('5.', leftX, markRowY);
  const markLabel = 'Marks on timber or forest produce';
  doc.text(markLabel, labelX, markRowY);
  const markLabelW = doc.getTextWidth(markLabel);
  const markLineStart = labelX + markLabelW + 2.4;
  doc.setLineWidth(0.26);
  doc.line(markLineStart, markRowY + 1.1, rightX, markRowY + 1.1);
  try {
    doc.addImage(
      HSM_TIMBER_MARK_STAMP_BASE64,
      'PNG',
      markLineStart + 10,
      markRowY - 11.0,
      stampSize,
      stampSize
    );
  } catch (err) {
    console.warn('Could not draw HSM stamp image on Permit Letter PDF:', err);
  }
  curY = markRowY + 7.2;

  // 6. Route (Destination from Bill To address)
  drawField('6.', ['Route'], summary.route);

  // 7. Mode of conveyance and vehicle No.
  drawField('7.', ['Mode of conveyance and vehicle No. if any'], summary.vehicleNo);

  // 8. Check post enroute
  drawField(
    '8.',
    [
      'Name of check post, enroute, where the pass',
      'and the material are to be produced for check'
    ],
    summary.checkPost
  );

  // 9. Time allowed
  drawField('9.', ['Time allowed'], summary.timeAllowed);

  // 10. Form 27 / 28 / Imp. Pass No & Date (from Point 10 pass no + single Date)
  const resolvedPassNo = (letterData.formPassNo || '').trim();
  const formPassParts: string[] = [];
  if (resolvedPassNo) formPassParts.push(`Pass No: ${resolvedPassNo}`);
  if (resolvedEntryDate) formPassParts.push(`Date: ${resolvedEntryDate}`);
  const formPassDisplay = formPassParts.join(' | ');
  drawField(
    '10.',
    ['Number and date of pass in Form 27, 28 or Imp. or pass disposed of'],
    formPassDisplay,
    5.8
  );

  // Table Section
  const tableTopY = curY + 2.0;
  const headerH = 18.0;
  const minBodyH = 38;
  const bodyBottomY = Math.min(258, Math.max(tableTopY + headerH + minBodyH, 250));
  const bodyTopY = tableTopY + headerH;

  // Column x coordinates (leftX=14 to rightX=196 -> 182mm total)
  const col1End = 68;  // Kind of timber or description of produce (54mm)
  const col2End = 96;  // Number or Quantity (28mm)
  const col3End = 148; // DIMENSIONS (single unsplit column, 52mm)
  const col4End = 173; // Volume (25mm)

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.28);

  // Outer top, header separator, and outer bottom horizontal lines
  doc.line(leftX, tableTopY, rightX, tableTopY);
  doc.line(leftX, bodyTopY, rightX, bodyTopY);
  doc.line(leftX, bodyBottomY, rightX, bodyBottomY);

  // Inner column vertical dividers ONLY (none inside DIMENSIONS col3)
  doc.line(col1End, tableTopY, col1End, bodyBottomY);
  doc.line(col2End, tableTopY, col2End, bodyBottomY);
  doc.line(col3End, tableTopY, col3End, bodyBottomY);
  doc.line(col4End, tableTopY, col4End, bodyBottomY);

  // Header Labels
  doc.setFont('times', 'bold');
  doc.setFontSize(10.8);
  doc.text('Kind of timber or', (leftX + col1End) / 2, tableTopY + 5.8, { align: 'center' });
  doc.text('description of', (leftX + col1End) / 2, tableTopY + 10.6, { align: 'center' });
  doc.text('produce', (leftX + col1End) / 2, tableTopY + 15.4, { align: 'center' });

  doc.text('Number or', (col1End + col2End) / 2, tableTopY + 7.8, { align: 'center' });
  doc.text('Quantity', (col1End + col2End) / 2, tableTopY + 12.8, { align: 'center' });

  doc.text('DIMENSIONS', (col2End + col3End) / 2, tableTopY + 10.6, { align: 'center' });

  doc.text('Volume', (col3End + col4End) / 2, tableTopY + 10.6, { align: 'center' });
  doc.text('Remark:', (col4End + rightX) / 2, tableTopY + 10.6, { align: 'center' });

  // Body Cell Contents (Large bold text vertically balanced inside body box)
  const bodyCenterY = (bodyTopY + bodyBottomY) / 2;

  // Col 1: Type of wood and name
  doc.setFont('times', 'bold');
  doc.setFontSize(11.2);
  const woodLines: string[] = doc.splitTextToSize(summary.kindOfTimber, col1End - leftX - 4);
  const woodLineGap = 5.4;
  let woodY = bodyCenterY - ((woodLines.length - 1) * woodLineGap) / 2;
  for (const wLine of woodLines) {
    doc.text(wLine, (leftX + col1End) / 2, woodY, { align: 'center' });
    woodY += woodLineGap;
  }

  // Col 2: Total Number of Logs / Pcs
  doc.setFont('times', 'bold');
  doc.setFontSize(11.4);
  doc.text(summary.quantityText, (col1End + col2End) / 2, bodyCenterY, { align: 'center' });

  // Col 3: DIMENSIONS (single open column with "Measurement sheet attached")
  doc.setFont('times', 'bold');
  doc.setFontSize(11.2);
  doc.text('Measurement sheet attached', (col2End + col3End) / 2, bodyCenterY, { align: 'center' });

  // Col 4: Total CBM
  doc.setFont('times', 'bold');
  doc.setFontSize(11.4);
  doc.text(summary.volumeCbmText, (col3End + col4End) / 2, bodyCenterY, { align: 'center' });

  // Footer Section (Date + Time, Station default Mysore, Company Signatory block)
  const footerY = bodyBottomY + 8.0;
  doc.setFont('times', 'normal');
  doc.setFontSize(11.0);
  doc.text('Date', leftX, footerY);
  doc.setLineWidth(0.26);
  doc.line(25.5, footerY + 1.0, 52.5, footerY + 1.0);

  const createdDateStr = (letterData.permitCreatedDate || formatPermitDate(new Date())).trim();
  doc.setFont('times', 'bold');
  doc.setFontSize(10.6);
  doc.text(createdDateStr, 27, footerY);

  doc.setFont('times', 'normal');
  doc.setFontSize(11.0);
  doc.text('Time:', 55.5, footerY);
  doc.setLineWidth(0.26);
  doc.line(66.5, footerY + 1.0, 92.5, footerY + 1.0);

  const createdTimeStr = (
    letterData.permitCreatedTime ||
    (letterData.updatedAt ? formatPermitTime(letterData.updatedAt) : '') ||
    formatPermitTime(new Date())
  ).trim();
  doc.setFont('times', 'bold');
  doc.setFontSize(10.6);
  doc.text(createdTimeStr, 68, footerY);

  const stationY = footerY + 9.0;
  doc.setFont('times', 'normal');
  doc.setFontSize(11.0);
  doc.text('Station', leftX, stationY);
  doc.setLineWidth(0.26);
  doc.line(29, stationY + 1.0, 78, stationY + 1.0);

  const stationStr = (summary.station || DEFAULT_PERMIT_STATION).trim();
  if (stationStr) {
    doc.setFont('times', 'bold');
    doc.setFontSize(10.8);
    doc.text(stationStr, 31, stationY);
  }

  // Right-aligned Compact Signatory Block (Title Case, tightly joined lines)
  const formatCompanyTitle = (raw: string) =>
    raw
      .trim()
      .toLowerCase()
      .replace(/\b([a-z])/g, (_, ch) => ch.toUpperCase())
      .replace(/\b(And|Of|The)\b/g, (m) => m.toLowerCase())
      .replace(/^([a-z])/, (_, ch) => ch.toUpperCase());

  const sigCompanyName = formatCompanyTitle(
    biz.companyName || 'Hindustan Saw Mills and Wood Industries'
  );
  const forCompanyText = `For ${sigCompanyName}`;

  doc.setFont('times', 'bold');
  let forCompanySize = 10.0;
  doc.setFontSize(forCompanySize);
  while (doc.getTextWidth(forCompanyText) > 96 && forCompanySize > 8.0) {
    forCompanySize -= 0.3;
    doc.setFontSize(forCompanySize);
  }
  const sigBlockWidth = doc.getTextWidth(forCompanyText);
  const sigCenterX = rightX - sigBlockWidth / 2;

  doc.text(forCompanyText, sigCenterX, stationY - 4.6, { align: 'center' });

  doc.setFont('times', 'normal');
  doc.setFontSize(10.0);
  doc.text('Authorized Signatory', sigCenterX, stationY, { align: 'center' });
}
