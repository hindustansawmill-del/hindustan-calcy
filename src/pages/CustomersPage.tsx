import React, { useState, useEffect, useMemo, useCallback, lazy, Suspense } from 'react';
import {
  Search,
  Phone,
  MapPin,
  FileText,
  ArrowLeft,
  MessageCircle,
  Copy,
  Check,
  Plus,
  ExternalLink,
  Eye,
  Share2,
  User,
  Users,
  Clock,
  ShieldCheck,
  X,
  RefreshCw,
  Trash2,
  IndianRupee,
  Truck
} from 'lucide-react';
import type { BusinessSettings, MeasurementSheet } from '../types';
import { dbService } from '../services/db';
import { useAuth } from '../contexts/AuthContext';
import { ConfirmModal } from '../components/ConfirmModal';
import { RecordPaymentModal } from '../components/RecordPaymentModal';
import {
  extractWhatsAppDigits,
  formatCompact,
  formatInvoiceTimestamp,
  formatValue
} from '../utils/calculator';
import { getRoundLogSheetVolume, isRoundLogSheet } from '../utils/roundLogCalculator';
import { resolveEffectiveDispatchStatus } from '../utils/sheetSerialization';
import { formatIndianCurrency } from '../utils/indianNumberWords';
import { resolveSheetPaymentSummary, type SheetPaymentSummary } from '../utils/analytics';

const ProformaInvoiceModal = lazy(() =>
  import('../components/ProformaInvoiceModal').then((m) => ({ default: m.ProformaInvoiceModal }))
);

export interface CustomerProfilePrefill {
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  customerGstin: string;
  customerState: string;
  customerStateCode: string;
  consigneeDistrict: string;
  customerType: 'b2b' | 'b2c';
}

interface CustomersPageProps {
  onOpenSheet: (sheet: MeasurementSheet, initialStep?: 6 | 8) => void;
  onNewBillForCustomer: (prefill: CustomerProfilePrefill) => void;
  onSheetUpdated?: (sheet: MeasurementSheet) => void;
  businessSettings?: BusinessSettings;
}

interface CustomerSheetEntry {
  sheet: MeasurementSheet;
  payment: SheetPaymentSummary;
}

interface CustomerProfileRecord {
  key: string;
  normalizedPhone: string;
  displayPhone: string;
  displayName: string;
  altNames: string[];
  gstin: string;
  customerType: 'b2b' | 'b2c';
  address: string;
  district: string;
  state: string;
  stateCode: string;
  entries: CustomerSheetEntry[];
  totalSheets: number;
  confirmedCount: number;
  pendingCount: number;
  measurementCount: number;
  salesCount: number;
  purchaseCount: number;
  confirmedBilled: number;
  confirmedPaid: number;
  confirmedDue: number;
  pendingAmount: number;
  cashPaid: number;
  upiPaid: number;
  bankPaid: number;
  totalPieces: number;
  totalCft: number;
  roundCft: number;
  roundCbm: number;
  firstDate: string;
  lastUpdated: string;
  speciesTags: string[];
}

function normalizePhoneKey(rawPhone?: string): string {
  const digits = (rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length >= 10) return digits.slice(-10);
  return digits.length >= 6 ? digits : '';
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function getInitials(name: string): string {
  const cleaned = (name || 'C').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase() || 'C';
}

function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

type DirectoryFilter = 'all' | 'due' | 'paid' | 'b2b' | 'sales' | 'purchase';
type DirectorySort = 'due_desc' | 'billed_desc' | 'recent' | 'orders_desc' | 'name_asc';
type ProfileTab = 'all' | 'confirmed' | 'pending' | 'measurement' | 'sales' | 'purchase';

export const CustomersPage: React.FC<CustomersPageProps> = ({
  onOpenSheet,
  onNewBillForCustomer,
  onSheetUpdated,
  businessSettings
}) => {
  const { user } = useAuth();
  const [sheets, setSheets] = useState<MeasurementSheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedCustomerKey, setSelectedCustomerKey] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [dirFilter, setDirFilter] = useState<DirectoryFilter>('all');
  const [dirSort, setDirSort] = useState<DirectorySort>('recent');
  const [profileTab, setProfileTab] = useState<ProfileTab>('all');
  const [copiedPhone, setCopiedPhone] = useState(false);

  const [proformaSheet, setProformaSheet] = useState<MeasurementSheet | null>(null);
  const [sharingId, setSharingId] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const [sheetToDelete, setSheetToDelete] = useState<MeasurementSheet | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [paymentSheet, setPaymentSheet] = useState<MeasurementSheet | null>(null);

  const loadSheets = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const data = await dbService.getSheets(user?.id || 'guest', user?.role);
        setSheets(data);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user]
  );

  useEffect(() => {
    void loadSheets(false);
    const onCloudUpdate = () => {
      void loadSheets(true);
    };
    window.addEventListener('timberpro_cloud_sheets_updated', onCloudUpdate);
    return () => {
      window.removeEventListener('timberpro_cloud_sheets_updated', onCloudUpdate);
    };
  }, [loadSheets]);

  // Build unified customer profiles keyed by normalized 10-digit phone number
  const profiles = useMemo<CustomerProfileRecord[]>(() => {
    const map = new Map<string, CustomerProfileRecord>();

    const getCreatedMs = (s: MeasurementSheet) => {
      const raw = s.invoiceStartedAt || s.createdAt || s.updatedAt || '';
      const ms = raw ? new Date(raw).getTime() : 0;
      return Number.isFinite(ms) ? ms : 0;
    };

    const sortedAll = [...sheets].sort(
      (a, b) => getCreatedMs(b) - getCreatedMs(a)
    );

    for (const sheet of sortedAll) {
      const rawPhone = (sheet.customerPhone || sheet.consigneePhone || '').trim();
      const phoneKey = normalizePhoneKey(rawPhone);
      const rawName = (sheet.customerName || sheet.consigneeName || '').trim();

      const key = phoneKey
        ? `ph:${phoneKey}`
        : rawName
          ? `nm:${rawName.toLowerCase()}`
          : 'nm:walk-in';

      const payment = resolveSheetPaymentSummary(sheet);
      const isMeasurement = sheet.sheetMode === 'measurement';
      const isConfirmed = Boolean(sheet.isConfirmed) && !isMeasurement;
      const isPurchase = sheet.voucherType === 'purchase';
      const isRound = isRoundLogSheet(sheet);

      let rec = map.get(key);
      if (!rec) {
        rec = {
          key,
          normalizedPhone: phoneKey,
          displayPhone: rawPhone || (phoneKey ? phoneKey : ''),
          displayName: rawName || (phoneKey ? `Customer (${phoneKey})` : 'Walk-in / Direct Customer'),
          altNames: [],
          gstin: '',
          customerType: 'b2c',
          address: '',
          district: '',
          state: '',
          stateCode: '',
          entries: [],
          totalSheets: 0,
          confirmedCount: 0,
          pendingCount: 0,
          measurementCount: 0,
          salesCount: 0,
          purchaseCount: 0,
          confirmedBilled: 0,
          confirmedPaid: 0,
          confirmedDue: 0,
          pendingAmount: 0,
          cashPaid: 0,
          upiPaid: 0,
          bankPaid: 0,
          totalPieces: 0,
          totalCft: 0,
          roundCft: 0,
          roundCbm: 0,
          firstDate: sheet.measurementDate || sheet.createdAt,
          lastUpdated: sheet.updatedAt || sheet.createdAt,
          speciesTags: []
        };
        map.set(key, rec);
      }

      // Keep most complete / latest profile details (sheets are already newest-first)
      if (!rec.displayPhone && rawPhone) rec.displayPhone = rawPhone;
      if (rawName) {
        if (rec.displayName.startsWith('Customer (') || rec.displayName === 'Walk-in / Direct Customer') {
          rec.displayName = rawName;
        } else if (
          rawName.toLowerCase() !== rec.displayName.toLowerCase() &&
          !rec.altNames.some((n) => n.toLowerCase() === rawName.toLowerCase())
        ) {
          rec.altNames.push(rawName);
        }
      }
      if (!rec.gstin && sheet.customerGstin?.trim()) {
        rec.gstin = sheet.customerGstin.trim().toUpperCase();
        rec.customerType = 'b2b';
      } else if (sheet.customerType === 'b2b') {
        rec.customerType = 'b2b';
      }
      if (!rec.address && sheet.customerAddress?.trim()) rec.address = sheet.customerAddress.trim();
      if (!rec.district && (sheet.consigneeDistrict?.trim() || (sheet.destination && !/^karnataka$/i.test(sheet.destination.trim())))) {
        rec.district = (sheet.consigneeDistrict || sheet.destination || '').trim();
      }
      if (!rec.state && sheet.customerState?.trim()) rec.state = sheet.customerState.trim();
      if (!rec.stateCode && sheet.customerStateCode?.trim()) rec.stateCode = sheet.customerStateCode.trim();

      rec.entries.push({ sheet, payment });
      rec.totalSheets += 1;
      if (isPurchase) rec.purchaseCount += 1;
      else rec.salesCount += 1;

      if (isMeasurement) {
        rec.measurementCount += 1;
      } else if (isConfirmed) {
        rec.confirmedCount += 1;
        rec.confirmedBilled = round2(rec.confirmedBilled + payment.billTotal);
        rec.confirmedPaid = round2(rec.confirmedPaid + payment.paidAmount);
        rec.confirmedDue = round2(rec.confirmedDue + payment.dueAmount);

        if (payment.paidAmount > 0) {
          if (sheet.paymentMethod === 'split' && sheet.paymentSplit) {
            rec.cashPaid = round2(rec.cashPaid + (Number(sheet.paymentSplit.cash) || 0));
            rec.upiPaid = round2(rec.upiPaid + (Number(sheet.paymentSplit.upi) || 0));
            rec.bankPaid = round2(rec.bankPaid + (Number(sheet.paymentSplit.bank) || 0));
          } else if (sheet.paymentMethod === 'upi') {
            rec.upiPaid = round2(rec.upiPaid + payment.paidAmount);
          } else if (sheet.paymentMethod === 'bank') {
            rec.bankPaid = round2(rec.bankPaid + payment.paidAmount);
          } else if (sheet.paymentMethod === 'cash') {
            rec.cashPaid = round2(rec.cashPaid + payment.paidAmount);
          }
        }
      } else {
        rec.pendingCount += 1;
        rec.pendingAmount = round2(rec.pendingAmount + payment.billTotal);
      }

      rec.totalPieces += Number(sheet.totalPieces) || 0;
      if (isRound) {
        const rv = getRoundLogSheetVolume(sheet);
        if (rv.unit === 'CBM') rec.roundCbm = round2(rec.roundCbm + rv.value);
        else rec.roundCft = round2(rec.roundCft + rv.value);
      } else {
        rec.totalCft = round2(rec.totalCft + (Number(sheet.totalCft) || 0));
      }

      const sheetDate = sheet.measurementDate || sheet.createdAt;
      if (sheetDate && (!rec.firstDate || sheetDate < rec.firstDate)) {
        rec.firstDate = sheetDate;
      }

      // Collect species / product labels from cached items if available
      if (rec.speciesTags.length < 6) {
        for (const it of sheet.items || []) {
          const wt = (it.woodType || '').trim();
          if (wt && !rec.speciesTags.some((t) => t.toLowerCase() === wt.toLowerCase())) {
            rec.speciesTags.push(wt);
            if (rec.speciesTags.length >= 6) break;
          }
        }
        for (const r of sheet.roundLogItems || []) {
          const wt = (r.woodType || '').trim();
          if (wt && !rec.speciesTags.some((t) => t.toLowerCase() === wt.toLowerCase())) {
            rec.speciesTags.push(wt);
            if (rec.speciesTags.length >= 6) break;
          }
        }
      }
    }

    return Array.from(map.values());
  }, [sheets]);

  const portfolioStats = useMemo(() => {
    let withDue = 0;
    let totalDue = 0;
    let totalPaid = 0;
    let b2bCount = 0;
    for (const p of profiles) {
      if (p.confirmedDue > 0.01) {
        withDue += 1;
        totalDue += p.confirmedDue;
      }
      totalPaid += p.confirmedPaid;
      if (p.customerType === 'b2b' || p.gstin) b2bCount += 1;
    }
    return {
      totalCustomers: profiles.length,
      withDue,
      totalDue: round2(totalDue),
      totalPaid: round2(totalPaid),
      b2bCount
    };
  }, [profiles]);

  const filteredProfiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');

    const filtered = profiles.filter((p) => {
      if (dirFilter === 'due' && p.confirmedDue <= 0.01) return false;
      if (dirFilter === 'paid' && !(p.confirmedCount > 0 && p.confirmedDue <= 0.01)) return false;
      if (dirFilter === 'b2b' && p.customerType !== 'b2b' && !p.gstin) return false;
      if (dirFilter === 'sales' && p.salesCount === 0) return false;
      if (dirFilter === 'purchase' && p.purchaseCount === 0) return false;

      if (!q) return true;
      const hitText =
        p.displayName.toLowerCase().includes(q) ||
        p.altNames.some((n) => n.toLowerCase().includes(q)) ||
        p.displayPhone.toLowerCase().includes(q) ||
        p.gstin.toLowerCase().includes(q) ||
        p.district.toLowerCase().includes(q) ||
        p.state.toLowerCase().includes(q);
      const hitDigits = qDigits.length >= 3 && p.normalizedPhone.includes(qDigits);
      return hitText || hitDigits;
    });

    return [...filtered].sort((a, b) => {
      if (dirSort === 'due_desc') return b.confirmedDue - a.confirmedDue || b.confirmedBilled - a.confirmedBilled;
      if (dirSort === 'billed_desc') return b.confirmedBilled - a.confirmedBilled;
      if (dirSort === 'orders_desc') return b.totalSheets - a.totalSheets;
      if (dirSort === 'name_asc') return a.displayName.localeCompare(b.displayName);
      return new Date(b.lastUpdated).getTime() - new Date(a.lastUpdated).getTime();
    });
  }, [profiles, searchQuery, dirFilter, dirSort]);

  const activeProfile = useMemo(
    () => (selectedCustomerKey ? profiles.find((p) => p.key === selectedCustomerKey) || null : null),
    [profiles, selectedCustomerKey]
  );

  const filteredProfileEntries = useMemo(() => {
    if (!activeProfile) return [];
    return activeProfile.entries.filter(({ sheet }) => {
      const isMeasurement = sheet.sheetMode === 'measurement';
      const isConfirmed = Boolean(sheet.isConfirmed) && !isMeasurement;
      if (profileTab === 'confirmed') return isConfirmed;
      if (profileTab === 'pending') return !isConfirmed && !isMeasurement;
      if (profileTab === 'measurement') return isMeasurement;
      if (profileTab === 'sales') return sheet.voucherType !== 'purchase';
      if (profileTab === 'purchase') return sheet.voucherType === 'purchase';
      return true;
    });
  }, [activeProfile, profileTab]);

  const loadFullSheet = async (summary: MeasurementSheet): Promise<MeasurementSheet | null> => {
    const full = await dbService.getSheetById(
      summary.id,
      user?.id || summary.userId || 'guest',
      user?.role || 'admin'
    );
    if (full) return full;
    if ((summary.items && summary.items.length > 0) || summary.totalEntries === 0) return summary;
    alert('Could not load sheet rows from database. Please check your connection and try again.');
    return null;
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
        setShareNotice(`PDF "${res.filename}" downloaded — ready to attach.`);
        setTimeout(() => setShareNotice(null), 4500);
      }
    } finally {
      setSharingId(null);
    }
  };

  const handleCopyPhone = async (phone: string) => {
    try {
      await navigator.clipboard.writeText(phone);
      setCopiedPhone(true);
      setTimeout(() => setCopiedPhone(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleWhatsAppProfile = (profile: CustomerProfileRecord) => {
    const digits = extractWhatsAppDigits(profile.displayPhone || profile.normalizedPhone);
    if (!digits) return;
    const company = businessSettings?.companyName || 'Hindustan Saw Mills and Wood Industries';
    const lines = [
      `Hello ${profile.displayName},`,
      `Greetings from *${company}*.`,
      profile.confirmedCount > 0 ? `Total Confirmed Invoices: ${profile.confirmedCount}` : '',
      profile.confirmedBilled > 0 ? `Total Billed: ₹${formatIndianCurrency(profile.confirmedBilled)}` : '',
      profile.confirmedPaid > 0 ? `Total Paid: ₹${formatIndianCurrency(profile.confirmedPaid)}` : '',
      profile.confirmedDue > 0.01 ? `*Pending Balance Due: ₹${formatIndianCurrency(profile.confirmedDue)}*` : ''
    ].filter(Boolean);
    window.open(`https://wa.me/${digits}?text=${encodeURIComponent(lines.join('\n'))}`, '_blank', 'noopener,noreferrer');
  };

  const handleWhatsAppInvoice = (sheet: MeasurementSheet, payment: SheetPaymentSummary, fallbackPhone: string) => {
    const digits = extractWhatsAppDigits(sheet.customerPhone || fallbackPhone);
    if (!digits) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const link = `${origin}/?invoice=${encodeURIComponent(sheet.id)}`;
    const lines = [
      `Hello ${sheet.customerName || 'Customer'},`,
      `Please view your invoice (${sheet.referenceNumber || sheet.sheetName}):`,
      payment.billTotal > 0 ? `Amount: ₹${formatIndianCurrency(payment.billTotal)}` : '',
      payment.dueAmount > 0.01 ? `Balance Due: ₹${formatIndianCurrency(payment.dueAmount)}` : '',
      link
    ].filter(Boolean);
    window.open(`https://wa.me/${digits}?text=${encodeURIComponent(lines.join('\n'))}`, '_blank', 'noopener,noreferrer');
  };

  const handleUpdateFromProforma = async (updated: Partial<MeasurementSheet>) => {
    if (!proformaSheet) return;
    const merged: MeasurementSheet = {
      ...proformaSheet,
      ...updated,
      updatedAt: new Date().toISOString()
    };
    const res = await dbService.saveSheet(merged, user?.id || 'guest');
    setProformaSheet(res.sheet);
    setSheets((prev) => prev.map((s) => (s.id === res.sheet.id ? res.sheet : s)));
    onSheetUpdated?.(res.sheet);
  };

  const handleConfirmDelete = async () => {
    if (!sheetToDelete) return;
    const target = sheetToDelete;
    setDeletingId(target.id);
    try {
      await dbService.deleteSheet(target.id, user?.id || 'guest');
      setSheets((prev) => prev.filter((s) => s.id !== target.id));
      if (proformaSheet?.id === target.id) {
        setProformaSheet(null);
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('timberpro_cloud_sheets_updated', { detail: { deletedId: target.id } })
        );
      }
    } finally {
      setDeletingId(null);
      setSheetToDelete(null);
    }
  };

  // =========================================================================
  // VIEW 2: Full Customer Profile Detail (all invoices, payments, info)
  // =========================================================================
  if (activeProfile) {
    const waDigits = extractWhatsAppDigits(activeProfile.displayPhone || activeProfile.normalizedPhone);
    const hasSplitTotals = activeProfile.cashPaid > 0 || activeProfile.upiPaid > 0 || activeProfile.bankPaid > 0;
    const locationStr = [activeProfile.district, activeProfile.state].filter(Boolean).join(', ');

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        {/* Back Button Bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setSelectedCustomerKey(null);
              setProfileTab('all');
            }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontWeight: 800 }}
          >
            <ArrowLeft size={15} /> Back to Customers
          </button>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() =>
              onNewBillForCustomer({
                customerName: activeProfile.displayName.startsWith('Customer (') ? '' : activeProfile.displayName,
                customerPhone: activeProfile.displayPhone || activeProfile.normalizedPhone,
                customerAddress: activeProfile.address,
                customerGstin: activeProfile.gstin,
                customerState: activeProfile.state || 'Karnataka',
                customerStateCode: activeProfile.stateCode || '29',
                consigneeDistrict: activeProfile.district,
                customerType: activeProfile.customerType
              })
            }
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontWeight: 800 }}
          >
            <Plus size={15} /> New Bill
          </button>
        </div>

        {/* Dark Walnut Profile Hero Card */}
        <div
          style={{
            backgroundColor: '#2c1d14',
            backgroundImage:
              'linear-gradient(155deg, rgba(84, 57, 38, 0.88) 0%, rgba(56, 37, 25, 0.93) 55%, rgba(35, 22, 14, 0.97) 100%), url(/wood-bg.jpg)',
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            borderRadius: '20px',
            padding: '1.15rem',
            color: '#ffffff',
            boxShadow: '0 12px 30px -6px rgba(35, 22, 14, 0.34)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.85rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.85rem' }}>
            <div
              style={{
                width: '54px',
                height: '54px',
                borderRadius: '15px',
                backgroundColor: '#f3e4be',
                color: '#231710',
                fontSize: '1.18rem',
                fontWeight: 900,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                boxShadow: '0 4px 12px rgba(0, 0, 0, 0.25)'
              }}
            >
              {getInitials(activeProfile.displayName)}
            </div>

            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0, fontSize: '1.22rem', fontWeight: 900, color: '#ffffff', lineHeight: 1.2 }}>
                  {activeProfile.displayName}
                </h2>
                <span
                  style={{
                    fontSize: '0.66rem',
                    fontWeight: 800,
                    padding: '2px 7px',
                    borderRadius: '999px',
                    backgroundColor: activeProfile.customerType === 'b2b' ? 'rgba(243, 228, 190, 0.22)' : 'rgba(255, 255, 255, 0.14)',
                    color: activeProfile.customerType === 'b2b' ? '#f3e4be' : '#f5f0e7',
                    border: '1px solid rgba(255, 255, 255, 0.22)'
                  }}
                >
                  {activeProfile.customerType.toUpperCase()}
                </span>
              </div>

              {activeProfile.altNames.length > 0 && (
                <div style={{ fontSize: '0.72rem', color: '#e2d6c5', marginTop: '0.18rem' }}>
                  Also billed as: {activeProfile.altNames.join(', ')}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap', marginTop: '0.4rem', fontSize: '0.82rem', color: '#f5efe6' }}>
                {activeProfile.displayPhone ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontFamily: 'var(--font-mono)', fontWeight: 700 }}>
                    <Phone size={13} /> {activeProfile.displayPhone}
                  </span>
                ) : (
                  <span style={{ opacity: 0.75, fontSize: '0.76rem' }}>No phone number saved</span>
                )}
                {activeProfile.gstin && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontFamily: 'var(--font-mono)', fontSize: '0.74rem', opacity: 0.92 }}>
                    <ShieldCheck size={13} /> {activeProfile.gstin}
                  </span>
                )}
              </div>

              {(activeProfile.address || locationStr) && (
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.3rem', marginTop: '0.3rem', fontSize: '0.78rem', color: '#e2d6c5', lineHeight: 1.35 }}>
                  <MapPin size={13} style={{ flexShrink: 0, marginTop: '2px' }} />
                  <span>{[activeProfile.address, locationStr].filter(Boolean).join(' • ')}</span>
                </div>
              )}
            </div>
          </div>

          {/* Quick Contact Actions */}
          {waDigits && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.45rem' }}>
              <button
                type="button"
                onClick={() => handleWhatsAppProfile(activeProfile)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.35rem',
                  height: '38px',
                  borderRadius: '11px',
                  border: 'none',
                  backgroundColor: '#25D366',
                  color: '#ffffff',
                  fontSize: '0.8rem',
                  fontWeight: 800,
                  cursor: 'pointer'
                }}
              >
                <MessageCircle size={15} /> WhatsApp
              </button>
              <a
                href={`tel:${activeProfile.displayPhone || activeProfile.normalizedPhone}`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.35rem',
                  height: '38px',
                  borderRadius: '11px',
                  border: '1px solid rgba(255, 255, 255, 0.24)',
                  backgroundColor: 'rgba(255, 255, 255, 0.14)',
                  color: '#ffffff',
                  fontSize: '0.8rem',
                  fontWeight: 800,
                  textDecoration: 'none'
                }}
              >
                <Phone size={15} /> Call
              </a>
              <button
                type="button"
                onClick={() => void handleCopyPhone(activeProfile.displayPhone || activeProfile.normalizedPhone)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.35rem',
                  height: '38px',
                  borderRadius: '11px',
                  border: '1px solid rgba(255, 255, 255, 0.24)',
                  backgroundColor: 'rgba(255, 255, 255, 0.14)',
                  color: '#ffffff',
                  fontSize: '0.8rem',
                  fontWeight: 800,
                  cursor: 'pointer'
                }}
              >
                {copiedPhone ? <Check size={15} /> : <Copy size={15} />}
                {copiedPhone ? 'Copied' : 'Copy No'}
              </button>
            </div>
          )}
        </div>

        {/* 4 Financial KPI Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.6rem' }}>
          <div className="card" style={{ padding: '0.8rem 0.9rem', borderRadius: '16px' }}>
            <div style={{ fontSize: '0.69rem', fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Confirmed Billed
            </div>
            <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#231710', marginTop: '0.18rem', fontFamily: 'var(--font-mono)' }}>
              ₹{formatIndianCurrency(activeProfile.confirmedBilled)}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-subtle)', marginTop: '0.12rem' }}>
              {activeProfile.confirmedCount} confirmed {activeProfile.confirmedCount === 1 ? 'bill' : 'bills'}
            </div>
          </div>

          <div className="card" style={{ padding: '0.8rem 0.9rem', borderRadius: '16px', backgroundColor: '#f0fdf4', borderColor: '#bbf7d0' }}>
            <div style={{ fontSize: '0.69rem', fontWeight: 800, color: '#166534', textTransform: 'uppercase' }}>
              Total Paid
            </div>
            <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#15803d', marginTop: '0.18rem', fontFamily: 'var(--font-mono)' }}>
              ₹{formatIndianCurrency(activeProfile.confirmedPaid)}
            </div>
            <div style={{ fontSize: '0.7rem', color: '#166534', marginTop: '0.12rem' }}>
              {activeProfile.confirmedBilled > 0
                ? `${Math.min(100, Math.round((activeProfile.confirmedPaid / activeProfile.confirmedBilled) * 100))}% collected`
                : 'No bills yet'}
            </div>
          </div>

          <div
            className="card"
            style={{
              padding: '0.8rem 0.9rem',
              borderRadius: '16px',
              backgroundColor: activeProfile.confirmedDue > 0.01 ? '#fef2f2' : '#f0fdf4',
              borderColor: activeProfile.confirmedDue > 0.01 ? '#fecaca' : '#bbf7d0'
            }}
          >
            <div style={{ fontSize: '0.69rem', fontWeight: 800, color: activeProfile.confirmedDue > 0.01 ? '#991b1b' : '#166534', textTransform: 'uppercase' }}>
              Balance Due
            </div>
            <div style={{ fontSize: '1.15rem', fontWeight: 900, color: activeProfile.confirmedDue > 0.01 ? '#b91c1c' : '#15803d', marginTop: '0.18rem', fontFamily: 'var(--font-mono)' }}>
              ₹{formatIndianCurrency(activeProfile.confirmedDue)}
            </div>
            <div style={{ fontSize: '0.7rem', color: activeProfile.confirmedDue > 0.01 ? '#991b1b' : '#166534', marginTop: '0.12rem' }}>
              {activeProfile.confirmedDue > 0.01 ? 'Pending collection' : 'All settled'}
            </div>
          </div>

          <div className="card" style={{ padding: '0.8rem 0.9rem', borderRadius: '16px', backgroundColor: '#faf7f2' }}>
            <div style={{ fontSize: '0.69rem', fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Pending / Enquiries
            </div>
            <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#231710', marginTop: '0.18rem', fontFamily: 'var(--font-mono)' }}>
              ₹{formatIndianCurrency(activeProfile.pendingAmount)}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-subtle)', marginTop: '0.12rem' }}>
              {activeProfile.pendingCount} pending &bull; {activeProfile.measurementCount} measure
            </div>
          </div>
        </div>

        {/* Summary & Payment Breakdown Card */}
        <div className="card" style={{ padding: '0.9rem 1rem', borderRadius: '16px', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 1.25rem', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            <span>
              <strong style={{ color: '#231710' }}>{activeProfile.totalSheets}</strong> total sheets
            </span>
            <span>
              <strong style={{ color: '#231710' }}>{formatCompact(activeProfile.totalPieces)}</strong> pcs
            </span>
            {activeProfile.totalCft > 0 && (
              <span>
                <strong style={{ color: '#231710' }}>{formatValue(activeProfile.totalCft, 2)}</strong> CFT
              </span>
            )}
            {activeProfile.roundCft > 0 && (
              <span>
                Round: <strong style={{ color: '#231710' }}>{formatValue(activeProfile.roundCft, 2)}</strong> CFT
              </span>
            )}
            {activeProfile.roundCbm > 0 && (
              <span>
                Round: <strong style={{ color: '#231710' }}>{formatValue(activeProfile.roundCbm, 2)}</strong> CBM
              </span>
            )}
            <span>
              First order: <strong style={{ color: '#231710' }}>{formatShortDate(activeProfile.firstDate)}</strong>
            </span>
            <span>
              Last active: <strong style={{ color: '#231710' }}>{formatShortDate(activeProfile.lastUpdated)}</strong>
            </span>
          </div>

          {hasSplitTotals && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', paddingTop: '0.45rem', borderTop: '1px solid var(--border-light)' }}>
              {activeProfile.cashPaid > 0 && (
                <span style={{ fontSize: '0.72rem', fontWeight: 800, padding: '2px 8px', borderRadius: '999px', backgroundColor: '#f0fdf4', color: '#15803d', border: '1px solid #bbf7d0' }}>
                  ● Cash: ₹{formatIndianCurrency(activeProfile.cashPaid)}
                </span>
              )}
              {activeProfile.upiPaid > 0 && (
                <span style={{ fontSize: '0.72rem', fontWeight: 800, padding: '2px 8px', borderRadius: '999px', backgroundColor: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe' }}>
                  ● UPI: ₹{formatIndianCurrency(activeProfile.upiPaid)}
                </span>
              )}
              {activeProfile.bankPaid > 0 && (
                <span style={{ fontSize: '0.72rem', fontWeight: 800, padding: '2px 8px', borderRadius: '999px', backgroundColor: '#f5f3ff', color: '#6d28d9', border: '1px solid #ddd6fe' }}>
                  ● Bank: ₹{formatIndianCurrency(activeProfile.bankPaid)}
                </span>
              )}
            </div>
          )}

          {activeProfile.speciesTags.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
              <span style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--text-subtle)' }}>Items:</span>
              {activeProfile.speciesTags.map((tag) => (
                <span
                  key={tag}
                  style={{
                    fontSize: '0.68rem',
                    fontWeight: 700,
                    padding: '2px 7px',
                    borderRadius: '6px',
                    backgroundColor: '#f5f0e7',
                    color: '#462f20',
                    border: '1px solid #e6ddd0'
                  }}
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* All Invoices & Sheets Section */}
        <div className="card history-header-card" style={{ borderRadius: '18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
            <h3 style={{ margin: 0, fontSize: '1.05rem', color: '#231710' }}>
              All Invoices &amp; Sheets ({filteredProfileEntries.length})
            </h3>
          </div>

          <div className="history-pills-group" style={{ marginBottom: '0.85rem' }}>
            {([
              { id: 'all', label: `All (${activeProfile.totalSheets})` },
              { id: 'confirmed', label: `Confirmed (${activeProfile.confirmedCount})` },
              { id: 'pending', label: `Pending (${activeProfile.pendingCount})` },
              { id: 'measurement', label: `Measure (${activeProfile.measurementCount})` },
              { id: 'sales', label: `Sales (${activeProfile.salesCount})` },
              { id: 'purchase', label: `Purchase (${activeProfile.purchaseCount})` }
            ] as Array<{ id: ProfileTab; label: string }>).map((tab) => {
              const active = profileTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setProfileTab(tab.id)}
                  style={{
                    padding: '3px 9px',
                    fontSize: '0.74rem',
                    borderRadius: '20px',
                    backgroundColor: active ? '#231710' : '#f5f0e7',
                    color: active ? '#ffffff' : 'var(--text-muted)',
                    borderColor: active ? '#231710' : 'var(--border-medium)',
                    fontWeight: active ? 800 : 600
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {shareNotice && (
            <div style={{ marginBottom: '0.65rem', padding: '0.45rem 0.7rem', borderRadius: '8px', backgroundColor: '#eff6ff', border: '1px solid #bfdbfe', color: '#1d4ed8', fontSize: '0.78rem', fontWeight: 700 }}>
              {shareNotice}
            </div>
          )}

          {filteredProfileEntries.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '2rem 1rem', color: 'var(--text-muted)', fontSize: '0.88rem' }}>
              No records in this filter yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
              {filteredProfileEntries.map(({ sheet, payment }) => {
                const isMeasurement = sheet.sheetMode === 'measurement';
                const isConfirmed = Boolean(sheet.isConfirmed) && !isMeasurement;
                const isRound = isRoundLogSheet(sheet);
                const roundVol = isRound ? getRoundLogSheetVolume(sheet) : null;

                const statusBadge = isMeasurement
                  ? { label: 'Measure Only', bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' }
                  : !isConfirmed
                    ? { label: 'Pending', bg: '#f5f0e7', color: '#462f20', border: '#dfd5c7' }
                    : payment.status === 'paid'
                      ? { label: 'Paid', bg: '#dcfce7', color: '#15803d', border: '#86efac' }
                      : payment.status === 'partial'
                        ? { label: 'Partial', bg: '#fff7ed', color: '#9a3412', border: '#fed7aa' }
                        : { label: 'Due', bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' };

                return (
                  <div
                    key={sheet.id}
                    className="cust-sheet-card"
                    style={{
                      padding: '0.75rem 0.85rem',
                      borderRadius: '14px',
                      backgroundColor: '#faf7f2',
                      border: '1px solid #e8dfd3',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.5rem'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: '0.9rem', color: '#231710' }}>
                            {sheet.referenceNumber || sheet.sheetName}
                          </strong>
                          <span style={{ fontSize: '0.64rem', fontWeight: 800, padding: '1px 6px', borderRadius: '999px', backgroundColor: statusBadge.bg, color: statusBadge.color, border: `1px solid ${statusBadge.border}` }}>
                            {statusBadge.label}
                          </span>
                          {isConfirmed && !isMeasurement && (() => {
                            const dStatus = resolveEffectiveDispatchStatus(sheet);
                            return (
                              <button
                                type="button"
                                className={`dispatch-badge ${dStatus === 'pending' ? 'is-pending' : 'is-dispatched'}`}
                                title={dStatus === 'pending' ? 'Tap to mark as Dispatched' : 'Tap to mark as Yet to Dispatch'}
                                onClick={async () => {
                                  const nextStatus = dStatus === 'pending' ? 'dispatched' : 'pending';
                                  const nextDispatchedAt = nextStatus === 'dispatched' ? new Date().toISOString() : undefined;
                                  const nextExpectedDate = nextStatus === 'dispatched' ? undefined : sheet.expectedDispatchDate;
                                  const full = await loadFullSheet(sheet);
                                  if (!full) return;
                                  const res = await dbService.saveSheet(
                                    { ...full, dispatchStatus: nextStatus, dispatchedAt: nextDispatchedAt, expectedDispatchDate: nextExpectedDate },
                                    user?.id || 'guest'
                                  );
                                  setSheets((prev) => prev.map((s) => (s.id === sheet.id ? res.sheet : s)));
                                  onSheetUpdated?.(res.sheet);
                                }}
                              >
                                <Truck size={10} />
                                {dStatus === 'pending' ? 'Yet to Dispatch' : 'Dispatched'}
                              </button>
                            );
                          })()}
                          <span style={{ fontSize: '0.62rem', fontWeight: 800, padding: '1px 6px', borderRadius: '999px', backgroundColor: sheet.voucherType === 'purchase' ? '#f3e8ff' : '#ffffff', color: sheet.voucherType === 'purchase' ? '#7e22ce' : '#6b5b4c', border: `1px solid ${sheet.voucherType === 'purchase' ? '#d8b4fe' : '#dfd5c7'}` }}>
                            {sheet.voucherType === 'purchase' ? 'Purchase' : 'Sales'}
                          </span>
                          {isRound && (
                            <span style={{ fontSize: '0.62rem', fontWeight: 800, padding: '1px 6px', borderRadius: '999px', backgroundColor: '#e8dfd3', color: '#231710' }}>
                              Round Log
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.18rem', display: 'flex', alignItems: 'center', gap: '0.3rem', flexWrap: 'wrap' }}>
                          <Clock size={11} />
                          <span>{formatInvoiceTimestamp(sheet.invoiceStartedAt || sheet.createdAt) || sheet.measurementDate}</span>
                          <span>&bull;</span>
                          <span>{formatCompact(sheet.totalPieces)} pcs</span>
                          <span>&bull;</span>
                          <span>
                            {isRound && roundVol
                              ? `${formatValue(roundVol.value, 2)} ${roundVol.unit}`
                              : `${formatValue(sheet.totalCft, 2)} CFT`}
                          </span>
                        </div>
                      </div>

                      {!isMeasurement && (
                        <div style={{ textAlign: 'right', flexShrink: 0 }}>
                          <div style={{ fontSize: '0.92rem', fontWeight: 900, color: '#231710', fontFamily: 'var(--font-mono)' }}>
                            ₹{formatIndianCurrency(payment.billTotal)}
                          </div>
                          {isConfirmed && (
                            <div style={{ fontSize: '0.68rem', fontWeight: 700, color: payment.dueAmount > 0.01 ? '#b91c1c' : '#15803d' }}>
                              {payment.dueAmount > 0.01
                                ? `Due ₹${formatIndianCurrency(payment.dueAmount)}`
                                : `Paid ₹${formatIndianCurrency(payment.paidAmount)}`}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {sheet.paymentNote && !isMeasurement && (
                      <div style={{ fontSize: '0.71rem', color: '#462f20', backgroundColor: '#ffffff', padding: '0.25rem 0.5rem', borderRadius: '7px', border: '1px solid #e8dfd3' }}>
                        {sheet.paymentNote}
                      </div>
                    )}

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ padding: '0.32rem 0.65rem', fontSize: '0.74rem' }}
                        onClick={async () => {
                          const full = await loadFullSheet(sheet);
                          if (full) onOpenSheet(full, isMeasurement ? 8 : 6);
                        }}
                      >
                        <ExternalLink size={12} /> Open
                      </button>

                      {!isMeasurement && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ padding: '0.32rem 0.65rem', fontSize: '0.74rem' }}
                          onClick={async () => {
                            const full = await loadFullSheet(sheet);
                            if (full) setProformaSheet(full);
                          }}
                        >
                          <Eye size={12} /> Preview
                        </button>
                      )}

                      {!isMeasurement && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="Record payment received"
                          style={{
                            padding: '0.32rem 0.65rem',
                            fontSize: '0.74rem',
                            backgroundColor: '#f5f0e7',
                            color: '#231710',
                            border: '1px solid #d7c7b2',
                            borderRadius: '9px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.25rem',
                            fontWeight: 700
                          }}
                          onClick={() => setPaymentSheet(sheet)}
                        >
                          <IndianRupee size={12} /> Pay
                        </button>
                      )}

                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={sharingId === sheet.id}
                        style={{ padding: '0.32rem 0.65rem', fontSize: '0.74rem' }}
                        onClick={() => void handleSharePdf(sheet)}
                      >
                        <Share2 size={12} /> {sharingId === sheet.id ? 'Sharing...' : 'Share'}
                      </button>

                      {waDigits && !isMeasurement && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ padding: '0.32rem 0.65rem', fontSize: '0.74rem', backgroundColor: '#25D366', color: '#ffffff', border: 'none', borderRadius: '9px' }}
                          onClick={() => handleWhatsAppInvoice(sheet, payment, activeProfile.displayPhone)}
                        >
                          <MessageCircle size={12} /> WhatsApp
                        </button>
                      )}

                      <button
                        type="button"
                        className="btn btn-sm"
                        title="Delete sheet"
                        disabled={deletingId === sheet.id}
                        style={{
                          padding: '0.32rem 0.65rem',
                          fontSize: '0.74rem',
                          backgroundColor: '#fef2f2',
                          color: '#dc2626',
                          border: '1px solid #fecaca',
                          borderRadius: '9px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.28rem',
                          fontWeight: 700
                        }}
                        onClick={() => setSheetToDelete(sheet)}
                      >
                        <Trash2 size={12} /> {deletingId === sheet.id ? 'Deleting...' : 'Delete'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {proformaSheet && (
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

        <ConfirmModal
          isOpen={Boolean(sheetToDelete)}
          title="Delete Measurement Sheet?"
          message={`Are you sure you want to permanently delete "${sheetToDelete?.referenceNumber || sheetToDelete?.sheetName}"? All ${sheetToDelete?.totalEntries || 0} measurement rows and records will be permanently removed.`}
          confirmLabel="Delete Sheet"
          isDestructive={true}
          onConfirm={() => void handleConfirmDelete()}
          onCancel={() => setSheetToDelete(null)}
        />

        <RecordPaymentModal
          sheet={paymentSheet}
          userId={user?.id || 'guest'}
          userRole={user?.role}
          onClose={() => setPaymentSheet(null)}
          onSaved={(savedSheet) => {
            setSheets((prev) => prev.map((s) => (s.id === savedSheet.id ? savedSheet : s)));
            onSheetUpdated?.(savedSheet);
          }}
        />
      </div>
    );
  }

  // =========================================================================
  // VIEW 1: Customers Directory (grouped by phone number)
  // =========================================================================
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div className="card history-header-card">
        <div className="customers-header-top">
          <div>
            <h2 className="history-page-title" style={{ color: '#231710', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <Users size={18} /> Customers
            </h2>
            <p className="page-header-subtitle">
              Profiles grouped by phone number &bull; tap any customer to see all invoices &amp; balance
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={refreshing}
            onClick={() => void loadSheets(true)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontWeight: 700 }}
          >
            <RefreshCw size={13} className={refreshing ? 'spin' : undefined} />
            {refreshing ? 'Syncing...' : 'Refresh'}
          </button>
        </div>

        {/* Portfolio Summary Strip */}
        <div className="customers-stats-strip">
          <div className="customers-stat-tile" style={{ backgroundColor: '#faf7f2', border: '1px solid #e8dfd3' }}>
            <div style={{ fontSize: '0.62rem', fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Profiles</div>
            <div style={{ fontSize: '0.96rem', fontWeight: 900, color: '#231710', fontFamily: 'var(--font-mono)' }}>{portfolioStats.totalCustomers}</div>
          </div>
          <div className="customers-stat-tile" style={{ backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0' }}>
            <div style={{ fontSize: '0.62rem', fontWeight: 800, color: '#166534', textTransform: 'uppercase' }}>Collected</div>
            <div style={{ fontSize: '0.86rem', fontWeight: 900, color: '#15803d', fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>₹{formatIndianCurrency(portfolioStats.totalPaid)}</div>
          </div>
          <div className="customers-stat-tile" style={{ backgroundColor: portfolioStats.totalDue > 0.01 ? '#fef2f2' : '#f0fdf4', border: `1px solid ${portfolioStats.totalDue > 0.01 ? '#fecaca' : '#bbf7d0'}` }}>
            <div style={{ fontSize: '0.62rem', fontWeight: 800, color: portfolioStats.totalDue > 0.01 ? '#991b1b' : '#166534', textTransform: 'uppercase' }}>Total Due</div>
            <div style={{ fontSize: '0.86rem', fontWeight: 900, color: portfolioStats.totalDue > 0.01 ? '#b91c1c' : '#15803d', fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>₹{formatIndianCurrency(portfolioStats.totalDue)}</div>
          </div>
        </div>

        {/* Search & Sort */}
        <div className="history-filter-bar">
          <div style={{ position: 'relative', flex: 1, minWidth: '190px' }}>
            <Search size={15} color="var(--text-subtle)" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              placeholder="Search by phone number, name, GSTIN, city..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ paddingLeft: '2.2rem', paddingRight: searchQuery ? '2rem' : undefined, width: '100%' }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--text-subtle)', display: 'inline-flex' }}
              >
                <X size={15} />
              </button>
            )}
          </div>

          <select
            value={dirSort}
            onChange={(e) => setDirSort(e.target.value as DirectorySort)}
            style={{ fontSize: '0.84rem', width: 'auto', minWidth: '145px' }}
          >
            <option value="recent">Most Recent</option>
            <option value="due_desc">Highest Due</option>
            <option value="billed_desc">Highest Billed</option>
            <option value="orders_desc">Most Sheets</option>
            <option value="name_asc">Name A–Z</option>
          </select>
        </div>

        {/* Quick Filter Pills */}
        <div className="history-pills-group" style={{ marginTop: '0.7rem' }}>
          {([
            { id: 'all', label: `All (${portfolioStats.totalCustomers})` },
            { id: 'due', label: `With Due (${portfolioStats.withDue})` },
            { id: 'paid', label: 'Settled' },
            { id: 'b2b', label: `B2B / GST (${portfolioStats.b2bCount})` },
            { id: 'sales', label: 'Sales' },
            { id: 'purchase', label: 'Purchase' }
          ] as Array<{ id: DirectoryFilter; label: string }>).map((f) => {
            const active = dirFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                className="btn btn-sm"
                onClick={() => setDirFilter(f.id)}
                style={{
                  padding: '3px 9px',
                  fontSize: '0.74rem',
                  borderRadius: '20px',
                  backgroundColor: active ? '#231710' : '#f5f0e7',
                  color: active ? '#ffffff' : 'var(--text-muted)',
                  borderColor: active ? '#231710' : 'var(--border-medium)',
                  fontWeight: active ? 800 : 600
                }}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Customer Profile Cards List */}
      {loading ? (
        <div className="card" style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
          Loading customer profiles...
        </div>
      ) : filteredProfiles.length === 0 ? (
        <div className="card" style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
          <User size={36} color="var(--primary-600)" style={{ marginBottom: '0.5rem' }} />
          <h4 style={{ margin: '0 0 0.25rem', color: '#231710' }}>No matching customers found</h4>
          <p style={{ margin: 0, fontSize: '0.84rem' }}>
            Profiles appear automatically as soon as sheets are saved with customer phone numbers.
          </p>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 330px), 1fr))', gap: '0.75rem' }}>
          {filteredProfiles.map((p) => {
            const hasDue = p.confirmedDue > 0.01;
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => {
                  setSelectedCustomerKey(p.key);
                  setProfileTab('all');
                  if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="card cust-dir-card"
                style={{
                  padding: '0.9rem 1rem',
                  borderRadius: '18px',
                  textAlign: 'left',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.6rem',
                  width: '100%'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', width: '100%' }}>
                  <div
                    className="cust-dir-avatar"
                    style={{
                      width: '44px',
                      height: '44px',
                      borderRadius: '13px',
                      backgroundColor: '#f3e4be',
                      color: '#231710',
                      fontSize: '0.96rem',
                      fontWeight: 900,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      border: '1px solid #e6d3a3'
                    }}
                  >
                    {getInitials(p.displayName)}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '0.95rem', color: '#231710', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
                        {p.displayName}
                      </strong>
                      {(p.customerType === 'b2b' || p.gstin) && (
                        <span style={{ fontSize: '0.62rem', fontWeight: 800, padding: '1px 6px', borderRadius: '999px', backgroundColor: '#f5f0e7', color: '#462f20', border: '1px solid #dfd5c7' }}>
                          B2B
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontWeight: 700, marginTop: '0.1rem' }}>
                      {p.displayPhone || 'No phone saved'}
                    </div>
                  </div>
                </div>

                {/* Mini Financial Strip */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.38rem', width: '100%' }}>
                  <div style={{ backgroundColor: '#faf7f2', borderRadius: '10px', padding: '0.35rem 0.48rem', border: '1px solid #e8dfd3' }}>
                    <div style={{ fontSize: '0.62rem', fontWeight: 700, color: 'var(--text-subtle)' }}>Billed</div>
                    <div style={{ fontSize: '0.78rem', fontWeight: 900, color: '#231710', fontFamily: 'var(--font-mono)' }}>
                      ₹{formatIndianCurrency(p.confirmedBilled)}
                    </div>
                  </div>
                  <div style={{ backgroundColor: '#f0fdf4', borderRadius: '10px', padding: '0.35rem 0.48rem', border: '1px solid #bbf7d0' }}>
                    <div style={{ fontSize: '0.62rem', fontWeight: 700, color: '#166534' }}>Paid</div>
                    <div style={{ fontSize: '0.78rem', fontWeight: 900, color: '#15803d', fontFamily: 'var(--font-mono)' }}>
                      ₹{formatIndianCurrency(p.confirmedPaid)}
                    </div>
                  </div>
                  <div style={{ backgroundColor: hasDue ? '#fef2f2' : '#f0fdf4', borderRadius: '10px', padding: '0.35rem 0.48rem', border: `1px solid ${hasDue ? '#fecaca' : '#bbf7d0'}` }}>
                    <div style={{ fontSize: '0.62rem', fontWeight: 700, color: hasDue ? '#991b1b' : '#166534' }}>Due</div>
                    <div style={{ fontSize: '0.78rem', fontWeight: 900, color: hasDue ? '#b91c1c' : '#15803d', fontFamily: 'var(--font-mono)' }}>
                      ₹{formatIndianCurrency(p.confirmedDue)}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.72rem', color: 'var(--text-muted)', width: '100%', paddingTop: '0.1rem' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontWeight: 700 }}>
                    <FileText size={12} /> {p.totalSheets} {p.totalSheets === 1 ? 'sheet' : 'sheets'}
                    {p.pendingCount > 0 ? ` • ${p.pendingCount} pending` : ''}
                  </span>
                  <span>{formatShortDate(p.lastUpdated)}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
