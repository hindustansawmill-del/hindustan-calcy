import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Edit3,
  Eye,
  FileDown,
  FilePlus,
  Loader2,
  Paperclip,
  Printer,
  Share2,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react';
import type {
  BusinessSettings,
  MeasurementSheet,
  MeasurementSheetAttachment
} from '../types';
import type { MeasurementSheetPdfPageMeta } from '../utils/exportPdf';
import { formatValue } from '../utils/calculator';
import { getRoundLogSheetVolume, isRoundLogSheet } from '../utils/roundLogCalculator';

interface PreviewRenderedPage extends MeasurementSheetPdfPageMeta {
  imageUrl: string;
}

function extractUnitOrderFromPages(pages: PreviewRenderedPage[]): string[] {
  const order: string[] = [];
  const seen = new Set<string>();
  for (const p of pages) {
    if (!p.unitKey || seen.has(p.unitKey)) continue;
    seen.add(p.unitKey);
    order.push(p.unitKey);
  }
  return order;
}

function movePreviewUnitGroup(
  pages: PreviewRenderedPage[],
  unitKey: string,
  direction: -1 | 1
): PreviewRenderedPage[] {
  const groups: Array<{ unitKey: string; items: PreviewRenderedPage[] }> = [];
  for (const page of pages) {
    const last = groups[groups.length - 1];
    if (last && last.unitKey === page.unitKey) {
      last.items.push(page);
    } else {
      groups.push({ unitKey: page.unitKey, items: [page] });
    }
  }
  const idx = groups.findIndex((g) => g.unitKey === unitKey);
  const targetIdx = idx + direction;
  if (idx < 0 || targetIdx < 0 || targetIdx >= groups.length) {
    return pages;
  }
  const nextGroups = [...groups];
  const [moved] = nextGroups.splice(idx, 1);
  nextGroups.splice(targetIdx, 0, moved);
  return nextGroups
    .flatMap((g) => g.items)
    .map((p, i) => ({ ...p, pageNumber: i + 1 }));
}

function formatTodayShort(): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const now = new Date();
  return `${String(now.getDate()).padStart(2, '0')}-${months[now.getMonth()]}-${String(now.getFullYear()).slice(-2)}`;
}

interface MeasurementSheetPreviewPanelProps {
  sheet: MeasurementSheet;
  businessSettings?: BusinessSettings;
  onUpdateSheetMeta: (updates: {
    gstNumber?: string;
    billOfEntryNo?: string;
    boeDate?: string;
    motorVehicleNo?: string;
    containerNo?: string;
    isImported?: boolean;
    attachedFiles?: MeasurementSheetAttachment[];
    pageOrder?: string[];
  }) => void;
  onEditMeasurements: () => void;
  onNewMeasurementSheet: () => void;
}

export const MeasurementSheetPreviewPanel: React.FC<MeasurementSheetPreviewPanelProps> = ({
  sheet,
  businessSettings,
  onUpdateSheetMeta,
  onEditMeasurements,
  onNewMeasurementSheet
}) => {
  const [previewPages, setPreviewPages] = useState<PreviewRenderedPage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isAttaching, setIsAttaching] = useState(false);
  const [isBusyAction, setIsBusyAction] = useState(false);
  const [showDispatchForm, setShowDispatchForm] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const renderSeqRef = useRef(0);
  const latestSheetRef = useRef(sheet);
  const latestSettingsRef = useRef(businessSettings);
  latestSheetRef.current = sheet;
  latestSettingsRef.current = businessSettings;

  const isRound = isRoundLogSheet(sheet);
  const roundVol = isRound ? getRoundLogSheetVolume(sheet) : null;
  const isImported = Boolean(sheet.isImported);
  const attachedCount = sheet.attachedFiles?.length || 0;
  const hasMeasurements = isRound
    ? Boolean(sheet.roundLogItems && sheet.roundLogItems.length > 0)
    : Boolean(sheet.items && sheet.items.length > 0);

  const renderSignature = JSON.stringify({
    id: sheet.id,
    sheetName: sheet.sheetName,
    voucherType: sheet.voucherType,
    customerName: sheet.customerName,
    customerPhone: sheet.customerPhone,
    customerAddress: sheet.customerAddress,
    customerGstin: sheet.customerGstin,
    customerState: sheet.customerState,
    customerStateCode: sheet.customerStateCode,
    destination: sheet.destination,
    consigneeName: sheet.consigneeName,
    consigneePhone: sheet.consigneePhone,
    consigneeAddress: sheet.consigneeAddress,
    consigneeGstin: sheet.consigneeGstin,
    consigneeDistrict: sheet.consigneeDistrict,
    consigneeState: sheet.consigneeState,
    consigneeStateCode: sheet.consigneeStateCode,
    motorVehicleNo: sheet.motorVehicleNo,
    gstNumber: sheet.gstNumber,
    billOfEntryNo: sheet.billOfEntryNo,
    boeDate: sheet.boeDate,
    containerNo: sheet.containerNo,
    measurementDate: sheet.measurementDate,
    referenceNumber: sheet.referenceNumber,
    logType: sheet.logType,
    roundLogOutputUnit: sheet.roundLogOutputUnit,
    roundLogInputUnit: sheet.roundLogInputUnit,
    items: sheet.items,
    roundLogItems: sheet.roundLogItems,
    isImported: Boolean(sheet.isImported),
    attachedIds: (sheet.attachedFiles || []).map((a) => a.id),
    pageOrder: sheet.pageOrder,
    companyName: businessSettings?.companyName
  });

  useEffect(() => {
    const reqSeq = ++renderSeqRef.current;

    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const currentSheet = latestSheetRef.current;
        const currentSettings = latestSettingsRef.current;
        const [{ createMeasurementSheetDocWithPages }, { renderPdfArrayBufferToPreviewImages }] =
          await Promise.all([
            import('../utils/exportPdf'),
            import('../utils/sheetAttachments')
          ]);
        const { doc, pages } = createMeasurementSheetDocWithPages(
          currentSheet,
          currentSettings,
          currentSheet.proformaExportData
        );
        const pdfBuffer = doc.output('arraybuffer');
        const images = await renderPdfArrayBufferToPreviewImages(pdfBuffer);

        if (renderSeqRef.current !== reqSeq) return;
        setPreviewPages(
          pages.map((meta, idx) => ({
            ...meta,
            imageUrl: images[idx] || ''
          }))
        );
      } catch (err) {
        console.error('Failed rendering measurement preview:', err);
        if (renderSeqRef.current === reqSeq) {
          setError('Could not render measurement sheet PDF preview.');
        }
      } finally {
        if (renderSeqRef.current === reqSeq) {
          setLoading(false);
        }
      }
    }, 120);

    return () => clearTimeout(timer);
  }, [renderSignature]);

  const handlePrint = async () => {
    setIsBusyAction(true);
    setNotice(null);
    try {
      const { printMeasurementSheetPdf } = await import('../utils/exportPdf');
      printMeasurementSheetPdf(sheet, businessSettings, sheet.proformaExportData);
    } catch (err) {
      console.error('Failed printing measurement sheet:', err);
      setError('Could not prepare measurement sheet for printing.');
    } finally {
      setIsBusyAction(false);
    }
  };

  const handleDownloadPdf = async () => {
    setIsBusyAction(true);
    setNotice(null);
    try {
      const { exportMeasurementSheetToPdf } = await import('../utils/exportPdf');
      exportMeasurementSheetToPdf(sheet, businessSettings, sheet.proformaExportData);
    } catch (err) {
      console.error('Failed exporting measurement PDF:', err);
      setError('Could not export measurement sheet PDF.');
    } finally {
      setIsBusyAction(false);
    }
  };

  const handleSharePdf = async () => {
    setIsBusyAction(true);
    setNotice(null);
    setError(null);
    try {
      const { shareInvoicePdfFile } = await import('../utils/exportPdf');
      const res = await shareInvoicePdfFile(
        sheet,
        businessSettings,
        sheet.proformaExportData,
        'measurement'
      );
      if (res.status === 'downloaded') {
        setNotice(`PDF "${res.filename}" downloaded so you can share it directly via WhatsApp or email.`);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        console.error('Share measurement PDF notice:', err);
        setError('Could not open native share sheet; try Download PDF instead.');
      }
    } finally {
      setIsBusyAction(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsAttaching(true);
    setError(null);
    setNotice(null);
    try {
      const { processMeasurementAttachmentFiles } = await import('../utils/sheetAttachments');
      const processed = await processMeasurementAttachmentFiles(files);
      const prevAtts = sheet.attachedFiles || [];
      const nextAtts = [...prevAtts, ...processed];
      const baseOrder =
        previewPages.length > 0 ? extractUnitOrderFromPages(previewPages) : sheet.pageOrder;
      const nextOrder = baseOrder
        ? [...baseOrder, ...processed.map((att) => `att:${att.id}`)]
        : undefined;

      onUpdateSheetMeta({
        attachedFiles: nextAtts,
        pageOrder: nextOrder
      });
      setNotice(`Added ${processed.length} attachment ${processed.length === 1 ? 'page' : 'pages'}.`);
    } catch (err: any) {
      console.error('Attachment upload failed:', err);
      setError(err?.message || 'Failed to attach PDF or image files.');
    } finally {
      setIsAttaching(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleMovePage = (unitKey: string, direction: -1 | 1) => {
    const reordered = movePreviewUnitGroup(previewPages, unitKey, direction);
    setPreviewPages(reordered);
    onUpdateSheetMeta({ pageOrder: extractUnitOrderFromPages(reordered) });
  };

  const handleDeleteAttachment = (attachmentId: string) => {
    const nextAtts = (sheet.attachedFiles || []).filter((att) => att.id !== attachmentId);
    const currentOrder =
      previewPages.length > 0 ? extractUnitOrderFromPages(previewPages) : sheet.pageOrder;
    const nextOrder = currentOrder?.filter((tok) => tok !== `att:${attachmentId}`);
    onUpdateSheetMeta({
      attachedFiles: nextAtts.length > 0 ? nextAtts : undefined,
      pageOrder: nextOrder
    });
  };

  const scrollPreviewBy = (direction: -1 | 1) => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const step = Math.max(280, Math.round(el.clientWidth * 0.85));
    el.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  const displayInvoiceNo =
    sheet.proformaExportData?.invoiceNo ||
    (sheet.referenceNumber ? sheet.referenceNumber.replace(/^REF-/i, '') : '-');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,.pdf,application/pdf"
        multiple
        style={{ display: 'none' }}
        onChange={handleFileUpload}
      />

      {/* Top Measurement Summary & Controls Card (No Prices Shown) */}
      <div className="card calc-step-card" style={{ padding: '1rem' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            flexWrap: 'wrap',
            gap: '0.75rem',
            paddingBottom: '0.75rem',
            borderBottom: '1px solid var(--border-light)'
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
              <Eye size={18} color="var(--primary-700)" />
              <h3 style={{ margin: 0, fontSize: '1.12rem', fontWeight: 800, color: 'var(--text-main)' }}>
                Measurement Sheet Preview
              </h3>
              <span
                style={{
                  fontSize: '0.68rem',
                  fontWeight: 800,
                  padding: '2px 8px',
                  borderRadius: '999px',
                  backgroundColor: '#eff6ff',
                  color: '#1d4ed8',
                  border: '1px solid #bfdbfe'
                }}
              >
                Measurement Only • Without Price
              </span>
            </div>
            <p style={{ margin: '0.28rem 0 0', fontSize: '0.82rem', color: 'var(--text-muted)', fontWeight: 600 }}>
              {sheet.customerName || 'Direct Customer'} &bull; #{displayInvoiceNo} &bull; {sheet.measurementDate}
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onEditMeasurements}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontWeight: 700 }}
            >
              <Edit3 size={13} /> Edit Measurements
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowDispatchForm((prev) => !prev)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontWeight: 700 }}
            >
              <span>BOE &amp; Vehicle Details</span>
              {showDispatchForm ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          </div>
        </div>

        {/* Pure Measurement Totals Strip */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '0.5rem',
            marginTop: '0.75rem',
            padding: '0.55rem 0.75rem',
            borderRadius: '8px',
            backgroundColor: 'var(--bg-subtle, #f8fafc)',
            border: '1px solid var(--border-light)'
          }}
        >
          {isRound && roundVol ? (
            <>
              <span style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--text-main)' }}>
                Total Logs: {sheet.totalPieces || 0} pcs
              </span>
              <span style={{ color: 'var(--text-subtle)' }}>&bull;</span>
              <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#92400e' }}>
                Volume: {formatValue(roundVol.value, 3)} {roundVol.unit}
              </span>
            </>
          ) : (
            <>
              <span style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--text-main)' }}>
                Entries: {sheet.totalEntries || 0} rows
              </span>
              <span style={{ color: 'var(--text-subtle)' }}>&bull;</span>
              <span style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--text-main)' }}>
                Pieces: {sheet.totalPieces || 0} pcs
              </span>
              {sheet.totalCft > 0 && (
                <>
                  <span style={{ color: 'var(--text-subtle)' }}>&bull;</span>
                  <span style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--primary-800)' }}>
                    Total CFT: {formatValue(sheet.totalCft, 3)}
                  </span>
                </>
              )}
              {sheet.totalSqft > 0 && (
                <>
                  <span style={{ color: 'var(--text-subtle)' }}>&bull;</span>
                  <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#b45309' }}>
                    Total SQFT: {formatValue(sheet.totalSqft, 2)}
                  </span>
                </>
              )}
            </>
          )}
        </div>

        {/* Collapsible BOE / Vehicle / Container Dispatch Details */}
        {showDispatchForm && (
          <div
            style={{
              marginTop: '0.75rem',
              padding: '0.75rem',
              borderRadius: '8px',
              backgroundColor: '#f8fafc',
              border: '1px solid #cbd5e1',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
              gap: '0.6rem'
            }}
          >
            <div>
              <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, marginBottom: '0.2rem' }}>
                GST Invoice Number
              </label>
              <input
                type="text"
                className="calc-input"
                placeholder="e.g. HSM/26-27/042"
                value={sheet.gstNumber || ''}
                onChange={(e) => onUpdateSheetMeta({ gstNumber: e.target.value })}
                style={{ width: '100%' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, marginBottom: '0.2rem' }}>
                Bill of Entry No.
              </label>
              <input
                type="text"
                className="calc-input"
                placeholder="e.g. 4589210"
                value={sheet.billOfEntryNo || ''}
                onChange={(e) => onUpdateSheetMeta({ billOfEntryNo: e.target.value })}
                style={{ width: '100%' }}
              />
            </div>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.2rem' }}>
                <label style={{ fontSize: '0.74rem', fontWeight: 700 }}>BOE Date</label>
                <button
                  type="button"
                  onClick={() => onUpdateSheetMeta({ boeDate: formatTodayShort() })}
                  style={{
                    fontSize: '0.68rem',
                    fontWeight: 700,
                    padding: '1px 6px',
                    borderRadius: '4px',
                    border: '1px solid #cbd5e1',
                    background: '#fff',
                    cursor: 'pointer'
                  }}
                >
                  Today
                </button>
              </div>
              <input
                type="text"
                className="calc-input"
                placeholder="e.g. 28-Nov-26"
                value={sheet.boeDate || ''}
                onChange={(e) => onUpdateSheetMeta({ boeDate: e.target.value })}
                style={{ width: '100%' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, marginBottom: '0.2rem' }}>
                Motor Vehicle No.
              </label>
              <input
                type="text"
                className="calc-input"
                placeholder="e.g. KA01AB1234"
                value={sheet.motorVehicleNo || ''}
                onChange={(e) => onUpdateSheetMeta({ motorVehicleNo: e.target.value.toUpperCase() })}
                style={{ width: '100%', textTransform: 'uppercase' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, marginBottom: '0.2rem' }}>
                Container Number
              </label>
              <input
                type="text"
                className="calc-input"
                placeholder="e.g. MSKU1234567"
                value={sheet.containerNo || ''}
                onChange={(e) => onUpdateSheetMeta({ containerNo: e.target.value.toUpperCase() })}
                style={{ width: '100%', textTransform: 'uppercase' }}
              />
            </div>
          </div>
        )}

        {/* Action Buttons Row */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '0.45rem',
            marginTop: '0.8rem'
          }}
        >
          <button
            type="button"
            className="btn btn-sm"
            aria-pressed={isImported}
            onClick={() => onUpdateSheetMeta({ isImported: !isImported })}
            title={
              isImported
                ? 'Imported active: Forest Dept. notification pages & declaration letter added'
                : 'Click to mark Imported and include Forest Dept. notification pages'
            }
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.32rem',
              fontWeight: 700,
              backgroundColor: isImported ? '#dcfce7' : '#ffffff',
              color: isImported ? '#166534' : 'var(--text-main)',
              border: isImported ? '1.5px solid #16a34a' : '1px solid var(--border-medium)'
            }}
          >
            {isImported ? <Check size={14} /> : <ShieldCheck size={14} />}
            Imported
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={isAttaching}
            onClick={() => fileInputRef.current?.click()}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.32rem', fontWeight: 700 }}
          >
            {isAttaching ? <Loader2 size={14} className="animate-spin" /> : <Paperclip size={14} />}
            {isAttaching ? 'Adding...' : attachedCount > 0 ? `Add Files (${attachedCount})` : 'Add Files'}
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={isBusyAction || !hasMeasurements}
            onClick={handleSharePdf}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.32rem', fontWeight: 700, color: '#2563eb' }}
          >
            <Share2 size={14} /> Share PDF
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={isBusyAction || !hasMeasurements}
            onClick={handleDownloadPdf}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.32rem', fontWeight: 700 }}
          >
            <FileDown size={14} /> Download PDF
          </button>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={isBusyAction || !hasMeasurements}
            onClick={handlePrint}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.32rem', fontWeight: 800 }}
          >
            <Printer size={14} /> Print Sheet
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onNewMeasurementSheet}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.32rem',
              fontWeight: 800,
              backgroundColor: '#0f172a',
              color: '#ffffff',
              borderColor: '#0f172a'
            }}
          >
            <FilePlus size={14} /> New Measurement Sheet
          </button>
        </div>

        {(notice || error) && (
          <div
            style={{
              marginTop: '0.65rem',
              padding: '0.5rem 0.75rem',
              borderRadius: '8px',
              fontSize: '0.8rem',
              fontWeight: 600,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.5rem',
              backgroundColor: error ? '#fef2f2' : '#eff6ff',
              border: `1px solid ${error ? '#fecaca' : '#bfdbfe'}`,
              color: error ? '#b91c1c' : '#1d4ed8'
            }}
          >
            <span>{error || notice}</span>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setNotice(null);
              }}
              style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'inherit' }}
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      {/* Rendered PDF Preview Gallery */}
      <div className="card" style={{ padding: '0.85rem', position: 'relative' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '0.65rem',
            flexWrap: 'wrap',
            gap: '0.4rem'
          }}
        >
          <span style={{ fontSize: '0.84rem', fontWeight: 800, color: 'var(--text-main)' }}>
            PDF Page Preview {previewPages.length > 0 ? `(${previewPages.length} ${previewPages.length === 1 ? 'page' : 'pages'})` : ''}
          </span>
          {previewPages.length > 1 && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => scrollPreviewBy(-1)}
                style={{ padding: '0.25rem 0.45rem' }}
                aria-label="Previous preview page"
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => scrollPreviewBy(1)}
                style={{ padding: '0.25rem 0.45rem' }}
                aria-label="Next preview page"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          )}
        </div>

        {!hasMeasurements ? (
          <div style={{ textAlign: 'center', padding: '2.5rem 1rem', color: 'var(--text-muted)' }}>
            <p style={{ margin: '0 0 0.75rem', fontWeight: 700 }}>
              No measurements added yet. Add rows in the calculator to preview the measurement sheet.
            </p>
            <button type="button" className="btn btn-primary btn-sm" onClick={onEditMeasurements}>
              <ArrowLeft size={14} /> Back to Calculator
            </button>
          </div>
        ) : loading && previewPages.length === 0 ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.6rem', padding: '3rem 1rem', color: 'var(--text-muted)', fontWeight: 700 }}>
            <Loader2 size={18} className="animate-spin" /> Rendering Measurement Sheet Preview...
          </div>
        ) : (
          <div
            ref={scrollContainerRef}
            style={{
              display: 'flex',
              gap: '0.85rem',
              overflowX: 'auto',
              paddingBottom: '0.4rem',
              scrollSnapType: 'x mandatory'
            }}
          >
            {previewPages.map((page, idx) => {
              const isAttachment = page.kind === 'attachment';
              const firstIdxOfUnit = previewPages.findIndex((p) => p.unitKey === page.unitKey);
              const isUnitStart = idx === firstIdxOfUnit;
              const unitOrder = extractUnitOrderFromPages(previewPages);
              const unitPos = unitOrder.indexOf(page.unitKey);
              const canMoveLeft = isUnitStart && unitPos > 0;
              const canMoveRight = isUnitStart && unitPos >= 0 && unitPos < unitOrder.length - 1;

              return (
                <div
                  key={`${page.unitKey}_${page.pageNumber}_${idx}`}
                  style={{
                    flex: previewPages.length === 1 ? '1 1 100%' : '0 0 min(420px, 88vw)',
                    maxWidth: previewPages.length === 1 ? '760px' : '440px',
                    margin: previewPages.length === 1 ? '0 auto' : undefined,
                    border: '1px solid #cbd5e1',
                    borderRadius: '10px',
                    backgroundColor: '#fff',
                    overflow: 'hidden',
                    scrollSnapAlign: 'start',
                    display: 'flex',
                    flexDirection: 'column'
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '0.4rem',
                      padding: '0.45rem 0.65rem',
                      backgroundColor: '#f8fafc',
                      borderBottom: '1px solid #e2e8f0'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', minWidth: 0 }}>
                      <span style={{ fontSize: '0.73rem', fontWeight: 800, color: '#0f172a', whiteSpace: 'nowrap' }}>
                        Page {page.pageNumber} of {previewPages.length}
                      </span>
                      <span
                        style={{
                          fontSize: '0.7rem',
                          fontWeight: 700,
                          color: isAttachment ? '#1d4ed8' : '#475569',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {page.label}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', flexShrink: 0 }}>
                      {isUnitStart && unitOrder.length > 1 && (
                        <>
                          <button
                            type="button"
                            disabled={!canMoveLeft}
                            onClick={() => handleMovePage(page.unitKey, -1)}
                            title="Move earlier"
                            style={{
                              border: '1px solid #cbd5e1',
                              borderRadius: '5px',
                              padding: '0.2rem 0.35rem',
                              backgroundColor: canMoveLeft ? '#fff' : '#f1f5f9',
                              color: canMoveLeft ? '#0f172a' : '#94a3b8',
                              cursor: canMoveLeft ? 'pointer' : 'not-allowed'
                            }}
                          >
                            <ArrowLeft size={12} />
                          </button>
                          <button
                            type="button"
                            disabled={!canMoveRight}
                            onClick={() => handleMovePage(page.unitKey, 1)}
                            title="Move later"
                            style={{
                              border: '1px solid #cbd5e1',
                              borderRadius: '5px',
                              padding: '0.2rem 0.35rem',
                              backgroundColor: canMoveRight ? '#fff' : '#f1f5f9',
                              color: canMoveRight ? '#0f172a' : '#94a3b8',
                              cursor: canMoveRight ? 'pointer' : 'not-allowed'
                            }}
                          >
                            <ArrowRight size={12} />
                          </button>
                        </>
                      )}

                      {isAttachment && page.attachmentId && (
                        <button
                          type="button"
                          onClick={() => handleDeleteAttachment(page.attachmentId!)}
                          title="Delete attached page"
                          style={{
                            border: '1px solid #fecaca',
                            borderRadius: '5px',
                            padding: '0.2rem 0.38rem',
                            backgroundColor: '#fef2f2',
                            color: '#dc2626',
                            cursor: 'pointer'
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>

                  {page.imageUrl && (
                    <div style={{ padding: '0.5rem', backgroundColor: '#f1f5f9' }}>
                      <img
                        src={page.imageUrl}
                        alt={`Measurement Sheet Page ${page.pageNumber}`}
                        style={{
                          width: '100%',
                          height: 'auto',
                          display: 'block',
                          backgroundColor: '#fff',
                          border: '1px solid #cbd5e1',
                          borderRadius: '4px'
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
