import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  FileDown,
  Layers,
  Loader2,
  Pencil,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  X
} from 'lucide-react';
import type {
  BusinessSettings,
  MeasurementSheet,
  MeasurementSheetSubSplit,
  SubInvoiceMeta
} from '../types';
import { formatValue } from '../utils/calculator';
import { isRoundLogSheet } from '../utils/roundLogCalculator';
import {
  buildSubMeasurementSheet,
  getDefaultSubInvoiceNo,
  getSelectableLogRows,
  resolveBaseInvoiceNumber,
  type SelectableLogRow
} from '../utils/subInvoice';

interface SubInvoiceModalProps {
  sheet: MeasurementSheet;
  businessSettings?: BusinessSettings;
  saving: boolean;
  onClose: () => void;
  onSaveSplit: (nextSplit: MeasurementSheetSubSplit | undefined) => Promise<void>;
  onPreviewSubSheet: (subSheet: MeasurementSheet, slot: 'selected' | 'remaining') => void;
}

function formatTodayShort(): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const now = new Date();
  return `${String(now.getDate()).padStart(2, '0')}-${months[now.getMonth()]}-${String(now.getFullYear()).slice(-2)}`;
}

export const SubInvoiceModal: React.FC<SubInvoiceModalProps> = ({
  sheet,
  businessSettings,
  saving,
  onClose,
  onSaveSplit,
  onPreviewSubSheet
}) => {
  const selectableRows = useMemo(() => getSelectableLogRows(sheet), [sheet]);
  const isRound = isRoundLogSheet(sheet);
  const unitLabel: 'CFT' | 'CBM' = sheet.roundLogOutputUnit === 'CBM' ? 'CBM' : 'CFT';

  const existingSplit = sheet.subInvoiceSplit;
  const hasValidExistingSplit = useMemo(() => {
    if (!existingSplit || !existingSplit.selectedItemIds.length) return false;
    const idSet = new Set(selectableRows.map((r) => r.id));
    const matchedSelected = existingSplit.selectedItemIds.filter((id) => idSet.has(id));
    return matchedSelected.length > 0 && matchedSelected.length < selectableRows.length;
  }, [existingSplit, selectableRows]);

  const [step, setStep] = useState<'select' | 'invoices'>(() =>
    hasValidExistingSplit ? 'invoices' : 'select'
  );
  const [selectedIds, setSelectedIds] = useState<string[]>(
    () => existingSplit?.selectedItemIds || []
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [expandedLogsSlot, setExpandedLogsSlot] = useState<'selected' | 'remaining' | null>(null);
  const [editingMetaSlot, setEditingMetaSlot] = useState<'selected' | 'remaining' | null>(null);
  const [metaDraft, setMetaDraft] = useState<SubInvoiceMeta>({});

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return selectableRows;
    return selectableRows.filter((r) => r.searchText.includes(q));
  }, [selectableRows, searchQuery]);

  const { selectedRowsList, remainingRowsList, selectedVolSum, remainingVolSum } = useMemo(() => {
    const sel: SelectableLogRow[] = [];
    const rem: SelectableLogRow[] = [];
    let selVol = 0;
    let remVol = 0;
    for (const r of selectableRows) {
      if (selectedSet.has(r.id)) {
        sel.push(r);
        selVol += isRound ? r.volume : r.cft;
      } else {
        rem.push(r);
        remVol += isRound ? r.volume : r.cft;
      }
    }
    return {
      selectedRowsList: sel,
      remainingRowsList: rem,
      selectedVolSum: selVol,
      remainingVolSum: remVol
    };
  }, [selectableRows, selectedSet, isRound]);

  const toggleLogSelection = (id: string) => {
    setErrorMsg(null);
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectAllFiltered = () => {
    setErrorMsg(null);
    const next = new Set(selectedIds);
    for (const r of filteredRows) next.add(r.id);
    setSelectedIds(Array.from(next));
  };

  const handleClearSelection = () => {
    setErrorMsg(null);
    setSelectedIds([]);
  };

  const handleCreateSplit = async () => {
    if (saving) return;
    if (selectableRows.length < 2) {
      setErrorMsg('At least 2 logs/rows are required to split into two sub-invoices.');
      return;
    }
    if (selectedRowsList.length === 0) {
      setErrorMsg('Please select at least 1 log for Sub Invoice 1.');
      return;
    }
    if (remainingRowsList.length === 0) {
      setErrorMsg('Leave at least 1 log unselected for the remaining invoice.');
      return;
    }

    setErrorMsg(null);
    const validIds = selectedRowsList.map((r) => r.id);
    const nextSplit: MeasurementSheetSubSplit = {
      selectedItemIds: validIds,
      createdAt: existingSplit?.createdAt || new Date().toISOString(),
      selectedMeta: existingSplit?.selectedMeta,
      remainingMeta: existingSplit?.remainingMeta
    };
    await onSaveSplit(nextSplit);
    setStep('invoices');
  };

  const handleResetSplit = async () => {
    if (saving) return;
    setEditingMetaSlot(null);
    setExpandedLogsSlot(null);
    setSelectedIds([]);
    await onSaveSplit(undefined);
    setStep('select');
  };

  const handlePrintOrDownloadSub = async (
    subSheet: MeasurementSheet,
    slot: 'selected' | 'remaining',
    action: 'print' | 'download'
  ) => {
    setBusyAction(`${slot}_${action}`);
    setErrorMsg(null);
    try {
      if (action === 'download') {
        const { exportMeasurementSheetToPdf } = await import('../utils/exportPdf');
        exportMeasurementSheetToPdf(subSheet, businessSettings, subSheet.proformaExportData);
      } else {
        const { printMeasurementSheetPdf } = await import('../utils/exportPdf');
        printMeasurementSheetPdf(subSheet, businessSettings, subSheet.proformaExportData);
      }
    } catch (err) {
      console.error('Sub invoice PDF error:', err);
      setErrorMsg('Could not generate PDF for this sub-invoice. Please try again.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleSubImported = async (slot: 'selected' | 'remaining') => {
    if (!existingSplit || saving) return;
    const prevMeta = slot === 'selected' ? existingSplit.selectedMeta : existingSplit.remainingMeta;
    const currentImported =
      prevMeta?.isImported !== undefined ? Boolean(prevMeta.isImported) : Boolean(sheet.isImported);
    const nextMeta: SubInvoiceMeta = {
      ...(prevMeta || {}),
      isImported: !currentImported
    };
    const nextSplit: MeasurementSheetSubSplit = {
      ...existingSplit,
      selectedMeta: slot === 'selected' ? nextMeta : existingSplit.selectedMeta,
      remainingMeta: slot === 'remaining' ? nextMeta : existingSplit.remainingMeta
    };
    await onSaveSplit(nextSplit);
  };

  const openSlotMetaEditor = (slot: 'selected' | 'remaining', subSheet: MeasurementSheet) => {
    if (editingMetaSlot === slot) {
      setEditingMetaSlot(null);
      return;
    }
    const existingMeta =
      slot === 'selected' ? existingSplit?.selectedMeta : existingSplit?.remainingMeta;
    setMetaDraft({
      invoiceNo:
        existingMeta?.invoiceNo ||
        subSheet.proformaExportData?.invoiceNo ||
        getDefaultSubInvoiceNo(sheet, slot),
      gstNumber: existingMeta?.gstNumber ?? subSheet.gstNumber ?? '',
      billOfEntryNo: existingMeta?.billOfEntryNo ?? subSheet.billOfEntryNo ?? '',
      boeDate: existingMeta?.boeDate ?? subSheet.boeDate ?? '',
      motorVehicleNo: existingMeta?.motorVehicleNo ?? subSheet.motorVehicleNo ?? '',
      containerNo: existingMeta?.containerNo ?? subSheet.containerNo ?? '',
      isImported: existingMeta?.isImported
    });
    setEditingMetaSlot(slot);
  };

  const handleSaveSlotMeta = async (slot: 'selected' | 'remaining') => {
    if (!existingSplit || saving) return;
    const prevMeta = slot === 'selected' ? existingSplit.selectedMeta : existingSplit.remainingMeta;
    const nextMeta: SubInvoiceMeta = {
      ...(prevMeta || {}),
      invoiceNo: metaDraft.invoiceNo?.trim() || undefined,
      gstNumber: metaDraft.gstNumber?.trim() || undefined,
      billOfEntryNo: metaDraft.billOfEntryNo?.trim() || undefined,
      boeDate: metaDraft.boeDate?.trim() || undefined,
      motorVehicleNo: metaDraft.motorVehicleNo?.trim().toUpperCase() || undefined,
      containerNo: metaDraft.containerNo?.trim().toUpperCase() || undefined
    };
    const nextSplit: MeasurementSheetSubSplit = {
      ...existingSplit,
      selectedMeta: slot === 'selected' ? nextMeta : existingSplit.selectedMeta,
      remainingMeta: slot === 'remaining' ? nextMeta : existingSplit.remainingMeta
    };
    await onSaveSplit(nextSplit);
    setEditingMetaSlot(null);
  };

  const baseInvNo = resolveBaseInvoiceNumber(sheet);

  const renderSubInvoiceCard = (
    slot: 'selected' | 'remaining',
    title: string,
    accentColor: string,
    accentBg: string,
    accentBorder: string,
    rowsList: SelectableLogRow[]
  ) => {
    if (!existingSplit) return null;
    const subSheet = buildSubMeasurementSheet(sheet, existingSplit, slot);
    const invNo =
      subSheet.proformaExportData?.invoiceNo || getDefaultSubInvoiceNo(sheet, slot);
    const isImp = Boolean(subSheet.isImported);
    const isEditingMeta = editingMetaSlot === slot;
    const isLogsExpanded = expandedLogsSlot === slot;
    const volText = isRound
      ? `${formatValue(
          unitLabel === 'CFT' ? subSheet.totalCft : subSheet.totalCft / 35.3147,
          2
        )} ${unitLabel}`
      : `${formatValue(subSheet.totalCft, 3)} CFT${subSheet.totalSqft > 0 ? ` • ${formatValue(subSheet.totalSqft, 2)} SQFT` : ''}`;

    const detailsParts: string[] = [];
    if (subSheet.gstNumber) detailsParts.push(`Inv: ${subSheet.gstNumber}`);
    if (subSheet.billOfEntryNo) detailsParts.push(`BOE: ${subSheet.billOfEntryNo}`);
    if (subSheet.boeDate) detailsParts.push(`Date: ${subSheet.boeDate}`);
    if (subSheet.motorVehicleNo) detailsParts.push(`Veh: ${subSheet.motorVehicleNo}`);
    if (subSheet.containerNo) detailsParts.push(`Cont: ${subSheet.containerNo}`);

    return (
      <div
        key={slot}
        style={{
          border: `1.5px solid ${accentBorder}`,
          borderRadius: '12px',
          backgroundColor: '#ffffff',
          overflow: 'hidden',
          boxShadow: '0 2px 8px rgba(15, 23, 42, 0.05)'
        }}
      >
        <div
          style={{
            padding: '0.7rem 0.85rem',
            backgroundColor: accentBg,
            borderBottom: `1px solid ${accentBorder}`,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.4rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.88rem', fontWeight: 800, color: accentColor }}>
              {title}
            </span>
            <span
              style={{
                fontSize: '0.72rem',
                fontWeight: 800,
                fontFamily: 'var(--font-mono)',
                padding: '2px 7px',
                borderRadius: '6px',
                backgroundColor: '#ffffff',
                color: '#0f172a',
                border: '1px solid #cbd5e1'
              }}
            >
              #{invNo}
            </span>
          </div>
          <span style={{ fontSize: '0.8rem', fontWeight: 800, color: '#0f172a' }}>
            {rowsList.length} {isRound ? (rowsList.length === 1 ? 'log' : 'logs') : 'rows'} &bull;{' '}
            {volText}
          </span>
        </div>

        <div style={{ padding: '0.75rem 0.85rem', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
          {detailsParts.length > 0 && (
            <div style={{ fontSize: '0.74rem', fontWeight: 600, color: '#475569' }}>
              {detailsParts.join(' • ')}
            </div>
          )}

          {/* Action Buttons for this Sub-Invoice */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={saving}
              onClick={() => openSlotMetaEditor(slot, subSheet)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.28rem', fontWeight: 700 }}
            >
              <Pencil size={12} />
              {detailsParts.length > 0 ? 'Edit Details' : 'Details'}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              disabled={saving}
              aria-pressed={isImp}
              onClick={() => void handleToggleSubImported(slot)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.28rem',
                fontWeight: 700,
                backgroundColor: isImp ? '#dcfce7' : '#ffffff',
                color: isImp ? '#166534' : 'var(--text-main)',
                border: isImp ? '1.5px solid #16a34a' : '1px solid var(--border-medium)'
              }}
            >
              {isImp ? <Check size={12} /> : <ShieldCheck size={12} />}
              Imported
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                setExpandedLogsSlot((prev) => (prev === slot ? null : slot))
              }
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontWeight: 700 }}
            >
              <span>Logs ({rowsList.length})</span>
              {isLogsExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onPreviewSubSheet(subSheet, slot)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.28rem', fontWeight: 700 }}
            >
              <Eye size={13} /> Preview PDF
            </button>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busyAction !== null}
              onClick={() => void handlePrintOrDownloadSub(subSheet, slot, 'print')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontWeight: 800 }}
            >
              {busyAction === `${slot}_print` ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Printer size={13} />
              )}
              Print
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              title="Download Sub Invoice PDF"
              disabled={busyAction !== null}
              onClick={() => void handlePrintOrDownloadSub(subSheet, slot, 'download')}
              style={{ padding: '0.35rem 0.5rem' }}
            >
              <FileDown size={13} />
            </button>
          </div>

          {/* Inline Details Editor */}
          {isEditingMeta && (
            <div
              style={{
                backgroundColor: '#f8fafc',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                padding: '0.65rem',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                gap: '0.5rem'
              }}
            >
              <div>
                <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, marginBottom: '0.18rem' }}>
                  Sub Invoice No.
                </label>
                <input
                  type="text"
                  className="calc-input"
                  value={metaDraft.invoiceNo || ''}
                  onChange={(e) => setMetaDraft((p) => ({ ...p, invoiceNo: e.target.value }))}
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, marginBottom: '0.18rem' }}>
                  GST Invoice No.
                </label>
                <input
                  type="text"
                  className="calc-input"
                  value={metaDraft.gstNumber || ''}
                  onChange={(e) => setMetaDraft((p) => ({ ...p, gstNumber: e.target.value }))}
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, marginBottom: '0.18rem' }}>
                  Bill of Entry No.
                </label>
                <input
                  type="text"
                  className="calc-input"
                  value={metaDraft.billOfEntryNo || ''}
                  onChange={(e) => setMetaDraft((p) => ({ ...p, billOfEntryNo: e.target.value }))}
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.18rem' }}>
                  <label style={{ fontSize: '0.72rem', fontWeight: 700 }}>BOE Date</label>
                  <button
                    type="button"
                    onClick={() => setMetaDraft((p) => ({ ...p, boeDate: formatTodayShort() }))}
                    style={{
                      fontSize: '0.66rem',
                      fontWeight: 700,
                      padding: '0 5px',
                      borderRadius: '4px',
                      border: '1px solid #cbd5e1',
                      backgroundColor: '#fff',
                      cursor: 'pointer'
                    }}
                  >
                    Today
                  </button>
                </div>
                <input
                  type="text"
                  className="calc-input"
                  value={metaDraft.boeDate || ''}
                  onChange={(e) => setMetaDraft((p) => ({ ...p, boeDate: e.target.value }))}
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, marginBottom: '0.18rem' }}>
                  Vehicle No.
                </label>
                <input
                  type="text"
                  className="calc-input"
                  value={metaDraft.motorVehicleNo || ''}
                  onChange={(e) =>
                    setMetaDraft((p) => ({ ...p, motorVehicleNo: e.target.value.toUpperCase() }))
                  }
                  style={{ width: '100%', textTransform: 'uppercase' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, marginBottom: '0.18rem' }}>
                  Container No.
                </label>
                <input
                  type="text"
                  className="calc-input"
                  value={metaDraft.containerNo || ''}
                  onChange={(e) =>
                    setMetaDraft((p) => ({ ...p, containerNo: e.target.value.toUpperCase() }))
                  }
                  style={{ width: '100%', textTransform: 'uppercase' }}
                />
              </div>
              <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: '0.4rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setEditingMetaSlot(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={saving}
                  onClick={() => void handleSaveSlotMeta(slot)}
                >
                  {saving ? 'Saving...' : 'Save Details'}
                </button>
              </div>
            </div>
          )}

          {/* Expandable Logs List */}
          {isLogsExpanded && (
            <div
              style={{
                maxHeight: '180px',
                overflowY: 'auto',
                border: '1px solid #e2e8f0',
                borderRadius: '8px',
                backgroundColor: '#f8fafc',
                padding: '0.4rem 0.55rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.28rem'
              }}
            >
              {rowsList.map((row) => (
                <div
                  key={row.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.4rem',
                    fontSize: '0.74rem',
                    padding: '0.22rem 0.3rem',
                    backgroundColor: '#ffffff',
                    borderRadius: '5px',
                    border: '1px solid #e2e8f0'
                  }}
                >
                  <span style={{ fontWeight: 700, color: '#0f172a' }}>
                    {row.primaryTitle} &bull; {row.woodSpecies}
                  </span>
                  <span style={{ color: '#475569', fontFamily: 'var(--font-mono)', fontSize: '0.72rem' }}>
                    {row.dimensionsText} &bull; <strong>{row.volumeText}</strong>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        backgroundColor: 'rgba(15, 23, 42, 0.6)',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        padding: '0.75rem',
        overflowY: 'auto'
      }}
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="card"
        style={{
          width: 'min(740px, 96vw)',
          marginTop: '0.5rem',
          marginBottom: '1.5rem',
          padding: '1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.8rem',
          maxHeight: 'calc(100vh - 2rem)',
          overflow: 'hidden'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '0.6rem',
            paddingBottom: '0.65rem',
            borderBottom: '1px solid var(--border-light)'
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
              <Layers size={18} color="#78350f" />
              <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 800, color: 'var(--text-main)' }}>
                Sub Invoice
              </h3>
              <span
                style={{
                  fontSize: '0.68rem',
                  fontWeight: 800,
                  padding: '2px 8px',
                  borderRadius: '999px',
                  backgroundColor: '#fef3c7',
                  color: '#92400e',
                  border: '1px solid #fcd34d'
                }}
              >
                {step === 'select' ? 'Step 1: Select Logs' : '2 Invoices inside Card'}
              </span>
            </div>
            <p style={{ margin: '0.22rem 0 0', fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600 }}>
              {sheet.customerName || 'Direct Customer'}
              {baseInvNo ? ` • Inv #${baseInvNo}` : ''} &bull; Total: {selectableRows.length}{' '}
              {isRound ? 'logs' : 'rows'}
            </p>
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={saving}
            onClick={onClose}
            aria-label="Close Sub Invoice"
            style={{ padding: '0.3rem 0.45rem' }}
          >
            <X size={16} />
          </button>
        </div>

        {errorMsg && (
          <div
            style={{
              backgroundColor: '#fef2f2',
              border: '1px solid #fecaca',
              color: '#b91c1c',
              borderRadius: '8px',
              padding: '0.5rem 0.75rem',
              fontSize: '0.8rem',
              fontWeight: 600
            }}
          >
            {errorMsg}
          </div>
        )}

        {step === 'select' ? (
          <>
            {/* Search & Quick Selection Toolbar */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ position: 'relative', flex: '1 1 200px' }}>
                <Search
                  size={14}
                  color="var(--text-subtle)"
                  style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
                />
                <input
                  type="text"
                  placeholder="Search log #, wood, or dimension..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  style={{ paddingLeft: '2.05rem', width: '100%' }}
                />
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleSelectAllFiltered}
                style={{ fontWeight: 700 }}
              >
                Select All ({filteredRows.length})
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleClearSelection}
                disabled={selectedIds.length === 0}
                style={{ fontWeight: 700 }}
              >
                Clear
              </button>
            </div>

            {/* Live Split Counters */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: '0.5rem',
                padding: '0.55rem 0.65rem',
                borderRadius: '8px',
                backgroundColor: '#f8fafc',
                border: '1px solid #cbd5e1',
                fontSize: '0.78rem'
              }}
            >
              <div>
                <div style={{ fontWeight: 700, color: '#1d4ed8' }}>
                  Sub Invoice 1 (Selected)
                </div>
                <div style={{ fontWeight: 800, color: '#0f172a', marginTop: '0.1rem' }}>
                  {selectedRowsList.length} {isRound ? 'logs' : 'rows'} &bull;{' '}
                  {formatValue(selectedVolSum, isRound ? 2 : 3)} {isRound ? unitLabel : 'CFT'}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 700, color: '#b45309' }}>
                  Sub Invoice 2 (Remaining)
                </div>
                <div style={{ fontWeight: 800, color: '#0f172a', marginTop: '0.1rem' }}>
                  {remainingRowsList.length} {isRound ? 'logs' : 'rows'} &bull;{' '}
                  {formatValue(remainingVolSum, isRound ? 2 : 3)} {isRound ? unitLabel : 'CFT'}
                </div>
              </div>
            </div>

            {/* Scrollable Checkbox List */}
            <div
              style={{
                flex: 1,
                minHeight: '160px',
                maxHeight: '360px',
                overflowY: 'auto',
                border: '1px solid #e2e8f0',
                borderRadius: '10px',
                padding: '0.45rem',
                backgroundColor: '#f8fafc',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.35rem'
              }}
            >
              {selectableRows.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '2rem 1rem', color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                  No logs or measurement rows found on this sheet.
                </div>
              ) : filteredRows.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '1.5rem 1rem', color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                  No logs match your search.
                </div>
              ) : (
                filteredRows.map((row) => {
                  const checked = selectedSet.has(row.id);
                  return (
                    <label
                      key={row.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.6rem',
                        padding: '0.5rem 0.65rem',
                        borderRadius: '8px',
                        cursor: 'pointer',
                        backgroundColor: checked ? '#eff6ff' : '#ffffff',
                        border: checked ? '1.5px solid #2563eb' : '1px solid #e2e8f0',
                        userSelect: 'none'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', minWidth: 0 }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleLogSelection(row.id)}
                          style={{ width: '17px', height: '17px', accentColor: '#2563eb', flexShrink: 0 }}
                        />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#0f172a' }}>
                            {row.primaryTitle} &bull;{' '}
                            <span style={{ color: '#475569' }}>{row.woodSpecies}</span>
                          </div>
                          <div
                            style={{
                              fontSize: '0.73rem',
                              color: '#475569',
                              fontFamily: 'var(--font-mono)',
                              marginTop: '0.08rem'
                            }}
                          >
                            {row.dimensionsText}
                          </div>
                        </div>
                      </div>
                      <span
                        style={{
                          fontSize: '0.78rem',
                          fontWeight: 800,
                          color: checked ? '#1d4ed8' : '#0f172a',
                          fontFamily: 'var(--font-mono)',
                          whiteSpace: 'nowrap',
                          flexShrink: 0
                        }}
                      >
                        {row.volumeText}
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            {/* Footer with Create Invoice Button */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.6rem',
                paddingTop: '0.55rem',
                borderTop: '1px solid var(--border-light)'
              }}
            >
              {hasValidExistingSplit && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={saving}
                  onClick={() => setStep('invoices')}
                >
                  Back to Sub Invoices
                </button>
              )}
              <div style={{ marginLeft: 'auto', display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={saving}
                  onClick={onClose}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={
                    saving ||
                    selectableRows.length < 2 ||
                    selectedRowsList.length === 0 ||
                    remainingRowsList.length === 0
                  }
                  onClick={() => void handleCreateSplit()}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontWeight: 800 }}
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : <Layers size={14} />}
                  Create Invoice ({selectedRowsList.length} / {remainingRowsList.length})
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* Both Generated Sub-Invoices Inside This Popup Only */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.5rem'
              }}
            >
              <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#475569' }}>
                Both sub-invoices belong to this card only (no extra sheets added).
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={saving}
                  onClick={() => {
                    setErrorMsg(null);
                    setStep('select');
                  }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.28rem', fontWeight: 700 }}
                >
                  <Pencil size={12} /> Select Logs
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={saving}
                  onClick={() => void handleResetSplit()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.28rem',
                    fontWeight: 700,
                    color: '#dc2626'
                  }}
                >
                  <RotateCcw size={12} /> Reset
                </button>
              </div>
            </div>

            <div
              style={{
                flex: 1,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.75rem',
                paddingRight: '0.15rem'
              }}
            >
              {renderSubInvoiceCard(
                'selected',
                'Sub Invoice 1 — Selected Logs',
                '#1d4ed8',
                '#eff6ff',
                '#bfdbfe',
                selectedRowsList
              )}
              {renderSubInvoiceCard(
                'remaining',
                'Sub Invoice 2 — Remaining Logs',
                '#92400e',
                '#fffbeb',
                '#fde68a',
                remainingRowsList
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
