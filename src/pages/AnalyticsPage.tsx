import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  IndianRupee,
  Layers,
  MessageCircle,
  Package,
  RefreshCw,
  Search,
  TrendingUp,
  UserCheck,
  Users,
  X
} from 'lucide-react';
import type { BusinessSettings, MeasurementSheet } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { dbService } from '../services/db';
import { resolveBusinessSettings } from '../utils/businessSettings';
import { extractWhatsAppDigits, formatValue, formatInvoiceTimestamp } from '../utils/calculator';
import { formatIndianCurrency } from '../utils/indianNumberWords';
import { useIsMobile } from '../utils/mobileViewport';
import {
  buildAnalyticsCsv,
  computeAnalyticsSummary,
  filterSheetsByTimeframe,
  type AnalyticsTimeframe,
  type ConfirmedOrderRecord,
  type ProductCategoryKey,
  type UnconfirmedProductSummary
} from '../utils/analytics';

interface AnalyticsPageProps {
  onOpenSheet: (sheet: MeasurementSheet) => void;
  onSheetUpdated?: (sheet: MeasurementSheet) => void;
  businessSettings?: BusinessSettings;
}

type AnalyticsTab = 'overview' | 'confirmed' | 'unconfirmed' | 'breakdowns';
type ConfirmedFilter = 'all' | 'due_only' | 'partial' | 'paid';
type VoucherFilter = 'all' | 'sales' | 'purchase';

const TIMEFRAME_OPTIONS: Array<{ id: AnalyticsTimeframe; label: string }> = [
  { id: 'all', label: 'All Time' },
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 Days' },
  { id: '30d', label: 'Last 30 Days' },
  { id: 'month', label: 'This Month' }
];

const CATEGORY_BADGE_MAP: Record<ProductCategoryKey, { label: string; bg: string; color: string; border: string }> = {
  timber: { label: 'Cut Timber', bg: 'rgba(217, 119, 6, 0.1)', color: '#92400e', border: 'rgba(217, 119, 6, 0.25)' },
  ready_board: { label: 'ReadyBoard', bg: 'rgba(14, 165, 233, 0.1)', color: '#0369a1', border: 'rgba(14, 165, 233, 0.25)' },
  plywood: { label: 'Plywood', bg: 'rgba(139, 92, 246, 0.1)', color: '#5b21b6', border: 'rgba(139, 92, 246, 0.25)' },
  round_log: { label: 'Round Log', bg: 'rgba(16, 185, 129, 0.1)', color: '#065f46', border: 'rgba(16, 185, 129, 0.25)' }
};

const INITIAL_ROW_CAP = 25;

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({
  onOpenSheet,
  onSheetUpdated,
  businessSettings
}) => {
  const { user } = useAuth();
  const isMobile = useIsMobile(768);
  const biz = resolveBusinessSettings(businessSettings);

  const [sheets, setSheets] = useState<MeasurementSheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [timeframe, setTimeframe] = useState<AnalyticsTimeframe>('all');
  const [voucherFilter, setVoucherFilter] = useState<VoucherFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<AnalyticsTab>('overview');
  const [confirmedFilter, setConfirmedFilter] = useState<ConfirmedFilter>('all');
  const [unconfirmedSubTab, setUnconfirmedSubTab] = useState<'products' | 'orders'>('products');
  const [expandedProductKey, setExpandedProductKey] = useState<string | null>(null);
  const filterScopeKey = `${activeTab}:${confirmedFilter}:${unconfirmedSubTab}:${timeframe}:${voucherFilter}:${searchQuery}`;
  const [limitState, setLimitState] = useState<{ key: string; limit: number }>({
    key: '',
    limit: INITIAL_ROW_CAP
  });
  const visibleLimit = limitState.key === filterScopeKey ? limitState.limit : INITIAL_ROW_CAP;
  const handleShowMore = () => {
    setLimitState((prev) => ({
      key: filterScopeKey,
      limit: (prev.key === filterScopeKey ? prev.limit : INITIAL_ROW_CAP) + INITIAL_ROW_CAP
    }));
  };

  // Payment Modal State
  const [paymentModalOrder, setPaymentModalOrder] = useState<ConfirmedOrderRecord | null>(null);
  const [paidInput, setPaidInput] = useState('');
  const [installmentInput, setInstallmentInput] = useState('');
  const [paymentNoteInput, setPaymentNoteInput] = useState('');
  const [savingPayment, setSavingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [openingSheetId, setOpeningSheetId] = useState<string | null>(null);

  const loadSheets = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const uid = user?.id || 'guest';
      const data = await dbService.getSheets(uid, user?.role);
      setSheets(data);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user]);

  useEffect(() => {
    let active = true;
    const uid = user?.id || 'guest';
    const fetchSheets = (showSpinner: boolean) => {
      if (showSpinner) setLoading(true);
      dbService
        .getSheets(uid, user?.role)
        .then((data) => {
          if (active) {
            setSheets(data);
            setLoading(false);
          }
        })
        .catch(() => {
          if (active) setLoading(false);
        });
    };
    fetchSheets(true);
    const onCloudUpdate = () => fetchSheets(false);
    window.addEventListener('timberpro_cloud_sheets_updated', onCloudUpdate);
    return () => {
      active = false;
      window.removeEventListener('timberpro_cloud_sheets_updated', onCloudUpdate);
    };
  }, [user?.id, user?.role]);

  const scopedSheets = useMemo(() => {
    const timeFiltered = filterSheetsByTimeframe(sheets, timeframe);
    const byVoucher =
      voucherFilter === 'all'
        ? timeFiltered
        : timeFiltered.filter((s) => (s.voucherType || 'sales') === voucherFilter);

    const q = searchQuery.trim().toLowerCase();
    if (!q) return byVoucher;

    return byVoucher.filter((s) => {
      const customer = (s.customerName || '').toLowerCase();
      const phone = (s.customerPhone || '').toLowerCase();
      const name = (s.sheetName || '').toLowerCase();
      const ref = (s.referenceNumber || '').toLowerCase();
      const staff = (s.createdByName || '').toLowerCase();
      const project = (s.projectName || '').toLowerCase();
      return (
        customer.includes(q) ||
        phone.includes(q) ||
        name.includes(q) ||
        ref.includes(q) ||
        staff.includes(q) ||
        project.includes(q)
      );
    });
  }, [sheets, timeframe, voucherFilter, searchQuery]);

  const summary = useMemo(() => computeAnalyticsSummary(scopedSheets), [scopedSheets]);

  const filteredConfirmedOrders = useMemo(() => {
    if (confirmedFilter === 'all') return summary.confirmedOrders;
    if (confirmedFilter === 'due_only') {
      return summary.confirmedOrders.filter((o) => o.payment.dueAmount > 0.01);
    }
    if (confirmedFilter === 'partial') {
      return summary.confirmedOrders.filter((o) => o.payment.status === 'partial');
    }
    return summary.confirmedOrders.filter((o) => o.payment.status === 'paid');
  }, [summary.confirmedOrders, confirmedFilter]);

  const topDueHighlights = useMemo(
    () => summary.confirmedOrders.filter((o) => o.payment.dueAmount > 0.01).slice(0, 5),
    [summary.confirmedOrders]
  );

  const openFullSheet = async (sheet: MeasurementSheet) => {
    setOpeningSheetId(sheet.id);
    try {
      const fullSheet = await dbService.getSheetById(sheet.id, user?.id || 'guest', user?.role);
      onOpenSheet(fullSheet || sheet);
    } catch {
      onOpenSheet(sheet);
    } finally {
      setOpeningSheetId(null);
    }
  };

  const openPaymentModal = (order: ConfirmedOrderRecord) => {
    setPaymentModalOrder(order);
    setPaidInput(String(order.payment.paidAmount));
    setInstallmentInput('');
    setPaymentNoteInput(order.payment.paymentNote || '');
    setPaymentError('');
  };

  const handleApplyInstallment = () => {
    const addVal = parseFloat(installmentInput);
    if (Number.isNaN(addVal) || addVal <= 0 || !paymentModalOrder) return;
    const currentPaid = parseFloat(paidInput) || 0;
    const nextPaid = Math.min(
      paymentModalOrder.payment.billTotal > 0 ? paymentModalOrder.payment.billTotal : currentPaid + addVal,
      Math.round((currentPaid + addVal) * 100) / 100
    );
    setPaidInput(String(nextPaid));
    setInstallmentInput('');
  };

  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentModalOrder) return;

    const parsedPaid = paidInput.trim() === '' ? 0 : Number(paidInput);
    if (Number.isNaN(parsedPaid) || parsedPaid < 0) {
      setPaymentError('Please enter a valid non-negative amount.');
      return;
    }

    const billTotal = paymentModalOrder.payment.billTotal;
    const clampedPaid =
      billTotal > 0
        ? Math.min(billTotal, Math.round(parsedPaid * 100) / 100)
        : Math.round(parsedPaid * 100) / 100;

    setSavingPayment(true);
    setPaymentError('');
    try {
      const uid = user?.id || 'guest';
      const existingFull =
        (await dbService.getSheetById(paymentModalOrder.sheet.id, uid, user?.role)) ||
        paymentModalOrder.sheet;

      const updatedPayload: Partial<MeasurementSheet> = {
        ...existingFull,
        isConfirmed: true,
        paidAmount: clampedPaid,
        paymentUpdatedAt: new Date().toISOString(),
        paymentNote: paymentNoteInput.trim() || undefined
      };

      const { sheet: savedSheet, error } = await dbService.saveSheet(updatedPayload, uid);
      if (error) {
        setPaymentError(error);
      }

      setSheets((prev) => prev.map((s) => (s.id === savedSheet.id ? savedSheet : s)));
      onSheetUpdated?.(savedSheet);
      setPaymentModalOrder(null);
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Failed to update payment status.');
    } finally {
      setSavingPayment(false);
    }
  };

  const handleExportCsv = () => {
    const tfLabel = TIMEFRAME_OPTIONS.find((t) => t.id === timeframe)?.label || 'All Time';
    const csvContent = buildAnalyticsCsv(summary, tfLabel);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `hindustan-analytics-${timeframe}-${dateStamp}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const openWhatsAppDueReminder = (order: ConfirmedOrderRecord) => {
    const digits = extractWhatsAppDigits(order.sheet.customerPhone || '');
    if (!digits) return;
    const cust = order.sheet.customerName || 'Sir/Madam';
    const msgLines = [
      `*${biz.companyName}*`,
      `Payment Reminder for *${cust}* (${order.sheet.referenceNumber || order.sheet.sheetName})`,
      ``,
      `*Total Bill:* ₹${formatIndianCurrency(order.payment.billTotal)}`,
      `*Paid Amount:* ₹${formatIndianCurrency(order.payment.paidAmount)}`,
      `*Balance Due:* ₹${formatIndianCurrency(order.payment.dueAmount)}`
    ];
    if (biz.upiId) {
      msgLines.push('', `*UPI ID:* ${biz.upiId}`);
    }
    msgLines.push('', 'Thank you for your business!');
    window.open(`https://wa.me/${digits}?text=${encodeURIComponent(msgLines.join('\n'))}`, '_blank');
  };

  const openWhatsAppPendingFollowup = (sheet: MeasurementSheet, estValue: number) => {
    const digits = extractWhatsAppDigits(sheet.customerPhone || '');
    if (!digits) return;
    const cust = sheet.customerName || 'Sir/Madam';
    const msg = [
      `*${biz.companyName}*`,
      `Hello *${cust}*, your measurement sheet *${sheet.sheetName}* (${sheet.referenceNumber || ''}) with ${sheet.totalPieces || 0} pcs (Est. ₹${formatIndianCurrency(estValue)}) is ready for confirmation.`,
      `Please confirm so we can process your order.`
    ].join('\n');
    window.open(`https://wa.me/${digits}?text=${encodeURIComponent(msg)}`, '_blank');
  };

  const maxTimelineTotal = useMemo(() => {
    let max = 0;
    for (const bucket of summary.timeline) {
      const total = bucket.confirmedPaid + bucket.confirmedDue + bucket.unconfirmedAmount;
      if (total > max) max = total;
    }
    return max;
  }, [summary.timeline]);

  const paidSharePct =
    summary.confirmedTotalAmount > 0
      ? Math.min(100, (summary.confirmedPaidAmount / summary.confirmedTotalAmount) * 100)
      : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
      {/* Header & Controls Card */}
      <div className="card" style={{ padding: isMobile ? '1rem' : '1.35rem 1.5rem' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.85rem',
            marginBottom: '1rem'
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '10px',
                  background: 'linear-gradient(135deg, #0f172a 0%, #334155 100%)',
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <BarChart3 size={18} />
              </div>
              <div>
                <h1 style={{ fontSize: isMobile ? '1.15rem' : '1.35rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                  Business Analytics &amp; Ledger
                </h1>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: 0 }}>
                  Confirmed Due vs Paid collections, Unconfirmed product queue &amp; mill insights
                </p>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => loadSheets(true)}
              disabled={refreshing}
              style={{ gap: '0.35rem' }}
            >
              <RefreshCw size={14} className={refreshing ? 'spin' : undefined} />
              {refreshing ? 'Refreshing...' : 'Refresh'}
            </button>
            <button
              type="button"
              className="btn btn-accent btn-sm"
              onClick={handleExportCsv}
              disabled={summary.totalSheets === 0}
              style={{ gap: '0.35rem' }}
            >
              <Download size={14} />
              Export CSV
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.65rem'
          }}
        >
          {/* Timeframe Pills */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
            {TIMEFRAME_OPTIONS.map((opt) => {
              const active = timeframe === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTimeframe(opt.id)}
                  style={{
                    padding: '0.38rem 0.72rem',
                    borderRadius: '999px',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    border: active ? '1px solid #0f172a' : '1px solid rgba(148,163,184,0.35)',
                    background: active ? '#0f172a' : 'rgba(255,255,255,0.75)',
                    color: active ? '#ffffff' : '#334155',
                    cursor: 'pointer'
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Search & Voucher Type */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', flex: isMobile ? '1 1 100%' : '0 1 auto' }}>
            <div style={{ display: 'flex', borderRadius: '10px', overflow: 'hidden', border: '1px solid rgba(148,163,184,0.35)', background: 'rgba(255,255,255,0.8)' }}>
              {(['all', 'sales', 'purchase'] as VoucherFilter[]).map((vt) => (
                <button
                  key={vt}
                  type="button"
                  onClick={() => setVoucherFilter(vt)}
                  style={{
                    padding: '0.35rem 0.65rem',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    border: 'none',
                    background: voucherFilter === vt ? '#1e293b' : 'transparent',
                    color: voucherFilter === vt ? '#ffffff' : '#475569',
                    cursor: 'pointer',
                    textTransform: 'capitalize'
                  }}
                >
                  {vt}
                </button>
              ))}
            </div>

            <div style={{ position: 'relative', flex: isMobile ? '1 1 180px' : '0 0 220px' }}>
              <Search
                size={14}
                style={{ position: 'absolute', left: '0.65rem', top: '50%', transform: 'translateY(-50%)', color: '#64748b' }}
              />
              <input
                type="text"
                className="form-input"
                placeholder="Search customer, ref, staff..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ paddingLeft: '2rem', paddingRight: searchQuery ? '1.8rem' : '0.65rem', height: '34px', fontSize: '0.8rem' }}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  style={{
                    position: 'absolute',
                    right: '0.45rem',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: '#64748b',
                    padding: 0,
                    display: 'flex'
                  }}
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="card" style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
          Loading business records &amp; analytics...
        </div>
      ) : (
        <>
          {/* Hero KPI Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: isMobile ? 'repeat(1, 1fr)' : 'repeat(4, minmax(0, 1fr))',
              gap: '0.85rem'
            }}
          >
            {/* Confirmed Paid */}
            <div
              className="card"
              onClick={() => {
                setActiveTab('confirmed');
                setConfirmedFilter('paid');
              }}
              style={{
                padding: '1rem 1.15rem',
                cursor: 'pointer',
                background: 'linear-gradient(135deg, rgba(236, 253, 245, 0.92), rgba(255, 255, 255, 0.85))',
                borderColor: 'rgba(16, 185, 129, 0.35)'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#065f46', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                  Confirmed Paid
                </span>
                <span
                  style={{
                    fontSize: '0.7rem',
                    fontWeight: 800,
                    padding: '0.15rem 0.45rem',
                    borderRadius: '999px',
                    background: '#d1fae5',
                    color: '#065f46'
                  }}
                >
                  {summary.collectionRatePercent}% Collected
                </span>
              </div>
              <div style={{ fontSize: '1.45rem', fontWeight: 900, color: '#047857', lineHeight: 1.15 }}>
                ₹{formatIndianCurrency(summary.confirmedPaidAmount)}
              </div>
              <div style={{ fontSize: '0.75rem', color: '#065f46', marginTop: '0.4rem', fontWeight: 600 }}>
                {summary.paidOrdersCount} paid &bull; {summary.partialOrdersCount} partial orders
              </div>
            </div>

            {/* Confirmed Due */}
            <div
              className="card"
              onClick={() => {
                setActiveTab('confirmed');
                setConfirmedFilter('due_only');
              }}
              style={{
                padding: '1rem 1.15rem',
                cursor: 'pointer',
                background:
                  summary.confirmedDueAmount > 0
                    ? 'linear-gradient(135deg, rgba(254, 242, 242, 0.92), rgba(255, 255, 255, 0.85))'
                    : 'linear-gradient(135deg, rgba(248, 250, 252, 0.92), rgba(255, 255, 255, 0.85))',
                borderColor: summary.confirmedDueAmount > 0 ? 'rgba(239, 68, 68, 0.35)' : 'rgba(148, 163, 184, 0.3)'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#991b1b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                  Confirmed Due
                </span>
                <AlertCircle size={16} color={summary.confirmedDueAmount > 0 ? '#dc2626' : '#64748b'} />
              </div>
              <div style={{ fontSize: '1.45rem', fontWeight: 900, color: summary.confirmedDueAmount > 0 ? '#b91c1c' : '#334155', lineHeight: 1.15 }}>
                ₹{formatIndianCurrency(summary.confirmedDueAmount)}
              </div>
              <div style={{ fontSize: '0.75rem', color: '#7f1d1d', marginTop: '0.4rem', fontWeight: 600 }}>
                {summary.dueOrdersCount + summary.partialOrdersCount} orders due &bull; Total ₹{formatIndianCurrency(summary.confirmedTotalAmount)}
              </div>
            </div>

            {/* Unconfirmed Products */}
            <div
              className="card"
              onClick={() => {
                setActiveTab('unconfirmed');
                setUnconfirmedSubTab('products');
              }}
              style={{
                padding: '1rem 1.15rem',
                cursor: 'pointer',
                background: 'linear-gradient(135deg, rgba(238, 242, 255, 0.92), rgba(255, 255, 255, 0.85))',
                borderColor: 'rgba(99, 102, 241, 0.35)'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#3730a3', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                  Unconfirmed Products
                </span>
                <Package size={16} color="#4f46e5" />
              </div>
              <div style={{ fontSize: '1.45rem', fontWeight: 900, color: '#312e81', lineHeight: 1.15 }}>
                {summary.unconfirmedTotalPieces.toLocaleString('en-IN')} Pcs
                <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#4338ca', marginLeft: '0.4rem' }}>
                  ({summary.unconfirmedDistinctProducts} items)
                </span>
              </div>
              <div style={{ fontSize: '0.75rem', color: '#3730a3', marginTop: '0.4rem', fontWeight: 600 }}>
                {summary.unconfirmedCount} sheets &bull; {formatValue(summary.unconfirmedTotalCft)} CFT &bull; ₹{formatIndianCurrency(summary.unconfirmedTotalAmount)}
              </div>
            </div>

            {/* Total Activity & Confirmation Rate */}
            <div
              className="card"
              onClick={() => setActiveTab('overview')}
              style={{
                padding: '1rem 1.15rem',
                cursor: 'pointer',
                background: 'linear-gradient(135deg, rgba(255, 251, 235, 0.92), rgba(255, 255, 255, 0.85))',
                borderColor: 'rgba(217, 119, 6, 0.35)'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#92400e', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                  Order Conversion
                </span>
                <TrendingUp size={16} color="#b45309" />
              </div>
              <div style={{ fontSize: '1.45rem', fontWeight: 900, color: '#78350f', lineHeight: 1.15 }}>
                {summary.confirmedCount} / {summary.totalSheets}
                <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#b45309', marginLeft: '0.4rem' }}>
                  ({summary.confirmationRatePercent}%)
                </span>
              </div>
              <div style={{ fontSize: '0.75rem', color: '#92400e', marginTop: '0.4rem', fontWeight: 600 }}>
                Avg Confirmed Bill: ₹{formatIndianCurrency(summary.avgConfirmedOrderValue)}
              </div>
            </div>
          </div>

          {/* Confirmed Collection Progress Meter */}
          <div className="card" style={{ padding: '0.95rem 1.2rem' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
              <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#0f172a' }}>
                Confirmed Payment Recovery Progress
              </span>
              <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#475569' }}>
                Paid ₹{formatIndianCurrency(summary.confirmedPaidAmount)} + Due ₹{formatIndianCurrency(summary.confirmedDueAmount)} = Total ₹{formatIndianCurrency(summary.confirmedTotalAmount)}
              </span>
            </div>
            <div
              style={{
                width: '100%',
                height: '12px',
                borderRadius: '999px',
                background: summary.confirmedTotalAmount > 0 ? '#fee2e2' : '#e2e8f0',
                overflow: 'hidden',
                display: 'flex'
              }}
            >
              <div
                style={{
                  width: `${paidSharePct}%`,
                  background: 'linear-gradient(90deg, #10b981 0%, #059669 100%)',
                  transition: 'width 0.3s ease'
                }}
              />
            </div>
          </div>

          {/* Sub-Navigation Tabs */}
          <div
            style={{
              display: 'flex',
              gap: '0.45rem',
              overflowX: 'auto',
              paddingBottom: '0.2rem'
            }}
          >
            {[
              { id: 'overview' as AnalyticsTab, label: 'Overview', icon: BarChart3 },
              { id: 'confirmed' as AnalyticsTab, label: `Due & Paid (${summary.confirmedCount})`, icon: IndianRupee },
              { id: 'unconfirmed' as AnalyticsTab, label: `Unconfirmed Products (${summary.unconfirmedCount})`, icon: Package },
              { id: 'breakdowns' as AnalyticsTab, label: 'Species, Customers & Staff', icon: Users }
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    padding: '0.55rem 0.95rem',
                    borderRadius: '12px',
                    fontSize: '0.82rem',
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                    cursor: 'pointer',
                    border: isActive ? '1px solid #0f172a' : '1px solid rgba(255,255,255,0.75)',
                    background: isActive ? '#0f172a' : 'rgba(255,255,255,0.7)',
                    color: isActive ? '#ffffff' : '#334155',
                    boxShadow: isActive ? '0 4px 12px rgba(15, 23, 42, 0.2)' : 'none'
                  }}
                >
                  <Icon size={15} />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Empty State */}
          {summary.totalSheets === 0 ? (
            <div className="card" style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
              No measurement sheets match the current filter. Try switching timeframe to <strong>All Time</strong> or clearing your search query.
            </div>
          ) : (
            <>
              {/* TAB 1: OVERVIEW */}
              {activeTab === 'overview' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {/* Timeline Chart + Category Split */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 1.35fr) minmax(0, 1fr)',
                      gap: '1rem'
                    }}
                  >
                    {/* Revenue & Pipeline Timeline */}
                    <div className="card" style={{ padding: '1.15rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                        <div>
                          <h2 style={{ fontSize: '0.98rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                            {summary.timelineMode === 'daily' ? 'Daily Activity Breakdown' : 'Monthly Revenue Trend'}
                          </h2>
                          <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                            Confirmed Paid vs Due vs Unconfirmed Pipeline
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: '0.6rem', fontSize: '0.7rem', fontWeight: 700, flexWrap: 'wrap' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', color: '#047857' }}>
                            <span style={{ width: '8px', height: '8px', borderRadius: '2px', background: '#10b981' }} /> Paid
                          </span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', color: '#b91c1c' }}>
                            <span style={{ width: '8px', height: '8px', borderRadius: '2px', background: '#f87171' }} /> Due
                          </span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', color: '#4338ca' }}>
                            <span style={{ width: '8px', height: '8px', borderRadius: '2px', background: '#818cf8' }} /> Pending
                          </span>
                        </div>
                      </div>

                      {summary.timeline.length === 0 ? (
                        <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', padding: '1.5rem 0', textAlign: 'center' }}>
                          No timeline data available.
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                          {summary.timeline.map((bucket) => {
                            const bucketTotal = bucket.confirmedPaid + bucket.confirmedDue + bucket.unconfirmedAmount;
                            const paidW = maxTimelineTotal > 0 ? (bucket.confirmedPaid / maxTimelineTotal) * 100 : 0;
                            const dueW = maxTimelineTotal > 0 ? (bucket.confirmedDue / maxTimelineTotal) * 100 : 0;
                            const unconfW = maxTimelineTotal > 0 ? (bucket.unconfirmedAmount / maxTimelineTotal) * 100 : 0;
                            return (
                              <div key={bucket.key} style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', fontWeight: 700, color: '#334155' }}>
                                  <span>{bucket.label} ({bucket.ordersCount})</span>
                                  <span>₹{formatIndianCurrency(bucketTotal)}</span>
                                </div>
                                <div
                                  style={{
                                    height: '10px',
                                    width: '100%',
                                    borderRadius: '999px',
                                    background: 'rgba(148, 163, 184, 0.16)',
                                    overflow: 'hidden',
                                    display: 'flex'
                                  }}
                                >
                                  {paidW > 0 && <div style={{ width: `${paidW}%`, background: '#10b981' }} title={`Paid: ₹${formatIndianCurrency(bucket.confirmedPaid)}`} />}
                                  {dueW > 0 && <div style={{ width: `${dueW}%`, background: '#f87171' }} title={`Due: ₹${formatIndianCurrency(bucket.confirmedDue)}`} />}
                                  {unconfW > 0 && <div style={{ width: `${unconfW}%`, background: '#818cf8' }} title={`Pending: ₹${formatIndianCurrency(bucket.unconfirmedAmount)}`} />}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Product Category Mix + Voucher Split */}
                    <div className="card" style={{ padding: '1.15rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                      <h2 style={{ fontSize: '0.98rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                        Category Breakdown
                      </h2>
                      {summary.categoryBreakdown.length === 0 ? (
                        <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>No product lines recorded yet.</div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                          {summary.categoryBreakdown.map((cat) => {
                            const badge = CATEGORY_BADGE_MAP[cat.category];
                            return (
                              <div
                                key={cat.category}
                                style={{
                                  padding: '0.6rem 0.75rem',
                                  borderRadius: '10px',
                                  background: 'rgba(255,255,255,0.75)',
                                  border: `1px solid ${badge.border}`
                                }}
                              >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                  <span style={{ fontSize: '0.82rem', fontWeight: 800, color: badge.color }}>{cat.label}</span>
                                  <span style={{ fontSize: '0.84rem', fontWeight: 800, color: '#0f172a' }}>
                                    ₹{formatIndianCurrency(cat.amount)}
                                  </span>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.73rem', color: '#475569', marginTop: '0.2rem', flexWrap: 'wrap', gap: '0.35rem' }}>
                                  <span>
                                    {cat.pieces} pcs
                                    {cat.cft > 0 ? ` • ${formatValue(cat.cft)} CFT` : ''}
                                    {cat.sqft > 0 ? ` • ${formatValue(cat.sqft, 2)} SQFT` : ''}
                                  </span>
                                  <span>
                                    Pending: {cat.unconfirmedPieces} pcs (₹{formatIndianCurrency(cat.unconfirmedAmount)})
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Sales vs Purchase & B2B vs B2C */}
                      <div style={{ borderTop: '1px solid var(--border-light)', paddingTop: '0.75rem', display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.55rem' }}>
                        <div style={{ padding: '0.55rem 0.65rem', borderRadius: '10px', background: 'rgba(241,245,249,0.85)' }}>
                          <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#475569' }}>Sales ({summary.salesCount})</div>
                          <div style={{ fontSize: '0.9rem', fontWeight: 800, color: '#0f172a' }}>₹{formatIndianCurrency(summary.salesAmount)}</div>
                          <div style={{ fontSize: '0.68rem', color: '#b91c1c', fontWeight: 700 }}>Due: ₹{formatIndianCurrency(summary.salesDueAmount)}</div>
                        </div>
                        <div style={{ padding: '0.55rem 0.65rem', borderRadius: '10px', background: 'rgba(241,245,249,0.85)' }}>
                          <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#475569' }}>Purchase ({summary.purchaseCount})</div>
                          <div style={{ fontSize: '0.9rem', fontWeight: 800, color: '#0f172a' }}>₹{formatIndianCurrency(summary.purchaseAmount)}</div>
                          <div style={{ fontSize: '0.68rem', color: '#475569', fontWeight: 600 }}>B2B {summary.b2bCount} &bull; B2C {summary.b2cCount}</div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Financial & Tax Breakdown + Actionable Highlights */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: isMobile ? '1fr' : 'repeat(3, minmax(0, 1fr))',
                      gap: '1rem'
                    }}
                  >
                    {/* Tax, Charges & Discounts Card */}
                    <div className="card" style={{ padding: '1.1rem' }}>
                      <h3 style={{ fontSize: '0.9rem', fontWeight: 800, color: '#0f172a', margin: '0 0 0.7rem 0' }}>
                        Confirmed Billing Breakdown
                      </h3>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.42rem', fontSize: '0.8rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: 'var(--text-muted)' }}>Material Subtotal</span>
                          <strong>₹{formatIndianCurrency(summary.confirmedMaterialTotal)}</strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: 'var(--text-muted)' }}>Charges (Planing/Sawing/Trans.)</span>
                          <strong>+ ₹{formatIndianCurrency(summary.confirmedChargesTotal)}</strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: 'var(--text-muted)' }}>Discounts Given</span>
                          <strong style={{ color: '#b45309' }}>- ₹{formatIndianCurrency(summary.confirmedDiscountTotal)}</strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: 'var(--text-muted)' }}>GST Charged</span>
                          <strong>+ ₹{formatIndianCurrency(summary.confirmedGstTotal)}</strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: 'var(--text-muted)' }}>Initial Advances Recorded</span>
                          <strong>₹{formatIndianCurrency(summary.confirmedAdvanceTotal)}</strong>
                        </div>
                        <div style={{ borderTop: '1px solid var(--border-light)', paddingTop: '0.45rem', marginTop: '0.2rem', display: 'flex', justifyContent: 'space-between', fontSize: '0.86rem' }}>
                          <span style={{ fontWeight: 800 }}>Total Confirmed Billed</span>
                          <strong style={{ color: '#0f172a' }}>₹{formatIndianCurrency(summary.confirmedTotalAmount)}</strong>
                        </div>
                      </div>
                    </div>

                    {/* Top Pending Due Collections */}
                    <div className="card" style={{ padding: '1.1rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                        <h3 style={{ fontSize: '0.9rem', fontWeight: 800, color: '#991b1b', margin: 0 }}>
                          Top Due Collections
                        </h3>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            setActiveTab('confirmed');
                            setConfirmedFilter('due_only');
                          }}
                          style={{ fontSize: '0.73rem', padding: '0.2rem 0.45rem' }}
                        >
                          View All
                        </button>
                      </div>
                      {topDueHighlights.length === 0 ? (
                        <div style={{ fontSize: '0.8rem', color: '#047857', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.35rem', paddingTop: '0.4rem' }}>
                          <CheckCircle2 size={15} /> Zero overdue balance across confirmed orders.
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                          {topDueHighlights.map((ord) => (
                            <div
                              key={ord.sheet.id}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: '0.45rem',
                                padding: '0.45rem 0.6rem',
                                borderRadius: '8px',
                                background: 'rgba(255,255,255,0.75)',
                                border: '1px solid rgba(239,68,68,0.2)'
                              }}
                            >
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {ord.sheet.customerName || ord.sheet.sheetName}
                                </div>
                                <div style={{ fontSize: '0.68rem', color: '#64748b' }}>
                                  {ord.dateKey} &bull; Paid ₹{formatIndianCurrency(ord.payment.paidAmount)}
                                </div>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0 }}>
                                <span style={{ fontSize: '0.78rem', fontWeight: 800, color: '#b91c1c' }}>
                                  ₹{formatIndianCurrency(ord.payment.dueAmount)}
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() => openPaymentModal(ord)}
                                  style={{ padding: '0.22rem 0.48rem', fontSize: '0.7rem' }}
                                >
                                  Pay
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Top Unconfirmed Products */}
                    <div className="card" style={{ padding: '1.1rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                        <h3 style={{ fontSize: '0.9rem', fontWeight: 800, color: '#312e81', margin: 0 }}>
                          Top Unconfirmed Products
                        </h3>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            setActiveTab('unconfirmed');
                            setUnconfirmedSubTab('products');
                          }}
                          style={{ fontSize: '0.73rem', padding: '0.2rem 0.45rem' }}
                        >
                          View All
                        </button>
                      </div>
                      {summary.unconfirmedProducts.length === 0 ? (
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                          All products are in confirmed orders.
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                          {summary.unconfirmedProducts.slice(0, 5).map((prod) => (
                            <div
                              key={prod.key}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: '0.45rem',
                                padding: '0.45rem 0.6rem',
                                borderRadius: '8px',
                                background: 'rgba(255,255,255,0.75)',
                                border: '1px solid rgba(99,102,241,0.2)'
                              }}
                            >
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: '0.77rem', fontWeight: 800, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {prod.productName}
                                </div>
                                <div style={{ fontSize: '0.68rem', color: '#4f46e5', fontWeight: 600 }}>
                                  {prod.pieces} pcs &bull; {prod.ordersCount} pending sheets
                                </div>
                              </div>
                              <span style={{ fontSize: '0.78rem', fontWeight: 800, color: '#312e81', flexShrink: 0 }}>
                                ₹{formatIndianCurrency(prod.amount)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: CONFIRMED DUE & PAID LEDGER */}
              {activeTab === 'confirmed' && (
                <div className="card" style={{ padding: isMobile ? '0.95rem' : '1.25rem' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.65rem', marginBottom: '1rem' }}>
                    <div>
                      <h2 style={{ fontSize: '1rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                        Confirmed Orders Payment Ledger
                      </h2>
                      <p style={{ fontSize: '0.76rem', color: 'var(--text-muted)', margin: 0 }}>
                        Tap <strong>Record Payment</strong> on any order to log partial installments or mark full payment.
                      </p>
                    </div>

                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                      {[
                        { id: 'all' as ConfirmedFilter, label: `All (${summary.confirmedCount})` },
                        { id: 'due_only' as ConfirmedFilter, label: `Due (${summary.dueOrdersCount + summary.partialOrdersCount})` },
                        { id: 'partial' as ConfirmedFilter, label: `Partial (${summary.partialOrdersCount})` },
                        { id: 'paid' as ConfirmedFilter, label: `Paid (${summary.paidOrdersCount})` }
                      ].map((f) => {
                        const active = confirmedFilter === f.id;
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setConfirmedFilter(f.id)}
                            style={{
                              padding: '0.34rem 0.68rem',
                              borderRadius: '999px',
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: active ? '1px solid #0f172a' : '1px solid rgba(148,163,184,0.35)',
                              background: active ? '#0f172a' : 'rgba(255,255,255,0.75)',
                              color: active ? '#ffffff' : '#334155'
                            }}
                          >
                            {f.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {filteredConfirmedOrders.length === 0 ? (
                    <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                      No confirmed orders in this filter.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                      {filteredConfirmedOrders.slice(0, visibleLimit).map((ord) => {
                        const { sheet, payment } = ord;
                        const statusColor =
                          payment.status === 'paid'
                            ? { bg: '#d1fae5', color: '#065f46', label: 'FULLY PAID' }
                            : payment.status === 'partial'
                              ? { bg: '#fef3c7', color: '#92400e', label: 'PARTIAL PAID' }
                              : { bg: '#fee2e2', color: '#991b1b', label: 'PAYMENT DUE' };
                        const waDigits = extractWhatsAppDigits(sheet.customerPhone || '');

                        return (
                          <div
                            key={sheet.id}
                            style={{
                              padding: '0.85rem 0.95rem',
                              borderRadius: '12px',
                              background: 'rgba(255,255,255,0.82)',
                              border: payment.dueAmount > 0.01 ? '1px solid rgba(239,68,68,0.22)' : '1px solid rgba(16,185,129,0.25)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '0.55rem'
                            }}
                          >
                            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                              <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                                  <span style={{ fontSize: '0.92rem', fontWeight: 800, color: '#0f172a' }}>
                                    {sheet.customerName || 'Direct Cash Customer'}
                                  </span>
                                  <span
                                    style={{
                                      fontSize: '0.66rem',
                                      fontWeight: 800,
                                      padding: '0.14rem 0.45rem',
                                      borderRadius: '999px',
                                      background: statusColor.bg,
                                      color: statusColor.color
                                    }}
                                  >
                                    {statusColor.label}
                                  </span>
                                  <span
                                    style={{
                                      fontSize: '0.66rem',
                                      fontWeight: 700,
                                      padding: '0.12rem 0.4rem',
                                      borderRadius: '6px',
                                      background: '#f1f5f9',
                                      color: '#475569',
                                      textTransform: 'uppercase'
                                    }}
                                  >
                                    {sheet.voucherType || 'sales'}
                                  </span>
                                </div>
                                <div style={{ fontSize: '0.75rem', color: '#475569', marginTop: '0.18rem' }}>
                                  <strong>{sheet.sheetName}</strong> &bull; {ord.dateKey}
                                  {sheet.referenceNumber ? ` • ${sheet.referenceNumber}` : ''}
                                  {sheet.createdByName ? ` • By ${sheet.createdByName}` : ''}
                                </div>
                                <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '0.12rem' }}>
                                  {ord.itemsSummary}
                                </div>
                              </div>

                              <div style={{ textAlign: isMobile ? 'left' : 'right' }}>
                                <div style={{ fontSize: '0.73rem', color: '#64748b' }}>
                                  Bill: <strong style={{ color: '#0f172a' }}>₹{formatIndianCurrency(payment.billTotal)}</strong>
                                  {' • '}
                                  Paid: <strong style={{ color: '#047857' }}>₹{formatIndianCurrency(payment.paidAmount)}</strong>
                                </div>
                                <div style={{ fontSize: '1rem', fontWeight: 900, color: payment.dueAmount > 0.01 ? '#b91c1c' : '#047857' }}>
                                  Due: ₹{formatIndianCurrency(payment.dueAmount)}
                                </div>
                              </div>
                            </div>

                            {/* Progress Bar */}
                            <div style={{ height: '6px', width: '100%', borderRadius: '999px', background: '#fee2e2', overflow: 'hidden' }}>
                              <div
                                style={{
                                  width: `${payment.paymentProgressPercent}%`,
                                  height: '100%',
                                  background: '#10b981'
                                }}
                              />
                            </div>

                            {(payment.paymentNote || payment.paymentUpdatedAt) && (
                              <div style={{ fontSize: '0.72rem', color: '#475569', background: '#f8fafc', padding: '0.35rem 0.55rem', borderRadius: '8px' }}>
                                {payment.paymentNote && <span><strong>Note:</strong> {payment.paymentNote} </span>}
                                {payment.paymentUpdatedAt && (
                                  <span style={{ color: '#64748b' }}>
                                    (Updated: {formatInvoiceTimestamp(payment.paymentUpdatedAt)})
                                  </span>
                                )}
                              </div>
                            )}

                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', alignItems: 'center', justifyContent: 'flex-end' }}>
                              {waDigits && payment.dueAmount > 0.01 && (
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  onClick={() => openWhatsAppDueReminder(ord)}
                                  style={{ color: '#15803d', borderColor: '#86efac', gap: '0.3rem' }}
                                >
                                  <MessageCircle size={13} />
                                  Due Reminder
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                onClick={() => openFullSheet(sheet)}
                                disabled={openingSheetId === sheet.id}
                                style={{ gap: '0.3rem' }}
                              >
                                <ExternalLink size={13} />
                                {openingSheetId === sheet.id ? 'Opening...' : 'Open Sheet'}
                              </button>
                              <button
                                type="button"
                                className="btn btn-accent btn-sm"
                                onClick={() => openPaymentModal(ord)}
                                style={{ gap: '0.3rem' }}
                              >
                                <CreditCard size={13} />
                                Record Payment
                              </button>
                            </div>
                          </div>
                        );
                      })}

                      {filteredConfirmedOrders.length > visibleLimit && (
                        <button
                          type="button"
                          className="btn btn-outline"
                          onClick={handleShowMore}
                          style={{ alignSelf: 'center', marginTop: '0.5rem' }}
                        >
                          Show More ({filteredConfirmedOrders.length - visibleLimit} remaining)
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: UNCONFIRMED PRODUCTS & ORDERS */}
              {activeTab === 'unconfirmed' && (
                <div className="card" style={{ padding: isMobile ? '0.95rem' : '1.25rem' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.65rem', marginBottom: '1rem' }}>
                    <div>
                      <h2 style={{ fontSize: '1rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                        Unconfirmed (Pending) Products &amp; Orders
                      </h2>
                      <p style={{ fontSize: '0.76rem', color: 'var(--text-muted)', margin: 0 }}>
                        {summary.unconfirmedTotalPieces} pieces ({formatValue(summary.unconfirmedTotalCft)} CFT &bull; {formatValue(summary.unconfirmedTotalSqft, 2)} SQFT) across {summary.unconfirmedCount} unconfirmed sheets
                      </p>
                    </div>

                    <div style={{ display: 'flex', gap: '0.35rem' }}>
                      <button
                        type="button"
                        onClick={() => setUnconfirmedSubTab('products')}
                        style={{
                          padding: '0.36rem 0.72rem',
                          borderRadius: '999px',
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: unconfirmedSubTab === 'products' ? '1px solid #312e81' : '1px solid rgba(148,163,184,0.35)',
                          background: unconfirmedSubTab === 'products' ? '#312e81' : 'rgba(255,255,255,0.75)',
                          color: unconfirmedSubTab === 'products' ? '#ffffff' : '#334155'
                        }}
                      >
                        By Product ({summary.unconfirmedProducts.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setUnconfirmedSubTab('orders')}
                        style={{
                          padding: '0.36rem 0.72rem',
                          borderRadius: '999px',
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: unconfirmedSubTab === 'orders' ? '1px solid #312e81' : '1px solid rgba(148,163,184,0.35)',
                          background: unconfirmedSubTab === 'orders' ? '#312e81' : 'rgba(255,255,255,0.75)',
                          color: unconfirmedSubTab === 'orders' ? '#ffffff' : '#334155'
                        }}
                      >
                        Pending Sheets ({summary.unconfirmedOrders.length})
                      </button>
                    </div>
                  </div>

                  {unconfirmedSubTab === 'products' ? (
                    summary.unconfirmedProducts.length === 0 ? (
                      <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                        No unconfirmed product items found in the selected timeframe.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                        {summary.unconfirmedProducts.slice(0, visibleLimit).map((prod: UnconfirmedProductSummary) => {
                          const catStyle = CATEGORY_BADGE_MAP[prod.category];
                          const isExpanded = expandedProductKey === prod.key;
                          return (
                            <div
                              key={prod.key}
                              style={{
                                padding: '0.8rem 0.95rem',
                                borderRadius: '12px',
                                background: 'rgba(255,255,255,0.82)',
                                border: '1px solid rgba(99,102,241,0.22)'
                              }}
                            >
                              <div
                                onClick={() => setExpandedProductKey(isExpanded ? null : prod.key)}
                                style={{
                                  display: 'flex',
                                  flexWrap: 'wrap',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  gap: '0.5rem',
                                  cursor: 'pointer'
                                }}
                              >
                                <div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                                    <span
                                      style={{
                                        fontSize: '0.66rem',
                                        fontWeight: 800,
                                        padding: '0.14rem 0.45rem',
                                        borderRadius: '999px',
                                        background: catStyle.bg,
                                        color: catStyle.color,
                                        border: `1px solid ${catStyle.border}`
                                      }}
                                    >
                                      {catStyle.label}
                                    </span>
                                    <span style={{ fontSize: '0.9rem', fontWeight: 800, color: '#0f172a' }}>
                                      {prod.productName}
                                    </span>
                                  </div>
                                  <div style={{ fontSize: '0.74rem', color: '#475569', marginTop: '0.2rem' }}>
                                    <strong>{prod.pieces} pcs</strong>
                                    {prod.cft > 0 ? ` • ${formatValue(prod.cft)} CFT` : ''}
                                    {prod.cbm > 0 ? ` • ${formatValue(prod.cbm)} CBM` : ''}
                                    {prod.sqft > 0 ? ` • ${formatValue(prod.sqft, 2)} SQFT` : ''}
                                    {` • ${prod.rowCount} rows in ${prod.ordersCount} pending sheet(s)`}
                                  </div>
                                  {prod.sampleSizes.length > 0 && (
                                    <div style={{ fontSize: '0.7rem', color: '#64748b', marginTop: '0.15rem' }}>
                                      Sizes: {prod.sampleSizes.join(', ')}
                                    </div>
                                  )}
                                </div>

                                <div style={{ textAlign: isMobile ? 'left' : 'right' }}>
                                  <div style={{ fontSize: '0.95rem', fontWeight: 900, color: '#312e81' }}>
                                    ₹{formatIndianCurrency(prod.amount)}
                                  </div>
                                  <div style={{ fontSize: '0.7rem', color: '#4f46e5', fontWeight: 700 }}>
                                    {isExpanded ? 'Hide orders ▲' : 'Show orders ▼'}
                                  </div>
                                </div>
                              </div>

                              {isExpanded && prod.orderRefs.length > 0 && (
                                <div style={{ marginTop: '0.65rem', paddingTop: '0.55rem', borderTop: '1px dashed rgba(99,102,241,0.25)', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                                  {prod.orderRefs.map((ref) => {
                                    const matchingOrder = summary.unconfirmedOrders.find((o) => o.sheet.id === ref.sheetId);
                                    return (
                                      <div
                                        key={ref.sheetId}
                                        style={{
                                          display: 'flex',
                                          justifyContent: 'space-between',
                                          alignItems: 'center',
                                          fontSize: '0.75rem',
                                          background: '#f8fafc',
                                          padding: '0.38rem 0.55rem',
                                          borderRadius: '8px'
                                        }}
                                      >
                                        <span>
                                          <strong>{ref.customerName}</strong> ({ref.sheetName}) &bull; {ref.pieces} pcs &bull; ₹{formatIndianCurrency(ref.amount)}
                                        </span>
                                        {matchingOrder && (
                                          <button
                                            type="button"
                                            className="btn btn-outline btn-sm"
                                            onClick={() => openFullSheet(matchingOrder.sheet)}
                                            style={{ padding: '0.18rem 0.5rem', fontSize: '0.7rem' }}
                                          >
                                            Open
                                          </button>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}

                        {summary.unconfirmedProducts.length > visibleLimit && (
                          <button
                            type="button"
                            className="btn btn-outline"
                            onClick={handleShowMore}
                            style={{ alignSelf: 'center', marginTop: '0.5rem' }}
                          >
                            Show More ({summary.unconfirmedProducts.length - visibleLimit} remaining)
                          </button>
                        )}
                      </div>
                    )
                  ) : summary.unconfirmedOrders.length === 0 ? (
                    <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                      No unconfirmed sheets in this filter.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                      {summary.unconfirmedOrders.slice(0, visibleLimit).map((ord) => {
                        const waDigits = extractWhatsAppDigits(ord.sheet.customerPhone || '');
                        return (
                          <div
                            key={ord.sheet.id}
                            style={{
                              padding: '0.8rem 0.95rem',
                              borderRadius: '12px',
                              background: 'rgba(255,255,255,0.82)',
                              border: '1px solid rgba(148,163,184,0.3)',
                              display: 'flex',
                              flexWrap: 'wrap',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: '0.6rem'
                            }}
                          >
                            <div style={{ flex: '1 1 240px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '0.9rem', fontWeight: 800, color: '#0f172a' }}>
                                  {ord.sheet.customerName || 'Direct Cash Customer'}
                                </span>
                                <span
                                  style={{
                                    fontSize: '0.66rem',
                                    fontWeight: 700,
                                    padding: '0.14rem 0.45rem',
                                    borderRadius: '999px',
                                    background: '#e0e7ff',
                                    color: '#3730a3',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.2rem'
                                  }}
                                >
                                  <Clock size={10} />
                                  {ord.ageDays === 0 ? 'Today' : `${ord.ageDays}d pending`}
                                </span>
                              </div>
                              <div style={{ fontSize: '0.74rem', color: '#475569', marginTop: '0.15rem' }}>
                                <strong>{ord.sheet.sheetName}</strong> &bull; {ord.dateKey} &bull; {ord.pieces} pcs
                                {ord.cft > 0 ? ` • ${formatValue(ord.cft)} CFT` : ''}
                                {ord.sqft > 0 ? ` • ${formatValue(ord.sqft, 2)} SQFT` : ''}
                              </div>
                              <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '0.12rem' }}>
                                {ord.productsPreview}
                              </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                              <div style={{ fontSize: '0.95rem', fontWeight: 900, color: '#312e81', marginRight: '0.25rem' }}>
                                ₹{formatIndianCurrency(ord.estimatedValue)}
                              </div>
                              {waDigits && (
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  onClick={() => openWhatsAppPendingFollowup(ord.sheet, ord.estimatedValue)}
                                  style={{ color: '#15803d', borderColor: '#86efac', gap: '0.3rem' }}
                                >
                                  <MessageCircle size={13} />
                                  Follow Up
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => openFullSheet(ord.sheet)}
                                disabled={openingSheetId === ord.sheet.id}
                                style={{ gap: '0.3rem' }}
                              >
                                <ExternalLink size={13} />
                                {openingSheetId === ord.sheet.id ? 'Opening...' : 'Open'}
                              </button>
                            </div>
                          </div>
                        );
                      })}

                      {summary.unconfirmedOrders.length > visibleLimit && (
                        <button
                          type="button"
                          className="btn btn-outline"
                          onClick={handleShowMore}
                          style={{ alignSelf: 'center', marginTop: '0.5rem' }}
                        >
                          Show More ({summary.unconfirmedOrders.length - visibleLimit} remaining)
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: SPECIES, CUSTOMERS & STAFF BREAKDOWNS */}
              {activeTab === 'breakdowns' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {/* Wood Species Breakdown */}
                  <div className="card" style={{ padding: isMobile ? '0.95rem' : '1.25rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginBottom: '0.85rem' }}>
                      <Layers size={17} color="#0f172a" />
                      <h2 style={{ fontSize: '1rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                        Wood Species &amp; Product Grades Breakdown
                      </h2>
                    </div>

                    {summary.speciesBreakdown.length === 0 ? (
                      <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>No wood species data yet.</div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                        {summary.speciesBreakdown.slice(0, visibleLimit).map((sp) => (
                          <div
                            key={sp.species}
                            style={{
                              padding: '0.65rem 0.8rem',
                              borderRadius: '10px',
                              background: 'rgba(255,255,255,0.78)',
                              border: '1px solid rgba(148,163,184,0.25)'
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                              <span style={{ fontSize: '0.85rem', fontWeight: 800, color: '#0f172a' }}>
                                {sp.species}
                              </span>
                              <span style={{ fontSize: '0.86rem', fontWeight: 900, color: '#0f172a' }}>
                                ₹{formatIndianCurrency(sp.amount)} ({sp.sharePercent}%)
                              </span>
                            </div>
                            <div style={{ width: '100%', height: '5px', background: '#e2e8f0', borderRadius: '999px', margin: '0.35rem 0', overflow: 'hidden' }}>
                              <div style={{ width: `${Math.min(100, sp.sharePercent)}%`, height: '100%', background: '#0f172a' }} />
                            </div>
                            <div style={{ fontSize: '0.72rem', color: '#475569' }}>
                              {sp.ordersCount} sheets ({sp.confirmedCount} confirmed, {sp.unconfirmedCount} pending) &bull; {sp.pieces} pcs
                              {sp.cft > 0 ? ` • ${formatValue(sp.cft)} CFT` : ''}
                              {sp.sqft > 0 ? ` • ${formatValue(sp.sqft, 2)} SQFT` : ''}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Customer Ledger + Staff Performance */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 1.35fr) minmax(0, 1fr)',
                      gap: '1rem'
                    }}
                  >
                    {/* Customer Ledger */}
                    <div className="card" style={{ padding: isMobile ? '0.95rem' : '1.25rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginBottom: '0.8rem' }}>
                        <Users size={17} color="#0f172a" />
                        <h2 style={{ fontSize: '0.98rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                          Customer Payment Ledger ({summary.customerLedger.length})
                        </h2>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {summary.customerLedger.slice(0, visibleLimit).map((cust) => (
                          <div
                            key={cust.key}
                            style={{
                              padding: '0.6rem 0.75rem',
                              borderRadius: '10px',
                              background: 'rgba(255,255,255,0.78)',
                              border: cust.dueAmount > 0.01 ? '1px solid rgba(239,68,68,0.25)' : '1px solid rgba(148,163,184,0.25)',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: '0.5rem',
                              flexWrap: 'wrap'
                            }}
                          >
                            <div>
                              <div style={{ fontSize: '0.84rem', fontWeight: 800, color: '#0f172a' }}>
                                {cust.customerName}
                                <span style={{ marginLeft: '0.4rem', fontSize: '0.65rem', padding: '0.1rem 0.35rem', borderRadius: '4px', background: '#f1f5f9', color: '#475569', textTransform: 'uppercase' }}>
                                  {cust.customerType}
                                </span>
                              </div>
                              <div style={{ fontSize: '0.72rem', color: '#475569' }}>
                                {cust.customerPhone ? `${cust.customerPhone} • ` : ''}
                                {cust.confirmedOrders} confirmed &bull; {cust.unconfirmedOrders} pending &bull; Last: {cust.lastDateKey}
                              </div>
                            </div>

                            <div style={{ textAlign: isMobile ? 'left' : 'right', fontSize: '0.74rem' }}>
                              <div>
                                Paid <strong style={{ color: '#047857' }}>₹{formatIndianCurrency(cust.paidAmount)}</strong>
                                {' / '}Billed <strong>₹{formatIndianCurrency(cust.confirmedBilled)}</strong>
                              </div>
                              <div style={{ fontWeight: 800, color: cust.dueAmount > 0.01 ? '#b91c1c' : '#047857' }}>
                                Due: ₹{formatIndianCurrency(cust.dueAmount)}
                                {cust.unconfirmedAmount > 0 ? ` • Pending ₹${formatIndianCurrency(cust.unconfirmedAmount)}` : ''}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Staff Performance */}
                    <div className="card" style={{ padding: isMobile ? '0.95rem' : '1.25rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginBottom: '0.8rem' }}>
                        <UserCheck size={17} color="#0f172a" />
                        <h2 style={{ fontSize: '0.98rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                          Staff / Prepared By Performance
                        </h2>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {summary.staffPerformance.map((st) => (
                          <div
                            key={st.staffName}
                            style={{
                              padding: '0.6rem 0.75rem',
                              borderRadius: '10px',
                              background: 'rgba(255,255,255,0.78)',
                              border: '1px solid rgba(148,163,184,0.25)'
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span style={{ fontSize: '0.84rem', fontWeight: 800, color: '#0f172a' }}>{st.staffName}</span>
                              <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#0f172a' }}>
                                ₹{formatIndianCurrency(st.confirmedAmount)}
                              </span>
                            </div>
                            <div style={{ fontSize: '0.72rem', color: '#475569', marginTop: '0.18rem', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.25rem' }}>
                              <span>{st.totalSheets} sheets ({st.confirmedCount} conf / {st.unconfirmedCount} pend)</span>
                              <span>
                                Paid ₹{formatIndianCurrency(st.collectedAmount)} &bull;{' '}
                                <span style={{ color: st.dueAmount > 0.01 ? '#b91c1c' : '#047857', fontWeight: 700 }}>
                                  Due ₹{formatIndianCurrency(st.dueAmount)}
                                </span>
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* Record Payment Modal */}
      {paymentModalOrder && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            zIndex: 1100
          }}
        >
          <div
            className="card"
            style={{
              width: '100%',
              maxWidth: '460px',
              background: '#ffffff',
              padding: '1.25rem',
              borderRadius: '16px',
              boxShadow: '0 24px 48px rgba(15, 23, 42, 0.35)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: '#0f172a' }}>
                  Record Payment Received
                </h3>
                <div style={{ fontSize: '0.76rem', color: '#475569' }}>
                  {paymentModalOrder.sheet.customerName || paymentModalOrder.sheet.sheetName} ({paymentModalOrder.sheet.referenceNumber || paymentModalOrder.dateKey})
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setPaymentModalOrder(null)}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: '0.45rem',
                padding: '0.65rem',
                borderRadius: '10px',
                background: '#f8fafc',
                marginBottom: '0.85rem',
                textAlign: 'center'
              }}
            >
              <div>
                <div style={{ fontSize: '0.68rem', color: '#64748b', fontWeight: 700 }}>Bill Total</div>
                <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#0f172a' }}>
                  ₹{formatIndianCurrency(paymentModalOrder.payment.billTotal)}
                </div>
              </div>
              <div>
                <div style={{ fontSize: '0.68rem', color: '#64748b', fontWeight: 700 }}>Current Paid</div>
                <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#047857' }}>
                  ₹{formatIndianCurrency(paymentModalOrder.payment.paidAmount)}
                </div>
              </div>
              <div>
                <div style={{ fontSize: '0.68rem', color: '#64748b', fontWeight: 700 }}>Current Due</div>
                <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#b91c1c' }}>
                  ₹{formatIndianCurrency(paymentModalOrder.payment.dueAmount)}
                </div>
              </div>
            </div>

            <form onSubmit={handleSavePayment} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div>
                <label className="form-label" style={{ fontSize: '0.78rem', fontWeight: 700 }}>
                  Total Paid Amount (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  className="form-input"
                  value={paidInput}
                  onChange={(e) => setPaidInput(e.target.value)}
                  placeholder="Enter total amount paid so far"
                  required
                />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginTop: '0.45rem' }}>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setPaidInput(String(paymentModalOrder.payment.billTotal))}
                    style={{ fontSize: '0.7rem', padding: '0.25rem 0.5rem' }}
                  >
                    Full Paid (₹{formatIndianCurrency(paymentModalOrder.payment.billTotal)})
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setPaidInput(String(Math.round((paymentModalOrder.payment.billTotal / 2) * 100) / 100))}
                    style={{ fontSize: '0.7rem', padding: '0.25rem 0.5rem' }}
                  >
                    50%
                  </button>
                  {paymentModalOrder.payment.advanceAmount > 0 && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => setPaidInput(String(paymentModalOrder.payment.advanceAmount))}
                      style={{ fontSize: '0.7rem', padding: '0.25rem 0.5rem' }}
                    >
                      Advance Only (₹{formatIndianCurrency(paymentModalOrder.payment.advanceAmount)})
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setPaidInput('0')}
                    style={{ fontSize: '0.7rem', padding: '0.25rem 0.5rem', color: '#b91c1c' }}
                  >
                    Clear / ₹0 Paid
                  </button>
                </div>
              </div>

              {/* Quick Installment Adder */}
              <div style={{ padding: '0.6rem', borderRadius: '10px', background: '#f1f5f9' }}>
                <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '0.3rem' }}>
                  + Add New Payment Received Today (optional)
                </label>
                <div style={{ display: 'flex', gap: '0.4rem' }}>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    className="form-input"
                    value={installmentInput}
                    onChange={(e) => setInstallmentInput(e.target.value)}
                    placeholder="e.g. 5000"
                    style={{ flex: 1, height: '34px', fontSize: '0.8rem' }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleApplyInstallment}
                    disabled={!installmentInput || Number(installmentInput) <= 0}
                  >
                    + Add to Paid
                  </button>
                </div>
              </div>

              <div>
                <label className="form-label" style={{ fontSize: '0.78rem', fontWeight: 700 }}>
                  Payment Note (UPI / Cash / Cheque / Ref)
                </label>
                <input
                  type="text"
                  className="form-input"
                  value={paymentNoteInput}
                  onChange={(e) => setPaymentNoteInput(e.target.value)}
                  placeholder="e.g. UPI ₹10,000 received on 10 Dec"
                />
              </div>

              {paymentError && (
                <div style={{ fontSize: '0.76rem', color: '#b91c1c', fontWeight: 600 }}>
                  {paymentError}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.25rem' }}>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setPaymentModalOrder(null)}
                  disabled={savingPayment}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-accent"
                  disabled={savingPayment}
                >
                  {savingPayment ? 'Saving...' : 'Save Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
