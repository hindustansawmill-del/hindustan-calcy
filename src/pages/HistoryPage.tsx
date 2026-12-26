import React, { useState, useEffect, useRef, useMemo, useCallback, lazy, Suspense } from 'react';
import {
  Search,
  Calendar,
  Clock,
  User,
  Plus,
  FileDown,
  Trash2,
  ExternalLink,
  Edit2,
  Filter,
  FileSpreadsheet,
  FileText,
  CheckSquare,
  Square,
  Share2,
  Upload,
  RotateCcw,
  QrCode,
  MessageCircle,
  X,
  CircleDot,
  Scissors,
  Eye,
  Printer,
  IndianRupee,
  Truck
} from 'lucide-react';
import type { MeasurementSheet, BusinessSettings } from '../types';
import { dbService } from '../services/db';
import { formatCompact, formatValue, formatInvoiceTimestamp, extractWhatsAppDigits } from '../utils/calculator';
import { getRoundLogSheetVolume, isRoundLogSheet } from '../utils/roundLogCalculator';
import { formatIndianCurrency } from '../utils/indianNumberWords';
import { useAuth } from '../contexts/AuthContext';
import { ConfirmModal } from '../components/ConfirmModal';
import { RecordPaymentModal } from '../components/RecordPaymentModal';
import { PAYMENT_QR_BASE64 } from '../utils/paymentQrBase64';
import { useIsMobile } from '../utils/mobileViewport';
import { resolveEffectiveDispatchStatus } from '../utils/sheetSerialization';

const ProformaInvoiceModal = lazy(() =>
  import('../components/ProformaInvoiceModal').then((m) => ({ default: m.ProformaInvoiceModal }))
);
import {
  copyImageDataUrlToClipboard,
  dataUrlToFile,
  generateUpiQrDataUrl,
  processBrandImageUpload,
  resolveBusinessSettings
} from '../utils/businessSettings';

interface HistoryPageProps {
  activeVoucherView?: 'sales' | 'purchase';
  onSwitchVoucherView?: (voucherType: 'sales' | 'purchase') => void;
  onOpenSheet: (sheet: MeasurementSheet, initialStep?: 6 | 8) => void;
  onNewSheet: (logType?: 'cut' | 'round', voucherType?: 'sales' | 'purchase') => void;
  onNewMeasurementSheet?: (logType?: 'cut' | 'round', voucherType?: 'sales' | 'purchase') => void;
  onSheetUpdated?: (sheet: MeasurementSheet) => void;
  businessSettings?: BusinessSettings;
  onUpdateSettings?: (settings: BusinessSettings) => void;
}

interface PaymentConfirmPromptState {
  sheet: MeasurementSheet;
  phone: string;
  amount: string;
  billTotal: number;
  upiId: string;
  scannerDataUrl: string;
  defaultScannerUrl: string;
  saveAsDefault: boolean;
  sending: boolean;
  generatingQr: boolean;
  error?: string;
}

export const HistoryPage: React.FC<HistoryPageProps> = ({
  activeVoucherView,
  onSwitchVoucherView,
  onOpenSheet,
  onNewSheet,
  onNewMeasurementSheet,
  onSheetUpdated,
  businessSettings,
  onUpdateSettings
}) => {
  const { user } = useAuth();
  const isMobileViewport = useIsMobile(768);
  const [sheets, setSheets] = useState<MeasurementSheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterOption, setFilterOption] = useState<'all' | 'confirmed' | 'to_dispatch' | 'dispatched' | 'unconfirmed' | 'today' | 'week' | 'month'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'cft_desc' | 'pieces_desc'>('newest');
  const [visibleLimit, setVisibleLimit] = useState<number>(30);
  const [sheetLogType, setSheetLogType] = useState<'cut' | 'round'>('cut');
  const [voucherFilter, setVoucherFilter] = useState<'all' | 'sales' | 'purchase'>('all');
  const effectiveVoucherFilter: 'all' | 'sales' | 'purchase' = activeVoucherView || voucherFilter;

  const [sheetToDelete, setSheetToDelete] = useState<MeasurementSheet | null>(null);
  const [sheetToUnconfirm, setSheetToUnconfirm] = useState<MeasurementSheet | null>(null);
  const [paymentSheet, setPaymentSheet] = useState<MeasurementSheet | null>(null);
  const [editingSheet, setEditingSheet] = useState<{ id: string; name: string } | null>(null);
  const [proformaSheet, setProformaSheet] = useState<MeasurementSheet | null>(null);
  const [sharingId, setSharingId] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const [paymentPrompt, setPaymentPrompt] = useState<PaymentConfirmPromptState | null>(null);
  const scannerFileInputRef = useRef<HTMLInputElement | null>(null);

  const uniformCardBtnStyle: React.CSSProperties = {
    width: '100%',
    height: '36px',
    padding: '0 0.45rem',
    fontSize: '0.76rem',
    fontWeight: 700,
    borderRadius: '8px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.28rem',
    whiteSpace: 'nowrap',
    boxSizing: 'border-box'
  };

  const uniformTableIconBtnStyle: React.CSSProperties = {
    width: '32px',
    height: '32px',
    padding: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: '6px'
  };

  const handleSharePdf = async (sheet: MeasurementSheet) => {
    setSharingId(sheet.id);
    setShareNotice(null);
    try {
      const full = await loadFullSheet(sheet);
      if (!full) return;
      const { shareInvoicePdfFile } = await import('../utils/exportPdf');
      const res = await shareInvoicePdfFile(
        full,
        businessSettings,
        full.proformaExportData,
        full.sheetMode === 'measurement' ? 'measurement' : 'proforma'
      );
      if (res.status === 'downloaded') {
        setShareNotice(`PDF "${res.filename}" downloaded — you can attach and send it directly.`);
        setTimeout(() => setShareNotice(null), 5000);
      }
    } finally {
      setSharingId(null);
    }
  };

  const loadFullSheet = async (summary: MeasurementSheet): Promise<MeasurementSheet | null> => {
    const full = await dbService.getSheetById(
      summary.id,
      user?.id || summary.userId || 'guest',
      user?.role || 'admin'
    );
    if (full) return full;
    if ((summary.items && summary.items.length > 0) || summary.totalEntries === 0) {
      return summary;
    }
    alert('Could not load measurement rows from the database. Please check your connection and try again.');
    return null;
  };

  const handleUpdateFromProforma = async (updated: Partial<MeasurementSheet>) => {
    if (!proformaSheet) return;
    const merged: MeasurementSheet = {
      ...proformaSheet,
      ...updated,
      updatedAt: new Date().toISOString()
    };
    try {
      const res = await dbService.saveSheet(merged, user?.id || 'guest');
      setProformaSheet(res.sheet);
      setSheets(prev => prev.map(s => s.id === res.sheet.id ? res.sheet : s));
      onSheetUpdated?.(res.sheet);
    } catch (e) {
      console.warn('Failed to save updated proforma sheet:', e);
    }
  };

  const loadSheets = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    const uid = user?.id || 'guest';
    const role = user?.role;
    const data = await dbService.getSheets(uid, role);
    setSheets(data);
    if (showSpinner) setLoading(false);
  }, [user]);

  useEffect(() => {
    loadSheets(true);
    const onCloudUpdate = () => {
      loadSheets(false);
    };
    window.addEventListener('timberpro_cloud_sheets_updated', onCloudUpdate);
    return () => {
      window.removeEventListener('timberpro_cloud_sheets_updated', onCloudUpdate);
    };
  }, [loadSheets]);

  const applyConfirmedStatus = async (sheetId: string, newStatus: boolean) => {
    const uid = user?.id || 'guest';
    const target = await dbService.getSheetById(sheetId, uid, user?.role || 'admin');
    if (!target) {
      alert('Unable to load full sheet details to update status. Please try again.');
      return;
    }
    setSheets((prev) =>
      prev.map((s) => (s.id === sheetId ? { ...s, isConfirmed: newStatus } : s))
    );
    const res = await dbService.saveSheet({ ...target, isConfirmed: newStatus }, uid);
    setSheets((prev) =>
      prev.map((s) => (s.id === res.sheet.id ? res.sheet : s))
    );
    onSheetUpdated?.(res.sheet);

    if (newStatus) {
      const biz = resolveBusinessSettings(businessSettings);
      const defaultScannerUrl = biz.upiQrDataUrl || PAYMENT_QR_BASE64;
      const grandTotal = res.sheet.finalGrandTotal ?? res.sheet.proformaExportData?.finalGrandTotal ?? 0;
      const advance = res.sheet.advanceAmount ?? res.sheet.proformaExportData?.advanceAmount ?? 0;
      const billBalance = Math.max(0, Math.round((grandTotal - advance) * 100) / 100);
      setPaymentPrompt({
        sheet: res.sheet,
        phone: (res.sheet.customerPhone || res.sheet.consigneePhone || '').trim(),
        amount: billBalance > 0 ? String(billBalance) : '',
        billTotal: billBalance,
        upiId: (res.sheet.proformaExportData?.upiId as string) || biz.upiId || '',
        scannerDataUrl: (res.sheet.proformaExportData?.upiQrDataUrl as string) || defaultScannerUrl,
        defaultScannerUrl,
        saveAsDefault: false,
        sending: false,
        generatingQr: false
      });
    }
  };

  const formatShortDispatchDate = (isoDate?: string): string => {
    if (!isoDate) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
    if (!m) return isoDate;
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthName = months[Math.max(0, Math.min(11, parseInt(m[2], 10) - 1))];
    return `${parseInt(m[3], 10)} ${monthName}`;
  };

  const handleToggleDispatchStatus = async (sheet: MeasurementSheet) => {
    const currentEffective = resolveEffectiveDispatchStatus(sheet);
    const nextStatus = currentEffective === 'pending' ? 'dispatched' : 'pending';
    const nextDispatchedAt = nextStatus === 'dispatched' ? new Date().toISOString() : undefined;
    const nextExpectedDate = nextStatus === 'dispatched' ? undefined : sheet.expectedDispatchDate;
    const optimistic: MeasurementSheet = {
      ...sheet,
      dispatchStatus: nextStatus,
      dispatchedAt: nextDispatchedAt,
      expectedDispatchDate: nextExpectedDate
    };
    setSheets((prev) => prev.map((s) => (s.id === sheet.id ? optimistic : s)));
    try {
      const full = await loadFullSheet(sheet);
      if (!full) return;
      const updatedPayload: MeasurementSheet = {
        ...full,
        dispatchStatus: nextStatus,
        dispatchedAt: nextDispatchedAt,
        expectedDispatchDate: nextExpectedDate
      };
      const res = await dbService.saveSheet(updatedPayload, user?.id || 'guest');
      setSheets((prev) => prev.map((s) => (s.id === sheet.id ? res.sheet : s)));
      onSheetUpdated?.(res.sheet);
    } catch {
      setSheets((prev) => prev.map((s) => (s.id === sheet.id ? sheet : s)));
    }
  };

  const handleToggleConfirmed = async (sheetId: string, currentStatus?: boolean) => {
    if (currentStatus) {
      const targetSummary = sheets.find((s) => s.id === sheetId);
      if (targetSummary) {
        setSheetToUnconfirm(targetSummary);
      }
      return;
    }
    await applyConfirmedStatus(sheetId, true);
  };

  const confirmUnconfirmOrder = async () => {
    if (!sheetToUnconfirm) return;
    const targetId = sheetToUnconfirm.id;
    setSheetToUnconfirm(null);
    await applyConfirmedStatus(targetId, false);
  };

  const persistPaymentScannerSnapshot = async (promptState: PaymentConfirmPromptState): Promise<MeasurementSheet> => {
    const biz = resolveBusinessSettings(businessSettings);
    const uid = user?.id || 'guest';
    const trimmedPhone = promptState.phone.trim();
    const trimmedUpi = promptState.upiId.trim();
    const customQrToPersist =
      promptState.scannerDataUrl && promptState.scannerDataUrl !== PAYMENT_QR_BASE64
        ? promptState.scannerDataUrl
        : undefined;

    if (promptState.saveAsDefault && onUpdateSettings) {
      onUpdateSettings({
        ...biz,
        upiId: trimmedUpi || biz.upiId,
        upiQrDataUrl: customQrToPersist || ''
      });
    }

    const updatedSheet: MeasurementSheet = {
      ...promptState.sheet,
      customerPhone: trimmedPhone || promptState.sheet.customerPhone,
      isConfirmed: true,
      proformaExportData: {
        ...(promptState.sheet.proformaExportData || {}),
        buyerPhone: trimmedPhone || promptState.sheet.proformaExportData?.buyerPhone || '',
        upiId: trimmedUpi || biz.upiId,
        upiQrDataUrl: customQrToPersist,
        sellerCompanyName: biz.companyName,
        bankHolder: promptState.sheet.proformaExportData?.bankHolder || biz.bankAccountHolder,
        bankName: promptState.sheet.proformaExportData?.bankName || biz.bankName,
        bankAccountNo: promptState.sheet.proformaExportData?.bankAccountNo || biz.bankAccountNo,
        bankIfsc: promptState.sheet.proformaExportData?.bankIfsc || biz.bankBranchIfsc
      }
    };

    const res = await dbService.saveSheet(updatedSheet, uid);
    setSheets((prev) => prev.map((s) => (s.id === res.sheet.id ? res.sheet : s)));
    onSheetUpdated?.(res.sheet);
    return res.sheet;
  };

  const handleScannerImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !paymentPrompt) return;
    try {
      const dataUrl = await processBrandImageUpload(file, {
        maxDim: 420,
        squareFit: true,
        preserveTransparency: false
      });
      setPaymentPrompt((prev) => (prev ? { ...prev, scannerDataUrl: dataUrl, error: undefined } : prev));
    } catch (err: any) {
      setPaymentPrompt((prev) =>
        prev ? { ...prev, error: err?.message || 'Failed to read scanner image.' } : prev
      );
    } finally {
      if (scannerFileInputRef.current) scannerFileInputRef.current.value = '';
    }
  };

  const handleGenerateConfirmQr = async () => {
    if (!paymentPrompt) return;
    const upi = paymentPrompt.upiId.trim();
    if (!upi) {
      setPaymentPrompt({ ...paymentPrompt, error: 'Please enter your UPI ID first to generate QR.' });
      return;
    }
    const biz = resolveBusinessSettings(businessSettings);
    const parsedAmt = parseFloat(paymentPrompt.amount);
    const amt = !isNaN(parsedAmt) && parsedAmt > 0 ? parsedAmt : undefined;
    setPaymentPrompt({ ...paymentPrompt, generatingQr: true, error: undefined });
    try {
      const qr = await generateUpiQrDataUrl(upi, biz.companyName, amt);
      setPaymentPrompt((prev) => (prev ? { ...prev, scannerDataUrl: qr, generatingQr: false } : prev));
    } catch (err: any) {
      setPaymentPrompt((prev) =>
        prev ? { ...prev, generatingQr: false, error: err?.message || 'Could not generate UPI QR.' } : prev
      );
    }
  };

  const buildUpiOnlyMessage = (upi: string, amountStr: string): string => {
    const parsedAmt = parseFloat(amountStr);
    const hasCustomAmt = !isNaN(parsedAmt) && parsedAmt > 0;
    return [
      hasCustomAmt ? `Amount: ₹${formatIndianCurrency(parsedAmt)}` : '',
      upi ? `UPI ID: ${upi}` : ''
    ]
      .filter(Boolean)
      .join('\n');
  };

  const handleSendWhatsAppPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentPrompt) return;
    const digits = extractWhatsAppDigits(paymentPrompt.phone);
    if (!digits) {
      setPaymentPrompt({ ...paymentPrompt, error: 'Please enter a valid 10-digit mobile number.' });
      return;
    }
    const upi = paymentPrompt.upiId.trim();
    if (!upi) {
      setPaymentPrompt({ ...paymentPrompt, error: 'Please enter your UPI ID (PhonePe / GPay).' });
      return;
    }

    setPaymentPrompt({ ...paymentPrompt, sending: true, error: undefined });
    try {
      const savedSheet = await persistPaymentScannerSnapshot(paymentPrompt);
      const parsedAmt = parseFloat(paymentPrompt.amount);
      const hasCustomAmt = !isNaN(parsedAmt) && parsedAmt > 0;
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const amtQuery = hasCustomAmt ? `&amt=${encodeURIComponent(String(parsedAmt))}` : '&amt=open';
      const qrLink = `${origin}/?invoice=${encodeURIComponent(savedSheet.id)}&qr=1${amtQuery}`;

      const message = [
        hasCustomAmt ? `Amount: ₹${formatIndianCurrency(parsedAmt)}` : '',
        upi ? `UPI ID: ${upi}` : '',
        `UPI QR Code: ${qrLink}`
      ]
        .filter(Boolean)
        .join('\n');

      const waUrl = `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
      setPaymentPrompt(null);

      const isMobile = /Android|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || '');
      if (isMobile) {
        window.location.href = waUrl;
      } else {
        const opened = window.open(waUrl, '_blank', 'noopener,noreferrer');
        if (!opened) {
          window.location.href = waUrl;
        }
      }
    } catch (err: any) {
      setPaymentPrompt((prev) =>
        prev ? { ...prev, sending: false, error: err?.message || 'Failed to prepare payment request.' } : prev
      );
    }
  };

  const handleShareScannerImage = async () => {
    if (!paymentPrompt) return;
    setPaymentPrompt({ ...paymentPrompt, sending: true, error: undefined });
    try {
      const savedSheet = await persistPaymentScannerSnapshot(paymentPrompt);
      const biz = resolveBusinessSettings(businessSettings);
      const upi = paymentPrompt.upiId.trim() || biz.upiId || '';
      const customerLabel = (savedSheet.customerName || savedSheet.consigneeName || 'Customer').trim();
      const qrFile = dataUrlToFile(paymentPrompt.scannerDataUrl, `${customerLabel}_payment_scanner`);
      const shareText = buildUpiOnlyMessage(upi, paymentPrompt.amount);

      if (qrFile && typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [qrFile] })) {
        try {
          await navigator.share({
            files: [qrFile],
            title: `${biz.companyName} - Payment QR`,
            text: shareText
          });
          setPaymentPrompt(null);
          return;
        } catch (err: any) {
          if (err?.name === 'AbortError') {
            setPaymentPrompt((prev) => (prev ? { ...prev, sending: false } : prev));
            return;
          }
        }
      }

      // Desktop / non-file-share fallback: copy QR to clipboard + download image cleanly
      const copiedQr = await copyImageDataUrlToClipboard(paymentPrompt.scannerDataUrl);
      if (typeof document !== 'undefined') {
        const a = document.createElement('a');
        a.href = paymentPrompt.scannerDataUrl;
        a.download = qrFile?.name || 'payment-scanner.jpg';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
      setShareNotice(
        copiedQr
          ? `QR copied & downloaded (${shareText.replace('\n', ' • ')}) — paste or attach in WhatsApp.`
          : `QR downloaded (${shareText.replace('\n', ' • ')}) — attach it to send.`
      );
      setTimeout(() => setShareNotice(null), 6000);
      setPaymentPrompt(null);
    } catch (err: any) {
      setPaymentPrompt((prev) =>
        prev ? { ...prev, sending: false, error: err?.message || 'Failed to share scanner image.' } : prev
      );
    }
  };

  const confirmDelete = async () => {
    if (!sheetToDelete) return;
    const uid = user?.id || 'guest';
    await dbService.deleteSheet(sheetToDelete.id, uid);
    setSheetToDelete(null);
    loadSheets();
  };

  const handleRenameSubmit = async (sheetId: string, newName: string) => {
    if (!newName.trim()) return;
    const uid = user?.id || 'guest';
    const sheet = await dbService.getSheetById(sheetId, uid, user?.role || 'admin');
    if (sheet) {
      sheet.sheetName = newName.trim();
      const res = await dbService.saveSheet(sheet, uid);
      onSheetUpdated?.(res.sheet);
      setEditingSheet(null);
      loadSheets();
    }
  };

  const { cutSheets, roundSheets } = useMemo(() => {
    const cut: MeasurementSheet[] = [];
    const round: MeasurementSheet[] = [];
    for (const s of sheets) {
      if (activeVoucherView) {
        const sheetVoucher = s.voucherType === 'purchase' ? 'purchase' : 'sales';
        if (sheetVoucher !== activeVoucherView) continue;
      }
      if (isRoundLogSheet(s)) round.push(s);
      else cut.push(s);
    }
    return { cutSheets: cut, roundSheets: round };
  }, [sheets, activeVoucherView]);

  const activeCategorySheets = sheetLogType === 'round' ? roundSheets : cutSheets;

  const { confirmedCount, toDispatchCount, dispatchedCount, pendingCount, salesCount, purchaseCount, scopedTotalCount } = useMemo(() => {
    let confirmed = 0;
    let toDispatch = 0;
    let dispatched = 0;
    let sales = 0;
    let purchase = 0;
    for (const s of activeCategorySheets) {
      const isPurch = (s.voucherType || 'sales') === 'purchase';
      if (isPurch) purchase++;
      else sales++;
      if (effectiveVoucherFilter === 'all' || (effectiveVoucherFilter === 'purchase' ? isPurch : !isPurch)) {
        if (s.isConfirmed) {
          confirmed++;
          if (resolveEffectiveDispatchStatus(s) === 'pending') toDispatch++;
          else dispatched++;
        }
      }
    }
    const scopedTotal =
      effectiveVoucherFilter === 'all'
        ? activeCategorySheets.length
        : effectiveVoucherFilter === 'purchase'
          ? purchase
          : sales;
    return {
      confirmedCount: confirmed,
      toDispatchCount: toDispatch,
      dispatchedCount: dispatched,
      pendingCount: scopedTotal - confirmed,
      salesCount: sales,
      purchaseCount: purchase,
      scopedTotalCount: scopedTotal
    };
  }, [activeCategorySheets, effectiveVoucherFilter]);

  // Filter & sort sheets (memoized so typing/toggling never re-sorts unnecessarily)
  const sortedSheets = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];
    const q = searchQuery.toLowerCase();

    const filtered = activeCategorySheets.filter((sheet) => {
      if (effectiveVoucherFilter !== 'all') {
        const sheetVoucher = sheet.voucherType === 'purchase' ? 'purchase' : 'sales';
        if (sheetVoucher !== effectiveVoucherFilter) return false;
      }

      if (q) {
        const matchesSearch =
          sheet.sheetName.toLowerCase().includes(q) ||
          (sheet.customerName && sheet.customerName.toLowerCase().includes(q)) ||
          (sheet.createdByName && sheet.createdByName.toLowerCase().includes(q)) ||
          (sheet.projectName && sheet.projectName.toLowerCase().includes(q)) ||
          (sheet.referenceNumber && sheet.referenceNumber.toLowerCase().includes(q));
        if (!matchesSearch) return false;
      }

      if (filterOption === 'confirmed') return Boolean(sheet.isConfirmed);
      if (filterOption === 'to_dispatch') return resolveEffectiveDispatchStatus(sheet) === 'pending';
      if (filterOption === 'dispatched') return resolveEffectiveDispatchStatus(sheet) === 'dispatched';
      if (filterOption === 'unconfirmed') return !sheet.isConfirmed;

      if (filterOption === 'today') {
        return sheet.measurementDate === todayStr;
      } else if (filterOption === 'week') {
        const diffDays = (now.getTime() - new Date(sheet.measurementDate).getTime()) / (1000 * 3600 * 24);
        return diffDays <= 7;
      } else if (filterOption === 'month') {
        const diffDays = (now.getTime() - new Date(sheet.measurementDate).getTime()) / (1000 * 3600 * 24);
        return diffDays <= 30;
      }

      return true;
    });

    const getCreatedMs = (s: MeasurementSheet) => {
      const raw = s.invoiceStartedAt || s.createdAt || s.updatedAt || '';
      const ms = raw ? new Date(raw).getTime() : 0;
      return Number.isFinite(ms) ? ms : 0;
    };

    return [...filtered].sort((a, b) => {
      if (sortBy === 'newest') {
        return getCreatedMs(b) - getCreatedMs(a);
      }
      if (sortBy === 'oldest') {
        return getCreatedMs(a) - getCreatedMs(b);
      }
      if (sortBy === 'cft_desc') {
        return (b.totalCft || 0) - (a.totalCft || 0);
      }
      if (sortBy === 'pieces_desc') {
        return (b.totalPieces || 0) - (a.totalPieces || 0);
      }
      return 0;
    });
  }, [activeCategorySheets, searchQuery, filterOption, effectiveVoucherFilter, sortBy]);

  const visibleSheets = useMemo(
    () => (searchQuery.trim() ? sortedSheets : sortedSheets.slice(0, visibleLimit)),
    [sortedSheets, searchQuery, visibleLimit]
  );

  return (
    <div className="history-page-wrap" style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      {/* Header and Controls Card */}
      <div className="card history-header-card">
        <div className="history-header-top">
          <div style={{ minWidth: 0 }}>
            <h2 className="history-page-title">
              {activeVoucherView === 'purchase'
                ? (sheetLogType === 'round' ? 'Purchase — Round Log Sheets' : 'Purchase — Timber Sheets')
                : activeVoucherView === 'sales'
                  ? (sheetLogType === 'round' ? 'Sales — Round Log Sheets' : 'Sales — Timber Sheets')
                  : (sheetLogType === 'round' ? 'Round Log Sheet Records' : 'Measurement Sheet Records')}
            </h2>
            <p className="page-header-subtitle">
              {activeVoucherView === 'purchase'
                ? 'View, search, export, and reopen Purchase timber & round log entries'
                : activeVoucherView === 'sales'
                  ? 'View, search, export, and reopen Sales invoices & timber tally sheets'
                  : (sheetLogType === 'round'
                      ? 'Manage, search, export, and reopen your Round Log (Hoppus) sheets'
                      : 'Manage, search, export, and reopen your historical timber calculations')}
            </p>
          </div>

          <div className="history-controls-wrap">
            <div
              role="tablist"
              aria-label="Sheet Category Switcher"
              className="history-log-tabs"
            >
              <button
                type="button"
                role="tab"
                aria-selected={sheetLogType === 'cut'}
                className={`history-log-tab-btn ${sheetLogType === 'cut' ? 'active' : ''}`}
                onClick={() => {
                  setSheetLogType('cut');
                  setVisibleLimit(30);
                }}
              >
                <Scissors size={13} style={{ flexShrink: 0 }} />
                <span>Timber ({cutSheets.length})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={sheetLogType === 'round'}
                className={`history-log-tab-btn ${sheetLogType === 'round' ? 'active' : ''}`}
                onClick={() => {
                  setSheetLogType('round');
                  setVisibleLimit(30);
                }}
              >
                <CircleDot size={13} style={{ flexShrink: 0 }} />
                <span>Round Logs ({roundSheets.length})</span>
              </button>
            </div>

            <div className="history-cta-row">
              {onNewMeasurementSheet && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onNewMeasurementSheet(sheetLogType, activeVoucherView || (effectiveVoucherFilter === 'purchase' ? 'purchase' : 'sales'))}
                  style={{ fontWeight: 800 }}
                >
                  <Plus size={15} style={{ flexShrink: 0 }} /> <span>New Measure</span>
                </button>
              )}

              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onNewSheet(sheetLogType, activeVoucherView || (effectiveVoucherFilter === 'purchase' ? 'purchase' : 'sales'))}
              >
                <Plus size={15} style={{ flexShrink: 0 }} /> <span>{sheetLogType === 'round' ? 'New Round Log' : 'New Sheet'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Filter and Search Bar */}
        <div className="history-filter-bar">
          <div style={{ position: 'relative', flex: 1, minWidth: '200px' }}>
            <Search
              size={16}
              color="var(--text-subtle)"
              style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              type="text"
              placeholder="Search by Sheet Name, Customer, Project, or Ref No..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setVisibleLimit(30);
              }}
              style={{ paddingLeft: '2.25rem', paddingRight: searchQuery ? '2rem' : undefined, width: '100%' }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                title="Clear search"
                style={{
                  position: 'absolute',
                  right: '8px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  border: 'none',
                  background: 'transparent',
                  padding: '2px',
                  cursor: 'pointer',
                  color: 'var(--text-subtle)',
                  display: 'inline-flex',
                  alignItems: 'center'
                }}
              >
                <X size={15} />
              </button>
            )}
          </div>

          <div className="history-selects-row">
            {/* Quick Filter */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flex: 1 }}>
              <Filter size={14} color="var(--text-subtle)" />
              <select
                value={filterOption}
                onChange={(e) => {
                  setFilterOption(e.target.value as any);
                  setVisibleLimit(30);
                }}
                style={{ fontSize: '0.88rem', width: '100%' }}
              >
                <option value="all">All Dates</option>
                <option value="confirmed">✓ Confirmed Only</option>
                <option value="unconfirmed">Pending Only</option>
                <option value="today">Today</option>
                <option value="week">Past 7 Days</option>
                <option value="month">Past 30 Days</option>
              </select>
            </div>

            {/* Sorting */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flex: 1 }}>
              <select
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as any);
                  setVisibleLimit(30);
                }}
                style={{ fontSize: '0.88rem', width: '100%' }}
              >
                <option value="newest">Newest First</option>
                <option value="oldest">Oldest First</option>
                <option value="cft_desc">Highest CFT</option>
                <option value="pieces_desc">Highest Pieces</option>
              </select>
            </div>
          </div>
        </div>

        {/* Quick Filter Pills */}
        <div className="history-pills-bar">
          <div className="history-pills-group">
            <button
              type="button"
              className="btn btn-sm"
              style={{
                padding: '3px 9px',
                fontSize: '0.74rem',
                borderRadius: '20px',
                backgroundColor:
                  filterOption === 'all' && (activeVoucherView || effectiveVoucherFilter === 'all')
                    ? '#231710'
                    : '#f5f0e7',
                color:
                  filterOption === 'all' && (activeVoucherView || effectiveVoucherFilter === 'all')
                    ? '#ffffff'
                    : 'var(--text-muted)',
                borderColor:
                  filterOption === 'all' && (activeVoucherView || effectiveVoucherFilter === 'all')
                    ? '#231710'
                    : 'var(--border-medium)',
                fontWeight: filterOption === 'all' ? 800 : 600
              }}
              onClick={() => {
                setFilterOption('all');
                if (!activeVoucherView) setVoucherFilter('all');
                setVisibleLimit(30);
              }}
            >
              All ({scopedTotalCount})
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{
                padding: '3px 9px',
                fontSize: '0.74rem',
                borderRadius: '20px',
                backgroundColor: filterOption === 'confirmed' ? '#dcfce7' : '#f5f0e7',
                color: filterOption === 'confirmed' ? '#15803d' : 'var(--text-muted)',
                borderColor: filterOption === 'confirmed' ? '#86efac' : 'var(--border-medium)',
                fontWeight: filterOption === 'confirmed' ? 800 : 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px'
              }}
              onClick={() => {
                setFilterOption(filterOption === 'confirmed' ? 'all' : 'confirmed');
                setVisibleLimit(30);
              }}
            >
              <CheckSquare size={12} color={filterOption === 'confirmed' ? '#15803d' : 'var(--text-muted)'} />
              Confirmed ({confirmedCount})
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{
                padding: '3px 9px',
                fontSize: '0.74rem',
                borderRadius: '20px',
                backgroundColor: filterOption === 'to_dispatch' ? '#fef3c7' : '#f5f0e7',
                color: filterOption === 'to_dispatch' ? '#92400e' : 'var(--text-muted)',
                borderColor: filterOption === 'to_dispatch' ? '#f59e0b' : 'var(--border-medium)',
                fontWeight: filterOption === 'to_dispatch' ? 800 : 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px'
              }}
              onClick={() => {
                setFilterOption(filterOption === 'to_dispatch' ? 'all' : 'to_dispatch');
                setVisibleLimit(30);
              }}
            >
              <Truck size={12} color={filterOption === 'to_dispatch' ? '#92400e' : 'var(--text-muted)'} />
              To Dispatch ({toDispatchCount})
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{
                padding: '3px 9px',
                fontSize: '0.74rem',
                borderRadius: '20px',
                backgroundColor: filterOption === 'dispatched' ? '#dcfce7' : '#f5f0e7',
                color: filterOption === 'dispatched' ? '#166534' : 'var(--text-muted)',
                borderColor: filterOption === 'dispatched' ? '#86efac' : 'var(--border-medium)',
                fontWeight: filterOption === 'dispatched' ? 800 : 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px'
              }}
              onClick={() => {
                setFilterOption(filterOption === 'dispatched' ? 'all' : 'dispatched');
                setVisibleLimit(30);
              }}
            >
              <Truck size={12} color={filterOption === 'dispatched' ? '#166534' : 'var(--text-muted)'} />
              Dispatched ({dispatchedCount})
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{
                padding: '3px 9px',
                fontSize: '0.74rem',
                borderRadius: '20px',
                backgroundColor: filterOption === 'unconfirmed' ? '#e8dfd3' : '#f5f0e7',
                color: filterOption === 'unconfirmed' ? '#231710' : 'var(--text-muted)',
                borderColor: filterOption === 'unconfirmed' ? '#c8b8a4' : 'var(--border-medium)',
                fontWeight: filterOption === 'unconfirmed' ? 800 : 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px'
              }}
              onClick={() => {
                setFilterOption(filterOption === 'unconfirmed' ? 'all' : 'unconfirmed');
                setVisibleLimit(30);
              }}
            >
              <Clock size={12} color={filterOption === 'unconfirmed' ? '#231710' : 'var(--text-muted)'} />
              Pending ({pendingCount})
            </button>
          </div>

          {!activeVoucherView && (
            <div className="history-pills-group">
              <button
                type="button"
                className="btn btn-sm"
                style={{
                  padding: '3px 11px',
                  fontSize: '0.76rem',
                  borderRadius: '20px',
                  backgroundColor: effectiveVoucherFilter === 'sales' ? '#231710' : '#f5f0e7',
                  color: effectiveVoucherFilter === 'sales' ? '#ffffff' : 'var(--text-muted)',
                  borderColor: effectiveVoucherFilter === 'sales' ? '#231710' : 'var(--border-medium)',
                  fontWeight: effectiveVoucherFilter === 'sales' ? 800 : 600
                }}
                onClick={() => {
                  if (onSwitchVoucherView) {
                    onSwitchVoucherView('sales');
                  } else {
                    setVoucherFilter(voucherFilter === 'sales' ? 'all' : 'sales');
                  }
                  setVisibleLimit(30);
                }}
              >
                Sales ({salesCount})
              </button>
              <button
                type="button"
                className="btn btn-sm"
                style={{
                  padding: '3px 11px',
                  fontSize: '0.76rem',
                  borderRadius: '20px',
                  backgroundColor: effectiveVoucherFilter === 'purchase' ? '#231710' : '#f5f0e7',
                  color: effectiveVoucherFilter === 'purchase' ? '#ffffff' : 'var(--text-muted)',
                  borderColor: effectiveVoucherFilter === 'purchase' ? '#231710' : 'var(--border-medium)',
                  fontWeight: effectiveVoucherFilter === 'purchase' ? 800 : 600
                }}
                onClick={() => {
                  if (onSwitchVoucherView) {
                    onSwitchVoucherView('purchase');
                  } else {
                    setVoucherFilter(voucherFilter === 'purchase' ? 'all' : 'purchase');
                  }
                  setVisibleLimit(30);
                }}
              >
                Purchase ({purchaseCount})
              </button>
            </div>
          )}
        </div>

        {shareNotice && (
          <div
            style={{
              marginTop: '0.65rem',
              padding: '0.5rem 0.75rem',
              borderRadius: '8px',
              backgroundColor: '#eff6ff',
              border: '1px solid #bfdbfe',
              color: '#1d4ed8',
              fontSize: '0.8rem',
              fontWeight: 600
            }}
          >
            {shareNotice}
          </div>
        )}
      </div>

      {/* Sheets Table */}
      <div className="card sheet-list-card" style={{ padding: '1.25rem' }}>
        {loading ? (
          <div style={{ textAlign: 'center', padding: '3.5rem 1rem', color: 'var(--text-muted)' }}>
            Loading records from database...
          </div>
        ) : sortedSheets.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '3.5rem 1rem', color: 'var(--text-muted)' }}>
            <FileSpreadsheet size={40} color="var(--primary-600)" style={{ marginBottom: '0.75rem' }} />
            <h4 style={{ color: 'var(--text-main)', fontSize: '1.1rem', margin: '0 0 0.5rem' }}>
              {sheetLogType === 'round' ? 'No round log sheets found' : 'No measurement sheets found'}
            </h4>
            <p style={{ fontSize: '0.9rem', margin: '0 0 1.25rem' }}>
              {searchQuery || filterOption !== 'all' || effectiveVoucherFilter !== 'all'
                ? (filterOption === 'confirmed'
                    ? 'No confirmed sheets found. Click the checkbox on any sheet to mark it as confirmed.'
                    : 'Try adjusting your search criteria or filters.')
                : (sheetLogType === 'round'
                    ? 'Create your first round log tally sheet in the calculator.'
                    : 'Create your first measurement sheet in the calculator.')}
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              {onNewMeasurementSheet && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNewMeasurementSheet(sheetLogType, activeVoucherView || (voucherFilter === 'purchase' ? 'purchase' : 'sales'))}>
                  <Plus size={16} /> New Measurement Sheet
                </button>
              )}
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onNewSheet(sheetLogType, activeVoucherView || (voucherFilter === 'purchase' ? 'purchase' : 'sales'))}>
                <Plus size={16} /> {sheetLogType === 'round' ? 'Create Round Log Sheet' : 'Create Sheet'}
              </button>
            </div>
          </div>
        ) : (
          <>
            {!isMobileViewport && (
            <div className="mobile-hide">
              <div className="table-responsive">
            <table className="calc-table">
              <thead>
                <tr>
                  <th style={{ width: '40px', textAlign: 'center' }}>#</th>
                  <th>Sheet Name &amp; Ref</th>
                  <th>Customer &amp; Project</th>
                  <th>Date</th>
                  <th style={{ textAlign: 'right' }}>Entries</th>
                  <th style={{ textAlign: 'right' }}>Pieces</th>
                  <th style={{ textAlign: 'right' }}>{sheetLogType === 'round' ? 'Total Volume' : 'Total CFT'}</th>
                  <th style={{ textAlign: 'right' }}>{sheetLogType === 'round' ? 'Unit' : 'Total SQFT'}</th>
                  <th style={{ textAlign: 'right' }}>Total Price</th>
                  <th style={{ textAlign: 'center', width: '235px' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleSheets.map((sheet, index) => (
                  <tr key={sheet.id}>
                    <td style={{ textAlign: 'center', color: 'var(--text-subtle)', fontFamily: 'var(--font-mono)' }}>
                      {index + 1}
                    </td>

                    <td>
                      {editingSheet?.id === sheet.id ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                          <input
                            type="text"
                            value={editingSheet.name}
                            onChange={(e) => setEditingSheet({ ...editingSheet, name: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleRenameSubmit(sheet.id, editingSheet.name);
                              if (e.key === 'Escape') setEditingSheet(null);
                            }}
                            autoFocus
                            style={{ fontSize: '0.9rem', padding: '0.25rem 0.5rem' }}
                          />
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            style={{ padding: '3px 8px', fontSize: '0.75rem' }}
                            onClick={() => handleRenameSubmit(sheet.id, editingSheet.name)}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ padding: '3px 6px', fontSize: '0.75rem' }}
                            onClick={() => setEditingSheet(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <span
                              style={{
                                fontWeight: 700,
                                color: 'var(--text-main)',
                                cursor: 'pointer',
                                fontSize: '0.95rem'
                              }}
                              onClick={async () => {
                                const full = await loadFullSheet(sheet);
                                if (full) onOpenSheet(full);
                              }}
                            >
                              {sheet.sheetName}
                            </span>
                            {isRoundLogSheet(sheet) && (
                      <span
                        style={{
                          fontSize: '0.65rem',
                          fontWeight: 800,
                          color: '#462f20',
                          backgroundColor: '#f4efe6',
                          border: '1px solid #dfd5c7',
                          padding: '1px 5px',
                          borderRadius: '3px'
                        }}
                      >
                        Round Log &bull; {getRoundLogSheetVolume(sheet).unit}
                      </span>
                    )}
                    {sheet.sheetMode === 'measurement' && (
                      <span
                        style={{
                          fontSize: '0.65rem',
                          fontWeight: 800,
                          color: '#1d4ed8',
                          backgroundColor: '#eff6ff',
                          border: '1px solid #bfdbfe',
                          padding: '1px 5px',
                          borderRadius: '3px'
                        }}
                      >
                        Measurement Only
                      </span>
                    )}
                    {sheet.voucherType === 'purchase' && (
                      <span
                        style={{
                          fontSize: '0.65rem',
                          fontWeight: 800,
                          color: '#7e22ce',
                          backgroundColor: '#f3e8ff',
                          border: '1px solid #d8b4fe',
                          padding: '1px 5px',
                          borderRadius: '3px'
                        }}
                      >
                        Purchase
                      </span>
                    )}
                    {sheet.isConfirmed && sheet.sheetMode !== 'measurement' && (() => {
                              const dStatus = resolveEffectiveDispatchStatus(sheet);
                              const dateTag = dStatus === 'pending' ? formatShortDispatchDate(sheet.expectedDispatchDate) : '';
                              return (
                                <>
                                  <span
                                    style={{
                                      fontSize: '0.65rem',
                                      fontWeight: 800,
                                      color: '#15803d',
                                      backgroundColor: '#dcfce7',
                                      border: '1px solid #86efac',
                                      padding: '1px 5px',
                                      borderRadius: '3px',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '2px'
                                    }}
                                  >
                                    ✓ Confirmed
                                  </span>
                                  <button
                                    type="button"
                                    className={`dispatch-badge ${dStatus === 'pending' ? 'is-pending' : 'is-dispatched'}`}
                                    title={dStatus === 'pending' ? 'Click to mark as Dispatched' : 'Click to mark as Yet to Dispatch'}
                                    onClick={() => void handleToggleDispatchStatus(sheet)}
                                  >
                                    <Truck size={10} />
                                    {dStatus === 'pending'
                                      ? `Yet to Dispatch${dateTag ? ` • ${dateTag}` : ''}`
                                      : 'Dispatched'}
                                  </button>
                                </>
                              );
                            })()}
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: '2px', color: 'var(--text-subtle)' }}
                              title="Rename sheet"
                              onClick={() => setEditingSheet({ id: sheet.id, name: sheet.sheetName })}
                            >
                              <Edit2 size={12} />
                            </button>
                          </div>
                          <span style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)', color: 'var(--text-subtle)' }}>
                            {sheet.referenceNumber || 'NO-REF'}
                          </span>
                          {sheet.createdByName && (
                            <div style={{ fontSize: '0.74rem', color: 'var(--primary-700)', fontWeight: 700, marginTop: '0.15rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                              <User size={11} /> Created by: {sheet.createdByName}
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    <td>
                      <div style={{ fontSize: '0.88rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-main)' }}>
                          <User size={13} color="var(--primary-400)" />
                          <span>{sheet.customerName || 'Direct Customer'}</span>
                        </div>
                        {sheet.projectName && (
                          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                            {sheet.projectName}
                          </div>
                        )}
                      </div>
                    </td>

                    <td style={{ fontSize: '0.85rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <Calendar size={13} /> {sheet.measurementDate}
                      </div>
                      {(sheet.invoiceStartedAt || sheet.createdAt) && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.72rem', color: 'var(--text-subtle)', marginTop: '0.15rem' }}>
                          <Clock size={11} /> {formatInvoiceTimestamp(sheet.invoiceStartedAt || sheet.createdAt)}
                        </div>
                      )}
                    </td>

                    <td className="col-numeric" style={{ color: 'var(--text-muted)' }}>
                      {sheet.totalEntries || 0}
                    </td>

                    <td className="col-numeric" style={{ color: 'var(--text-main)' }}>
                      {formatCompact(sheet.totalPieces)}
                    </td>

                    <td className="col-numeric col-cft">
                      {isRoundLogSheet(sheet)
                        ? formatValue(getRoundLogSheetVolume(sheet).value, 3)
                        : formatValue(sheet.totalCft, 3)}
                    </td>

                    <td className="col-numeric col-sqft">
                      {isRoundLogSheet(sheet) ? (
                        <span
                          style={{
                            fontSize: '0.72rem',
                            fontWeight: 800,
                            padding: '2px 7px',
                            borderRadius: '999px',
                            backgroundColor: '#f4efe6',
                            color: '#231710',
                            border: '1px solid #dfd5c7'
                          }}
                        >
                          {getRoundLogSheetVolume(sheet).unit}
                        </span>
                      ) : (
                        formatValue(sheet.totalSqft, 3)
                      )}
                    </td>

                    <td className="col-numeric" style={{ fontWeight: 800, color: '#0f766e', whiteSpace: 'nowrap' }}>
                      {sheet.sheetMode === 'measurement' ? (
                        <span
                          style={{
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            color: '#6b5b4c',
                            backgroundColor: '#f4efe6',
                            border: '1px solid #dfd5c7',
                            padding: '2px 8px',
                            borderRadius: '999px'
                          }}
                        >
                          No Price
                        </span>
                      ) : (
                        <>₹{formatIndianCurrency(sheet.finalGrandTotal ?? sheet.proformaExportData?.finalGrandTotal ?? 0)}</>
                      )}
                    </td>

                    <td style={{ textAlign: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.3rem' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ height: '32px', padding: '0 0.6rem', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                          title="Open & Edit"
                          onClick={async () => {
                            const full = await loadFullSheet(sheet);
                            if (full) onOpenSheet(full);
                          }}
                        >
                          <ExternalLink size={13} /> Open
                        </button>

                        {sheet.sheetMode === 'measurement' ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            title="Preview Measurement Sheet (Without Price)"
                            style={{ ...uniformTableIconBtnStyle, color: '#1d4ed8' }}
                            onClick={async () => {
                              const full = await loadFullSheet(sheet);
                              if (full) onOpenSheet(full, 8);
                            }}
                          >
                            <Eye size={14} />
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            title="View & Print Proforma Invoice (Tally Format)"
                            style={{ ...uniformTableIconBtnStyle, color: '#10b981' }}
                            onClick={async () => {
                              const full = await loadFullSheet(sheet);
                              if (full) setProformaSheet(full);
                            }}
                          >
                            <FileText size={14} />
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title={sheet.sheetMode === 'measurement' ? 'Export Measurement Sheet PDF' : 'Export PDF report'}
                          style={uniformTableIconBtnStyle}
                          onClick={async () => {
                            const full = await loadFullSheet(sheet);
                            if (full) {
                              if (full.sheetMode === 'measurement') {
                                const { exportMeasurementSheetToPdf } = await import('../utils/exportPdf');
                                exportMeasurementSheetToPdf(full, businessSettings, full.proformaExportData);
                              } else {
                                const { exportSheetToPdf } = await import('../utils/exportPdf');
                                exportSheetToPdf(full, businessSettings);
                              }
                            }
                          }}
                        >
                          <FileDown size={14} />
                        </button>

                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title="Share PDF directly"
                          disabled={sharingId === sheet.id}
                          style={{ ...uniformTableIconBtnStyle, color: '#2563eb', opacity: sharingId === sheet.id ? 0.55 : 1 }}
                          onClick={() => handleSharePdf(sheet)}
                        >
                          <Share2 size={14} />
                        </button>

                        {sheet.sheetMode === 'measurement' ? (
                          <button
                            type="button"
                            className="btn btn-sm"
                            title="Print Measurement Sheet"
                            style={{
                              height: '32px',
                              padding: '0 0.65rem',
                              fontSize: '0.78rem',
                              fontWeight: 800,
                              borderRadius: '6px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              color: '#ffffff',
                              backgroundColor: '#231710',
                              border: '1px solid #231710',
                              whiteSpace: 'nowrap'
                            }}
                            onClick={async () => {
                              const full = await loadFullSheet(sheet);
                              if (full) {
                                const { printMeasurementSheetPdf } = await import('../utils/exportPdf');
                                printMeasurementSheetPdf(full, businessSettings, full.proformaExportData);
                              }
                            }}
                          >
                            <Printer size={14} />
                            Print
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm"
                              title="Record payment received"
                              style={{
                                height: '32px',
                                padding: '0 0.55rem',
                                fontSize: '0.78rem',
                                fontWeight: 800,
                                borderRadius: '6px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                color: '#231710',
                                backgroundColor: '#f5f0e7',
                                border: '1px solid #d7c7b2',
                                whiteSpace: 'nowrap'
                              }}
                              onClick={() => setPaymentSheet(sheet)}
                            >
                              <IndianRupee size={13} />
                              Pay
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              title={sheet.isConfirmed ? "Confirmed (Buyer ready to buy) - Click to unmark" : "Mark as Confirmed (Buyer ready to buy)"}
                              style={{
                                height: '32px',
                                padding: '0 0.65rem',
                                fontSize: '0.78rem',
                                fontWeight: 800,
                                borderRadius: '6px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                color: sheet.isConfirmed ? '#ffffff' : '#462f20',
                                backgroundColor: sheet.isConfirmed ? '#16a34a' : '#f4efe6',
                                border: sheet.isConfirmed ? '1px solid #15803d' : '1px solid #dfd5c7',
                                whiteSpace: 'nowrap'
                              }}
                              onClick={() => handleToggleConfirmed(sheet.id, sheet.isConfirmed)}
                            >
                              {sheet.isConfirmed ? <CheckSquare size={14} /> : <Square size={14} />}
                              {sheet.isConfirmed ? 'Confirmed' : 'Confirm'}
                            </button>
                          </>
                        )}

                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Delete sheet"
                          style={{ width: '28px', height: '28px', padding: 0, color: 'var(--danger-400)' }}
                          onClick={() => setSheetToDelete(sheet)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
            )}

        {/* Mobile Cards View (Ultra-compact, Zero Wasted Whitespace) */}
        {isMobileViewport && (
        <div className="mobile-show" style={{ display: 'flex', flexDirection: 'column', gap: '0.36rem' }}>
          {visibleSheets.map((sheet, index) => (
            <div
              key={sheet.id}
              className="history-mobile-card"
              style={{
                backgroundColor: '#fff',
                border: '1px solid var(--border-medium)',
                borderRadius: '9px',
                padding: '0.42rem 0.48rem',
                boxShadow: 'var(--shadow-xs)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.24rem'
              }}
            >
              {/* Row 1: # + Name + Tag (left) & Timestamp (right) */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.35rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', minWidth: 0, flex: 1 }}>
                  <span style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--primary-700)', fontFamily: 'var(--font-mono)', flexShrink: 0 }}>
                    #{index + 1}
                  </span>
                  <strong
                    style={{
                      fontSize: '0.88rem',
                      color: 'var(--text-main)',
                      fontWeight: 800,
                      cursor: 'pointer',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      minWidth: 0
                    }}
                    onClick={async () => {
                      const full = await loadFullSheet(sheet);
                      if (full) onOpenSheet(full);
                    }}
                  >
                    {sheet.customerName || 'Direct Customer'}
                  </strong>
                  {isRoundLogSheet(sheet) && (
                    <span
                      style={{
                        fontSize: '0.58rem',
                        fontWeight: 800,
                        color: '#462f20',
                        backgroundColor: '#f4efe6',
                        border: '1px solid #dfd5c7',
                        padding: '0px 4px',
                        borderRadius: '3px',
                        flexShrink: 0
                      }}
                    >
                      Round
                    </span>
                  )}
                  {sheet.sheetMode === 'measurement' && (
                    <span
                      style={{
                        fontSize: '0.58rem',
                        fontWeight: 800,
                        color: '#1d4ed8',
                        backgroundColor: '#eff6ff',
                        border: '1px solid #bfdbfe',
                        padding: '0px 4px',
                        borderRadius: '3px',
                        flexShrink: 0
                      }}
                    >
                      No Price
                    </span>
                  )}
                  {sheet.voucherType === 'purchase' && (
                    <span
                      style={{
                        fontSize: '0.58rem',
                        fontWeight: 800,
                        color: '#7e22ce',
                        backgroundColor: '#f3e8ff',
                        border: '1px solid #d8b4fe',
                        padding: '0px 4px',
                        borderRadius: '3px',
                        flexShrink: 0
                      }}
                    >
                      Purch
                    </span>
                  )}
                </div>

                <div style={{ fontSize: '0.64rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}>
                  <Clock size={9} color="var(--primary-600)" />
                  <span>{formatInvoiceTimestamp(sheet.invoiceStartedAt || sheet.createdAt) || sheet.measurementDate}</span>
                </div>
              </div>

              {/* Row 2 (Full Width — never wraps): Status • Dispatch Badge • Ref • Created by */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.28rem', fontSize: '0.66rem', color: 'var(--text-muted)', lineHeight: 1.15, overflow: 'hidden', whiteSpace: 'nowrap' }}>
                {sheet.isConfirmed && sheet.sheetMode !== 'measurement' && (() => {
                  const dStatus = resolveEffectiveDispatchStatus(sheet);
                  const dateTag = dStatus === 'pending' ? formatShortDispatchDate(sheet.expectedDispatchDate) : '';
                  return (
                    <button
                      type="button"
                      className={`dispatch-badge ${dStatus === 'pending' ? 'is-pending' : 'is-dispatched'}`}
                      title={dStatus === 'pending' ? 'Tap to mark as Dispatched' : 'Tap to mark as Yet to Dispatch'}
                      onClick={() => void handleToggleDispatchStatus(sheet)}
                    >
                      <Truck size={9} />
                      {dStatus === 'pending'
                        ? `To Dispatch${dateTag ? ` ${dateTag}` : ''}`
                        : 'Dispatched'}
                    </button>
                  );
                })()}
                <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, flexShrink: 0 }}>
                  {sheet.referenceNumber || 'NO-REF'}
                </span>
                <span style={{ color: '#cbbfb0', flexShrink: 0 }}>•</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '2px', fontWeight: 700, color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
                  <User size={9} color="var(--primary-600)" style={{ flexShrink: 0 }} />
                  {sheet.createdByName || '—'}
                </span>
              </div>

              {/* Row 3 (Single horizontal bar): Metrics on left, Total on right */}
              <div
                className="history-mobile-card-summary"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.35rem',
                  backgroundColor: 'var(--bg-subtle, #faf7f2)',
                  borderRadius: '6px',
                  padding: '0.22rem 0.42rem',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  whiteSpace: 'nowrap'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.28rem', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  <span style={{ color: 'var(--text-main)' }}>
                    {sheet.totalEntries || 0}r • {formatCompact(sheet.totalPieces)}p
                  </span>
                  <span style={{ color: '#cbbfb0' }}>•</span>
                  {isRoundLogSheet(sheet) ? (
                    <span style={{ color: '#231710', fontWeight: 800 }}>
                      {formatValue(getRoundLogSheetVolume(sheet).value, 2)} {getRoundLogSheetVolume(sheet).unit}
                    </span>
                  ) : (
                    <>
                      <span style={{ color: 'var(--primary-800)', fontWeight: 800 }}>
                        {formatValue(sheet.totalCft, 3)} CFT
                      </span>
                      {(sheet.totalSqft || 0) > 0 && (
                        <span style={{ color: '#6b5b4c' }}>
                          {formatValue(sheet.totalSqft, 1)} SQ
                        </span>
                      )}
                    </>
                  )}
                </div>

                {sheet.sheetMode === 'measurement' ? (
                  <span
                    style={{
                      fontSize: '0.64rem',
                      fontWeight: 800,
                      color: '#1d4ed8',
                      backgroundColor: '#eff6ff',
                      border: '1px solid #bfdbfe',
                      padding: '0px 6px',
                      borderRadius: '999px',
                      flexShrink: 0
                    }}
                  >
                    Measure
                  </span>
                ) : (
                  <span style={{ fontSize: '0.84rem', fontWeight: 900, color: '#0f766e', flexShrink: 0 }}>
                    ₹{formatIndianCurrency(sheet.finalGrandTotal ?? sheet.proformaExportData?.finalGrandTotal ?? 0)}
                  </span>
                )}
              </div>

              {/* Row 4 (Single slim action strip) */}
              <div
                className="history-mobile-card-actions"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '3px'
                }}
              >
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ ...uniformCardBtnStyle, flex: 1.1, minWidth: 0 }}
                  onClick={async () => {
                    const full = await loadFullSheet(sheet);
                    if (full) onOpenSheet(full);
                  }}
                >
                  <ExternalLink size={11} /> Open
                </button>

                {sheet.sheetMode === 'measurement' ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    title="Measurement Preview"
                    style={{ ...uniformCardBtnStyle, flex: 1, minWidth: 0, color: '#1d4ed8' }}
                    onClick={async () => {
                      const full = await loadFullSheet(sheet);
                      if (full) onOpenSheet(full, 8);
                    }}
                  >
                    <Eye size={11} /> Prev
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    title="Proforma Invoice"
                    style={{ ...uniformCardBtnStyle, flex: 1, minWidth: 0, color: '#059669' }}
                    onClick={async () => {
                      const full = await loadFullSheet(sheet);
                      if (full) setProformaSheet(full);
                    }}
                  >
                    <FileText size={11} /> Inv
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  title="Export PDF"
                  style={{ ...uniformCardBtnStyle, flex: 0.9, minWidth: 0 }}
                  onClick={async () => {
                    const full = await loadFullSheet(sheet);
                    if (full) {
                      if (full.sheetMode === 'measurement') {
                        const { exportMeasurementSheetToPdf } = await import('../utils/exportPdf');
                        exportMeasurementSheetToPdf(full, businessSettings, full.proformaExportData);
                      } else {
                        const { exportSheetToPdf } = await import('../utils/exportPdf');
                        exportSheetToPdf(full, businessSettings);
                      }
                    }
                  }}
                >
                  <FileDown size={11} /> PDF
                </button>

                <button
                  type="button"
                  className="btn btn-secondary btn-sm history-mobile-card-icon-btn"
                  title="Share PDF directly"
                  disabled={sharingId === sheet.id}
                  style={{ ...uniformCardBtnStyle, color: '#2563eb', opacity: sharingId === sheet.id ? 0.55 : 1 }}
                  onClick={() => handleSharePdf(sheet)}
                >
                  <Share2 size={12} />
                </button>

                {sheet.sheetMode === 'measurement' ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    title="Print Measurement Sheet"
                    style={{
                      ...uniformCardBtnStyle,
                      width: 'auto',
                      flex: 1,
                      minWidth: 0,
                      color: '#ffffff',
                      backgroundColor: '#231710',
                      border: '1.5px solid #231710'
                    }}
                    onClick={async () => {
                      const full = await loadFullSheet(sheet);
                      if (full) {
                        const { printMeasurementSheetPdf } = await import('../utils/exportPdf');
                        printMeasurementSheetPdf(full, businessSettings, full.proformaExportData);
                      }
                    }}
                  >
                    <Printer size={11} />
                    <span>Print</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      title="Record payment received"
                      style={{
                        ...uniformCardBtnStyle,
                        width: 'auto',
                        flex: 0.9,
                        minWidth: 0,
                        color: '#231710',
                        backgroundColor: '#f5f0e7',
                        border: '1.25px solid #d7c7b2'
                      }}
                      onClick={() => setPaymentSheet(sheet)}
                    >
                      <IndianRupee size={11} />
                      <span>Pay</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm history-mobile-card-icon-btn"
                      title={sheet.isConfirmed ? "Confirmed (Buyer ready to buy) - Click to unmark" : "Mark as Confirmed (Buyer ready to buy)"}
                      style={{
                        ...uniformCardBtnStyle,
                        color: sheet.isConfirmed ? '#ffffff' : '#332217',
                        backgroundColor: sheet.isConfirmed ? '#16a34a' : '#f4efe6',
                        border: sheet.isConfirmed ? '1.25px solid #15803d' : '1.25px solid #dfd5c7'
                      }}
                      onClick={() => handleToggleConfirmed(sheet.id, sheet.isConfirmed)}
                    >
                      {sheet.isConfirmed ? <CheckSquare size={12} /> : <Square size={12} />}
                    </button>
                  </>
                )}

                <button
                  type="button"
                  className="btn btn-ghost btn-sm history-mobile-card-del"
                  title="Delete"
                  style={{
                    width: '26px',
                    height: '27px',
                    padding: 0,
                    flexShrink: 0,
                    color: 'var(--danger-500, #dc2626)'
                  }}
                  onClick={() => setSheetToDelete(sheet)}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>
        )}

        {visibleSheets.length < sortedSheets.length && (
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: '0.9rem' }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ width: isMobileViewport ? '100%' : 'auto', fontWeight: 700 }}
              onClick={() => setVisibleLimit((prev) => prev + 30)}
            >
              Show More ({sortedSheets.length - visibleSheets.length} more)
            </button>
          </div>
        )}
      </>
    )}
      </div>

      {/* Delete Sheet Confirmation Modal */}
      <ConfirmModal
        isOpen={Boolean(sheetToDelete)}
        title="Delete Measurement Sheet?"
        message={`Are you sure you want to permanently delete "${sheetToDelete?.sheetName}"? All ${sheetToDelete?.totalEntries || 0} measurement rows and records will be permanently removed.`}
        confirmLabel="Delete Sheet"
        isDestructive={true}
        onConfirm={confirmDelete}
        onCancel={() => setSheetToDelete(null)}
      />

      {/* Record Payment Modal */}
      <RecordPaymentModal
        sheet={paymentSheet}
        userId={user?.id || 'guest'}
        userRole={user?.role}
        onClose={() => setPaymentSheet(null)}
        onSaved={(savedSheet) => {
          setSheets((prev) => prev.map((s) => (s.id === savedSheet.id ? savedSheet : s)));
        }}
      />

      {/* Manual Unconfirm Protection Modal */}
      <ConfirmModal
        isOpen={Boolean(sheetToUnconfirm)}
        title="Uncheck Confirmed Status?"
        message={`"${sheetToUnconfirm?.customerName || sheetToUnconfirm?.sheetName}" (${sheetToUnconfirm?.referenceNumber || 'Order'}) is marked as Confirmed. Once confirmed, it stays locked until you manually uncheck it. Do you want to move it back to Pending?`}
        confirmLabel="Yes, Uncheck"
        cancelLabel="Keep Confirmed"
        isDestructive={false}
        onConfirm={confirmUnconfirmOrder}
        onCancel={() => setSheetToUnconfirm(null)}
      />

      {/* Proforma Invoice Modal */}
      {proformaSheet !== null && (
        <Suspense fallback={null}>
          <ProformaInvoiceModal
            isOpen={proformaSheet !== null}
            onClose={() => setProformaSheet(null)}
            sheet={proformaSheet}
            businessSettings={businessSettings}
            onUpdateSheet={handleUpdateFromProforma}
          />
        </Suspense>
      )}

      {/* Order Confirmed — Upload / Use Default Scanner & Send Payment Request Modal */}
      {paymentPrompt && (() => {
        const halfAmt = paymentPrompt.billTotal > 0 ? Math.round((paymentPrompt.billTotal / 2) * 100) / 100 : 0;
        const parsedCustom = parseFloat(paymentPrompt.amount);
        const isCustomAmtValid = !isNaN(parsedCustom) && parsedCustom > 0;
        const balanceAfterOnline =
          isCustomAmtValid && paymentPrompt.billTotal > parsedCustom
            ? Math.round((paymentPrompt.billTotal - parsedCustom) * 100) / 100
            : 0;
        const isUsingDefaultScanner = paymentPrompt.scannerDataUrl === paymentPrompt.defaultScannerUrl;

        return (
          <div className="modal-overlay" onClick={() => setPaymentPrompt(null)}>
            <div
              className="modal-content"
              onClick={(e) => e.stopPropagation()}
              style={{ maxWidth: '460px', width: '94%', padding: '1.25rem', maxHeight: '92vh', overflowY: 'auto' }}
            >
              <input
                ref={scannerFileInputRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={handleScannerImageUpload}
              />

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem', borderBottom: '1px solid var(--border-light)', paddingBottom: '0.65rem' }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 800, color: '#15803d', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <CheckSquare size={18} /> Order Confirmed &mdash; Payment Scanner
                  </h3>
                  <p style={{ margin: '0.15rem 0 0', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    {paymentPrompt.sheet.customerName || 'Direct Customer'} &bull; {paymentPrompt.sheet.referenceNumber || 'Order'}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ padding: '4px' }}
                  onClick={() => setPaymentPrompt(null)}
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleSendWhatsAppPayment} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                {/* Scanner QR Code Box (defaults to Bank Details scanner; allows upload/change) */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.9rem',
                    padding: '0.75rem',
                    borderRadius: '10px',
                    backgroundColor: 'var(--bg-subtle, #faf7f2)',
                    border: '1px solid var(--border-medium)',
                    flexWrap: 'wrap'
                  }}
                >
                  <img
                    src={paymentPrompt.scannerDataUrl}
                    alt="Payment Scanner QR"
                    style={{
                      width: '82px',
                      height: '82px',
                      objectFit: 'contain',
                      backgroundColor: '#ffffff',
                      border: '1px solid var(--border-light)',
                      borderRadius: '8px',
                      padding: '4px',
                      flexShrink: 0
                    }}
                  />
                  <div style={{ flex: 1, minWidth: '175px', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                    <span
                      style={{
                        alignSelf: 'flex-start',
                        fontSize: '0.68rem',
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        padding: '2px 6px',
                        borderRadius: '4px',
                        backgroundColor: isUsingDefaultScanner ? '#dcfce7' : '#dbeafe',
                        color: isUsingDefaultScanner ? '#15803d' : '#1d4ed8',
                        border: `1px solid ${isUsingDefaultScanner ? '#86efac' : '#93c5fd'}`
                      }}
                    >
                      {isUsingDefaultScanner ? 'Default Bank Scanner' : 'Custom Scanner Image'}
                    </span>

                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => scannerFileInputRef.current?.click()}
                        style={{ fontSize: '0.75rem', padding: '0.3rem 0.55rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontWeight: 700 }}
                      >
                        <Upload size={13} /> Change Scanner
                      </button>

                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={paymentPrompt.generatingQr}
                        onClick={handleGenerateConfirmQr}
                        style={{ fontSize: '0.75rem', padding: '0.3rem 0.55rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontWeight: 700 }}
                      >
                        <QrCode size={13} /> {paymentPrompt.generatingQr ? '...' : 'QR from UPI'}
                      </button>

                      {!isUsingDefaultScanner && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setPaymentPrompt({ ...paymentPrompt, scannerDataUrl: paymentPrompt.defaultScannerUrl, error: undefined })}
                          style={{ fontSize: '0.73rem', padding: '0.28rem 0.45rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                        >
                          <RotateCcw size={12} /> Use Default
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.25rem' }}>
                    Your UPI ID (from Bank Details):
                  </label>
                  <input
                    type="text"
                    value={paymentPrompt.upiId}
                    onChange={(e) => setPaymentPrompt({ ...paymentPrompt, upiId: e.target.value, error: undefined })}
                    placeholder="yourname@bank"
                    required
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.25rem' }}>
                    Customer WhatsApp / Phone Number:
                  </label>
                  <input
                    type="tel"
                    value={paymentPrompt.phone}
                    onChange={(e) => setPaymentPrompt({ ...paymentPrompt, phone: e.target.value, error: undefined })}
                    placeholder="10-digit customer mobile number"
                    autoFocus={!paymentPrompt.phone}
                  />
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <label style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      Amount to Pay (₹) <span style={{ fontWeight: 500, color: 'var(--text-muted)' }}>(Optional)</span>:
                    </label>
                    {paymentPrompt.billTotal > 0 && (
                      <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                        Bill Total: ₹{formatIndianCurrency(paymentPrompt.billTotal)}
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={paymentPrompt.amount}
                    onChange={(e) => setPaymentPrompt({ ...paymentPrompt, amount: e.target.value, error: undefined })}
                    placeholder="Optional: leave blank or enter amount"
                  />
                  {paymentPrompt.billTotal > 0 && (
                    <div style={{ display: 'flex', gap: '0.35rem', marginTop: '0.4rem', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ padding: '2px 8px', fontSize: '0.72rem' }}
                        onClick={() => setPaymentPrompt({ ...paymentPrompt, amount: String(paymentPrompt.billTotal), error: undefined })}
                      >
                        Full (₹{formatIndianCurrency(paymentPrompt.billTotal)})
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ padding: '2px 8px', fontSize: '0.72rem' }}
                        onClick={() => setPaymentPrompt({ ...paymentPrompt, amount: String(halfAmt), error: undefined })}
                      >
                        Half / 50% (₹{formatIndianCurrency(halfAmt)})
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '2px 8px', fontSize: '0.72rem', color: 'var(--text-muted)' }}
                        onClick={() => setPaymentPrompt({ ...paymentPrompt, amount: '', error: undefined })}
                      >
                        Optional (Blank)
                      </button>
                    </div>
                  )}
                  {balanceAfterOnline > 0 && (
                    <div style={{ marginTop: '0.3rem', fontSize: '0.74rem', color: '#0f766e', fontWeight: 600 }}>
                      Online request: ₹{formatIndianCurrency(parsedCustom)} &bull; Cash / remaining: ₹{formatIndianCurrency(balanceAfterOnline)}
                    </div>
                  )}
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.78rem', color: 'var(--text-muted)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={paymentPrompt.saveAsDefault}
                    onChange={(e) => setPaymentPrompt({ ...paymentPrompt, saveAsDefault: e.target.checked })}
                  />
                  <span>Save this Scanner &amp; UPI ID as default in Settings &amp; DB</span>
                </label>

                {paymentPrompt.error && (
                  <div style={{ fontSize: '0.8rem', color: '#dc2626', fontWeight: 600 }}>
                    {paymentPrompt.error}
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.45rem', marginTop: '0.2rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setPaymentPrompt(null)}
                  >
                    Skip
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={paymentPrompt.sending}
                    onClick={handleShareScannerImage}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', color: '#2563eb', fontWeight: 700 }}
                  >
                    <Share2 size={14} /> Share QR + UPI
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={paymentPrompt.sending}
                    style={{ backgroundColor: '#16a34a', borderColor: '#15803d', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                  >
                    <MessageCircle size={15} />
                    <span>{paymentPrompt.sending ? 'Opening...' : 'Send UPI on WhatsApp'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
