import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Trash2, AlertCircle, CornerDownLeft, Sliders, X } from 'lucide-react';
import type { RoundLogItem, RoundLogOutputUnit, RoundLogInputUnitType } from '../types';
import {
  calculateRoundLogTotals,
  formatRoundLogNo,
  indexToAlphaSuffix,
  getRoundLogUnitConfig,
  computeRoundLogDimensions,
  reindexRoundLogsPerSpecies,
  ROUND_LOG_INPUT_UNIT_OPTIONS
} from '../utils/roundLogCalculator';
import { formatValue } from '../utils/calculator';
import { generateId } from '../services/db';
import { WOOD_SPECIES_OPTIONS } from './MeasurementTable';
import { useIsMobile, useKeyboardViewportOffsetVar } from '../utils/mobileViewport';
import { attachPageHideFlush, loadRoundQuickDraft, saveRoundQuickDraft } from '../utils/sessionDraft';
import { ConfirmModal } from './ConfirmModal';

interface RoundLogTableProps {
  sheetId?: string;
  items: RoundLogItem[];
  onChange: (items: RoundLogItem[]) => void;
  outputUnit: RoundLogOutputUnit;
  inputUnit: RoundLogInputUnitType;
  onOutputUnitChange?: (unit: RoundLogOutputUnit) => void;
  onInputUnitChange?: (unit: RoundLogInputUnitType) => void;
  customerName?: string;
  onNewSheet?: () => void;
}

export const RoundLogTable: React.FC<RoundLogTableProps> = ({
  sheetId,
  items,
  onChange,
  outputUnit,
  inputUnit,
  onOutputUnitChange,
  onInputUnitChange,
  customerName,
  onNewSheet
}) => {
  const [initialQuickDraft] = useState(() => loadRoundQuickDraft(sheetId));
  const [activeInputUnit, setActiveInputUnit] = useState<RoundLogInputUnitType>(inputUnit);

  useEffect(() => {
    setActiveInputUnit(inputUnit);
  }, [inputUnit]);

  const unitConfig = getRoundLogUnitConfig(activeInputUnit);
  const { girthUnit, lengthUnit } = unitConfig;
  const isFtIn = activeInputUnit === 'girth_ft_length_ft';

  // Quick Add Input State - ONLY measurements (PCS removed as each log is 1 piece)
  const [quickGirth, setQuickGirth] = useState<string>(() => initialQuickDraft?.quickGirth || ''); // G (FT) or G (IN/M/CM)
  const [quickGirthInPart, setQuickGirthInPart] = useState<string>(() => initialQuickDraft?.quickGirthInPart || ''); // G (IN) when ft+in
  const [quickLength, setQuickLength] = useState<string>(() => initialQuickDraft?.quickLength || '');

  // Unit switcher modal
  const [isUnitModalOpen, setIsUnitModalOpen] = useState<boolean>(false);
  const [deleteRowIndex, setDeleteRowIndex] = useState<number | null>(null);

  useEffect(() => {
    if (isUnitModalOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isUnitModalOpen]);

  const [selectedWoodOption, setSelectedWoodOption] = useState<string>(() => initialQuickDraft?.selectedWoodOption || 'Silver Wood');
  const [customWoodType, setCustomWoodType] = useState<string>(() => initialQuickDraft?.customWoodType || '');
  const [quickError, setQuickError] = useState<string | null>(null);

  const flushQuickDraftRef = useRef<() => void>(() => {});
  flushQuickDraftRef.current = () => {
    saveRoundQuickDraft({
      sheetId,
      quickGirth,
      quickGirthInPart,
      quickLength,
      selectedWoodOption,
      customWoodType
    });
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      flushQuickDraftRef.current();
    }, 160);
    return () => clearTimeout(timer);
  }, [sheetId, quickGirth, quickGirthInPart, quickLength, selectedWoodOption, customWoodType]);

  useEffect(() => {
    return attachPageHideFlush(() => flushQuickDraftRef.current());
  }, []);

  const girthInputRef = useRef<HTMLInputElement>(null);
  const girthInPartInputRef = useRef<HTMLInputElement>(null);
  const lengthInputRef = useRef<HTMLInputElement>(null);
  const subLengthRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const subGirthRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const subGirthInRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const listBottomRef = useRef<HTMLDivElement>(null);

  interface SubLogDraftRow {
    id: string;
    length: string;
    girth: string;
    girthInPart: string;
    customAbove?: string;
  }
  const [subLogDrafts, setSubLogDrafts] = useState<SubLogDraftRow[]>([]);
  const [quickCustomAbove, setQuickCustomAbove] = useState<string>('');

  // Mobile virtual keyboard & responsive viewport tracking (no scroll/resize re-renders)
  const isMobileViewport = useIsMobile(768);
  const [isCalcyFocused, setIsCalcyFocused] = useState<boolean>(false);
  const calcyRef = useRef<HTMLFormElement>(null);
  const focusTimeoutRef = useRef<any>(null);

  useKeyboardViewportOffsetVar();

  const handleCalcyFocus = () => {
    if (focusTimeoutRef.current) clearTimeout(focusTimeoutRef.current);
    setIsCalcyFocused(true);
  };

  const handleCalcyBlur = (e: React.FocusEvent) => {
    if (calcyRef.current && calcyRef.current.contains(e.relatedTarget as Node)) {
      return;
    }
    focusTimeoutRef.current = setTimeout(() => {
      if (calcyRef.current && document.activeElement && calcyRef.current.contains(document.activeElement)) {
        return;
      }
      setIsCalcyFocused(false);
    }, 180);
  };

  const parseCustomAboveVal = (raw?: string): number | undefined => {
    if (!raw || !raw.trim()) return undefined;
    const n = parseFloat(raw);
    return !isNaN(n) && n > 0 ? n : undefined;
  };
  const formatInchClean = (inches: number): string =>
    Number.isInteger(inches) ? String(inches) : formatValue(inches, 1);

  // Live calculation for quick entry preview (Always 1 log / PCS = 1)
  const gVal = parseFloat(quickGirth) || 0;
  const gInPVal = isFtIn ? parseFloat(quickGirthInPart) || 0 : 0;
  const lVal = parseFloat(quickLength) || 0;
  const validQuickCustomAbove = parseCustomAboveVal(quickCustomAbove);
  const baseLiveGirth = computeRoundLogDimensions({
    girth: gVal,
    girthInPart: gInPVal,
    length: lVal,
    pieces: 1,
    inputUnit: activeInputUnit,
    outputUnit
  }).girthInches;
  const isMainAbove48 = baseLiveGirth > 48;
  const liveCalc = computeRoundLogDimensions({
    girth: gVal,
    girthInPart: gInPVal,
    length: lVal,
    pieces: 1, // Every single log entry is 1 piece
    inputUnit: activeInputUnit,
    outputUnit,
    customAboveGirth: isMainAbove48 ? validQuickCustomAbove : undefined
  });

  // Real-time table totals
  const totals = useMemo(() => calculateRoundLogTotals(items, outputUnit), [items, outputUnit]);

  const activeWoodSpecies = selectedWoodOption.startsWith('Other')
    ? (customWoodType.trim() || 'Custom Wood')
    : selectedWoodOption;

  const mainLogsForActiveWood = items.filter(
    (it) => !it.isSubLog && (it.woodType || 'Silver Wood').trim().toUpperCase() === activeWoodSpecies.trim().toUpperCase()
  );
  const nextLogNumberForActiveWood = mainLogsForActiveWood.length + 1;

  const activeWoodUpper = activeWoodSpecies.trim().toUpperCase();
  const speciesLogsForActiveWood = items.filter(
    (it) => (it.woodType || 'Silver Wood').trim().toUpperCase() === activeWoodUpper
  );
  let existingTrailingSubCount = 0;
  for (let i = speciesLogsForActiveWood.length - 1; i >= 0; i--) {
    if (speciesLogsForActiveWood[i].isSubLog) existingTrailingSubCount++;
    else break;
  }
  const hasMainTyped =
    quickLength.trim() !== '' ||
    quickGirth.trim() !== '' ||
    (isFtIn && quickGirthInPart.trim() !== '');
  const subBaseLogNo = hasMainTyped
    ? nextLogNumberForActiveWood
    : Math.max(1, nextLogNumberForActiveWood - 1);
  const existingSubOffset = hasMainTyped ? 0 : existingTrailingSubCount;
  const getSubDraftLabel = (idx: number) =>
    `Log ${subBaseLogNo}(${indexToAlphaSuffix(existingSubOffset + idx + 1)})`;

  // In-place row field updates (Girth, Length, Wood Type)
  const handleUpdateItem = (
    index: number,
    field: keyof RoundLogItem | 'girthFt' | 'girthInPart',
    rawValue: string
  ) => {
    const updated = [...items];
    const target = { ...updated[index] };

    if (field === 'woodType') {
      target.woodType = rawValue;
      updated[index] = target;
      onChange(reindexRoundLogsPerSpecies(updated));
      return;
    } else if (field === 'remarks') {
      target[field] = rawValue;
    } else {
      const parsed = rawValue === '' ? '' : parseFloat(rawValue);
      const numVal = isNaN(parsed as number) ? '' : parsed;
      (target as any)[field] = numVal;

      if (field === 'girthFt') {
        target.girth = typeof numVal === 'number' ? numVal : 0;
        target.girthFt = typeof numVal === 'number' ? numVal : undefined;
      } else if (field === 'girthInPart') {
        target.girthInPart = typeof numVal === 'number' ? numVal : undefined;
      }

      // Recalculate dimensions & slab
      const g = typeof target.girthFt === 'number' ? target.girthFt : (typeof target.girth === 'number' ? target.girth : 0);
      const gInP = typeof target.girthInPart === 'number' ? target.girthInPart : 0;
      const l = typeof target.length === 'number' ? target.length : 0;
      const p = 1; // Always 1 log per row

      const comp = computeRoundLogDimensions({
        girth: g,
        girthInPart: gInP,
        length: l,
        pieces: p,
        inputUnit: target.inputUnit || inputUnit,
        outputUnit: target.outputUnit || outputUnit,
        customAboveGirth: target.customAboveGirth,
        slabOverride: target.slabOverride
      });

      const hasValidDims = l > 0 && (g > 0 || gInP > 0);
      target.volume = hasValidDims ? comp.volume : 0;
      target.cft = hasValidDims ? comp.cft : 0;
      target.cbm = hasValidDims ? comp.cbm : 0;
      target.girthInches = hasValidDims ? comp.girthInches : 0;
      target.girthFtInStr = hasValidDims ? comp.girthFtInStr : '';
      if (comp.girthInches <= 48) {
        delete target.customAboveGirth;
        delete target.slabOverride;
      }
      target.slabId = comp.slab.id;
      target.slabLabel = comp.slab.label;
      target.pieces = hasValidDims ? 1 : 0;

      const rowRate = typeof target.rate === 'number' && target.rate > 0 ? target.rate : 0;
      target.amount = hasValidDims && rowRate > 0 ? Math.round(comp.volume * rowRate * 100) / 100 : 0;
    }

    updated[index] = target;
    onChange(updated);
  };

  // Update a >48" row's custom "Above N\"" slab threshold directly
  const handleCustomAboveRowChange = (index: number, rawVal: string) => {
    const updated = [...items];
    const target = { ...updated[index] };
    const customNum = parseCustomAboveVal(rawVal);
    const g = typeof target.girthFt === 'number' ? target.girthFt : (typeof target.girth === 'number' ? target.girth : 0);
    const gInP = typeof target.girthInPart === 'number' ? target.girthInPart : 0;
    const l = typeof target.length === 'number' ? target.length : 0;
    const comp = computeRoundLogDimensions({
      girth: g,
      girthInPart: gInP,
      length: l,
      pieces: 1,
      inputUnit: target.inputUnit || inputUnit,
      outputUnit: target.outputUnit || outputUnit,
      customAboveGirth: customNum
    });
    if (customNum !== undefined) {
      target.customAboveGirth = customNum;
    } else {
      delete target.customAboveGirth;
    }
    delete target.slabOverride;
    target.slabId = comp.slab.id;
    target.slabLabel = comp.slab.label;
    updated[index] = target;
    onChange(updated);
  };

  // Delete a row (asks for confirmation first) - clean re-indexing per wood species
  const handleDeleteRow = (index: number) => {
    setDeleteRowIndex(index);
  };

  const confirmDeleteRow = () => {
    if (deleteRowIndex === null) return;
    const updated = items.filter((_, idx) => idx !== deleteRowIndex);
    const reindexed = reindexRoundLogsPerSpecies(updated);
    setDeleteRowIndex(null);
    onChange(reindexed);
  };

  // Sequential field navigation
  const isNavigatingRef = useRef<boolean>(false);

  const advanceFrom = (source: 'length' | 'girth' | 'girthInPart') => {
    if (source === 'girthInPart' || (source === 'girth' && !isFtIn)) {
      if (subLogDrafts.length > 0) {
        subLengthRefs.current[subLogDrafts[0].id]?.focus();
        return;
      }
      // Last field reached: immediately add row on enter!
      handleQuickAdd();
      return;
    }

    if (isNavigatingRef.current) return;
    isNavigatingRef.current = true;
    setTimeout(() => {
      isNavigatingRef.current = false;
    }, 280);

    if (source === 'length') {
      girthInputRef.current?.focus();
    } else if (source === 'girth') {
      if (isFtIn) {
        girthInPartInputRef.current?.focus();
      }
    }
  };

  const handleKeyNav = (
    e: React.KeyboardEvent,
    source: 'length' | 'girth' | 'girthInPart'
  ) => {
    if (e.key === 'Enter' || e.keyCode === 13 || e.which === 13) {
      e.preventDefault();
      e.stopPropagation();
      advanceFrom(source);
    }
  };

  const handleSubKeyNav = (
    e: React.KeyboardEvent,
    draftIdx: number,
    source: 'length' | 'girth' | 'girthInPart'
  ) => {
    if (e.key !== 'Enter' && e.keyCode !== 13 && e.which !== 13) return;
    e.preventDefault();
    e.stopPropagation();
    const draft = subLogDrafts[draftIdx];
    if (!draft) return;

    if (source === 'length') {
      subGirthRefs.current[draft.id]?.focus();
      return;
    }
    if (source === 'girth' && isFtIn) {
      subGirthInRefs.current[draft.id]?.focus();
      return;
    }
    const nextDraft = subLogDrafts[draftIdx + 1];
    if (nextDraft) {
      subLengthRefs.current[nextDraft.id]?.focus();
      return;
    }
    handleQuickAdd();
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isNavigatingRef.current) return;

    const active = document.activeElement;
    if (active === lengthInputRef.current) {
      advanceFrom('length');
      return;
    }
    if (active === girthInputRef.current) {
      if (isFtIn) {
        advanceFrom('girth');
      } else if (subLogDrafts.length > 0) {
        subLengthRefs.current[subLogDrafts[0].id]?.focus();
      } else {
        handleQuickAdd();
      }
      return;
    }
    if (active === girthInPartInputRef.current) {
      if (subLogDrafts.length > 0) {
        subLengthRefs.current[subLogDrafts[0].id]?.focus();
      } else {
        handleQuickAdd();
      }
      return;
    }
    for (let i = 0; i < subLogDrafts.length; i++) {
      const d = subLogDrafts[i];
      if (active === subLengthRefs.current[d.id]) {
        subGirthRefs.current[d.id]?.focus();
        return;
      }
      if (active === subGirthRefs.current[d.id]) {
        if (isFtIn) {
          subGirthInRefs.current[d.id]?.focus();
        } else if (subLogDrafts[i + 1]) {
          subLengthRefs.current[subLogDrafts[i + 1].id]?.focus();
        } else {
          handleQuickAdd();
        }
        return;
      }
      if (active === subGirthInRefs.current[d.id]) {
        if (subLogDrafts[i + 1]) {
          subLengthRefs.current[subLogDrafts[i + 1].id]?.focus();
        } else {
          handleQuickAdd();
        }
        return;
      }
    }
  };

  const buildRoundLogRow = (
    lengthVal: number,
    girthVal: number,
    girthInVal: number,
    woodType: string,
    isSub: boolean,
    customAboveNum?: number
  ): RoundLogItem => {
    const baseComp = computeRoundLogDimensions({
      girth: girthVal,
      girthInPart: girthInVal,
      length: lengthVal,
      pieces: 1,
      inputUnit: activeInputUnit,
      outputUnit
    });
    const activeCustomNum = baseComp.girthInches > 48 ? customAboveNum : undefined;
    const comp = computeRoundLogDimensions({
      girth: girthVal,
      girthInPart: girthInVal,
      length: lengthVal,
      pieces: 1,
      inputUnit: activeInputUnit,
      outputUnit,
      customAboveGirth: activeCustomNum
    });
    return {
      id: generateId(),
      serialNumber: 1,
      isSubLog: isSub,
      woodType,
      girth: girthVal,
      girthFt: isFtIn ? girthVal : undefined,
      girthInPart: isFtIn ? girthInVal : undefined,
      girthInches: comp.girthInches,
      girthFtInStr: comp.girthFtInStr,
      length: lengthVal,
      pieces: 1,
      volume: comp.volume,
      cft: comp.cft,
      cbm: comp.cbm,
      slabId: comp.slab.id,
      slabLabel: comp.slab.label,
      customAboveGirth: activeCustomNum,
      outputUnit,
      inputUnit: activeInputUnit,
      rate: 0,
      amount: 0
    };
  };

  // Add row(s) via Quick-Add Bar (main log + any sub-log rows entered inside the calcy)
  const handleQuickAdd = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setQuickError(null);

    const finalWood = selectedWoodOption.startsWith('Other')
      ? (customWoodType.trim() || 'Custom Wood')
      : selectedWoodOption;

    const toAppend: RoundLogItem[] = [];

    if (hasMainTyped || subLogDrafts.length === 0) {
      const l = parseFloat(quickLength);
      const gFt = parseFloat(quickGirth);
      const gInPart = isFtIn ? (parseFloat(quickGirthInPart) || 0) : 0;

      if (isNaN(l) || l <= 0) {
        setQuickError(`Length must be greater than 0 ${lengthUnit}`);
        lengthInputRef.current?.focus();
        return;
      }
      if (isNaN(gFt) || (gFt <= 0 && gInPart <= 0)) {
        setQuickError(`Girth must be greater than 0 ${girthUnit}`);
        girthInputRef.current?.focus();
        return;
      }
      toAppend.push(buildRoundLogRow(l, gFt, gInPart, finalWood, false, validQuickCustomAbove));
    }

    for (let i = 0; i < subLogDrafts.length; i++) {
      const d = subLogDrafts[i];
      const hasAnySub =
        d.length.trim() !== '' ||
        d.girth.trim() !== '' ||
        (isFtIn && d.girthInPart.trim() !== '');
      if (!hasAnySub) continue;

      const dl = parseFloat(d.length);
      const dg = parseFloat(d.girth);
      const dgIn = isFtIn ? (parseFloat(d.girthInPart) || 0) : 0;
      const label = getSubDraftLabel(i);

      if (isNaN(dl) || dl <= 0) {
        setQuickError(`Length must be greater than 0 ${lengthUnit} (${label})`);
        subLengthRefs.current[d.id]?.focus();
        return;
      }
      if (isNaN(dg) || (dg <= 0 && dgIn <= 0)) {
        setQuickError(`Girth must be greater than 0 ${girthUnit} (${label})`);
        subGirthRefs.current[d.id]?.focus();
        return;
      }
      toAppend.push(buildRoundLogRow(dl, dg, dgIn, finalWood, true, parseCustomAboveVal(d.customAbove)));
    }

    if (toAppend.length === 0 && subLogDrafts.length > 0) {
      const firstDraft = subLogDrafts[0];
      setQuickError(`Enter Length & Girth for ${getSubDraftLabel(0)}`);
      subLengthRefs.current[firstDraft.id]?.focus();
      return;
    }

    const updated = [...items, ...toAppend];
    const reindexed = reindexRoundLogsPerSpecies(updated);
    onChange(reindexed);

    // Reset quick entry + sub-log draft rows
    setQuickLength('');
    setQuickGirth('');
    setQuickGirthInPart('');
    setQuickCustomAbove('');
    setSubLogDrafts([]);

    setTimeout(() => {
      listBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);

    lengthInputRef.current?.focus();
    setTimeout(() => {
      lengthInputRef.current?.focus();
    }, 60);
  };

  // Show a new editable Sub Log row directly inside the Quick Entry (calcy) card (Log N(a), N(b)...)
  const handleAddSubLog = () => {
    setQuickError(null);
    const newId = generateId();
    setSubLogDrafts((prev) => [...prev, { id: newId, length: '', girth: '', girthInPart: '' }]);
    setIsCalcyFocused(true);
    setTimeout(() => {
      subLengthRefs.current[newId]?.focus();
    }, 40);
  };

  return (
    <div className="measurement-tally-root" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      {/* Top Header & Summary */}
      {(customerName !== undefined || onNewSheet) && (
        <div className="calc-step2-top-summary" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.2rem', flexWrap: 'wrap', gap: '0.4rem' }}>
          <div className="calc-step2-title-block">
            <h3 style={{ fontSize: '1.15rem', margin: 0, color: 'var(--text-main)', fontWeight: 800 }}>
              Round Log Measurement Daily Tally
            </h3>
            <p style={{ margin: '0.15rem 0 0', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              Customer: <strong>{customerName || 'Direct Cash Buyer'}</strong> &bull; Hoppus Rule ({outputUnit})
            </p>
          </div>

          <div className="calc-step2-actions-block" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', width: '100%', justifyContent: 'space-between' }}>
            <span className="badge calc-step2-total-badge" style={{ backgroundColor: 'var(--primary-100)', color: 'var(--primary-800)', border: '1px solid var(--primary-200)', fontSize: '0.74rem', padding: '0.22rem 0.5rem', fontWeight: 800, whiteSpace: 'nowrap' }}>
              <span className="mobile-hide">{customerName ? `${customerName} • ` : ''}</span>
              TOTAL: {formatValue(totals.totalVolume, 4)} {outputUnit} &bull; {totals.totalPieces} Logs
            </span>

            {onNewSheet && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onNewSheet}
                style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.74rem', fontWeight: 700, padding: '0.22rem 0.55rem', whiteSpace: 'nowrap' }}
              >
                <Plus size={13} color="var(--primary-600)" />
                <span className="mobile-hide">New Sheet</span>
                <span className="mobile-show">New</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Unit Settings Pill Bar */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        background: 'var(--bg-subtle, #f4efe6)',
        border: '1px solid var(--border-medium)',
        borderRadius: '8px',
        padding: '0.4rem 0.65rem',
        flexWrap: 'wrap',
        gap: '0.4rem'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
          <span className="badge" style={{ backgroundColor: 'var(--primary-800)', color: '#fff', fontSize: '0.74rem', padding: '0.2rem 0.45rem', fontWeight: 800 }}>
            🪵 Round Log
          </span>
          <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-main)' }}>
            Output: <strong style={{ color: 'var(--primary-700)' }}>{outputUnit}</strong> &bull; Input: <strong style={{ color: 'var(--primary-700)' }}>{unitConfig.label}</strong>
          </span>
        </div>

        {onOutputUnitChange && onInputUnitChange && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setIsUnitModalOpen(true)}
            style={{ fontSize: '0.74rem', fontWeight: 700, padding: '0.22rem 0.55rem', display: 'flex', alignItems: 'center', gap: '0.3rem' }}
          >
            <Sliders size={13} /> Change Units
          </button>
        )}
      </div>

      {/* 1. Quick Dimension Entry Form / Calcy (ONLY MEASUREMENTS, NO PCS FIELD) */}
      <div
        className={`quick-add-bar-wrapper ${isCalcyFocused ? 'calcy-is-elevated' : ''}`}
        style={{ minHeight: isCalcyFocused ? '105px' : 'auto' }}
      >
        <form
          ref={calcyRef}
          onSubmit={handleFormSubmit}
          onFocusCapture={handleCalcyFocus}
          onBlurCapture={handleCalcyBlur}
          className={`quick-add-bar no-print ${isCalcyFocused ? 'is-elevated-keyboard' : ''}`}
        >
          {isCalcyFocused && (
            <div className="calcy-elevation-header">
              <span className="calcy-elevation-title">
                <CornerDownLeft size={13} color="var(--primary-600)" /> Round Log Quick Entry ({unitConfig.shortLabel})
              </span>
              <button
                type="button"
                className="calcy-elevation-dismiss"
                onClick={() => {
                  setIsCalcyFocused(false);
                  (document.activeElement as HTMLElement)?.blur();
                }}
              >
                Done ✕
              </button>
            </div>
          )}

          <div className="quick-add-header-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <CornerDownLeft size={16} color="var(--primary-600)" />
              <span style={{ fontWeight: 800 }}>Round Log Quick Entry</span>
              <span className="badge" style={{ fontSize: '0.72rem', backgroundColor: 'var(--primary-100)', color: 'var(--primary-800)', border: '1px solid var(--primary-200)', padding: '0.12rem 0.45rem', fontWeight: 800 }}>
                Log {nextLogNumberForActiveWood}
              </span>
            </div>
            <span className="badge" style={{ fontSize: '0.72rem', backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)', border: '1px solid var(--border-medium)', padding: '0.15rem 0.45rem' }}>
              Output: {outputUnit}
            </span>
          </div>

          {/* Compact Inline Unit Selector Pill/Tab Bar */}
          <div
            className="round-quick-unit-selector"
            style={{
              display: 'flex',
              gap: '0.3rem',
              marginTop: '0.2rem',
              marginBottom: '0.45rem',
              width: '100%'
            }}
          >
            {ROUND_LOG_INPUT_UNIT_OPTIONS.map((opt) => {
              const isSelected = activeInputUnit === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  tabIndex={-1}
                  onClick={() => {
                    setActiveInputUnit(opt.id);
                    if (onInputUnitChange) onInputUnitChange(opt.id);
                    lengthInputRef.current?.focus();
                  }}
                  style={{
                    flex: 1,
                    padding: '0.28rem 0.2rem',
                    fontSize: '0.78rem',
                    fontWeight: isSelected ? 800 : 600,
                    borderRadius: '6px',
                    border: isSelected ? '1.5px solid var(--primary-700, #4b3621)' : '1px solid var(--border-medium)',
                    backgroundColor: isSelected ? 'var(--primary-700, #4b3621)' : '#ffffff',
                    color: isSelected ? '#ffffff' : 'var(--text-main)',
                    cursor: 'pointer',
                    textAlign: 'center',
                    boxShadow: isSelected ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                    transition: 'all 0.12s ease'
                  }}
                  title={opt.label}
                >
                  {opt.pillLabel}
                </button>
              );
            })}
          </div>

          <div
            className="quick-add-dims"
            style={{
              display: 'grid',
              gridTemplateColumns: isFtIn ? 'repeat(3, 1fr)' : 'repeat(2, 1fr)',
              gap: '0.45rem'
            }}
          >
            {/* Length Input (First) */}
            <div className="quick-dim-col">
              <label className="quick-dim-label">
                <span className="dim-label-desktop">Length ({lengthUnit})</span>
                <span className="dim-label-mobile">L ({lengthUnit})</span>
              </label>
              <input
                ref={lengthInputRef}
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                placeholder=""
                className="calc-input"
                value={quickLength}
                onChange={(e) => setQuickLength(e.target.value)}
                onKeyDown={(e) => handleKeyNav(e, 'length')}
                enterKeyHint="next"
                tabIndex={1}
                autoFocus
              />
            </div>

            {/* Girth Input (Feet or standard unit) */}
            <div className="quick-dim-col">
              <label className="quick-dim-label">
                <span className="dim-label-desktop">{isFtIn ? 'Girth (FT)' : `Girth (${girthUnit})`}</span>
                <span className="dim-label-mobile">{isFtIn ? 'G (FT)' : `G (${girthUnit})`}</span>
              </label>
              <input
                ref={girthInputRef}
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                placeholder=""
                className="calc-input"
                value={quickGirth}
                onChange={(e) => setQuickGirth(e.target.value)}
                onKeyDown={(e) => handleKeyNav(e, 'girth')}
                enterKeyHint={isFtIn ? 'next' : 'go'}
                tabIndex={2}
              />
            </div>

            {/* Optional Girth Remaining Inches (only when Girth in ft x Length in ft) */}
            {isFtIn && (
              <div className="quick-dim-col">
                <label className="quick-dim-label">
                  <span className="dim-label-desktop">Girth (IN)</span>
                  <span className="dim-label-mobile">G (IN)</span>
                </label>
                <input
                  ref={girthInPartInputRef}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  max="11.99"
                  placeholder=""
                  className="calc-input"
                  value={quickGirthInPart}
                  onChange={(e) => setQuickGirthInPart(e.target.value)}
                  onKeyDown={(e) => handleKeyNav(e, 'girthInPart')}
                  enterKeyHint="go"
                  tabIndex={3}
                />
              </div>
            )}
          </div>

          {/* Quick-Add Sub Log Rows (Shown inside the calcy when + Sub is clicked) */}
          {subLogDrafts.length > 0 && (
            <div
              style={{
                marginTop: '0.4rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.32rem',
                maxHeight: '165px',
                overflowY: 'auto',
                paddingRight: '2px'
              }}
            >
              {subLogDrafts.map((draft, dIdx) => {
                const dg = parseFloat(draft.girth) || 0;
                const dgIn = isFtIn ? parseFloat(draft.girthInPart) || 0 : 0;
                const dl = parseFloat(draft.length) || 0;
                const draftCustomNum = parseCustomAboveVal(draft.customAbove);
                const subComp =
                  dg > 0 || dgIn > 0
                    ? computeRoundLogDimensions({
                        girth: dg,
                        girthInPart: dgIn,
                        length: dl,
                        pieces: 1,
                        inputUnit: activeInputUnit,
                        outputUnit,
                        customAboveGirth: draftCustomNum
                      })
                    : null;
                const subVol = subComp && dl > 0 ? subComp.volume : 0;
                const isSubAbove48 = Boolean(subComp && subComp.girthInches > 48);
                return (
                  <div
                    key={draft.id}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.24rem',
                      backgroundColor: '#faf7f2',
                      border: '1px solid #dfd5c7',
                      borderRadius: '8px',
                      padding: '0.26rem 0.38rem'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.32rem' }}>
                      <span
                        style={{
                          fontSize: '0.7rem',
                          fontWeight: 900,
                          color: '#231710',
                          fontFamily: 'var(--font-mono)',
                          minWidth: '54px',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {getSubDraftLabel(dIdx)}
                      </span>
                      <input
                        ref={(el) => {
                          subLengthRefs.current[draft.id] = el;
                        }}
                        type="number"
                        inputMode="decimal"
                        step="any"
                        min="0"
                        placeholder={`L (${lengthUnit})`}
                        className="calc-input"
                        value={draft.length}
                        onChange={(e) =>
                          setSubLogDrafts((prev) =>
                            prev.map((row) => (row.id === draft.id ? { ...row, length: e.target.value } : row))
                          )
                        }
                        onKeyDown={(e) => handleSubKeyNav(e, dIdx, 'length')}
                        enterKeyHint="next"
                        style={{
                          flex: 1,
                          minWidth: 0,
                          height: '32px',
                          padding: '0.2rem 0.3rem',
                          fontSize: '0.84rem',
                          fontWeight: 700,
                          textAlign: 'center'
                        }}
                      />
                      <input
                        ref={(el) => {
                          subGirthRefs.current[draft.id] = el;
                        }}
                        type="number"
                        inputMode="decimal"
                        step="any"
                        min="0"
                        placeholder={isFtIn ? 'G (ft)' : `G (${girthUnit})`}
                        className="calc-input"
                        value={draft.girth}
                        onChange={(e) =>
                          setSubLogDrafts((prev) =>
                            prev.map((row) => (row.id === draft.id ? { ...row, girth: e.target.value } : row))
                          )
                        }
                        onKeyDown={(e) => handleSubKeyNav(e, dIdx, 'girth')}
                        enterKeyHint={isFtIn || dIdx < subLogDrafts.length - 1 ? 'next' : 'go'}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          height: '32px',
                          padding: '0.2rem 0.3rem',
                          fontSize: '0.84rem',
                          fontWeight: 700,
                          textAlign: 'center'
                        }}
                      />
                      {isFtIn && (
                        <input
                          ref={(el) => {
                            subGirthInRefs.current[draft.id] = el;
                          }}
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min="0"
                          max="11.99"
                          placeholder="in"
                          className="calc-input"
                          value={draft.girthInPart}
                          onChange={(e) =>
                            setSubLogDrafts((prev) =>
                              prev.map((row) => (row.id === draft.id ? { ...row, girthInPart: e.target.value } : row))
                            )
                          }
                          onKeyDown={(e) => handleSubKeyNav(e, dIdx, 'girthInPart')}
                          enterKeyHint={dIdx < subLogDrafts.length - 1 ? 'next' : 'go'}
                          style={{
                            width: '46px',
                            minWidth: '46px',
                            height: '32px',
                            padding: '0.2rem 0.25rem',
                            fontSize: '0.84rem',
                            fontWeight: 700,
                            textAlign: 'center'
                          }}
                        />
                      )}
                      {isSubAbove48 ? (
                        <span
                          style={{
                            fontSize: '0.68rem',
                            fontWeight: 800,
                            color: '#1d4ed8',
                            fontFamily: 'var(--font-mono)',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {formatInchClean(subComp!.girthInches)}&quot;
                        </span>
                      ) : subVol > 0 ? (
                        <span
                          style={{
                            fontSize: '0.68rem',
                            fontWeight: 800,
                            color: '#462f20',
                            fontFamily: 'var(--font-mono)',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {formatValue(subVol, 2)}
                        </span>
                      ) : null}
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label="Remove sub log row"
                        onClick={() =>
                          setSubLogDrafts((prev) => prev.filter((row) => row.id !== draft.id))
                        }
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: '#8a7969',
                          cursor: 'pointer',
                          padding: '2px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          flexShrink: 0
                        }}
                      >
                        <X size={14} />
                      </button>
                    </div>
                    {isSubAbove48 && (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.3rem', paddingLeft: '54px' }}>
                        <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#462f20', whiteSpace: 'nowrap' }}>
                          Custom Slab ({formatInchClean(subComp!.girthInches)}&quot;):
                        </span>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.22rem' }}>
                          <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#462f20' }}>Above</span>
                          <input
                            type="number"
                            inputMode="decimal"
                            step="any"
                            min="1"
                            placeholder={subComp!.girthInches >= 60 ? '60' : '48'}
                            value={draft.customAbove || ''}
                            onChange={(e) =>
                              setSubLogDrafts((prev) =>
                                prev.map((row) => (row.id === draft.id ? { ...row, customAbove: e.target.value } : row))
                              )
                            }
                            style={{
                              width: '54px',
                              height: '24px',
                              padding: '0 0.2rem',
                              textAlign: 'center',
                              fontWeight: 800,
                              fontSize: '0.76rem',
                              borderRadius: '5px',
                              border: '1.5px solid #462f20',
                              backgroundColor: '#ffffff',
                              color: '#231710'
                            }}
                          />
                          <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#462f20' }}>&quot;</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Custom Above Number Input when Quick Entry girth > 48" */}
          {isMainAbove48 && (
            <div
              style={{
                marginTop: '0.35rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.4rem',
                padding: '0.32rem 0.5rem',
                borderRadius: '8px',
                backgroundColor: '#eff6ff',
                border: '1.5px solid #93c5fd'
              }}
            >
              <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#1e3a8a', whiteSpace: 'nowrap' }}>
                Girth: {formatInchClean(liveCalc.girthInches)}&quot; &bull; Above Column:
              </span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#1d4ed8' }}>Above</span>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="1"
                  placeholder={liveCalc.girthInches >= 60 ? '60' : '48'}
                  value={quickCustomAbove}
                  onChange={(e) => setQuickCustomAbove(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleQuickAdd();
                    }
                  }}
                  style={{
                    width: '66px',
                    height: '28px',
                    padding: '0 0.25rem',
                    textAlign: 'center',
                    fontWeight: 900,
                    fontSize: '0.86rem',
                    borderRadius: '6px',
                    border: '1.5px solid #2563eb',
                    backgroundColor: '#ffffff',
                    color: '#1e3a8a'
                  }}
                />
                <span style={{ fontSize: '0.76rem', fontWeight: 900, color: '#1e3a8a' }}>&quot;</span>
              </div>
            </div>
          )}

          {/* Quick-Add Controls (Wood Selector & Add Button) */}
          <div className="quick-add-controls" style={{ display: 'flex', gap: '0.35rem', marginTop: '0.35rem' }}>
            <div className="quick-wood-selector-wrapper" style={{ flex: 1.35, minWidth: 0 }}>
              <select
                id="round-wood-species"
                value={selectedWoodOption}
                onChange={(e) => setSelectedWoodOption(e.target.value)}
                className="calc-select"
                tabIndex={-1}
              >
                {WOOD_SPECIES_OPTIONS.map((sp) => (
                  <option key={sp} value={sp}>
                    🪵 {sp}
                  </option>
                ))}
              </select>

              {selectedWoodOption.startsWith('Other') && (
                <input
                  type="text"
                  placeholder="Type custom wood..."
                  value={customWoodType}
                  onChange={(e) => setCustomWoodType(e.target.value)}
                  className="calc-input custom-wood-input"
                  style={{ marginTop: '0.25rem' }}
                />
              )}
            </div>

            <button
              type="button"
              tabIndex={-1}
              onClick={handleAddSubLog}
              title={`Add Sub Log row (${getSubDraftLabel(subLogDrafts.length)}) inside Quick Entry`}
              style={{
                padding: '0.45rem 0.55rem',
                borderRadius: '8px',
                border: '1.5px solid #dfd5c7',
                backgroundColor: '#f4efe6',
                color: '#231710',
                fontWeight: 800,
                fontSize: '0.8rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.2rem',
                whiteSpace: 'nowrap',
                flexShrink: 0
              }}
            >
              <Plus size={14} />
              <span>Sub</span>
            </button>

            <button
              type="button"
              className="btn btn-primary quick-add-submit-btn"
              onClick={() => handleQuickAdd()}
              style={{ flex: 0.95, padding: '0.45rem 0.6rem', whiteSpace: 'nowrap' }}
            >
              <Plus size={16} />
              <span>Add Row</span>
            </button>
          </div>

          {/* Live Preview Chip: displays inches instead of CFT/CBM when girth > 48" */}
          {(liveCalc.volume > 0 || isMainAbove48) && (
            <div className="quick-live-preview-chip" style={{ marginTop: '0.3rem' }}>
              {isMainAbove48 ? (
                <>
                  <span style={{ color: '#1d4ed8', fontWeight: 900 }}>
                    {formatInchClean(liveCalc.girthInches)}&quot;
                  </span>
                  <span className="sep">&bull;</span>
                  <span>1 Log</span>
                  <span className="sep">&bull;</span>
                  <span style={{ color: validQuickCustomAbove ? '#047857' : '#1e3a8a', fontWeight: 800 }}>
                    {liveCalc.slab.label}
                  </span>
                </>
              ) : (
                <>
                  <span>{formatValue(liveCalc.volume, 4)} {outputUnit}</span>
                  <span className="sep">&bull;</span>
                  <span>1 Log</span>
                </>
              )}
            </div>
          )}
        </form>
      </div>

      {quickError && (
        <div style={{ fontSize: '0.82rem', color: 'var(--danger-400)', display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.25rem 0.5rem' }}>
          <AlertCircle size={14} /> {quickError}
        </div>
      )}

      {/* 2. Desktop Spreadsheet Table View (Rendered only on desktop viewports) */}
      {!isMobileViewport && (
      <div className="mobile-hide desktop-table-container">
        <div className="tally-table-container">
          <table className="calc-table">
            <thead>
              <tr>
                <th style={{ width: '50px', textAlign: 'center', padding: '0.35rem 0.15rem' }}>Log No.</th>
                <th style={{ minWidth: '110px' }}>Wood Species</th>
                <th style={{ textAlign: 'center', width: '75px', padding: '0.35rem 0.05rem' }}>
                  Length ({lengthUnit})
                </th>
                <th style={{ textAlign: 'center', width: '80px', padding: '0.35rem 0.05rem' }}>
                  Girth (ft | in)
                </th>
                <th style={{ textAlign: 'center', width: '70px', padding: '0.35rem 0.05rem' }}>
                  Girth (inch)
                </th>
                <th style={{ textAlign: 'center', width: '40px', padding: '0.35rem 0.05rem' }}>
                  PCS
                </th>
                <th style={{ textAlign: 'right', padding: '0.35rem 0.25rem', width: '85px' }}>
                  CFT
                </th>
                <th style={{ textAlign: 'right', padding: '0.35rem 0.25rem', width: '85px' }}>
                  CBM
                </th>
                <th style={{ width: '65px', textAlign: 'center', padding: '0.35rem 0.05rem' }}>
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: '1.5rem 1rem', color: 'var(--text-muted)' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.4rem' }}>
                      <p style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                        No round log measurements entered yet
                      </p>
                      <p style={{ fontSize: '0.78rem', margin: 0, maxWidth: '380px' }}>
                        Enter Length &amp; Girth above &amp; click <strong>+ Add Row</strong>.
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                items.map((item, index) => {
                  const g = typeof item.girth === 'number' ? item.girth : 0;
                  const l = typeof item.length === 'number' ? item.length : 0;
                  const isRowValid = g > 0 && l > 0;

                  return (
                    <tr key={item.id} style={{ opacity: isRowValid ? 1 : 0.85 }}>
                      <td
                        style={{
                          textAlign: 'center',
                          fontFamily: 'var(--font-mono)',
                          fontWeight: 800,
                          color: item.isSubLog ? '#231710' : 'var(--primary-700)',
                          padding: '0.25rem 0.1rem'
                        }}
                      >
                        Log {formatRoundLogNo(item)}
                      </td>

                      <td>
                        <select
                          value={item.woodType || selectedWoodOption || 'Silver Wood'}
                          onChange={(e) => handleUpdateItem(index, 'woodType', e.target.value)}
                          style={{
                            fontSize: '0.8rem',
                            fontWeight: 700,
                            padding: '0.25rem 0.35rem',
                            borderRadius: '4px',
                            border: '1px solid var(--border-medium)',
                            backgroundColor: 'var(--bg-subtle)',
                            color: 'var(--text-main)',
                            width: '100%',
                            minWidth: '95px'
                          }}
                        >
                          {WOOD_SPECIES_OPTIONS.map((sp) => (
                            <option key={sp} value={sp}>
                              {sp}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td style={{ textAlign: 'center', padding: '0.2rem 0.05rem' }}>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          className="calc-input tally-cell-input"
                          value={item.length}
                          onChange={(e) => handleUpdateItem(index, 'length', e.target.value)}
                          style={{ width: '55px', textAlign: 'center', fontWeight: 800 }}
                        />
                      </td>

                      <td style={{ textAlign: 'center', padding: '0.2rem 0.05rem' }}>
                        {(() => {
                          const rowInputUnit = item.inputUnit || activeInputUnit;
                          const rowIsFtIn = rowInputUnit === 'girth_ft_length_ft';
                          if (rowIsFtIn) {
                            return (
                              <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '2px' }}>
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  className="calc-input tally-cell-input"
                                  value={item.girthFt !== undefined ? item.girthFt : item.girth}
                                  onChange={(e) => handleUpdateItem(index, 'girthFt', e.target.value)}
                                  style={{ width: '42px', textAlign: 'center', fontWeight: 800 }}
                                />
                                <span style={{ fontSize: '0.75rem', fontWeight: 800 }}>'</span>
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  max="11.99"
                                  className="calc-input tally-cell-input"
                                  value={item.girthInPart !== undefined ? item.girthInPart : ''}
                                  onChange={(e) => handleUpdateItem(index, 'girthInPart', e.target.value)}
                                  style={{ width: '42px', textAlign: 'center', fontWeight: 800 }}
                                />
                                <span style={{ fontSize: '0.75rem', fontWeight: 800 }}>"</span>
                              </div>
                            );
                          }
                          return (
                            <input
                              type="number"
                              step="any"
                              min="0"
                              className="calc-input tally-cell-input"
                              value={item.girth}
                              onChange={(e) => handleUpdateItem(index, 'girth', e.target.value)}
                              style={{ width: '60px', textAlign: 'center', fontWeight: 800 }}
                            />
                          );
                        })()}
                      </td>

                      <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)', fontWeight: 700, color: 'var(--text-muted)', fontSize: '0.82rem' }}>
                        <div>{item.girthInches !== undefined ? `${formatValue(item.girthInches, 1)}"` : `${g}"`}</div>
                        {(() => {
                          const rowGIn = item.girthInches !== undefined ? item.girthInches : g;
                          if (rowGIn <= 48) return null;
                          return (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '2px', marginTop: '2px' }}>
                              <span style={{ fontSize: '0.64rem', fontWeight: 800, color: '#1d4ed8' }}>Above</span>
                              <input
                                type="number"
                                inputMode="decimal"
                                step="any"
                                min="1"
                                placeholder={rowGIn >= 60 ? '60' : '48'}
                                value={item.customAboveGirth !== undefined ? item.customAboveGirth : ''}
                                onChange={(e) => handleCustomAboveRowChange(index, e.target.value)}
                                title="Custom Above girth threshold for invoice grouping & pricing"
                                style={{
                                  width: '44px',
                                  height: '20px',
                                  textAlign: 'center',
                                  fontWeight: 800,
                                  fontSize: '0.7rem',
                                  borderRadius: '4px',
                                  border: '1px solid #60a5fa',
                                  backgroundColor: '#eff6ff',
                                  color: '#1e3a8a',
                                  padding: '0 2px'
                                }}
                              />
                              <span style={{ fontSize: '0.64rem', fontWeight: 800, color: '#1d4ed8' }}>&quot;</span>
                            </div>
                          );
                        })()}
                      </td>

                      <td style={{ textAlign: 'center', fontWeight: 800, color: 'var(--text-main)', padding: '0.2rem 0.05rem' }}>
                        1
                      </td>

                      <td className="col-numeric" style={{ textAlign: 'right', padding: '0.25rem 0.25rem', whiteSpace: 'nowrap', fontWeight: 700, fontSize: '0.84rem' }}>
                        {(() => {
                          const rowGIn = item.girthInches !== undefined ? item.girthInches : g;
                          if (rowGIn > 48) {
                            return <span style={{ color: '#1d4ed8', fontWeight: 800 }}>{formatInchClean(rowGIn)}&quot;</span>;
                          }
                          return formatValue(item.cft !== undefined ? item.cft : (outputUnit === 'CFT' ? item.volume : item.volume * 35.3147), 4);
                        })()}
                      </td>

                      <td className="col-numeric" style={{ textAlign: 'right', padding: '0.25rem 0.25rem', whiteSpace: 'nowrap', fontWeight: 700, fontSize: '0.84rem' }}>
                        {(() => {
                          const rowGIn = item.girthInches !== undefined ? item.girthInches : g;
                          if (rowGIn > 48) {
                            return <span style={{ color: '#8a7969', fontSize: '0.74rem' }}>{item.slabLabel || `Above ${rowGIn >= 60 ? 60 : 48}"`}</span>;
                          }
                          return formatValue(item.cbm !== undefined ? item.cbm : (outputUnit === 'CBM' ? item.volume : item.volume / 35.3147), 4);
                        })()}
                      </td>

                      <td style={{ textAlign: 'center', padding: '0.2rem 0.05rem', width: '38px' }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Delete log"
                          onClick={() => handleDeleteRow(index)}
                          style={{
                            padding: 0,
                            color: 'var(--danger-500, #dc2626)',
                            minWidth: 0,
                            width: '24px',
                            height: '24px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            {items.length > 0 && (
              <tfoot>
                <tr style={{ backgroundColor: 'var(--bg-subtle, #f4efe6)', fontWeight: 800, borderTop: '2px solid var(--border-medium)' }}>
                  <td colSpan={5} style={{ textAlign: 'right', padding: '0.5rem 0.5rem', color: 'var(--text-main)', fontSize: '0.85rem', textTransform: 'uppercase' }}>
                    Total Round Logs:
                  </td>
                  <td style={{ textAlign: 'center', padding: '0.35rem 0.05rem', fontFamily: 'var(--font-mono)', fontWeight: 800, fontSize: '0.84rem' }}>
                    {totals.totalPieces} Logs
                  </td>
                  <td className="col-numeric" style={{ textAlign: 'right', padding: '0.35rem 0.25rem', whiteSpace: 'nowrap', fontWeight: 800, fontSize: '0.86rem' }}>
                    {formatValue(totals.totalCft || 0, 4)} CFT
                  </td>
                  <td className="col-numeric" style={{ textAlign: 'right', padding: '0.35rem 0.25rem', whiteSpace: 'nowrap', fontWeight: 800, fontSize: '0.86rem' }}>
                    {formatValue(totals.totalCbm || 0, 4)} CBM
                  </td>
                  <td></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
      )}

      {/* 2. Mobile View: Compact list (Rendered only on mobile viewports) */}
      {isMobileViewport && (
      <div
        className="mobile-show measurement-mobile-list"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '0.18rem',
          paddingBottom: isCalcyFocused ? '160px' : '0.5rem'
        }}
      >
        {items.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '1.25rem 1rem', color: 'var(--text-muted)' }}>
            <p style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              No round log entries yet
            </p>
            <p style={{ fontSize: '0.76rem', margin: '0.2rem 0 0' }}>
              Enter Length &amp; Girth below &amp; click <strong>+ Add Row</strong>.
            </p>
          </div>
        ) : (
          <>
            {/* Column label header for phone */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              backgroundColor: 'var(--bg-subtle, #f4efe6)',
              padding: '0.22rem 0.35rem',
              borderRadius: '6px',
              fontSize: '0.64rem',
              fontWeight: 800,
              color: 'var(--text-main)',
              textTransform: 'uppercase'
            }}>
              <div style={{ width: '56px', textAlign: 'left' }}>LOG / TREE</div>
              <div style={{ display: 'flex', gap: '0.2rem', alignItems: 'center', flex: 1, justifyContent: 'center' }}>
                <span>LENGTH × GIRTH</span>
              </div>
              <div style={{ width: '54px', textAlign: 'right', paddingRight: '0.15rem' }}>{outputUnit}</div>
              <div style={{ width: '28px', textAlign: 'center' }}>DEL</div>
            </div>

            {items.map((item, index) => {
              const g = typeof item.girth === 'number' ? item.girth : 0;
              const l = typeof item.length === 'number' ? item.length : 0;
              const isRowValid = g > 0 && l > 0;

              return (
                <div
                  key={item.id}
                  style={{
                    backgroundColor: 'rgba(255, 255, 255, 0.78)',
                    border: '1px solid var(--border-medium)',
                    borderRadius: '6px',
                    boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
                    padding: '0.18rem 0.32rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.15rem',
                    opacity: isRowValid ? 1 : 0.85
                  }}
                >
                  {/* Log No & Tree Name ONLY */}
                  <div style={{ width: '64px', minWidth: '64px', overflow: 'hidden', lineHeight: 1.15 }}>
                    <span style={{ fontSize: '0.65rem', fontWeight: 900, color: item.isSubLog ? '#231710' : 'var(--primary-700)', display: 'block' }}>
                      Log {formatRoundLogNo(item)}
                    </span>
                    <span
                      title={item.woodType || 'Wood'}
                      style={{
                        fontSize: '0.68rem',
                        fontWeight: 800,
                        color: 'var(--text-main)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        display: 'block'
                      }}
                    >
                      {item.woodType || 'Wood'}
                    </span>
                    {(() => {
                      const rowGIn = item.girthInches !== undefined ? item.girthInches : g;
                      if (rowGIn <= 48) return null;
                      return (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '1px', marginTop: '1px' }}>
                          <span style={{ fontSize: '0.54rem', fontWeight: 800, color: '#1d4ed8' }}>Abv</span>
                          <input
                            type="number"
                            inputMode="decimal"
                            step="any"
                            min="1"
                            placeholder={rowGIn >= 60 ? '60' : '48'}
                            value={item.customAboveGirth !== undefined ? item.customAboveGirth : ''}
                            onChange={(e) => handleCustomAboveRowChange(index, e.target.value)}
                            style={{
                              width: '30px',
                              height: '16px',
                              padding: '0 1px',
                              textAlign: 'center',
                              fontWeight: 800,
                              fontSize: '0.58rem',
                              borderRadius: '3px',
                              border: '1px solid #60a5fa',
                              backgroundColor: '#eff6ff',
                              color: '#1e3a8a'
                            }}
                          />
                          <span style={{ fontSize: '0.54rem', fontWeight: 800, color: '#1d4ed8' }}>&quot;</span>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Measurements: Length input × Girth inputs (ft & in or single unit) */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.12rem', flex: 1, justifyContent: 'center' }}>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      className="calc-input tally-cell-input"
                      value={item.length}
                      onChange={(e) => handleUpdateItem(index, 'length', e.target.value)}
                      style={{
                        width: '36px',
                        height: '24px',
                        padding: '0.1rem 0.04rem',
                        textAlign: 'center',
                        fontWeight: 800,
                        fontSize: '0.76rem'
                      }}
                    />
                    {(() => {
                      const rowInputUnit = item.inputUnit || activeInputUnit;
                      const rowConfig = getRoundLogUnitConfig(rowInputUnit);
                      const rowIsFtIn = rowInputUnit === 'girth_ft_length_ft';
                      return (
                        <>
                          <span style={{ fontSize: '0.62rem', color: 'var(--text-muted)' }}>{rowConfig.lengthUnit}</span>
                          <span style={{ fontSize: '0.62rem', color: 'var(--text-muted)', margin: '0 0.08rem' }}>×</span>
                          {rowIsFtIn ? (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '1px' }}>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                className="calc-input tally-cell-input"
                                value={item.girthFt !== undefined ? item.girthFt : item.girth}
                                onChange={(e) => handleUpdateItem(index, 'girthFt', e.target.value)}
                                style={{
                                  width: '32px',
                                  height: '24px',
                                  padding: '0.1rem 0.02rem',
                                  textAlign: 'center',
                                  fontWeight: 800,
                                  fontSize: '0.76rem'
                                }}
                              />
                              <span style={{ fontSize: '0.65rem', fontWeight: 800, color: 'var(--text-muted)' }}>'</span>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                max="11.99"
                                className="calc-input tally-cell-input"
                                value={item.girthInPart !== undefined ? item.girthInPart : ''}
                                onChange={(e) => handleUpdateItem(index, 'girthInPart', e.target.value)}
                                style={{
                                  width: '32px',
                                  height: '24px',
                                  padding: '0.1rem 0.02rem',
                                  textAlign: 'center',
                                  fontWeight: 800,
                                  fontSize: '0.76rem'
                                }}
                              />
                              <span style={{ fontSize: '0.65rem', fontWeight: 800, color: 'var(--text-muted)' }}>"</span>
                            </div>
                          ) : (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '1px' }}>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                className="calc-input tally-cell-input"
                                value={item.girth}
                                onChange={(e) => handleUpdateItem(index, 'girth', e.target.value)}
                                style={{
                                  width: '38px',
                                  height: '24px',
                                  padding: '0.1rem 0.04rem',
                                  textAlign: 'center',
                                  fontWeight: 800,
                                  fontSize: '0.76rem'
                                }}
                              />
                              <span style={{ fontSize: '0.62rem', color: 'var(--text-muted)' }}>{rowConfig.girthUnit}</span>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>

                  {/* Volume (shows girth inches instead of CFT/CBM when girth > 48") */}
                  <div style={{ width: '54px', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', lineHeight: 1.15 }}>
                    {(() => {
                      const rowGIn = item.girthInches !== undefined ? item.girthInches : g;
                      if (rowGIn > 48) {
                        return (
                          <>
                            <span style={{ fontSize: '0.74rem', fontWeight: 900, color: '#1d4ed8', fontFamily: 'var(--font-mono)' }}>
                              {formatInchClean(rowGIn)}&quot;
                            </span>
                            <span style={{ fontSize: '0.54rem', fontWeight: 800, color: '#6b5b4c', whiteSpace: 'nowrap' }}>
                              {item.slabLabel || `Above ${rowGIn >= 60 ? 60 : 48}"`}
                            </span>
                          </>
                        );
                      }
                      return (
                        <>
                          <span style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--primary-700)', fontFamily: 'var(--font-mono)' }}>
                            {formatValue(item.volume, 4)}
                          </span>
                          <span style={{ fontSize: '0.58rem', fontWeight: 700, color: 'var(--text-muted)' }}>
                            {outputUnit === 'CFT' ? `${formatValue(item.cbm || 0, 3)} CBM` : `${formatValue(item.cft || 0, 3)} CFT`}
                          </span>
                        </>
                      );
                    })()}
                  </div>

                  {/* ACT button: ONLY Delete button */}
                  <div style={{ width: '28px', minWidth: '28px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      title="Delete log"
                      onClick={() => handleDeleteRow(index)}
                      style={{
                        padding: 0,
                        color: 'var(--danger-500, #dc2626)',
                        minWidth: 0,
                        width: '24px',
                        height: '24px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}

            {/* Mobile Summary Box */}
            <div
              style={{
                marginTop: '0.3rem',
                backgroundColor: 'var(--primary-50, #f8f6f0)',
                border: '1.5px solid var(--primary-300)',
                borderRadius: '6px',
                padding: '0.35rem 0.55rem',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.25rem'
              }}
            >
              <span style={{ fontSize: '0.74rem', fontWeight: 800, color: 'var(--text-main)' }}>
                Total: {totals.totalPieces} Logs
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 900, color: 'var(--primary-800)', fontFamily: 'var(--font-mono)' }}>
                  {formatValue(totals.totalVolume, 4)} {outputUnit}
                </span>
              </div>
            </div>
          </>
        )}
      </div>
      )}

      <div ref={listBottomRef} />

      {/* Unit Change Modal */}
      {isUnitModalOpen && typeof document !== 'undefined' && createPortal(
        <div
          className="modal-overlay"
          onClick={() => setIsUnitModalOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.65)',
            zIndex: 99999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            backdropFilter: 'blur(3px)'
          }}
        >
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: 'var(--bg-card, #ffffff)',
              borderRadius: '12px',
              padding: '1.25rem',
              maxWidth: '380px',
              width: '100%',
              boxShadow: '0 20px 40px rgba(0,0,0,0.25)',
              border: '1px solid var(--border-medium)'
            }}
          >
            <h4 style={{ margin: '0 0 0.85rem', fontSize: '1rem', fontWeight: 800, color: 'var(--text-main)' }}>
              Configure Round Log Units
            </h4>

            {/* Output Unit Selection */}
            <div style={{ marginBottom: '1rem' }}>
              <label style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: '0.35rem' }}>
                Output Unit (Billing &amp; Tally):
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => onOutputUnitChange && onOutputUnitChange('CFT')}
                  style={{
                    padding: '0.55rem',
                    borderRadius: '8px',
                    border: outputUnit === 'CFT' ? '2px solid var(--primary-700)' : '1px solid var(--border-medium)',
                    backgroundColor: outputUnit === 'CFT' ? 'var(--primary-100)' : 'var(--bg-subtle)',
                    color: outputUnit === 'CFT' ? 'var(--primary-900)' : 'var(--text-main)',
                    fontWeight: 800,
                    fontSize: '0.85rem',
                    cursor: 'pointer'
                  }}
                >
                  CFT (Cubic Feet)
                </button>
                <button
                  type="button"
                  onClick={() => onOutputUnitChange && onOutputUnitChange('CBM')}
                  style={{
                    padding: '0.55rem',
                    borderRadius: '8px',
                    border: outputUnit === 'CBM' ? '2px solid var(--primary-700)' : '1px solid var(--border-medium)',
                    backgroundColor: outputUnit === 'CBM' ? 'var(--primary-100)' : 'var(--bg-subtle)',
                    color: outputUnit === 'CBM' ? 'var(--primary-900)' : 'var(--text-main)',
                    fontWeight: 800,
                    fontSize: '0.85rem',
                    cursor: 'pointer'
                  }}
                >
                  CBM (Cubic Meters)
                </button>
              </div>
            </div>

            {/* Input Unit Selection */}
            <div style={{ marginBottom: '1rem' }}>
              <label style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: '0.35rem' }}>
                Input Dimensions Unit:
              </label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                {ROUND_LOG_INPUT_UNIT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onInputUnitChange && onInputUnitChange(opt.id)}
                    style={{
                      padding: '0.45rem 0.65rem',
                      borderRadius: '8px',
                      border: inputUnit === opt.id ? '2px solid var(--primary-700)' : '1px solid var(--border-medium)',
                      backgroundColor: inputUnit === opt.id ? 'var(--primary-100)' : 'var(--bg-subtle)',
                      color: inputUnit === opt.id ? 'var(--primary-900)' : 'var(--text-main)',
                      fontWeight: 700,
                      fontSize: '0.8rem',
                      textAlign: 'left',
                      cursor: 'pointer'
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1rem' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setIsUnitModalOpen(false)}
                style={{ width: '100%' }}
              >
                Apply &amp; Done
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {/* Delete Round Log Confirmation Modal */}
      <ConfirmModal
        isOpen={deleteRowIndex !== null && Boolean(items[deleteRowIndex])}
        title="Delete Round Log Row?"
        message={(() => {
          const row = deleteRowIndex !== null ? items[deleteRowIndex] : null;
          if (!row) return 'Are you sure you want to remove this round log entry?';
          const species = row.woodType || 'Round Log';
          const logLabel = formatRoundLogNo(row) || String(row.serialNumber);
          return `Are you sure you want to delete Log #${logLabel} (${species}, ${formatValue(row.volume, 2)} ${outputUnit})?`;
        })()}
        confirmLabel="Delete Log"
        isDestructive={true}
        onConfirm={confirmDeleteRow}
        onCancel={() => setDeleteRowIndex(null)}
      />
    </div>
  );
};
