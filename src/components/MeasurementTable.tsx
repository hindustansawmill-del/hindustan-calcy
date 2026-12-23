import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Trash2, Copy, AlertCircle, CornerDownLeft, X, Pencil } from 'lucide-react';
import type { MeasurementItem, ReadyBoardSize, SheetBrand } from '../types';
import { calculateRFT, calculateRow, calculateSheetAmount, calculateSheetSqft, calculateTotals, formatValue, isCftRftOnlyWood, isRftEligibleWood, isTimberRftBilled, isTimberSqftBilled, normalizeTeakGrade, resolveSheetRateUnit } from '../utils/calculator';
import { formatIndianCurrency } from '../utils/indianNumberWords';
import { generateId } from '../services/db';
import { useIsMobile, useKeyboardViewportOffsetVar } from '../utils/mobileViewport';
import { attachPageHideFlush, loadCutQuickDraft, saveCutQuickDraft } from '../utils/sessionDraft';
import { ConfirmModal } from './ConfirmModal';

export const CUT_LOG_WOOD_OPTIONS = [
  'Silver Wood',
  'Plywoods(30kg)',
  'Plywoods(34kg)',
  'ReadyBoards(30kg)',
  'ReadyBoards(34kg)',
  'Teak Wood',
  'Mahogany',
  'Pine',
  'Neem',
  'Jungle',
  'Other (Custom)'
];
export const WOOD_SPECIES_OPTIONS = CUT_LOG_WOOD_OPTIONS;

export const TEAK_GRADES = ['1st', 'M', '2nd'] as const;
export const SHEET_BRANDS = ['Red Tag', 'Mine Gold', 'Magnus', 'K Board'] as const;
export const READY_BOARD_SIZES = ['8 × 6', '8 × 9', '8 × 12', '8 × 18', '8 × 24', '8 × 48'] as const;

interface MeasurementTableProps {
  sheetId?: string;
  items: MeasurementItem[];
  onChange: (items: MeasurementItem[]) => void;
  sqftConvention?: 'standard_1face' | 'surface_area_2face';
  defaultRate?: number;
  hidePricing?: boolean;
}

export const MeasurementTable: React.FC<MeasurementTableProps> = ({
  sheetId,
  items,
  onChange,
  sqftConvention = 'standard_1face',
  defaultRate = 1200,
  hidePricing = false
}) => {
  const [initialQuickDraft] = useState(() => loadCutQuickDraft(sheetId));

  // Quick Add Input State (restored across page refresh)
  const [quickLength, setQuickLength] = useState<string>(() => initialQuickDraft?.quickLength || '');
  const [quickWidth, setQuickWidth] = useState<string>(() => initialQuickDraft?.quickWidth || '');
  const [quickThickness, setQuickThickness] = useState<string>(() => initialQuickDraft?.quickThickness || '');
  const [quickPieces, setQuickPieces] = useState<string>(() => initialQuickDraft?.quickPieces || '');
  const [quickRate, setQuickRate] = useState<string>(() => initialQuickDraft?.quickRate || '');
  const [quickRateUnit, setQuickRateUnit] = useState<'CFT' | 'SQFT' | 'RFT'>(() => initialQuickDraft?.quickRateUnit || 'RFT');
  const [quickSheetRateUnit, setQuickSheetRateUnit] = useState<'SQFT' | 'PCS'>(() => initialQuickDraft?.quickSheetRateUnit || 'PCS');
  const [quickRateCft, setQuickRateCft] = useState<string>(() => initialQuickDraft?.quickRateCft || '');
  const [quickRateSqft, setQuickRateSqft] = useState<string>(() => initialQuickDraft?.quickRateSqft || '');
  const [quickRateRft, setQuickRateRft] = useState<string>(() => initialQuickDraft?.quickRateRft || '');

  // Plywood & Ready Board & Teak Grade States
  const [selectedTeakGrade, setSelectedTeakGrade] = useState<'1st' | 'M' | '2nd' | string>(() => initialQuickDraft?.selectedTeakGrade || '1st');
  const [selectedBrand, setSelectedBrand] = useState<SheetBrand>(() => initialQuickDraft?.selectedBrand || 'Red Tag');
  const [selectedReadyBoardSize, setSelectedReadyBoardSize] = useState<ReadyBoardSize>(() => initialQuickDraft?.selectedReadyBoardSize || '8 × 9');

  // Modal state for editing price / rate of a row
  const [editPriceRowIndex, setEditPriceRowIndex] = useState<number | null>(null);
  const [priceModalUnit, setPriceModalUnit] = useState<'CFT' | 'SQFT' | 'PCS' | 'RFT'>('CFT');
  const [priceModalRate, setPriceModalRate] = useState<string>('');
  const [priceModalAmount, setPriceModalAmount] = useState<string>('');
  const [deleteRowIndex, setDeleteRowIndex] = useState<number | null>(null);

  useEffect(() => {
    if (editPriceRowIndex !== null) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [editPriceRowIndex]);

  const [selectedWoodOption, setSelectedWoodOption] = useState<string>(() => initialQuickDraft?.selectedWoodOption || 'Silver Wood');
  const [customWoodType, setCustomWoodType] = useState<string>(() => initialQuickDraft?.customWoodType || '');
  const [quickError, setQuickError] = useState<string | null>(null);

  const flushQuickDraftRef = useRef<() => void>(() => {});
  flushQuickDraftRef.current = () => {
    saveCutQuickDraft({
      sheetId,
      selectedWoodOption,
      customWoodType,
      selectedTeakGrade,
      selectedBrand,
      selectedReadyBoardSize,
      quickLength,
      quickWidth,
      quickThickness,
      quickPieces,
      quickRate,
      quickRateUnit,
      quickSheetRateUnit,
      quickRateCft,
      quickRateSqft,
      quickRateRft
    });
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      flushQuickDraftRef.current();
    }, 160);
    return () => clearTimeout(timer);
  }, [
    sheetId,
    selectedWoodOption,
    customWoodType,
    selectedTeakGrade,
    selectedBrand,
    selectedReadyBoardSize,
    quickLength,
    quickWidth,
    quickThickness,
    quickPieces,
    quickRate,
    quickRateUnit,
    quickSheetRateUnit,
    quickRateCft,
    quickRateSqft,
    quickRateRft
  ]);

  useEffect(() => {
    return attachPageHideFlush(() => flushQuickDraftRef.current());
  }, []);

  const lengthInputRef = useRef<HTMLInputElement>(null);
  const widthInputRef = useRef<HTMLInputElement>(null);
  const thickInputRef = useRef<HTMLInputElement>(null);
  const piecesInputRef = useRef<HTMLInputElement>(null);
  const rateInputRef = useRef<HTMLInputElement>(null);
  const listBottomRef = useRef<HTMLDivElement>(null);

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

  // Live calculation for quick entry preview
  const isPlywood = selectedWoodOption.toLowerCase().includes('plywood');
  const isReadyBoard = selectedWoodOption.toLowerCase().includes('ready');
  const isSheetCategory = isPlywood || isReadyBoard;

  const lVal = parseFloat(quickLength) || 0;
  const wVal = parseFloat(quickWidth) || 0;
  const tVal = parseFloat(quickThickness) || 0;
  const pVal = parseFloat(quickPieces) || 0;
  const isQuickCftRftOnly = !isSheetCategory && isCftRftOnlyWood(selectedWoodOption);
  const isQuickRftEligible = !isSheetCategory && isRftEligibleWood(selectedWoodOption);
  const activeQuickTimberUnit: 'CFT' | 'SQFT' | 'RFT' = isQuickCftRftOnly
    ? (quickRateUnit === 'CFT' ? 'CFT' : 'RFT')
    : (isQuickRftEligible && quickRateUnit === 'RFT')
      ? 'RFT'
      : (wVal >= 7 && quickRateUnit !== 'CFT' ? 'SQFT' : 'CFT');
  const isQuickRft = !isSheetCategory && activeQuickTimberUnit === 'RFT';
  const isQuickSqft = !isSheetCategory && activeQuickTimberUnit === 'SQFT';

  let liveCft = 0;
  let liveSqft = 0;
  const liveRft = !isSheetCategory ? calculateRFT(lVal, pVal) : 0;
  if (isPlywood) {
    liveCft = 0;
    liveSqft = 32 * pVal;
  } else if (isReadyBoard) {
    liveCft = 0;
    const rbW = parseInt(selectedReadyBoardSize.split('×')[1]?.trim() || '9', 10);
    liveSqft = calculateSheetSqft(false, pVal, rbW, selectedReadyBoardSize);
  } else {
    liveCft = lVal > 0 && wVal > 0 && tVal > 0 && pVal > 0 ? (lVal * wVal * tVal * pVal) / 144 : 0;
    liveSqft = isQuickCftRftOnly ? 0 : liveCft * 12;
  }

  const rawEnteredRate = isSheetCategory
    ? parseFloat(quickRate)
    : isQuickRft
      ? (parseFloat(quickRateRft) || parseFloat(quickRate))
      : (isQuickSqft ? (parseFloat(quickRateSqft) || parseFloat(quickRate)) : (parseFloat(quickRateCft) || parseFloat(quickRate)));
  const currentRateVal = !isNaN(rawEnteredRate) && rawEnteredRate > 0 ? rawEnteredRate : 0;
  const liveAmount = !hidePricing && currentRateVal > 0
    ? (isSheetCategory
        ? (quickSheetRateUnit === 'PCS' ? pVal * currentRateVal : liveSqft * currentRateVal)
        : isQuickRft
          ? liveRft * currentRateVal
          : (isQuickSqft ? liveSqft * currentRateVal : liveCft * currentRateVal))
    : 0;

  // Real-time table totals (memoized so typing in quick entry does not recompute all rows)
  const totals = useMemo(
    () => calculateTotals(items, sqftConvention, hidePricing ? 0 : defaultRate, hidePricing),
    [items, sqftConvention, defaultRate, hidePricing]
  );

  // Open price editing modal for any row
  const handleOpenPriceModal = (index: number) => {
    if (hidePricing) return;
    const item = items[index];
    if (!item) return;

    const isSheet = (item.itemCategory === 'plywood' || item.itemCategory === 'ready_board' || item.woodType?.toLowerCase().includes('plywood') || item.woodType?.toLowerCase().includes('ready')) && item.itemCategory !== 'timber';
    if (isSheet) {
      const p = typeof item.pieces === 'number' ? item.pieces : (parseFloat(String(item.pieces)) || 0);
      const isPly = Boolean(item.itemCategory === 'plywood' || (item.woodType && item.woodType.toLowerCase().includes('plywood')));
      const currentUnit = resolveSheetRateUnit(item.rateUnit);
      const currentRate = typeof item.rate === 'number' && item.rate > 0 ? item.rate : 0;
      const calcSheet = calculateSheetAmount(isPly, p, currentRate, currentUnit, item.widthInches, item.boardSize);
      const currentAmount = calcSheet.amount > 0 ? calcSheet.amount : (typeof item.amount === 'number' ? item.amount : 0);
      setPriceModalUnit(currentUnit);
      setPriceModalRate(currentRate.toString());
      setPriceModalAmount(currentAmount.toFixed(2));
      setEditPriceRowIndex(index);
      return;
    }

    const isRft = isTimberRftBilled(item);
    const isSqft = isTimberSqftBilled(item);
    const currentUnit: 'CFT' | 'SQFT' | 'RFT' = isRft ? 'RFT' : (isSqft ? 'SQFT' : 'CFT');
    const defaultRowRate = isRft ? 0 : (isSqft ? 120 : defaultRate);
    const currentRate = typeof item.rate === 'number' && item.rate > 0 ? item.rate : defaultRowRate;
    const rowRft = calculateRFT(item.lengthFeet, item.pieces);
    const multiplier = currentUnit === 'RFT' ? rowRft : (currentUnit === 'SQFT' ? item.sqft : item.cft);
    const currentAmount = typeof item.amount === 'number' && item.amount > 0 ? item.amount : Math.round(multiplier * currentRate * 100) / 100;

    setPriceModalUnit(currentUnit);
    setPriceModalRate(currentRate.toString());
    setPriceModalAmount(currentAmount.toFixed(2));
    setEditPriceRowIndex(index);
  };

  const handlePriceModalRateChange = (newRateStr: string) => {
    setPriceModalRate(newRateStr);
    if (editPriceRowIndex === null) return;
    const item = items[editPriceRowIndex];
    if (!item) return;
    const r = parseFloat(newRateStr);
    if (!isNaN(r)) {
      const isSheet = (item.itemCategory === 'plywood' || item.itemCategory === 'ready_board' || item.woodType?.toLowerCase().includes('plywood') || item.woodType?.toLowerCase().includes('ready')) && item.itemCategory !== 'timber';
      if (isSheet) {
        const p = typeof item.pieces === 'number' ? item.pieces : (parseFloat(String(item.pieces)) || 0);
        const isPly = Boolean(item.itemCategory === 'plywood' || (item.woodType && item.woodType.toLowerCase().includes('plywood')));
        const calcSheet = calculateSheetAmount(isPly, p, r, priceModalUnit, item.widthInches, item.boardSize);
        setPriceModalAmount(calcSheet.amount.toFixed(2));
        return;
      }
      if (priceModalUnit === 'PCS') {
        const p = typeof item.pieces === 'number' ? item.pieces : (parseFloat(String(item.pieces)) || 0);
        setPriceModalAmount((Math.round(p * r * 100) / 100).toFixed(2));
        return;
      }
      if (priceModalUnit === 'RFT') {
        const rftVal = calculateRFT(item.lengthFeet, item.pieces);
        setPriceModalAmount((Math.round(rftVal * r * 100) / 100).toFixed(2));
        return;
      }
      const mult = priceModalUnit === 'SQFT' ? item.sqft : item.cft;
      setPriceModalAmount((Math.round(mult * r * 100) / 100).toFixed(2));
    }
  };

  const handlePriceModalAmountChange = (newAmtStr: string) => {
    setPriceModalAmount(newAmtStr);
    if (editPriceRowIndex === null) return;
    const item = items[editPriceRowIndex];
    if (!item) return;
    const amt = parseFloat(newAmtStr);
    if (!isNaN(amt)) {
      const isSheet = (item.itemCategory === 'plywood' || item.itemCategory === 'ready_board' || item.woodType?.toLowerCase().includes('plywood') || item.woodType?.toLowerCase().includes('ready')) && item.itemCategory !== 'timber';
      if (isSheet) {
        const p = typeof item.pieces === 'number' ? item.pieces : (parseFloat(String(item.pieces)) || 0);
        const isPly = Boolean(item.itemCategory === 'plywood' || (item.woodType && item.woodType.toLowerCase().includes('plywood')));
        const sqft = calculateSheetSqft(isPly, p, item.widthInches, item.boardSize);
        const mult = priceModalUnit === 'PCS' ? p : sqft;
        if (mult > 0) {
          setPriceModalRate((Math.round((amt / mult) * 100) / 100).toString());
        }
        return;
      }
      if (priceModalUnit === 'PCS') {
        const p = typeof item.pieces === 'number' ? item.pieces : (parseFloat(String(item.pieces)) || 0);
        if (p > 0) {
          setPriceModalRate((Math.round((amt / p) * 100) / 100).toString());
        }
        return;
      }
      if (priceModalUnit === 'RFT') {
        const rftVal = calculateRFT(item.lengthFeet, item.pieces);
        if (rftVal > 0) {
          setPriceModalRate((Math.round((amt / rftVal) * 100) / 100).toString());
        }
        return;
      }
      const mult = priceModalUnit === 'SQFT' ? item.sqft : item.cft;
      if (mult > 0) {
        setPriceModalRate((Math.round((amt / mult) * 100) / 100).toString());
      }
    }
  };

  const handlePriceModalUnitChange = (newUnit: 'CFT' | 'SQFT' | 'PCS' | 'RFT') => {
    if (editPriceRowIndex === null) {
      setPriceModalUnit(newUnit);
      return;
    }
    const item = items[editPriceRowIndex];
    if (!item) {
      setPriceModalUnit(newUnit);
      return;
    }
    const isSheet = (item.itemCategory === 'plywood' || item.itemCategory === 'ready_board' || item.woodType?.toLowerCase().includes('plywood') || item.woodType?.toLowerCase().includes('ready')) && item.itemCategory !== 'timber';
    if (isSheet) {
      setPriceModalUnit(newUnit);
      const p = typeof item.pieces === 'number' ? item.pieces : (parseFloat(String(item.pieces)) || 0);
      const isPly = Boolean(item.itemCategory === 'plywood' || (item.woodType && item.woodType.toLowerCase().includes('plywood')));
      const r = parseFloat(priceModalRate) || 0;
      const calcSheet = calculateSheetAmount(isPly, p, r, newUnit, item.widthInches, item.boardSize);
      setPriceModalAmount(calcSheet.amount.toFixed(2));
      return;
    }
    const resolvedUnit: 'CFT' | 'SQFT' | 'RFT' = (isCftRftOnlyWood(item.woodType) && newUnit === 'SQFT')
      ? 'RFT'
      : (newUnit === 'PCS' ? 'CFT' : newUnit);
    setPriceModalUnit(resolvedUnit);
    const rowRft = calculateRFT(item.lengthFeet, item.pieces);
    const mult = resolvedUnit === 'RFT' ? rowRft : (resolvedUnit === 'SQFT' ? item.sqft : item.cft);
    let suggestedRate = parseFloat(priceModalRate);
    if (resolvedUnit === 'SQFT' && (!suggestedRate || suggestedRate === defaultRate)) {
      suggestedRate = 120;
    } else if (resolvedUnit === 'CFT' && (!suggestedRate || suggestedRate === 120)) {
      suggestedRate = defaultRate;
    } else if (resolvedUnit === 'RFT' && (!suggestedRate || suggestedRate === defaultRate)) {
      suggestedRate = 0;
    }
    setPriceModalRate(suggestedRate > 0 ? suggestedRate.toString() : '');
    setPriceModalAmount((Math.round(mult * suggestedRate * 100) / 100).toFixed(2));
  };

  const handleSavePriceModal = () => {
    if (editPriceRowIndex === null) return;
    const updated = [...items];
    const target = { ...updated[editPriceRowIndex] };
    const r = parseFloat(priceModalRate) || 0;
    const amt = parseFloat(priceModalAmount) || 0;

    const isSheet = (target.itemCategory === 'plywood' || target.itemCategory === 'ready_board' || target.woodType?.toLowerCase().includes('plywood') || target.woodType?.toLowerCase().includes('ready')) && target.itemCategory !== 'timber';
    if (isSheet) {
      const p = typeof target.pieces === 'number' ? target.pieces : (parseFloat(String(target.pieces)) || 0);
      const isPly = Boolean(target.itemCategory === 'plywood' || (target.woodType && target.woodType.toLowerCase().includes('plywood')));
      const sheetUnit = resolveSheetRateUnit(priceModalUnit);
      const calcSheet = calculateSheetAmount(isPly, p, r, sheetUnit, target.widthInches, target.boardSize);
      target.sqft = calcSheet.sqft;
      target.cft = 0;
      target.rateUnit = sheetUnit;
      target.rate = r;
      target.amount = amt > 0 ? amt : calcSheet.amount;
      updated[editPriceRowIndex] = target;
      onChange(updated);
      setEditPriceRowIndex(null);
      return;
    }

    const isCftRft = isCftRftOnlyWood(target.woodType);
    const savedUnit: 'CFT' | 'SQFT' | 'RFT' = (isCftRft && priceModalUnit === 'SQFT')
      ? 'CFT'
      : (priceModalUnit === 'PCS' ? 'CFT' : priceModalUnit);
    target.rateUnit = savedUnit;
    target.rate = r;
    const rowRft = calculateRFT(target.lengthFeet, target.pieces);
    target.rft = rowRft;
    if (isCftRft) target.sqft = 0;
    const mult = savedUnit === 'RFT' ? rowRft : (savedUnit === 'SQFT' ? target.sqft : target.cft);
    target.amount = amt > 0 ? amt : Math.round(mult * r * 100) / 100;
    updated[editPriceRowIndex] = target;
    onChange(updated);
    setEditPriceRowIndex(null);
  };

  // Handle in-place row editing
  const handleUpdateItem = (
    index: number,
    field: keyof MeasurementItem,
    rawValue: string
  ) => {
    const updated = [...items];
    const target = { ...updated[index] };

    if (target.itemCategory === 'plywood' || target.itemCategory === 'ready_board') {
      if (field === 'woodType' || field === 'remarks' || field === 'brand' || field === 'boardSize' || field === 'rateUnit') {
        (target as any)[field] = field === 'rateUnit' ? resolveSheetRateUnit(rawValue) : rawValue;
        if (field === 'woodType') {
          const valUpper = (rawValue || '').toUpperCase();
          if (valUpper.includes('PLYWOOD')) {
            target.itemCategory = 'plywood';
            target.woodType = rawValue.includes('34') ? 'Plywoods(34kg)' : 'Plywoods(30kg)';
            target.brand = target.brand || selectedBrand || 'Red Tag';
            target.lengthFeet = 8;
            target.widthInches = 4;
            target.thicknessInches = 0;
            target.cft = 0;
            const p = typeof target.pieces === 'number' && target.pieces > 0 ? target.pieces : 0;
            const sheetUnit = resolveSheetRateUnit(target.rateUnit);
            const r = typeof target.rate === 'number' && target.rate > 0 ? target.rate : 0;
            const sheetCalc = calculateSheetAmount(true, p, r, sheetUnit, 4, target.boardSize);
            target.sqft = sheetCalc.sqft;
            target.rateUnit = sheetUnit;
            target.amount = sheetCalc.amount;
          } else if (valUpper.includes('READY')) {
            target.itemCategory = 'ready_board';
            target.woodType = rawValue.includes('34') ? 'ReadyBoards(34kg)' : 'ReadyBoards(30kg)';
            target.brand = target.brand || selectedBrand || 'Mine Gold';
            target.boardSize = target.boardSize || selectedReadyBoardSize || '8 × 12';
            target.lengthFeet = 8;
            target.widthInches = target.widthInches || 12;
            target.thicknessInches = 0;
            target.cft = 0;
            const p = typeof target.pieces === 'number' && target.pieces > 0 ? target.pieces : 0;
            const sheetUnit = resolveSheetRateUnit(target.rateUnit);
            const r = typeof target.rate === 'number' && target.rate > 0 ? target.rate : 0;
            const sheetCalc = calculateSheetAmount(false, p, r, sheetUnit, target.widthInches, target.boardSize);
            target.sqft = sheetCalc.sqft;
            target.rateUnit = sheetUnit;
            target.amount = sheetCalc.amount;
          } else {
            target.itemCategory = 'timber';
            target.rateUnit = isCftRftOnlyWood(rawValue) ? 'RFT' : 'CFT';
            if (isCftRftOnlyWood(rawValue)) target.sqft = 0;
          }
        }
        if (field === 'brand') {
          target.brand = rawValue as any;
        }
        if (field === 'boardSize') {
          target.boardSize = rawValue as any;
          const match = (rawValue || '').match(/8\s*[xX×*]\s*(\d+)/);
          if (match) target.widthInches = parseInt(match[1], 10);
        }
        if ((field === 'boardSize' || field === 'rateUnit') && (target.itemCategory === 'plywood' || target.itemCategory === 'ready_board')) {
          const p = typeof target.pieces === 'number' && target.pieces > 0 ? target.pieces : 0;
          const isPly = target.itemCategory === 'plywood';
          const sheetUnit = resolveSheetRateUnit(target.rateUnit);
          const r = typeof target.rate === 'number' && target.rate > 0 ? target.rate : 0;
          const sheetCalc = calculateSheetAmount(isPly, p, r, sheetUnit, target.widthInches, target.boardSize);
          target.cft = 0;
          target.sqft = sheetCalc.sqft;
          target.rateUnit = sheetUnit;
          target.amount = sheetCalc.amount;
        }
      } else {
        const parsed = rawValue === '' ? '' : parseFloat(rawValue);
        (target as any)[field] = isNaN(parsed as number) ? '' : parsed;
        const p = typeof target.pieces === 'number' && target.pieces > 0 ? target.pieces : 0;
        const isPly = Boolean(target.itemCategory === 'plywood' || (target.woodType || '').toUpperCase().includes('PLYWOOD'));
        const sheetUnit = resolveSheetRateUnit(target.rateUnit);
        const r = typeof target.rate === 'number' && target.rate > 0 ? target.rate : 0;
        const sheetCalc = calculateSheetAmount(isPly, p, r, sheetUnit, target.widthInches, target.boardSize);
        target.cft = 0;
        target.sqft = sheetCalc.sqft;
        target.rateUnit = sheetUnit;
        target.amount = sheetCalc.amount;
      }
      updated[index] = target;
      onChange(updated);
      return;
    }

    if (field === 'woodType' || field === 'remarks' || field === 'teakGrade') {
      (target as any)[field] = rawValue;
      if (field === 'woodType') {
        const valUpper = (rawValue || '').toUpperCase();
        if (valUpper.includes('TEAK')) {
          target.teakGrade = normalizeTeakGrade(target.teakGrade || selectedTeakGrade || '1st');
        } else if (valUpper.includes('PLYWOOD')) {
          target.itemCategory = 'plywood';
          target.woodType = rawValue.includes('34') ? 'Plywoods(34kg)' : 'Plywoods(30kg)';
          target.brand = target.brand || selectedBrand || 'Red Tag';
          target.lengthFeet = 8;
          target.widthInches = 4;
          target.thicknessInches = 0;
          target.cft = 0;
          const p = typeof target.pieces === 'number' && target.pieces > 0 ? target.pieces : 0;
          const sheetUnit = 'PCS';
          const r = typeof target.rate === 'number' && target.rate > 0 ? target.rate : 0;
          const sheetCalc = calculateSheetAmount(true, p, r, sheetUnit, 4, target.boardSize);
          target.sqft = sheetCalc.sqft;
          target.rateUnit = sheetUnit;
          target.amount = sheetCalc.amount;
        } else if (valUpper.includes('READY')) {
          target.itemCategory = 'ready_board';
          target.woodType = rawValue.includes('34') ? 'ReadyBoards(34kg)' : 'ReadyBoards(30kg)';
          target.brand = target.brand || selectedBrand || 'Mine Gold';
          target.boardSize = target.boardSize || selectedReadyBoardSize || '8 × 12';
          target.lengthFeet = 8;
          target.widthInches = target.widthInches || 12;
          target.thicknessInches = 0;
          target.cft = 0;
          const p = typeof target.pieces === 'number' && target.pieces > 0 ? target.pieces : 0;
          const sheetUnit = 'PCS';
          const r = typeof target.rate === 'number' && target.rate > 0 ? target.rate : 0;
          const sheetCalc = calculateSheetAmount(false, p, r, sheetUnit, target.widthInches, target.boardSize);
          target.sqft = sheetCalc.sqft;
          target.rateUnit = sheetUnit;
          target.amount = sheetCalc.amount;
        }
      } else if (field === 'teakGrade') {
        target.teakGrade = normalizeTeakGrade(rawValue);
      }
      // Re-validate RFT/CFT unit and recompute amount if wood species changed
      if (field === 'woodType' && target.itemCategory === 'timber') {
        const wNum = typeof target.widthInches === 'number' ? target.widthInches : 0;
        const isCftRft = isCftRftOnlyWood(target.woodType);
        if (isCftRft) {
          target.rateUnit = 'RFT';
          target.sqft = 0;
          if (target.rate === defaultRate || target.rate === 120) {
            target.rate = 0;
          }
        } else {
          if (!isRftEligibleWood(target.woodType) && target.rateUnit === 'RFT') {
            target.rateUnit = wNum >= 7 ? 'SQFT' : 'CFT';
          }
          const calc = calculateRow(target.lengthFeet, target.widthInches, target.thicknessInches, target.pieces, sqftConvention);
          target.sqft = calc.sqft;
        }
        const isRft = isTimberRftBilled(target);
        const isSqft = isTimberSqftBilled(target);
        const rftVal = calculateRFT(target.lengthFeet, target.pieces);
        target.rft = rftVal;
        if (hidePricing) {
          target.rate = 0;
          target.amount = 0;
        } else {
          const rowRate = typeof target.rate === 'number' && target.rate > 0 ? target.rate : (isRft ? 0 : (isSqft ? 120 : defaultRate));
          const mult = isRft ? rftVal : (isSqft ? target.sqft : target.cft);
          target.amount = Math.round(mult * rowRate * 100) / 100;
        }
      }
    } else if (field === 'rateUnit') {
      const isCftRft = isCftRftOnlyWood(target.woodType);
      const nextUnit = (rawValue === 'RFT' && isRftEligibleWood(target.woodType))
        ? 'RFT'
        : (!isCftRft && rawValue === 'SQFT' ? 'SQFT' : 'CFT');
      target.rateUnit = nextUnit;
      const rftVal = calculateRFT(target.lengthFeet, target.pieces);
      target.rft = rftVal;
      if (isCftRft) target.sqft = 0;
      const rowRate = typeof target.rate === 'number' && target.rate > 0 ? target.rate : (nextUnit === 'RFT' ? 0 : (nextUnit === 'SQFT' ? 120 : defaultRate));
      const mult = nextUnit === 'RFT' ? rftVal : (nextUnit === 'SQFT' ? target.sqft : target.cft);
      target.amount = Math.round(mult * rowRate * 100) / 100;
    } else {
      const parsed = rawValue === '' ? '' : parseFloat(rawValue);
      (target as any)[field] = isNaN(parsed as number) ? '' : parsed;

      // Recalculate row
      const calc = calculateRow(
        target.lengthFeet,
        target.widthInches,
        target.thicknessInches,
        target.pieces,
        sqftConvention
      );
      const isCftRft = isCftRftOnlyWood(target.woodType);
      target.cft = calc.cft;
      target.sqft = isCftRft ? 0 : calc.sqft;
      const rftVal = calculateRFT(target.lengthFeet, target.pieces);
      target.rft = rftVal;

      const wNum = typeof target.widthInches === 'number' ? target.widthInches : 0;
      const keepRft = isTimberRftBilled(target);
      if (!hidePricing && field === 'widthInches' && !keepRft && !isCftRft) {
        if (wNum >= 7) {
          target.rateUnit = 'SQFT';
          if (!target.rate || target.rate === defaultRate) {
            target.rate = 120;
          }
        } else if (wNum > 0 && wNum < 7) {
          target.rateUnit = 'CFT';
          if (target.rate === 120) {
            target.rate = defaultRate;
          }
        }
      }

      if (hidePricing) {
        target.rate = 0;
        target.amount = 0;
      } else {
        const isRft = isTimberRftBilled(target);
        const isSqft = isTimberSqftBilled(target);
        const defaultRowRate = isRft ? 0 : (isSqft ? 120 : defaultRate);
        const rowRate = typeof target.rate === 'number' && target.rate > 0 ? target.rate : defaultRowRate;
        const multiplier = isRft ? rftVal : (isSqft ? calc.sqft : calc.cft);
        target.amount = Math.round(multiplier * rowRate * 100) / 100;
      }
    }

    updated[index] = target;
    onChange(updated);
  };

  // Duplicate an existing row
  const handleDuplicateRow = (index: number) => {
    const source = items[index];
    const duplicate: MeasurementItem = {
      ...source,
      id: generateId(),
      serialNumber: items.length + 1
    };

    const updated = [...items.slice(0, index + 1), duplicate, ...items.slice(index + 1)];
    const reindexed = updated.map((it, idx) => ({ ...it, serialNumber: idx + 1 }));
    onChange(reindexed);
  };

  // Delete a row (asks for confirmation first)
  const handleDeleteRow = (index: number) => {
    setDeleteRowIndex(index);
  };

  const confirmDeleteRow = () => {
    if (deleteRowIndex === null) return;
    const updated = items.filter((_, idx) => idx !== deleteRowIndex);
    const reindexed = updated.map((it, idx) => ({ ...it, serialNumber: idx + 1 }));
    setDeleteRowIndex(null);
    onChange(reindexed);
  };


  // Sequential field navigation locking to prevent double-hop / box skipping
  const isNavigatingRef = useRef<boolean>(false);
  const rateFocusedAtRef = useRef<number>(0);

  const advanceFrom = (source: 'length' | 'width' | 'thick' | 'pieces' | 'rate') => {
    if (isSheetCategory) {
      if (source === 'pieces') {
        if (hidePricing) {
          handleQuickAdd();
          return;
        }
        rateFocusedAtRef.current = Date.now();
        rateInputRef.current?.focus();
        return;
      }
      if (source === 'rate') {
        if (Date.now() - rateFocusedAtRef.current < 450) return;
        handleQuickAdd();
        return;
      }
    }

    if (source === 'rate') {
      if (Date.now() - rateFocusedAtRef.current < 450) {
        return; // Ignore ghost Enter keystrokes transitioning from pieces
      }
      handleQuickAdd();
      return;
    }

    if (isNavigatingRef.current) return;
    isNavigatingRef.current = true;
    setTimeout(() => {
      isNavigatingRef.current = false;
    }, 280);

    if (source === 'length') {
      widthInputRef.current?.focus();
    } else if (source === 'width') {
      thickInputRef.current?.focus();
    } else if (source === 'thick') {
      piecesInputRef.current?.focus();
    } else if (source === 'pieces') {
      if (hidePricing) {
        handleQuickAdd();
        return;
      }
      rateFocusedAtRef.current = Date.now();
      rateInputRef.current?.focus();
    }
  };

  const handleKeyNav = (
    e: React.KeyboardEvent,
    source: 'length' | 'width' | 'thick' | 'pieces' | 'rate'
  ) => {
    if (e.key === 'Enter' || e.keyCode === 13 || e.which === 13) {
      e.preventDefault();
      e.stopPropagation();
      advanceFrom(source);
    }
  };

  // Form submit handler that intercepts mobile keyboard actions and adds row on Rate
  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isNavigatingRef.current) return;
    if (Date.now() - rateFocusedAtRef.current < 450) return;

    const active = document.activeElement;

    if (isSheetCategory) {
      if (active === piecesInputRef.current) {
        advanceFrom('pieces');
        return;
      }
      if (active === rateInputRef.current) {
        handleQuickAdd();
        return;
      }
    }

    if (active === lengthInputRef.current) {
      advanceFrom('length');
      return;
    }
    if (active === widthInputRef.current) {
      advanceFrom('width');
      return;
    }
    if (active === thickInputRef.current) {
      advanceFrom('thick');
      return;
    }
    if (active === piecesInputRef.current) {
      advanceFrom('pieces');
      return;
    }

    // Only submit if user is in rate input or explicitly activated submit
    if (active === rateInputRef.current) {
      handleQuickAdd();
    }
  };

  // Add row via Quick-Add Bar
  const handleQuickAdd = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setQuickError(null);

    const directRateInput = rateInputRef.current?.value?.trim();
    const domRateVal = directRateInput !== undefined && directRateInput !== '' ? parseFloat(directRateInput) : NaN;
    const pRaw = parseFloat(quickPieces);
    const p = !isNaN(pRaw) && pRaw > 0 ? pRaw : 1;

    // Handle Plywood
    if (isPlywood) {
      const parsedRate = hidePricing ? 0 : (!isNaN(domRateVal) && domRateVal > 0 ? domRateVal : parseFloat(quickRate));
      if (!hidePricing && (!parsedRate || isNaN(parsedRate) || parsedRate <= 0)) {
        setQuickError(`Please enter rate / price per ${quickSheetRateUnit === 'PCS' ? 'piece' : 'SQFT'} for ${selectedWoodOption}`);
        rateInputRef.current?.focus();
        return;
      }
      const sheetCalc = calculateSheetAmount(true, p, hidePricing ? 0 : parsedRate, quickSheetRateUnit);

      const newItem: MeasurementItem = {
        id: generateId(),
        serialNumber: items.length + 1,
        itemCategory: 'plywood',
        brand: selectedBrand,
        woodType: selectedWoodOption as any,
        lengthFeet: 8,
        widthInches: 4,
        thicknessInches: 0,
        pieces: p,
        cft: 0,
        sqft: sheetCalc.sqft,
        rate: hidePricing ? 0 : parsedRate,
        rateUnit: sheetCalc.rateUnit,
        amount: hidePricing ? 0 : sheetCalc.amount
      };

      const updated = [...items, newItem];
      const reindexed = updated.map((it, idx) => ({ ...it, serialNumber: idx + 1 }));
      onChange(reindexed);

      setQuickPieces('');
      setQuickRate('');
      if (rateInputRef.current) rateInputRef.current.value = '';

      setTimeout(() => {
        listBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);

      setTimeout(() => {
        piecesInputRef.current?.focus();
      }, 60);
      return;
    }

    // Handle Ready Board
    if (isReadyBoard) {
      const parsedRate = hidePricing ? 0 : (!isNaN(domRateVal) && domRateVal > 0 ? domRateVal : parseFloat(quickRate));
      if (!hidePricing && (!parsedRate || isNaN(parsedRate) || parsedRate <= 0)) {
        setQuickError(`Please enter rate / price per ${quickSheetRateUnit === 'PCS' ? 'piece' : 'SQFT'} for ${selectedWoodOption}`);
        rateInputRef.current?.focus();
        return;
      }
      const rbW = parseInt(selectedReadyBoardSize.split('×')[1]?.trim() || '12', 10);
      const sheetCalc = calculateSheetAmount(false, p, hidePricing ? 0 : parsedRate, quickSheetRateUnit, rbW, selectedReadyBoardSize);

      const newItem: MeasurementItem = {
        id: generateId(),
        serialNumber: items.length + 1,
        itemCategory: 'ready_board',
        brand: selectedBrand,
        boardSize: selectedReadyBoardSize,
        woodType: selectedWoodOption as any,
        lengthFeet: 8,
        widthInches: rbW,
        thicknessInches: 0,
        pieces: p,
        cft: 0,
        sqft: sheetCalc.sqft,
        rate: hidePricing ? 0 : parsedRate,
        rateUnit: sheetCalc.rateUnit,
        amount: hidePricing ? 0 : sheetCalc.amount
      };

      const updated = [...items, newItem];
      const reindexed = updated.map((it, idx) => ({ ...it, serialNumber: idx + 1 }));
      onChange(reindexed);

      setQuickPieces('');
      setQuickRate('');
      if (rateInputRef.current) rateInputRef.current.value = '';

      setTimeout(() => {
        listBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);

      setTimeout(() => {
        piecesInputRef.current?.focus();
      }, 60);
      return;
    }

    // Standard Timber logic
    const l = parseFloat(quickLength);
    const w = parseFloat(quickWidth);
    const t = parseFloat(quickThickness);

    if (isNaN(l) || l <= 0) {
      setQuickError('Length must be greater than 0 feet');
      return;
    }
    if (isNaN(w) || w <= 0) {
      setQuickError('Width must be greater than 0 inches');
      return;
    }
    if (isNaN(t) || t <= 0) {
      setQuickError('Thickness must be greater than 0 inches');
      return;
    }

    const isWide = w >= 7;
    const canRft = isRftEligibleWood(selectedWoodOption);
    const isCftRftOnly = isCftRftOnlyWood(selectedWoodOption);
    const finalRateUnit: 'CFT' | 'SQFT' | 'RFT' = isCftRftOnly
      ? (quickRateUnit === 'CFT' ? 'CFT' : 'RFT')
      : (canRft && quickRateUnit === 'RFT')
        ? 'RFT'
        : ((isWide && quickRateUnit !== 'CFT') ? 'SQFT' : 'CFT');

    let enteredRate: number | null = null;
    if (!isNaN(domRateVal) && domRateVal > 0) {
      enteredRate = domRateVal;
    } else if (finalRateUnit === 'RFT') {
      const parsed = parseFloat(quickRateRft) || parseFloat(quickRate);
      if (!isNaN(parsed) && parsed > 0) enteredRate = parsed;
    } else if (finalRateUnit === 'SQFT') {
      const parsed = parseFloat(quickRateSqft) || parseFloat(quickRate);
      if (!isNaN(parsed) && parsed > 0) enteredRate = parsed;
    } else {
      const parsed = parseFloat(quickRateCft) || parseFloat(quickRate);
      if (!isNaN(parsed) && parsed > 0) enteredRate = parsed;
    }

    if (!hidePricing && (!enteredRate || isNaN(enteredRate) || enteredRate <= 0)) {
      setQuickError('Please enter price / rate before adding row');
      rateInputRef.current?.focus();
      return;
    }

    const itemRate = hidePricing ? 0 : (enteredRate || 0);
    const calc = calculateRow(l, w, t, p, sqftConvention);
    const rftVal = calculateRFT(l, p);
    const multiplier = finalRateUnit === 'RFT' ? rftVal : (finalRateUnit === 'SQFT' ? calc.sqft : calc.cft);
    const itemAmount = hidePricing ? 0 : Math.round(multiplier * itemRate * 100) / 100;
    const finalWood = selectedWoodOption.startsWith('Other')
      ? (customWoodType.trim() || 'Custom Wood')
      : selectedWoodOption;

    const newItem: MeasurementItem = {
      id: generateId(),
      serialNumber: items.length + 1,
      itemCategory: 'timber',
      teakGrade: selectedWoodOption.toLowerCase().includes('teak') ? (normalizeTeakGrade(selectedTeakGrade) as any) : undefined,
      lengthFeet: l,
      widthInches: w,
      thicknessInches: t,
      pieces: p,
      cft: calc.cft,
      sqft: isCftRftOnly ? 0 : calc.sqft,
      rft: rftVal,
      rate: itemRate,
      rateUnit: finalRateUnit,
      amount: itemAmount,
      woodType: finalWood
    };

    // Add row sequentially one-by-one preserving exact entry order
    const updated = [...items, newItem];
    const reindexed = updated.map((it, idx) => ({ ...it, serialNumber: idx + 1 }));
    onChange(reindexed);

    // Empty ALL fields including price/rate every time
    setQuickLength('');
    setQuickWidth('');
    setQuickThickness('');
    setQuickPieces('');
    setQuickRate('');
    setQuickRateCft('');
    setQuickRateSqft('');
    setQuickRateRft('');
    if (rateInputRef.current) {
      rateInputRef.current.value = '';
    }

    // Smoothly scroll the newly added calculation into plain view right above the calcy
    setTimeout(() => {
      listBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);

    // Auto-refocus on length input immediately and on tick to keep mobile keyboard open
    lengthInputRef.current?.focus();
    setTimeout(() => {
      lengthInputRef.current?.focus();
    }, 60);
  };

  return (
    <div className="measurement-tally-root" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      {/* 1. Quick Dimension Entry Form / Calcy (Below calculation in phone view; above on desktop) */}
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
          {/* Header shown when elevated above keyboard in phone view */}
          {isCalcyFocused && (
            <div className="calcy-elevation-header">
              <span className="calcy-elevation-title">
                <CornerDownLeft size={13} color="var(--primary-600)" /> Quick Dimension Entry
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

          <div className="quick-add-header-title">
            <CornerDownLeft size={16} color="var(--primary-600)" />
            <span>Quick Dimension Entry:</span>
          </div>

          {/* Sub-options for Teak Wood */}
          {selectedWoodOption === 'Teak Wood' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.45rem', padding: '0.1rem 0', overflowX: 'auto' }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 800, color: 'var(--primary-800)', whiteSpace: 'nowrap' }}>Teak Grade:</span>
              {TEAK_GRADES.map((grade) => (
                <button
                  key={grade}
                  type="button"
                  tabIndex={-1}
                  onClick={() => setSelectedTeakGrade(grade)}
                  style={{
                    fontSize: '0.76rem',
                    fontWeight: 800,
                    padding: '0.2rem 0.55rem',
                    borderRadius: '16px',
                    border: selectedTeakGrade === grade ? '1.5px solid var(--primary-700)' : '1px solid var(--border-medium)',
                    backgroundColor: selectedTeakGrade === grade ? 'var(--primary-700)' : 'var(--bg-surface, #fff)',
                    color: selectedTeakGrade === grade ? '#fff' : 'var(--text-main)',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {grade}
                </button>
              ))}
            </div>
          )}

          {/* Sub-options for Plywood */}
          {isPlywood && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '0.45rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap', padding: '0.1rem 0' }}>
                <span style={{ fontSize: '0.75rem', fontWeight: 800, color: 'var(--primary-800)', whiteSpace: 'nowrap' }}>Brand:</span>
                {SHEET_BRANDS.map((brand) => (
                  <button
                    key={brand}
                    type="button"
                    tabIndex={-1}
                    onClick={() => setSelectedBrand(brand)}
                    style={{
                      fontSize: '0.76rem',
                      fontWeight: 800,
                      padding: '0.2rem 0.55rem',
                      borderRadius: '16px',
                      border: selectedBrand === brand ? '1.5px solid var(--primary-700)' : '1px solid var(--border-medium)',
                      backgroundColor: selectedBrand === brand ? 'var(--primary-700)' : 'var(--bg-surface, #fff)',
                      color: selectedBrand === brand ? '#fff' : 'var(--text-main)',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {brand}
                  </button>
                ))}
              </div>

            </div>
          )}

          {/* Sub-options for Ready Board */}
          {isReadyBoard && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '0.45rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap', padding: '0.1rem 0' }}>
                <span style={{ fontSize: '0.75rem', fontWeight: 800, color: 'var(--primary-800)', whiteSpace: 'nowrap' }}>Brand:</span>
                {SHEET_BRANDS.map((brand) => (
                  <button
                    key={brand}
                    type="button"
                    tabIndex={-1}
                    onClick={() => setSelectedBrand(brand)}
                    style={{
                      fontSize: '0.76rem',
                      fontWeight: 800,
                      padding: '0.2rem 0.55rem',
                      borderRadius: '16px',
                      border: selectedBrand === brand ? '1.5px solid var(--primary-700)' : '1px solid var(--border-medium)',
                      backgroundColor: selectedBrand === brand ? 'var(--primary-700)' : 'var(--bg-surface, #fff)',
                      color: selectedBrand === brand ? '#fff' : 'var(--text-main)',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {brand}
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', overflowX: 'auto', padding: '0.1rem 0' }}>
                <span style={{ fontSize: '0.75rem', fontWeight: 800, color: 'var(--primary-800)', whiteSpace: 'nowrap' }}>Size (ft × in):</span>
                {READY_BOARD_SIZES.map((size) => (
                  <button
                    key={size}
                    type="button"
                    tabIndex={-1}
                    onClick={() => setSelectedReadyBoardSize(size)}
                    style={{
                      fontSize: '0.76rem',
                      fontWeight: 800,
                      padding: '0.2rem 0.55rem',
                      borderRadius: '16px',
                      border: selectedReadyBoardSize === size ? '1.5px solid var(--primary-700)' : '1px solid var(--border-medium)',
                      backgroundColor: selectedReadyBoardSize === size ? 'var(--primary-700)' : 'var(--bg-surface, #fff)',
                      color: selectedReadyBoardSize === size ? '#fff' : 'var(--text-main)',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {size}
                  </button>
                ))}
                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', whiteSpace: 'nowrap', marginLeft: 'auto' }}>
                  {(() => {
                    const rbW = parseInt(selectedReadyBoardSize.split('×')[1]?.trim() || '9', 10);
                    return `${calculateSheetSqft(false, 1, rbW, selectedReadyBoardSize)} SQFT / pc`;
                  })()}
                </span>
              </div>
            </div>
          )}

          {/* Input boxes: If Plywood or Ready Board, only PIECES and RATE boxes */}
          {isSheetCategory ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', marginBottom: '0.45rem' }}>
              <div className="quick-dim-col">
                <label className="quick-dim-label">
                  <span className="dim-label-desktop">Pieces (Sheets)</span>
                  <span className="dim-label-mobile">Pieces</span>
                </label>
                <input
                  ref={piecesInputRef}
                  type="number"
                  inputMode="numeric"
                  step="1"
                  min="1"
                  placeholder="Pcs"
                  className="calc-input"
                  value={quickPieces}
                  onChange={(e) => setQuickPieces(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.keyCode === 13) {
                      e.preventDefault();
                      if (hidePricing) {
                        handleQuickAdd();
                        return;
                      }
                      rateFocusedAtRef.current = Date.now();
                      rateInputRef.current?.focus();
                    }
                  }}
                  enterKeyHint={hidePricing ? 'go' : 'next'}
                  tabIndex={1}
                  style={{ textAlign: 'center', fontWeight: 800, fontSize: '0.95rem' }}
                />
              </div>

              {!hidePricing && (
              <div className="quick-dim-col">
                <label className="quick-dim-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px', flexWrap: 'wrap' }}>
                  <span className="dim-label-desktop">
                    {quickSheetRateUnit === 'PCS' ? 'Rate (₹ / Piece)' : 'Rate (₹ / SQFT)'}
                  </span>
                  <span className="dim-label-mobile">
                    {quickSheetRateUnit === 'PCS' ? '₹ / Pcs' : '₹ / SQFT'}
                  </span>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.preventDefault();
                      setQuickSheetRateUnit((prev) => (prev === 'SQFT' ? 'PCS' : 'SQFT'));
                    }}
                    className="rate-unit-toggle-btn"
                    title="Switch between price per SQFT and price per Piece"
                    style={{
                      fontSize: '0.66rem',
                      padding: '1px 5px',
                      borderRadius: '4px',
                      border: '1px solid var(--primary-400)',
                      background: quickSheetRateUnit === 'PCS' ? 'var(--primary-700)' : 'var(--primary-100)',
                      color: quickSheetRateUnit === 'PCS' ? '#ffffff' : 'var(--primary-800)',
                      cursor: 'pointer',
                      fontWeight: 800,
                      lineHeight: '1.25'
                    }}
                  >
                    ⇄ {quickSheetRateUnit === 'PCS' ? 'Per Pcs' : 'Per SQFT'}
                  </button>
                </label>
                <input
                  ref={rateInputRef}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  placeholder={quickSheetRateUnit === 'PCS' ? '₹/Piece' : '₹/SQFT'}
                  className="calc-input"
                  value={quickRate}
                  onFocus={() => {
                    rateFocusedAtRef.current = Date.now();
                  }}
                  onChange={(e) => setQuickRate(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.keyCode === 13) {
                      e.preventDefault();
                      if (Date.now() - rateFocusedAtRef.current < 450) return;
                      handleQuickAdd();
                    }
                  }}
                  enterKeyHint="go"
                  tabIndex={2}
                  style={{ textAlign: 'center', fontWeight: 800, fontSize: '0.95rem', color: 'var(--primary-800)' }}
                />
              </div>
              )}
            </div>
          ) : (
            <div className="quick-add-dims">
              <div className="quick-dim-col">
                <label className="quick-dim-label">
                  <span className="dim-label-desktop">Length (ft)</span>
                  <span className="dim-label-mobile">Length</span>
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
                />
              </div>

              <div className="quick-dim-col">
                <label className="quick-dim-label">
                  <span className="dim-label-desktop">Width (in)</span>
                  <span className="dim-label-mobile">Width</span>
                </label>
                <input
                  ref={widthInputRef}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  placeholder=""
                  className="calc-input"
                  value={quickWidth}
                  onChange={(e) => {
                    const val = e.target.value;
                    setQuickWidth(val);
                    const w = parseFloat(val);
                    if (isQuickCftRftOnly) {
                      return;
                    }
                    if (isQuickRftEligible && quickRateUnit === 'RFT') {
                      return;
                    }
                    if (!isNaN(w) && w >= 7) {
                      setQuickRateUnit('SQFT');
                    } else if (!isNaN(w) && w > 0 && w < 7) {
                      setQuickRateUnit('CFT');
                    }
                  }}
                  onKeyDown={(e) => handleKeyNav(e, 'width')}
                  enterKeyHint="next"
                  tabIndex={2}
                />
              </div>

              <div className="quick-dim-col">
                <label className="quick-dim-label">
                  <span className="dim-label-desktop">Thick (in)</span>
                  <span className="dim-label-mobile">Thick</span>
                </label>
                <input
                  ref={thickInputRef}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  placeholder=""
                  className="calc-input"
                  value={quickThickness}
                  onChange={(e) => setQuickThickness(e.target.value)}
                  onKeyDown={(e) => handleKeyNav(e, 'thick')}
                  enterKeyHint="next"
                  tabIndex={3}
                />
              </div>

              <div className="quick-dim-col">
                <label className="quick-dim-label">
                  <span className="dim-label-desktop">Pieces</span>
                  <span className="dim-label-mobile">Pieces</span>
                </label>
                <input
                  ref={piecesInputRef}
                  type="number"
                  inputMode="numeric"
                  step="1"
                  min="1"
                  placeholder=""
                  className="calc-input"
                  value={quickPieces}
                  onChange={(e) => setQuickPieces(e.target.value)}
                  onKeyDown={(e) => handleKeyNav(e, 'pieces')}
                  enterKeyHint={hidePricing ? 'go' : 'next'}
                  tabIndex={4}
                />
              </div>

              {!hidePricing && (
              <div className="quick-dim-col quick-dim-col-rate">
                <label className="quick-dim-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '3px' }}>
                  <span className="dim-label-desktop">
                    {(wVal >= 7 || isQuickRftEligible) ? `Rate (${activeQuickTimberUnit})` : 'Rate (₹)'}
                  </span>
                  <span className="dim-label-mobile">
                    {(wVal >= 7 || isQuickRftEligible) ? activeQuickTimberUnit : 'Rate'}
                  </span>
                  {(wVal >= 7 || isQuickRftEligible) && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={(e) => {
                        e.preventDefault();
                        if (isQuickCftRftOnly) {
                          setQuickRateUnit((prev) => (prev === 'CFT' ? 'RFT' : 'CFT'));
                        } else if (isQuickRftEligible) {
                          if (wVal >= 7) {
                            setQuickRateUnit((prev) => (prev === 'SQFT' ? 'CFT' : prev === 'CFT' ? 'RFT' : 'SQFT'));
                          } else {
                            setQuickRateUnit((prev) => (prev === 'RFT' ? 'CFT' : 'RFT'));
                          }
                        } else {
                          setQuickRateUnit((prev) => (prev === 'SQFT' ? 'CFT' : 'SQFT'));
                        }
                      }}
                      className="rate-unit-toggle-btn"
                      title={isQuickCftRftOnly ? 'Switch between RFT and CFT rate' : (isQuickRftEligible ? 'Switch between CFT, SQFT, and RFT rate' : 'Switch between SQFT and CFT rate')}
                      style={{
                        fontSize: '0.65rem',
                        padding: (activeQuickTimberUnit === 'RFT' || isQuickCftRftOnly) ? '1px 4px' : '0 3px',
                        borderRadius: '3px',
                        border: '1px solid var(--primary-400)',
                        background: activeQuickTimberUnit === 'RFT' ? 'var(--primary-700)' : 'var(--primary-100)',
                        color: activeQuickTimberUnit === 'RFT' ? '#ffffff' : 'var(--primary-800)',
                        cursor: 'pointer',
                        fontWeight: 800,
                        lineHeight: '1.2'
                      }}
                    >
                      {activeQuickTimberUnit === 'RFT' ? '⇄ RFT' : (isQuickCftRftOnly ? '⇄ CFT' : '⇄')}
                    </button>
                  )}
                </label>
                <input
                  ref={rateInputRef}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  placeholder=""
                  className="calc-input"
                  value={isQuickRft ? (quickRateRft || quickRate) : (isQuickSqft ? (quickRateSqft || quickRate) : (quickRateCft || quickRate))}
                  onFocus={() => {
                    rateFocusedAtRef.current = Date.now();
                  }}
                  onChange={(e) => {
                    const val = e.target.value;
                    setQuickRate(val);
                    if (isQuickRft) {
                      setQuickRateRft(val);
                    } else if (isQuickSqft) {
                      setQuickRateSqft(val);
                    } else {
                      setQuickRateCft(val);
                    }
                  }}
                  onKeyDown={(e) => handleKeyNav(e, 'rate')}
                  enterKeyHint="go"
                  tabIndex={5}
                  style={{ fontWeight: 700, color: 'var(--primary-800)', textAlign: 'center' }}
                />
              </div>
              )}
            </div>
          )}

          <div className="quick-add-row-bottom">
            <div className="quick-add-species">
              <select
                className="calc-input"
                tabIndex={-1}
                value={selectedWoodOption}
                onChange={(e) => {
                  const nextWood = e.target.value;
                  setSelectedWoodOption(nextWood);
                  if (isCftRftOnlyWood(nextWood)) {
                    setQuickRateUnit('RFT');
                  } else {
                    setQuickRateUnit(wVal >= 7 ? 'SQFT' : 'CFT');
                  }
                }}
                style={{
                  fontWeight: 800,
                  color: 'var(--primary-800)',
                  fontSize: '0.85rem',
                  padding: '0.4rem 1.4rem 0.4rem 0.45rem',
                  cursor: 'pointer',
                  backgroundColor: 'var(--bg-surface, #ffffff)',
                  border: '1.5px solid var(--primary-300, #c4a47c)',
                  width: '100%',
                  height: '38px',
                  borderRadius: '6px'
                }}
              >
                {WOOD_SPECIES_OPTIONS.map((species) => (
                  <option key={species} value={species}>
                    🪵{species}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              tabIndex={-1}
              onClick={() => {
                isNavigatingRef.current = false;
                handleQuickAdd();
              }}
              className="btn btn-primary btn-sm quick-add-btn"
              title="Add measurement row (Enter)"
              style={{
                height: '38px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.25rem',
                fontWeight: 800,
                fontSize: '0.84rem',
                whiteSpace: 'nowrap'
              }}
            >
              <Plus size={15} /> <span>Add Row</span>
          </button>
        </div>

        {selectedWoodOption.startsWith('Other') && (
          <div style={{ marginTop: '0.35rem' }}>
            <input
              type="text"
              placeholder=""
              value={customWoodType}
              onChange={(e) => setCustomWoodType(e.target.value)}
              style={{ fontSize: '0.85rem', padding: '0.4rem 0.6rem', fontWeight: 700, width: '100%' }}
              autoFocus
            />
          </div>
        )}

        {(liveCft > 0 || (isSheetCategory && liveSqft > 0) || (isQuickRft && liveRft > 0)) && (
          <div
            className="quick-add-live-est"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.45rem',
              backgroundColor: 'var(--primary-50, #faf7f2)',
              border: '1px solid var(--primary-200)',
              borderRadius: '6px',
              padding: '0.3rem 0.6rem',
              fontSize: '0.78rem',
              marginTop: '0.3rem'
            }}
          >
            <span style={{ color: 'var(--text-muted)' }}>Estimated:</span>
            <strong style={{ color: 'var(--primary-800)' }}>
              {isSheetCategory
                ? (quickSheetRateUnit === 'PCS' ? `${pVal} Pcs (${formatValue(liveSqft, 2)} SQFT)` : `${formatValue(liveSqft, 2)} SQFT`)
                : isQuickRft
                  ? `${formatValue(liveRft, 2)} RFT${liveCft > 0 ? ` (${formatValue(liveCft, 3)} CFT)` : ''}`
                  : (isQuickSqft ? `${formatValue(liveSqft, 2)} SQFT` : `${formatValue(liveCft, 3)} CFT`)}
            </strong>
            {!hidePricing && liveAmount > 0 && (
              <>
                <span style={{ color: 'var(--text-subtle)' }}>&bull;</span>
                <strong style={{ color: 'var(--primary-700)', fontFamily: 'var(--font-mono)' }}>
                  ₹ {formatIndianCurrency(liveAmount)}
                </strong>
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

      {(() => {
        const hasAnySqftEligibleRow = items.some((it) => {
          const isSh = (it.itemCategory === 'plywood' || it.itemCategory === 'ready_board' || it.woodType?.toLowerCase().includes('plywood') || it.woodType?.toLowerCase().includes('ready')) && it.itemCategory !== 'timber';
          return isSh || !isCftRftOnlyWood(it.woodType);
        });
        const showCalcySqftCol = items.length > 0 ? hasAnySqftEligibleRow : (isSheetCategory || !isCftRftOnlyWood(selectedWoodOption));
        const hasAnyRftEligibleRow = items.some((it) => isTimberRftBilled(it) || isCftRftOnlyWood(it.woodType));
        const showCalcyRftCol = hasAnyRftEligibleRow || (!isSheetCategory && isCftRftOnlyWood(selectedWoodOption));
        const totalRft = items.reduce((acc, it) => {
          const isSh = it.itemCategory === 'plywood' || it.itemCategory === 'ready_board';
          if (isSh || !isRftEligibleWood(it.woodType)) return acc;
          const lNum = typeof it.lengthFeet === 'number' ? it.lengthFeet : 0;
          const pNum = typeof it.pieces === 'number' ? it.pieces : 0;
          return acc + calculateRFT(lNum, pNum);
        }, 0);
        const totalDesktopCols = (hidePricing ? 7 : 9) + (showCalcySqftCol ? 1 : 0) + (showCalcyRftCol ? 1 : 0);

        return (
          <>
      {/* 2. Desktop Spreadsheet Table View (Rendered only on desktop viewports) */}
      {!isMobileViewport && (
      <div className="mobile-hide desktop-table-container">
        <div className="tally-table-container">
        <table className="calc-table">
          <thead>
            <tr>
              <th style={{ width: '24px', textAlign: 'center', padding: '0.35rem 0.05rem' }}>#</th>
              <th className="col-hide-mobile" style={{ minWidth: '115px' }}>Wood Species</th>
              <th style={{ textAlign: 'center', width: '34px', padding: '0.35rem 0.05rem' }}>
                <span className="mobile-hide">L (ft)</span>
                <span className="mobile-show">L</span>
              </th>
              <th style={{ textAlign: 'center', width: '34px', padding: '0.35rem 0.05rem' }}>
                <span className="mobile-hide">W (in)</span>
                <span className="mobile-show">W</span>
              </th>
              <th style={{ textAlign: 'center', width: '34px', padding: '0.35rem 0.05rem' }}>
                <span className="mobile-hide">T (in)</span>
                <span className="mobile-show">T</span>
              </th>
              <th style={{ textAlign: 'center', width: '28px', padding: '0.35rem 0.05rem' }}>
                <span className="mobile-hide">Pcs</span>
                <span className="mobile-show">P</span>
              </th>
              {!hidePricing && (
              <th style={{ textAlign: 'center', width: '44px', padding: '0.35rem 0.05rem' }}>
                <span className="mobile-hide">Rate (₹)</span>
                <span className="mobile-show">Rate</span>
              </th>
              )}
              <th style={{ textAlign: 'right', padding: '0.35rem 0.15rem' }}>
                <span className="mobile-hide">Total CFT</span>
                <span className="mobile-show">{hidePricing ? 'CFT' : 'CFT / Amount'}</span>
              </th>
              {showCalcySqftCol && <th className="col-hide-mobile" style={{ textAlign: 'right' }}>Total SQFT</th>}
              {showCalcyRftCol && <th className="col-hide-mobile" style={{ textAlign: 'right' }}>Total RFT</th>}
              {!hidePricing && <th className="col-hide-mobile" style={{ textAlign: 'right' }}>Amount (₹)</th>}
              <th style={{ width: '24px', textAlign: 'center', padding: '0.35rem 0.05rem' }}>
                <span className="mobile-hide">Action</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={totalDesktopCols} style={{ textAlign: 'center', padding: '1.5rem 1rem', color: 'var(--text-muted)' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.4rem' }}>
                    <p style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                      No measurement rows yet
                    </p>
                    <p style={{ fontSize: '0.78rem', margin: 0, maxWidth: '380px' }}>
                      Enter dimensions above &amp; click <strong>+ Add Row</strong> to start recording measurements.
                    </p>
                  </div>
                </td>
              </tr>
            ) : (
              items.map((item, index) => {
                const isSheet = item.itemCategory === 'plywood' || item.itemCategory === 'ready_board';
                const l = typeof item.lengthFeet === 'number' ? item.lengthFeet : 0;
                const w = typeof item.widthInches === 'number' ? item.widthInches : 0;
                const t = typeof item.thicknessInches === 'number' ? item.thicknessInches : 0;
                const p = typeof item.pieces === 'number' ? item.pieces : 0;
                const isRowValid = isSheet ? p > 0 : (l > 0 && w > 0 && t > 0 && p > 0);
                const isPly = Boolean(item.itemCategory === 'plywood' || (item.woodType && item.woodType.toLowerCase().includes('plywood')));
                const sheetUnit = isSheet ? resolveSheetRateUnit(item.rateUnit) : null;
                const isSheetPcs = sheetUnit === 'PCS';
                const isRowCftRftOnly = !isSheet && isCftRftOnlyWood(item.woodType);
                const isRowRftEligible = !isSheet && isRftEligibleWood(item.woodType);
                const isRowRft = isRowRftEligible && item.rateUnit === 'RFT';
                const rowRft = isRowRftEligible ? calculateRFT(l, p) : 0;
                const rowSqft = isSheet
                  ? calculateSheetSqft(isPly, p, item.widthInches, item.boardSize)
                  : (isRowCftRftOnly ? 0 : item.sqft);
                const isSqft = isSheet ? !isSheetPcs : isTimberSqftBilled(item);
                const defaultRowRate = (isSheet || isRowRft) ? 0 : (isSqft ? 120 : defaultRate);
                const rowRate = typeof item.rate === 'number' && item.rate > 0 ? item.rate : ((isSheet || isRowRft) ? 0 : (parseFloat(quickRate) || defaultRowRate));
                const multiplier = isRowRft ? rowRft : (isSqft ? rowSqft : item.cft);
                const rowAmount = isSheet
                  ? calculateSheetAmount(isPly, p, rowRate, sheetUnit || 'SQFT', item.widthInches, item.boardSize).amount
                  : isRowRft
                    ? (rowRate > 0 ? Math.round(rowRft * rowRate * 100) / 100 : (typeof item.amount === 'number' ? item.amount : 0))
                    : (typeof item.amount === 'number' && item.amount > 0 && item.rateUnit === 'SQFT' && !isRowCftRftOnly ? item.amount : Math.round(multiplier * rowRate * 100) / 100);
                let dropdownWoodVal = item.woodType || selectedWoodOption || 'Silver Wood';
                if (item.itemCategory === 'plywood' && !WOOD_SPECIES_OPTIONS.includes(dropdownWoodVal)) {
                  dropdownWoodVal = dropdownWoodVal.includes('34') ? 'Plywoods(34kg)' : 'Plywoods(30kg)';
                } else if (item.itemCategory === 'ready_board' && !WOOD_SPECIES_OPTIONS.includes(dropdownWoodVal)) {
                  dropdownWoodVal = dropdownWoodVal.includes('34') ? 'ReadyBoards(34kg)' : 'ReadyBoards(30kg)';
                }

                return (
                  <tr key={item.id} style={{ opacity: isRowValid ? 1 : 0.85 }}>
                    <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)', fontWeight: 700, color: 'var(--primary-700)', padding: '0.25rem 0.1rem' }}>
                      #{item.serialNumber}
                      {item.woodType && (
                        <div className="mobile-show" style={{ fontSize: '0.55rem', color: 'var(--text-muted)', fontWeight: 700, lineHeight: 1, marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '48px' }}>
                          {item.woodType}
                          {item.woodType.toLowerCase().includes('teak') && item.teakGrade && (
                            <div style={{ color: '#1d4ed8', fontSize: '0.52rem' }}>({normalizeTeakGrade(item.teakGrade)})</div>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="col-hide-mobile">
                      <select
                        value={dropdownWoodVal}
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
                          minWidth: '100px'
                        }}
                      >
                        {WOOD_SPECIES_OPTIONS.map((sp) => (
                          <option key={sp} value={sp}>
                            {sp}
                          </option>
                        ))}
                      </select>
                      {item.woodType?.toLowerCase().includes('teak') && (
                        <select
                          value={normalizeTeakGrade(item.teakGrade) || normalizeTeakGrade(selectedTeakGrade) || '1st'}
                          onChange={(e) => handleUpdateItem(index, 'teakGrade', e.target.value)}
                          style={{
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            padding: '0.15rem 0.25rem',
                            borderRadius: '4px',
                            border: '1px solid #3b82f6',
                            backgroundColor: '#eff6ff',
                            color: '#1d4ed8',
                            width: '100%',
                            marginTop: '0.2rem'
                          }}
                        >
                          {TEAK_GRADES.map((g) => (
                            <option key={g} value={g}>
                              {g}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>

                    {isSheet ? (
                      <td colSpan={3} style={{ textAlign: 'center', padding: '0.25rem 0.1rem', fontWeight: 800, color: 'var(--primary-800)', fontSize: '0.82rem' }}>
                        {item.itemCategory === 'plywood'
                          ? `8 × 4 (${item.brand || 'Red Tag'})`
                          : `${item.boardSize || ('8 × ' + (item.widthInches || 9))} (${item.brand || 'Mine Gold'})`}
                      </td>
                    ) : (
                      <>
                        <td style={{ textAlign: 'center', padding: '0.25rem 0.1rem' }}>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            placeholder=""
                            className="calc-input tally-cell-input"
                            value={item.lengthFeet}
                            onChange={(e) => handleUpdateItem(index, 'lengthFeet', e.target.value)}
                          />
                        </td>

                        <td style={{ textAlign: 'center', padding: '0.25rem 0.1rem' }}>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            placeholder=""
                            className="calc-input tally-cell-input"
                            value={item.widthInches}
                            onChange={(e) => handleUpdateItem(index, 'widthInches', e.target.value)}
                          />
                        </td>

                        <td style={{ textAlign: 'center', padding: '0.25rem 0.1rem' }}>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            placeholder=""
                            className="calc-input tally-cell-input"
                            value={item.thicknessInches}
                            onChange={(e) => handleUpdateItem(index, 'thicknessInches', e.target.value)}
                          />
                        </td>
                      </>
                    )}

                    <td style={{ textAlign: 'center', padding: '0.25rem 0.05rem' }}>
                      <input
                        type="number"
                        step="1"
                        min="1"
                        placeholder=""
                        className="calc-input tally-cell-input"
                        value={item.pieces}
                        onChange={(e) => handleUpdateItem(index, 'pieces', e.target.value)}
                      />
                    </td>

                    {/* Price Box Column (Editable Rate input on both Mobile & Desktop) */}
                    {!hidePricing && (
                    <td style={{ textAlign: 'center', padding: '0.25rem 0.05rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '2px' }}>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          placeholder=""
                          className="calc-input tally-cell-input"
                          value={(item.rate as any) === '' ? '' : (typeof item.rate === 'number' && item.rate > 0 ? item.rate : defaultRowRate)}
                          onChange={(e) => handleUpdateItem(index, 'rate', e.target.value)}
                          onBlur={() => {
                            if ((item.rate as any) === '' || item.rate === undefined || item.rate === null) {
                              handleUpdateItem(index, 'rate', defaultRowRate.toString());
                            }
                          }}
                          style={{
                            width: '42px',
                            padding: '0.2rem 0.05rem',
                            fontWeight: 800,
                            textAlign: 'center',
                            color: 'var(--primary-900)'
                          }}
                        />
                        {isSheet ? (
                          <button
                            type="button"
                            onClick={() => handleUpdateItem(index, 'rateUnit', isSheetPcs ? 'SQFT' : 'PCS')}
                            title="Switch between price per SQFT and price per Piece"
                            style={{
                              border: '1px solid var(--primary-400)',
                              backgroundColor: isSheetPcs ? 'var(--primary-700)' : 'var(--primary-100)',
                              color: isSheetPcs ? '#ffffff' : 'var(--primary-900)',
                              fontSize: '0.58rem',
                              fontWeight: 800,
                              borderRadius: '3px',
                              padding: '2px 4px',
                              cursor: 'pointer',
                              lineHeight: 1.1
                            }}
                          >
                            {isSheetPcs ? 'PCS' : 'SQFT'}
                          </button>
                        ) : (isRowRftEligible || (!isRowCftRftOnly && w >= 7)) && (
                          <button
                            type="button"
                            onClick={() => handleOpenPriceModal(index)}
                            title={isRowCftRftOnly ? 'Switch between RFT and CFT rate' : (isRowRftEligible ? 'Switch between CFT, SQFT, and RFT rate' : 'Width ≥ 7in: Switch between CFT & SQFT rate')}
                            style={{
                              border: '1px solid var(--primary-400)',
                              backgroundColor: isRowRft ? 'var(--primary-700)' : (item.rateUnit === 'CFT' ? 'var(--bg-subtle)' : 'var(--primary-100)'),
                              color: isRowRft ? '#ffffff' : 'var(--primary-900)',
                              fontSize: isRowRft ? '0.54rem' : '0.55rem',
                              fontWeight: 800,
                              borderRadius: '3px',
                              padding: isRowRft ? '2px 3px' : '1px 2px',
                              cursor: 'pointer',
                              lineHeight: 1
                            }}
                          >
                            {isRowRft ? 'RFT' : (isRowCftRftOnly ? 'CFT' : '⚡')}
                          </button>
                        )}
                      </div>
                    </td>
                    )}

                    {/* Volume & Amount stacked on Mobile (Separate CFT on Desktop) */}
                    <td className="col-numeric col-cft" style={{ textAlign: 'right', padding: '0.25rem 0.15rem', whiteSpace: 'nowrap' }}>
                      <span className="mobile-hide" style={{ fontSize: '0.85rem', fontWeight: 700 }}>
                        {isSheet ? '-' : formatValue(item.cft, 3)}
                      </span>
                      <div className="mobile-show" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', lineHeight: 1.15 }}>
                        <span style={{ fontSize: '0.68rem', fontWeight: 800, color: 'var(--primary-700)' }}>
                          {isSheet ? (isSheetPcs && !hidePricing ? `${p} PCS` : `${formatValue(rowSqft, 2)} SQFT`) : (isRowRft ? `${formatValue(rowRft, 2)} RFT` : (isSqft ? `${formatValue(rowSqft, 2)} SQFT` : `${formatValue(item.cft, 3)} CFT`))}
                        </span>
                        {!hidePricing && (
                        <strong style={{ fontSize: '0.76rem', fontWeight: 900, color: 'var(--primary-800)', fontFamily: 'var(--font-mono)' }}>
                          ₹ {formatIndianCurrency(rowAmount)}
                        </strong>
                        )}
                      </div>
                    </td>

                    {/* Total SQFT (Desktop only, hidden when Silver Wood / Neem only) */}
                    {showCalcySqftCol && (
                      <td className="col-numeric col-sqft col-hide-mobile" style={{ fontSize: '0.85rem', fontWeight: 700 }}>
                        {isRowCftRftOnly ? '-' : formatValue(rowSqft, 2)}
                      </td>
                    )}

                    {/* Total RFT (Desktop only, shown when Silver Wood / Neem / RFT present) */}
                    {showCalcyRftCol && (
                      <td className="col-numeric col-hide-mobile" style={{ textAlign: 'right', fontSize: '0.85rem', fontWeight: 700, color: isRowRft ? 'var(--primary-800)' : 'var(--text-muted)' }}>
                        {!isSheet && isRowRftEligible && rowRft > 0 ? formatValue(rowRft, 2) : '-'}
                      </td>
                    )}

                    {/* Amount (Desktop only) */}
                    {!hidePricing && (
                    <td className="col-numeric col-hide-mobile" style={{ fontWeight: 800, color: 'var(--primary-800)', whiteSpace: 'nowrap', fontFamily: 'var(--font-mono)', fontSize: '0.86rem', padding: '0.25rem 0.15rem' }}>
                      ₹ {formatIndianCurrency(rowAmount)}
                    </td>
                    )}

                    {/* Action (Delete) */}
                    <td style={{ textAlign: 'center', padding: '0.2rem 0.05rem', width: '24px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.15rem' }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm col-hide-mobile"
                          title="Duplicate row"
                          onClick={() => handleDuplicateRow(index)}
                          style={{ padding: '3px' }}
                        >
                          <Copy size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Delete row"
                          onClick={() => handleDeleteRow(index)}
                          style={{
                            padding: 0,
                            color: 'var(--danger-500, #dc2626)',
                            minWidth: 0,
                            width: '20px',
                            height: '20px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>

          {items.length > 0 && (
            <tfoot>
              <tr style={{ backgroundColor: 'var(--bg-subtle, #f4efe6)', fontWeight: 800, borderTop: '2px solid var(--border-medium)' }}>
                <td className="mobile-show" colSpan={4} style={{ textAlign: 'right', padding: '0.35rem 0.2rem', color: 'var(--text-main)', fontSize: '0.74rem', textTransform: 'uppercase' }}>
                  Total:
                </td>
                <td className="mobile-hide" colSpan={5} style={{ textAlign: 'right', padding: '0.5rem 0.5rem', color: 'var(--text-main)', fontSize: '0.85rem', textTransform: 'uppercase' }}>
                  Total:
                </td>
                <td style={{ textAlign: 'center', padding: '0.35rem 0.05rem', fontFamily: 'var(--font-mono)', fontWeight: 800, fontSize: '0.78rem' }}>
                  {totals.totalPieces}<span className="mobile-hide"> pcs</span>
                </td>
                {!hidePricing && <td></td>}
                <td className="col-numeric col-cft" style={{ textAlign: 'right', padding: '0.35rem 0.15rem', whiteSpace: 'nowrap' }}>
                  <span className="mobile-hide" style={{ fontWeight: 800, fontSize: '0.88rem' }}>{formatValue(totals.totalCft, 3)}</span>
                  <div className="mobile-show" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', lineHeight: 1.15 }}>
                    <span style={{ fontSize: '0.68rem', fontWeight: 800, color: 'var(--primary-700)' }}>
                      {formatValue(totals.totalCft, 3)} CFT
                    </span>
                    {!hidePricing && (
                    <strong style={{ fontSize: '0.76rem', fontWeight: 900, color: 'var(--primary-800)', fontFamily: 'var(--font-mono)' }}>
                      ₹ {formatIndianCurrency(totals.totalAmount || 0)}
                    </strong>
                    )}
                  </div>
                </td>
                {showCalcySqftCol && (
                  <td className="col-numeric col-sqft col-hide-mobile" style={{ padding: '0.5rem 0.4rem', fontWeight: 800, fontSize: '0.88rem' }}>
                    {formatValue(totals.totalSqft, 2)}
                  </td>
                )}
                {showCalcyRftCol && (
                  <td className="col-numeric col-hide-mobile" style={{ textAlign: 'right', padding: '0.5rem 0.4rem', fontWeight: 800, fontSize: '0.88rem' }}>
                    {formatValue(totalRft, 2)}
                  </td>
                )}
                {!hidePricing && (
                <td className="col-numeric col-hide-mobile" style={{ padding: '0.4rem 0.2rem', color: 'var(--primary-800)', fontSize: '0.92rem', fontWeight: 900, whiteSpace: 'nowrap' }}>
                  ₹ {formatIndianCurrency(totals.totalAmount || 0)}
                </td>
                )}
                <td></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
      )}

      {/* 2. Mobile View: Single-line rows (Rendered only on mobile viewports) */}
      {isMobileViewport && (
      <div
        className="mobile-show measurement-mobile-list"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '0.35rem',
          paddingBottom: isCalcyFocused ? '160px' : '0.5rem'
        }}
      >
        {items.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '1.25rem 1rem', color: 'var(--text-muted)' }}>
            <p style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              No measurement rows yet
            </p>
            <p style={{ fontSize: '0.76rem', margin: '0.2rem 0 0' }}>
              Enter dimensions below &amp; click <strong>+ Add Row</strong>.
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
              padding: '0.28rem 0.4rem',
              borderRadius: '6px',
              fontSize: '0.66rem',
              fontWeight: 800,
              color: 'var(--text-main)',
              textTransform: 'uppercase'
            }}>
              <div style={{ width: '38px', textAlign: 'left' }}>Tree</div>
              <div style={{ display: 'flex', gap: '0.15rem', alignItems: 'center', flex: 1, justifyContent: 'center' }}>
                <span style={{ width: '34px', textAlign: 'center' }}>L (ft)</span>
                <span style={{ width: '4px' }}></span>
                <span style={{ width: '34px', textAlign: 'center' }}>W (in)</span>
                <span style={{ width: '4px' }}></span>
                <span style={{ width: '34px', textAlign: 'center' }}>T (in)</span>
                <span style={{ width: '4px' }}></span>
                <span style={{ width: '28px', textAlign: 'center' }}>Pcs</span>
              </div>
              <div style={{ width: '56px', textAlign: 'right', paddingRight: '0.2rem' }}>{showCalcySqftCol ? (showCalcyRftCol ? 'CFT/SQ/RFT' : 'CFT / SQFT') : 'CFT / RFT'}</div>
              <div style={{ width: '44px', textAlign: 'center' }}>Rate</div>
              <div style={{ width: '20px', textAlign: 'center' }}>Del</div>
            </div>

            {items.map((item, index) => {
              const isSheet = item.itemCategory === 'plywood' || item.itemCategory === 'ready_board';
              const l = typeof item.lengthFeet === 'number' ? item.lengthFeet : 0;
              const w = typeof item.widthInches === 'number' ? item.widthInches : 0;
              const t = typeof item.thicknessInches === 'number' ? item.thicknessInches : 0;
              const p = typeof item.pieces === 'number' ? item.pieces : 0;
              const isRowValid = isSheet ? p > 0 : (l > 0 && w > 0 && t > 0 && p > 0);
              const isPly = Boolean(item.itemCategory === 'plywood' || (item.woodType && item.woodType.toLowerCase().includes('plywood')));
              const sheetUnit = isSheet ? resolveSheetRateUnit(item.rateUnit) : null;
              const isSheetPcs = sheetUnit === 'PCS';
              const isRowCftRftOnly = !isSheet && isCftRftOnlyWood(item.woodType);
              const isRowRftEligible = !isSheet && isRftEligibleWood(item.woodType);
              const isRowRft = isRowRftEligible && item.rateUnit === 'RFT';
              const rowRft = isRowRftEligible ? calculateRFT(l, p) : 0;
              const rowSqft = isSheet
                ? calculateSheetSqft(isPly, p, item.widthInches, item.boardSize)
                : (isRowCftRftOnly ? 0 : item.sqft);
              const isSqft = isSheet ? !isSheetPcs : isTimberSqftBilled(item);
              const defaultRowRate = (isSheet || isRowRft) ? 0 : (isSqft ? 120 : defaultRate);
              const rowRate = (item.rate as any) === '' ? '' : (typeof item.rate === 'number' && item.rate > 0 ? item.rate : defaultRowRate);

              return (
                <div
                  key={item.id}
                  style={{
                    backgroundColor: 'rgba(255, 255, 255, 0.75)',
                    border: '1px solid var(--border-medium)',
                    borderRadius: '8px',
                    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
                    padding: '0.26rem 0.35rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.2rem',
                    opacity: isRowValid ? 1 : 0.85
                  }}
                >
                  {/* Tree Name */}
                  <div style={{ width: '38px', minWidth: '38px', overflow: 'hidden' }}>
                    <span
                      title={item.woodType || 'Wood'}
                      style={{
                        fontSize: '0.68rem',
                        fontWeight: 800,
                        color: 'var(--primary-800)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        display: 'block'
                      }}
                    >
                      {item.woodType || 'Wood'}
                    </span>
                  </div>

                  {/* Measurements */}
                  {isSheet ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', flex: 1, justifyContent: 'center' }}>
                      <span style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--primary-800)', whiteSpace: 'nowrap' }}>
                        {item.itemCategory === 'plywood'
                          ? `8 × 4 (${item.brand || 'Red Tag'})`
                          : `${item.boardSize || ('8 × ' + (item.widthInches || 9))} (${item.brand || 'Mine Gold'})`}
                      </span>
                      <span style={{ fontSize: '0.62rem', color: 'var(--text-muted)' }}>×</span>
                      <input
                        type="number"
                        step="1"
                        min="1"
                        placeholder=""
                        className="calc-input tally-cell-input"
                        value={item.pieces}
                        onChange={(e) => handleUpdateItem(index, 'pieces', e.target.value)}
                        style={{ width: '28px', padding: '0.25rem 0.04rem', textAlign: 'center', fontWeight: 800 }}
                      />
                    </div>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.15rem', flex: 1, justifyContent: 'center' }}>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        placeholder=""
                        className="calc-input tally-cell-input"
                        value={item.lengthFeet}
                        onChange={(e) => handleUpdateItem(index, 'lengthFeet', e.target.value)}
                        style={{ width: '34px', padding: '0.25rem 0.04rem', textAlign: 'center', fontWeight: 800 }}
                      />
                      <span style={{ fontSize: '0.62rem', color: 'var(--text-muted)' }}>×</span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        placeholder=""
                        className="calc-input tally-cell-input"
                        value={item.widthInches}
                        onChange={(e) => handleUpdateItem(index, 'widthInches', e.target.value)}
                        style={{ width: '34px', padding: '0.25rem 0.04rem', textAlign: 'center', fontWeight: 800 }}
                      />
                      <span style={{ fontSize: '0.62rem', color: 'var(--text-muted)' }}>×</span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        placeholder=""
                        className="calc-input tally-cell-input"
                        value={item.thicknessInches}
                        onChange={(e) => handleUpdateItem(index, 'thicknessInches', e.target.value)}
                        style={{ width: '34px', padding: '0.25rem 0.04rem', textAlign: 'center', fontWeight: 800 }}
                      />
                      <span style={{ fontSize: '0.62rem', color: 'var(--text-muted)' }}>×</span>
                      <input
                        type="number"
                        step="1"
                        min="1"
                        placeholder=""
                        className="calc-input tally-cell-input"
                        value={item.pieces}
                        onChange={(e) => handleUpdateItem(index, 'pieces', e.target.value)}
                        style={{ width: '28px', padding: '0.25rem 0.04rem', textAlign: 'center', fontWeight: 800 }}
                      />
                    </div>
                  )}

                  {/* Volume with SQFT / CFT / RFT mention */}
                  <div
                    onClick={() => {
                      if (!hidePricing) handleOpenPriceModal(index);
                    }}
                    title={hidePricing ? `${formatValue(item.cft, 3)} CFT` : (isSheet ? `${formatValue(item.sqft, 2)} SQFT` : (isRowRft ? `${formatValue(rowRft, 2)} RFT - Click to edit rate/unit` : (isSqft ? `${formatValue(item.sqft, 2)} SQFT - Click to edit rate/unit` : `${formatValue(item.cft, 3)} CFT - Click to edit rate/unit`)))}
                    style={{
                      width: '56px',
                      minWidth: '56px',
                      textAlign: 'right',
                      cursor: hidePricing ? 'default' : 'pointer',
                      lineHeight: 1.15,
                      paddingRight: '0.15rem'
                    }}
                  >
                    <span style={{
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      color: (isSheet || isSqft || isRowRft) ? '#462f20' : 'var(--primary-800)',
                      fontFamily: 'var(--font-mono, monospace)',
                      whiteSpace: 'nowrap'
                    }}>
                      {!isRowValid ? '-' : (isSheet ? (isSheetPcs && !hidePricing ? p : formatValue(rowSqft, 1)) : (isRowRft ? formatValue(rowRft, 1) : (isSqft ? formatValue(rowSqft, 1) : formatValue(item.cft, 2))))}
                    </span>
                    <span style={{
                      fontSize: '0.58rem',
                      fontWeight: 800,
                      color: (isSheet || isSqft || isRowRft) ? '#6b5b4c' : 'var(--text-muted)',
                      marginLeft: '2px',
                      textTransform: 'uppercase'
                    }}>
                      {isSheet ? (isSheetPcs && !hidePricing ? 'PCS' : 'SQFT') : (isRowRft ? 'RFT' : (isSqft ? 'SQFT' : 'CFT'))}
                    </span>
                  </div>

                  {/* Individual Price (Rate) Edit Option */}
                  {!hidePricing && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '2px', width: (isSheet || isRowRftEligible || (!isRowCftRftOnly && w >= 7)) ? '64px' : '44px', minWidth: (isSheet || isRowRftEligible || (!isRowCftRftOnly && w >= 7)) ? '64px' : '44px', justifyContent: 'center' }}>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      placeholder=""
                      className="calc-input tally-cell-input"
                      value={rowRate}
                      onChange={(e) => handleUpdateItem(index, 'rate', e.target.value)}
                      onBlur={() => {
                        if ((item.rate as any) === '' || item.rate === undefined || item.rate === null) {
                          handleUpdateItem(index, 'rate', defaultRowRate.toString());
                        }
                      }}
                      style={{
                        width: (isSheet || isRowRftEligible || (!isRowCftRftOnly && w >= 7)) ? '36px' : '42px',
                        padding: '0.22rem 0.04rem',
                        fontWeight: 800,
                        textAlign: 'center',
                        fontSize: '0.78rem',
                        color: 'var(--primary-900)'
                      }}
                    />
                    {isSheet ? (
                      <button
                        type="button"
                        onClick={() => handleUpdateItem(index, 'rateUnit', isSheetPcs ? 'SQFT' : 'PCS')}
                        title="Switch between SQFT and Per Piece"
                        style={{
                          border: '1px solid var(--primary-400)',
                          backgroundColor: isSheetPcs ? 'var(--primary-700)' : 'var(--primary-100)',
                          color: isSheetPcs ? '#ffffff' : 'var(--primary-900)',
                          fontSize: '0.52rem',
                          fontWeight: 800,
                          borderRadius: '3px',
                          padding: '2px 3px',
                          cursor: 'pointer',
                          lineHeight: 1.1,
                          flexShrink: 0
                        }}
                      >
                        {isSheetPcs ? 'Pcs' : 'Sqft'}
                      </button>
                    ) : (isRowRftEligible || (!isRowCftRftOnly && w >= 7)) && (
                      <button
                        type="button"
                        onClick={() => handleOpenPriceModal(index)}
                        title={isRowCftRftOnly ? 'Switch between RFT and CFT' : (isRowRftEligible ? 'Switch between CFT, SQFT, and RFT' : 'Switch between CFT and SQFT')}
                        style={{
                          border: '1px solid var(--primary-400)',
                          backgroundColor: isRowRft ? 'var(--primary-700)' : (item.rateUnit === 'CFT' ? 'var(--bg-subtle)' : 'var(--primary-100)'),
                          color: isRowRft ? '#ffffff' : 'var(--primary-900)',
                          fontSize: '0.5rem',
                          fontWeight: 800,
                          borderRadius: '3px',
                          padding: '2px 3px',
                          cursor: 'pointer',
                          lineHeight: 1.1,
                          flexShrink: 0
                        }}
                      >
                        {isRowRft ? 'RFT' : (isRowCftRftOnly ? 'CFT' : '⚡')}
                      </button>
                    )}
                  </div>
                  )}

                  {/* Delete button */}
                  <div style={{ width: '20px', minWidth: '20px', display: 'flex', justifyContent: 'center' }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      title="Delete row"
                      onClick={() => handleDeleteRow(index)}
                      style={{
                        padding: 0,
                        color: 'var(--danger-500, #dc2626)',
                        minWidth: 0,
                        width: '20px',
                        height: '22px',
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

            {/* Scroll anchor to bring newly added calculation into plain view right above calcy */}
            <div ref={listBottomRef} style={{ height: '1px' }} />

            {/* Mobile Totals Footer */}
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              backgroundColor: 'var(--bg-subtle, #faf7f2)',
              border: '1.5px solid var(--border-medium)',
              borderRadius: '8px',
              padding: '0.45rem 0.65rem',
              fontWeight: 800,
              fontSize: '0.78rem',
              boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)'
            }}>
              <span>Total: {totals.totalPieces} Pcs</span>
              <span style={{ color: 'var(--primary-700)' }}>{formatValue(totals.totalCft, 3)} CFT</span>
              <span style={{ color: 'var(--primary-900)', fontFamily: 'var(--font-mono)', fontSize: '0.84rem' }}>
                {hidePricing ? `${formatValue(totals.totalSqft, 2)} SQFT` : `₹ ${formatIndianCurrency(totals.totalAmount || 0)}`}
              </span>
            </div>
          </>
        )}
      </div>
      )}
          </>
        );
      })()}

      {/* Summary Bar */}
      {!isMobileViewport && items.length > 0 && (
        <div
          className="mobile-hide"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            backgroundColor: 'var(--bg-subtle, #faf7f2)',
            border: '1.5px solid var(--border-medium)',
            padding: '0.45rem 0.75rem',
            fontSize: '0.82rem',
            fontWeight: 800,
            color: 'var(--primary-900)',
            borderRadius: '6px',
            marginTop: '0.4rem'
          }}
        >
          <span>Total: {totals.totalPieces} Pcs</span>
          <span>{formatValue(totals.totalCft, 3)} CFT</span>
          <span style={{ color: 'var(--primary-800)', fontFamily: 'var(--font-mono)' }}>
            {hidePricing ? `${formatValue(totals.totalSqft, 2)} SQFT` : `₹ ${formatIndianCurrency(totals.totalAmount || 0)}`}
          </span>
        </div>
      )}

      {/* Comprehensive Edit Price & Rate Dialog Modal (Rendered at top of viewport via portal) */}
      {!hidePricing && editPriceRowIndex !== null && items[editPriceRowIndex] && typeof document !== 'undefined' && createPortal(
        (() => {
          const item = items[editPriceRowIndex];
          const isSheetModal = (item.itemCategory === 'plywood' || item.itemCategory === 'ready_board' || item.woodType?.toLowerCase().includes('plywood') || item.woodType?.toLowerCase().includes('ready')) && item.itemCategory !== 'timber';
          const isModalCftRftOnly = !isSheetModal && isCftRftOnlyWood(item.woodType);
          const isRftEligibleModal = !isSheetModal && isRftEligibleWood(item.woodType);
          const modalRftVal = isRftEligibleModal ? calculateRFT(item.lengthFeet, item.pieces) : 0;
          const wNum = typeof item.widthInches === 'number' ? item.widthInches : parseFloat(item.widthInches as string) || 0;
          const isPlank = !isSheetModal && !isModalCftRftOnly && wNum >= 7;
          return (
            <div
              className="modal-backdrop"
              style={{
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.68)',
                zIndex: 99999,
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'center',
                padding: '0.65rem',
                paddingTop: 'calc(env(safe-area-inset-top, 0px) + 0.85rem)',
                overflowY: 'auto'
              }}
              onClick={(e) => {
                if (e.target === e.currentTarget) setEditPriceRowIndex(null);
              }}
            >
              <div
                style={{
                  backgroundColor: '#ffffff',
                  borderRadius: '16px',
                  padding: '1rem 1.15rem',
                  maxWidth: '400px',
                  width: '100%',
                  boxShadow: '0 20px 40px -8px rgba(15, 23, 42, 0.35), 0 0 0 1px rgba(255, 255, 255, 0.9) inset',
                  border: '1.5px solid var(--border-medium)',
                  marginTop: '0',
                  marginBottom: '2rem'
                }}
              >
                {/* Header */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                  <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: 'var(--primary-900)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <Pencil size={16} style={{ color: 'var(--primary-700)' }} />
                    Edit Price — Row #{item.serialNumber}
                  </h3>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setEditPriceRowIndex(null)}
                    style={{ padding: '4px', minWidth: 0, width: '28px', height: '28px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <X size={18} />
                  </button>
                </div>

                {/* Row Specs summary banner */}
                <div style={{
                  backgroundColor: 'var(--bg-subtle, #faf7f2)',
                  border: '1px solid var(--border-light, #e8dfd3)',
                  borderRadius: '8px',
                  padding: '0.6rem 0.75rem',
                  marginBottom: '1rem',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}>
                  <div>
                    <div style={{ fontWeight: 800, color: 'var(--primary-900)', fontSize: '0.85rem' }}>
                      {item.woodType || 'Timber'}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      {isSheetModal
                        ? `${item.itemCategory === 'plywood' ? '8 × 4' : (item.boardSize || `8 × ${item.widthInches}`)} (${item.brand || ''}) • ${item.pieces} pcs`
                        : `${item.lengthFeet}′ × ${item.widthInches}″ × ${item.thicknessInches}″ • ${item.pieces} pcs`}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 800, color: 'var(--primary-700)', fontSize: '0.85rem' }}>
                      {priceModalUnit === 'PCS'
                        ? `${item.pieces} PCS`
                        : priceModalUnit === 'RFT'
                          ? `${modalRftVal.toFixed(2)} RFT`
                          : (priceModalUnit === 'SQFT' && !isModalCftRftOnly)
                            ? `${item.sqft.toFixed(2)} SQFT`
                            : `${item.cft.toFixed(3)} CFT`}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      {isSheetModal
                        ? (priceModalUnit === 'PCS' ? `(${item.sqft.toFixed(2)} SQFT)` : `(${item.pieces} pcs)`)
                        : isModalCftRftOnly
                          ? (priceModalUnit === 'RFT' ? `(${item.cft.toFixed(3)} CFT)` : `(${modalRftVal.toFixed(2)} RFT)`)
                          : (priceModalUnit === 'SQFT' ? `(${item.cft.toFixed(3)} CFT)` : `(${item.sqft.toFixed(2)} SQFT)`)}
                    </div>
                  </div>
                </div>

                {/* Unit Switcher */}
                <div style={{ marginBottom: '1rem' }}>
                  <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '0.35rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Pricing Unit:
                  </label>
                  {isSheetModal ? (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                      <button
                        type="button"
                        onClick={() => handlePriceModalUnitChange('SQFT')}
                        style={{
                          padding: '0.55rem',
                          borderRadius: '6px',
                          border: priceModalUnit === 'SQFT' ? '2px solid var(--primary-700)' : '1px solid var(--border-medium)',
                          backgroundColor: priceModalUnit === 'SQFT' ? 'var(--primary-100, #f8efe2)' : '#fff',
                          color: priceModalUnit === 'SQFT' ? 'var(--primary-900)' : 'var(--text-main)',
                          fontWeight: 800,
                          fontSize: '0.82rem',
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: '2px'
                        }}
                      >
                        <span>Price per SQFT</span>
                        <span style={{ fontSize: '0.68rem', fontWeight: 600, color: 'var(--text-muted)' }}>₹ / SQFT</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePriceModalUnitChange('PCS')}
                        style={{
                          padding: '0.55rem',
                          borderRadius: '6px',
                          border: priceModalUnit === 'PCS' ? '2px solid var(--primary-700)' : '1px solid var(--border-medium)',
                          backgroundColor: priceModalUnit === 'PCS' ? 'var(--primary-100, #f8efe2)' : '#fff',
                          color: priceModalUnit === 'PCS' ? 'var(--primary-900)' : 'var(--text-main)',
                          fontWeight: 800,
                          fontSize: '0.82rem',
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: '2px'
                        }}
                      >
                        <span>Price per Piece</span>
                        <span style={{ fontSize: '0.68rem', fontWeight: 600, color: 'var(--text-muted)' }}>₹ / PCS</span>
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: isModalCftRftOnly ? '1fr 1fr' : (isRftEligibleModal ? '1fr 1fr 1fr' : '1fr 1fr'), gap: '0.5rem' }}>
                      <button
                        type="button"
                        onClick={() => handlePriceModalUnitChange('CFT')}
                        style={{
                          padding: '0.55rem',
                          borderRadius: '6px',
                          border: priceModalUnit === 'CFT' ? '2px solid var(--primary-700)' : '1px solid var(--border-medium)',
                          backgroundColor: priceModalUnit === 'CFT' ? 'var(--primary-100, #f8efe2)' : '#fff',
                          color: priceModalUnit === 'CFT' ? 'var(--primary-900)' : 'var(--text-main)',
                          fontWeight: 800,
                          fontSize: '0.82rem',
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: '2px'
                        }}
                      >
                        <span>Rate in CFT</span>
                        <span style={{ fontSize: '0.68rem', fontWeight: 600, color: 'var(--text-muted)' }}>₹ / CFT</span>
                      </button>
                      {!isModalCftRftOnly && (
                        <button
                          type="button"
                          onClick={() => handlePriceModalUnitChange('SQFT')}
                          style={{
                            padding: '0.55rem',
                            borderRadius: '6px',
                            border: priceModalUnit === 'SQFT' ? '2px solid var(--primary-700)' : '1px solid var(--border-medium)',
                            backgroundColor: priceModalUnit === 'SQFT' ? 'var(--primary-100, #f8efe2)' : '#fff',
                            color: priceModalUnit === 'SQFT' ? 'var(--primary-900)' : 'var(--text-main)',
                            fontWeight: 800,
                            fontSize: '0.82rem',
                            cursor: 'pointer',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: '2px'
                          }}
                        >
                          <span>Rate in SQFT {isPlank ? '⚡' : ''}</span>
                          <span style={{ fontSize: '0.68rem', fontWeight: 600, color: 'var(--text-muted)' }}>₹ / SQFT</span>
                        </button>
                      )}
                      {isRftEligibleModal && (
                        <button
                          type="button"
                          onClick={() => handlePriceModalUnitChange('RFT')}
                          style={{
                            padding: '0.55rem',
                            borderRadius: '6px',
                            border: priceModalUnit === 'RFT' ? '2px solid var(--primary-700)' : '1px solid var(--border-medium)',
                            backgroundColor: priceModalUnit === 'RFT' ? 'var(--primary-100, #f8efe2)' : '#fff',
                            color: priceModalUnit === 'RFT' ? 'var(--primary-900)' : 'var(--text-main)',
                            fontWeight: 800,
                            fontSize: '0.82rem',
                            cursor: 'pointer',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: '2px'
                          }}
                        >
                          <span>Rate in RFT</span>
                          <span style={{ fontSize: '0.68rem', fontWeight: 600, color: 'var(--text-muted)' }}>₹ / RFT</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Rate input & Presets */}
                <div style={{ marginBottom: '1rem' }}>
                  <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '0.35rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Rate (₹ per {priceModalUnit}):
                  </label>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <span style={{ position: 'absolute', left: '0.75rem', fontWeight: 800, color: 'var(--text-muted)', fontSize: '1rem' }}>₹</span>
                    <input
                      type="number"
                      step="any"
                      inputMode="decimal"
                      className="calc-input"
                      value={priceModalRate}
                      onChange={(e) => handlePriceModalRateChange(e.target.value)}
                      placeholder=""
                      style={{
                        width: '100%',
                        paddingLeft: '1.8rem',
                        fontSize: '1.05rem',
                        fontWeight: 800,
                        color: 'var(--primary-900)',
                        textAlign: 'left'
                      }}
                    />
                  </div>

                  {/* Quick preset chips */}
                  <div style={{ display: 'flex', gap: '0.35rem', marginTop: '0.45rem', flexWrap: 'wrap' }}>
                    {(priceModalUnit === 'PCS'
                      ? ['1500', '2000', '2500', '3000', '3500']
                      : priceModalUnit === 'RFT'
                        ? ['10', '15', '20', '25', '35']
                        : priceModalUnit === 'SQFT'
                          ? ['80', '100', '120', '150', '180']
                          : ['900', '1000', '1200', '1400', '1600']
                    ).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handlePriceModalRateChange(preset)}
                        style={{
                          padding: '2px 8px',
                          fontSize: '0.7rem',
                          fontWeight: 700,
                          borderRadius: '4px',
                          border: priceModalRate === preset ? '1.5px solid var(--primary-700)' : '1px solid var(--border-medium)',
                          backgroundColor: priceModalRate === preset ? 'var(--primary-200)' : 'var(--bg-subtle)',
                          color: 'var(--text-main)',
                          cursor: 'pointer'
                        }}
                      >
                        ₹{preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Total Amount Override Input */}
                <div style={{ marginBottom: '1.25rem' }}>
                  <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '0.35rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Total Row Amount (₹):
                  </label>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <span style={{ position: 'absolute', left: '0.75rem', fontWeight: 800, color: 'var(--text-muted)', fontSize: '1rem' }}>₹</span>
                    <input
                      type="number"
                      step="any"
                      inputMode="decimal"
                      className="calc-input"
                      value={priceModalAmount}
                      onChange={(e) => handlePriceModalAmountChange(e.target.value)}
                      placeholder=""
                      style={{
                        width: '100%',
                        paddingLeft: '1.8rem',
                        fontSize: '1.05rem',
                        fontWeight: 900,
                        color: 'var(--primary-900)',
                        backgroundColor: 'var(--bg-subtle, #faf7f2)',
                        textAlign: 'left'
                      }}
                    />
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '0.3rem' }}>
                    Auto-calculates rate or enter a flat custom amount.
                  </div>
                </div>

                {/* Modal Action Buttons */}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setEditPriceRowIndex(null)}
                    style={{ padding: '0.45rem 0.85rem' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleSavePriceModal}
                    style={{ fontWeight: 800, padding: '0.45rem 1rem' }}
                  >
                    Save &amp; Apply Price
                  </button>
                </div>
              </div>
            </div>
          );
        })(),
        document.body
      )}

      {/* Delete Row Confirmation Modal */}
      <ConfirmModal
        isOpen={deleteRowIndex !== null && Boolean(items[deleteRowIndex])}
        title="Delete Measurement Row?"
        message={(() => {
          const row = deleteRowIndex !== null ? items[deleteRowIndex] : null;
          if (!row) return 'Are you sure you want to remove this row?';
          const species = row.woodType || 'Timber';
          const pcs = row.pieces || 0;
          const isSheet = row.itemCategory === 'plywood' || row.itemCategory === 'ready_board';
          const dimText = isSheet
            ? row.boardSize || (row.itemCategory === 'plywood' ? '8 × 4' : '')
            : `${row.lengthFeet}' × ${row.widthInches}" × ${row.thicknessInches}"`;
          return `Are you sure you want to delete Row #${row.serialNumber} (${species}${dimText ? ` — ${dimText}` : ''}, ${pcs} pcs)?`;
        })()}
        confirmLabel="Delete Row"
        isDestructive={true}
        onConfirm={confirmDeleteRow}
        onCancel={() => setDeleteRowIndex(null)}
      />

      {/* Shared Wood Species Datalist */}
      <datalist id="wood-options-list">
        {WOOD_SPECIES_OPTIONS.filter((s) => !s.includes('Other')).map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </div>
  );
};
