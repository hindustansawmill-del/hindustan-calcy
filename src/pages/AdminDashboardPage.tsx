import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  KeyRound,
  Plus,
  Trash2,
  Edit2,
  Check,
  X,
  ArrowLeft,
  Lock,
  Eye,
  EyeOff,
  LogOut,
  Users,
  RefreshCw,
  Sparkles,
  RotateCcw,
  ArchiveRestore
} from 'lucide-react';
import { staffPinService, type StaffPinEntry } from '../services/staffPinService';
import { deletedSheetsService, type DeletedSheetEntry } from '../services/deletedSheetsService';
import { dbService } from '../services/db';
import { formatIndianCurrency } from '../utils/indianNumberWords';
import { formatInvoiceTimestamp } from '../utils/calculator';

const ADMIN_AUTH_KEY = 'hs_admin_auth_token';
const DEFAULT_ADMIN_PASSWORD = import.meta.env.VITE_ADMIN_PASSWORD || 'hindustan@1971';

interface AdminDashboardPageProps {
  onBackToApp: () => void;
}

export const AdminDashboardPage: React.FC<AdminDashboardPageProps> = ({ onBackToApp }) => {
  // Authentication State
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    return sessionStorage.getItem(ADMIN_AUTH_KEY) === 'true';
  });
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Staff PINs State
  const [pins, setPins] = useState<StaffPinEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffPin, setNewStaffPin] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [showAllPins, setShowAllPins] = useState(true);

  // Inline Edit State
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editPin, setEditPin] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  // Deleted Sheets Recycle Bin State
  const [deletedSheets, setDeletedSheets] = useState<DeletedSheetEntry[]>([]);
  const [loadingTrash, setLoadingTrash] = useState(false);
  const [restoringTrashId, setRestoringTrashId] = useState<string | null>(null);
  const [deletingTrashId, setDeletingTrashId] = useState<string | null>(null);
  const [confirmPermDeleteId, setConfirmPermDeleteId] = useState<string | null>(null);
  const [trashNotice, setTrashNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Optional Hindustan AI Gateway Sync State
  const [aiSyncConfigured, setAiSyncConfigured] = useState(false);
  const [isSyncingAi, setIsSyncingAi] = useState(false);
  const [aiSyncStatus, setAiSyncStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const checkAiSyncConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/ai-gateway-sync');
      if (!res.ok) return;
      const data = await res.json();
      setAiSyncConfigured(Boolean(data?.configured));
    } catch {
      // Optional webhook endpoint; ignore errors silently
    }
  }, []);

  const handleSyncAiGateway = async () => {
    setIsSyncingAi(true);
    setAiSyncStatus(null);
    try {
      const res = await fetch('/api/ai-gateway-sync', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setAiSyncStatus({
          type: 'error',
          message: data?.error || `Sync failed (HTTP ${res.status})`
        });
        return;
      }
      setAiSyncStatus({
        type: 'success',
        message: 'Synced to Hindustan AI gateway.'
      });
    } catch (err: any) {
      setAiSyncStatus({
        type: 'error',
        message: err?.message || 'Failed to sync to Hindustan AI.'
      });
    } finally {
      setIsSyncingAi(false);
    }
  };

  const loadPins = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await staffPinService.getAllPins();
      setPins(data);
    } catch (err) {
      console.error('Failed to load staff PINs:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loadDeletedSheets = useCallback(async () => {
    setLoadingTrash(true);
    try {
      const entries = await deletedSheetsService.getAll();
      setDeletedSheets(entries);
    } catch (err) {
      console.error('Failed to load deleted sheets:', err);
    } finally {
      setLoadingTrash(false);
    }
  }, []);

  const handleRestoreDeletedSheet = async (entry: DeletedSheetEntry) => {
    setRestoringTrashId(entry.id);
    setTrashNotice(null);
    try {
      const snap = entry.sheetSnapshot;
      if (!snap || !snap.id) {
        setTrashNotice({ type: 'error', message: 'Cannot restore: backup snapshot is missing.' });
        return;
      }
      const { sheet: restored, error } = await dbService.saveSheet(
        {
          ...snap,
          createdAt: snap.createdAt || entry.deletedAt,
          invoiceStartedAt: snap.invoiceStartedAt || snap.createdAt || entry.deletedAt
        },
        snap.userId || 'public'
      );
      if (error) {
        setTrashNotice({ type: 'error', message: `Restore failed: ${error}` });
        return;
      }
      await deletedSheetsService.removePermanently(entry.id);
      setDeletedSheets((prev) => prev.filter((item) => item.id !== entry.id));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('timberpro_cloud_sheets_updated', { detail: { sheetId: restored.id } })
        );
      }
      setTrashNotice({
        type: 'success',
        message: `Restored "${entry.referenceNumber || entry.sheetName}" back to Calcy.`
      });
    } catch (err: any) {
      setTrashNotice({ type: 'error', message: err?.message || 'Restore failed.' });
    } finally {
      setRestoringTrashId(null);
    }
  };

  const handlePermanentDeleteTrash = async (entry: DeletedSheetEntry) => {
    setDeletingTrashId(entry.id);
    setTrashNotice(null);
    try {
      const res = await deletedSheetsService.removePermanently(entry.id);
      if (!res.ok) {
        setTrashNotice({ type: 'error', message: res.error || 'Permanent delete failed.' });
        return;
      }
      setDeletedSheets((prev) => prev.filter((item) => item.id !== entry.id));
      setConfirmPermDeleteId(null);
      setTrashNotice({
        type: 'success',
        message: `Permanently deleted "${entry.referenceNumber || entry.sheetName}".`
      });
    } finally {
      setDeletingTrashId(null);
    }
  };

  useEffect(() => {
    if (isAuthenticated) {
      void loadPins();
      void loadDeletedSheets();
      void checkAiSyncConfig();
    }
  }, [isAuthenticated, loadPins, loadDeletedSheets, checkAiSyncConfig]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setIsLoggingIn(true);
    try {
      const res = await fetch('/api/verify-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passwordInput })
      });

      if (res.ok) {
        const data = await res.json();
        if (data?.success) {
          sessionStorage.setItem(ADMIN_AUTH_KEY, 'true');
          setIsAuthenticated(true);
          return;
        }
      }

      if (res.status === 401) {
        setLoginError('Invalid Administrator Password. Please check and try again.');
        return;
      }

      if (passwordInput === DEFAULT_ADMIN_PASSWORD) {
        sessionStorage.setItem(ADMIN_AUTH_KEY, 'true');
        setIsAuthenticated(true);
      } else {
        setLoginError('Invalid Administrator Password. Please check and try again.');
      }
    } catch {
      if (passwordInput === DEFAULT_ADMIN_PASSWORD) {
        sessionStorage.setItem(ADMIN_AUTH_KEY, 'true');
        setIsAuthenticated(true);
      } else {
        setLoginError('Invalid Administrator Password. Please check and try again.');
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = () => {
    sessionStorage.removeItem(ADMIN_AUTH_KEY);
    setIsAuthenticated(false);
    setPasswordInput('');
  };

  const handleAddPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);
    setIsSaving(true);
    try {
      const result = await staffPinService.addPin(newStaffName, newStaffPin);
      if (result.error) {
        setFormError(result.error);
        return;
      }
      if (result.entry) {
        setPins((prev) => [...prev, result.entry!]);
        setFormSuccess(`Added PIN ${result.entry.pin} for ${result.entry.name}.`);
        setNewStaffName('');
        setNewStaffPin('');
        setTimeout(() => setFormSuccess(null), 4000);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleStartEdit = (entry: StaffPinEntry) => {
    setEditingId(entry.id);
    setEditName(entry.name);
    setEditPin(entry.pin);
    setEditError(null);
  };

  const handleSaveEdit = async (id: string) => {
    setEditError(null);
    const result = await staffPinService.updatePin(id, editName, editPin);
    if (result.error) {
      setEditError(result.error);
      return;
    }
    if (result.entry) {
      setPins((prev) => prev.map((item) => (item.id === id ? result.entry! : item)));
      setEditingId(null);
    }
  };

  const handleDeletePin = async (entry: StaffPinEntry) => {
    if (!window.confirm(`Remove PIN ${entry.pin} for "${entry.name}"?`)) return;
    await staffPinService.deletePin(entry.id);
    setPins((prev) => prev.filter((item) => item.id !== entry.id));
  };

  // =========================================================================
  // RENDER LOGIN GATE
  // =========================================================================
  if (!isAuthenticated) {
    return (
      <div
        style={{
          minHeight: '100vh',
          backgroundColor: '#0f172a',
          backgroundImage: 'radial-gradient(circle at top, #1e293b 0%, #0f172a 65%)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          padding: '1.5rem',
          fontFamily: 'Inter, system-ui, sans-serif'
        }}
      >
        <div
          style={{
            maxWidth: '420px',
            width: '100%',
            backgroundColor: '#ffffff',
            borderRadius: '18px',
            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
            padding: '2.25rem 2rem',
            border: '1px solid #e2e8f0'
          }}
        >
          <div style={{ textAlign: 'center', marginBottom: '1.75rem' }}>
            <div
              style={{
                width: '58px',
                height: '58px',
                borderRadius: '16px',
                backgroundColor: '#e0f2fe',
                color: '#0284c7',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '1rem',
                border: '1.5px solid #bae6fd'
              }}
            >
              <ShieldCheck size={30} strokeWidth={2.2} />
            </div>
            <h1 style={{ fontSize: '1.4rem', fontWeight: 900, color: '#0f172a', margin: '0 0 0.35rem', letterSpacing: '-0.02em' }}>
              Hindustan Admin
            </h1>
            <p style={{ fontSize: '0.85rem', color: '#64748b', margin: 0 }}>
              Manage 4-digit staff login PINs &amp; names
            </p>
          </div>

          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: '#334155', marginBottom: '0.4rem' }}>
                Administrator Password
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Enter admin password"
                  autoFocus
                  required
                  style={{
                    width: '100%',
                    padding: '0.75rem 2.5rem 0.75rem 0.9rem',
                    borderRadius: '10px',
                    border: loginError ? '1.5px solid #ef4444' : '1.5px solid #cbd5e1',
                    fontSize: '0.95rem',
                    fontWeight: 600,
                    color: '#0f172a',
                    boxSizing: 'border-box',
                    outline: 'none'
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  style={{
                    position: 'absolute',
                    right: '10px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    color: '#64748b',
                    cursor: 'pointer',
                    padding: '4px'
                  }}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {loginError && (
                <div style={{ color: '#dc2626', fontSize: '0.78rem', fontWeight: 700, marginTop: '0.4rem' }}>
                  {loginError}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={isLoggingIn}
              style={{
                backgroundColor: '#0284c7',
                color: '#ffffff',
                border: 'none',
                borderRadius: '10px',
                padding: '0.82rem 1.25rem',
                fontSize: '0.92rem',
                fontWeight: 800,
                cursor: isLoggingIn ? 'wait' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.5rem',
                boxShadow: '0 4px 12px rgba(2, 132, 199, 0.28)'
              }}
            >
              <Lock size={16} />
              <span>{isLoggingIn ? 'Authenticating...' : 'Unlock Admin Panel'}</span>
            </button>
          </form>

          <div style={{ marginTop: '1.4rem', textAlign: 'center', borderTop: '1px solid #f1f5f9', paddingTop: '1rem' }}>
            <button
              type="button"
              onClick={onBackToApp}
              style={{
                background: 'none',
                border: 'none',
                color: '#64748b',
                fontSize: '0.82rem',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem'
              }}
            >
              <ArrowLeft size={14} /> Return to Main Website
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // RENDER STAFF PIN MANAGEMENT DASHBOARD
  // =========================================================================
  return (
    <div
      style={{
        minHeight: '100vh',
        backgroundColor: '#f8fafc',
        fontFamily: 'Inter, system-ui, sans-serif',
        color: '#0f172a',
        paddingBottom: '3rem'
      }}
    >
      {/* Top Navbar */}
      <header
        style={{
          backgroundColor: '#0f172a',
          color: '#ffffff',
          padding: '0.9rem 1.5rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '1rem',
          boxShadow: '0 4px 12px rgba(0, 0, 0, 0.1)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <div
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '10px',
              backgroundColor: '#0284c7',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <KeyRound size={20} color="#ffffff" />
          </div>
          <div>
            <h1 style={{ fontSize: '1.05rem', fontWeight: 800, margin: 0, letterSpacing: '-0.01em' }}>
              Hindustan Admin &mdash; Staff PIN Login
            </h1>
            <p style={{ fontSize: '0.75rem', color: '#94a3b8', margin: 0 }}>
              Assign 4-digit PINs to staff names for main website login &amp; invoice tracking
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
          {aiSyncConfigured && (
            <button
              type="button"
              onClick={() => void handleSyncAiGateway()}
              disabled={isSyncingAi}
              style={{
                backgroundColor: '#3b281c',
                color: '#fef3c7',
                border: '1px solid #785a46',
                borderRadius: '8px',
                padding: '0.48rem 0.85rem',
                fontSize: '0.8rem',
                fontWeight: 700,
                cursor: isSyncingAi ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem'
              }}
            >
              <Sparkles size={14} />
              {isSyncingAi ? 'Syncing...' : 'Sync to Hindustan AI'}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              void loadPins();
              void loadDeletedSheets();
            }}
            disabled={isLoading || loadingTrash}
            style={{
              backgroundColor: '#1e293b',
              color: '#e2e8f0',
              border: '1px solid #334155',
              borderRadius: '8px',
              padding: '0.48rem 0.85rem',
              fontSize: '0.8rem',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem'
            }}
          >
            <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
            Refresh
          </button>

          <button
            type="button"
            onClick={onBackToApp}
            style={{
              backgroundColor: '#0284c7',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              padding: '0.48rem 0.9rem',
              fontSize: '0.8rem',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem'
            }}
          >
            <ArrowLeft size={14} /> Main Website
          </button>

          <button
            type="button"
            onClick={handleLogout}
            style={{
              backgroundColor: 'rgba(239, 68, 68, 0.14)',
              color: '#fca5a5',
              border: '1px solid rgba(239, 68, 68, 0.35)',
              borderRadius: '8px',
              padding: '0.48rem 0.85rem',
              fontSize: '0.8rem',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem'
            }}
          >
            <LogOut size={14} /> Logout
          </button>
        </div>
      </header>

      <div style={{ maxWidth: '820px', margin: '1.75rem auto', padding: '0 1rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
        {aiSyncStatus && (
          <div
            style={{
              padding: '0.75rem 1rem',
              borderRadius: '10px',
              fontSize: '0.84rem',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.75rem',
              backgroundColor: aiSyncStatus.type === 'success' ? '#ecfdf5' : '#fef2f2',
              color: aiSyncStatus.type === 'success' ? '#047857' : '#dc2626',
              border: aiSyncStatus.type === 'success' ? '1px solid #a7f3d0' : '1px solid #fecaca'
            }}
          >
            <span>{aiSyncStatus.message}</span>
            <button
              type="button"
              onClick={() => setAiSyncStatus(null)}
              style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }}
            >
              <X size={15} />
            </button>
          </div>
        )}

        {/* Add Staff PIN Card */}
        <section
          style={{
            backgroundColor: '#ffffff',
            borderRadius: '14px',
            border: '1px solid #e2e8f0',
            padding: '1.35rem',
            boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)'
          }}
        >
          <h2 style={{ fontSize: '1rem', fontWeight: 800, margin: '0 0 0.25rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
            <Plus size={18} color="#0284c7" /> Add Staff Login PIN
          </h2>
          <p style={{ fontSize: '0.82rem', color: '#64748b', margin: '0 0 1rem' }}>
            When a staff member logs in with their 4-digit PIN on the main website, their name is automatically saved on every invoice they create.
          </p>

          <form
            onSubmit={handleAddPin}
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: '0.75rem',
              alignItems: 'end'
            }}
          >
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: '#334155', marginBottom: '0.35rem' }}>
                Staff Name
              </label>
              <input
                type="text"
                value={newStaffName}
                onChange={(e) => {
                  setNewStaffName(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="e.g. Ramesh"
                required
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '0.65rem 0.85rem',
                  borderRadius: '9px',
                  border: '1.5px solid #cbd5e1',
                  fontSize: '0.92rem',
                  fontWeight: 700,
                  color: '#0f172a'
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: '#334155', marginBottom: '0.35rem' }}>
                4-Digit PIN
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={newStaffPin}
                onChange={(e) => {
                  setNewStaffPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                  if (formError) setFormError(null);
                }}
                placeholder="e.g. 1234"
                required
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '0.65rem 0.85rem',
                  borderRadius: '9px',
                  border: '1.5px solid #cbd5e1',
                  fontSize: '0.95rem',
                  fontWeight: 800,
                  fontFamily: 'var(--font-mono, monospace)',
                  letterSpacing: '0.2em',
                  color: '#0f172a'
                }}
              />
            </div>

            <button
              type="submit"
              disabled={isSaving}
              style={{
                backgroundColor: '#0284c7',
                color: '#ffffff',
                border: 'none',
                borderRadius: '9px',
                padding: '0.7rem 1.15rem',
                fontSize: '0.88rem',
                fontWeight: 800,
                cursor: isSaving ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.4rem',
                height: '42px'
              }}
            >
              <Plus size={16} />
              <span>{isSaving ? 'Saving...' : 'Add PIN'}</span>
            </button>
          </form>

          {formError && (
            <div style={{ marginTop: '0.75rem', color: '#dc2626', fontSize: '0.82rem', fontWeight: 700 }}>
              {formError}
            </div>
          )}
          {formSuccess && (
            <div style={{ marginTop: '0.75rem', color: '#15803d', fontSize: '0.82rem', fontWeight: 700 }}>
              {formSuccess}
            </div>
          )}
        </section>

        {/* Configured Staff PINs List */}
        <section
          style={{
            backgroundColor: '#ffffff',
            borderRadius: '14px',
            border: '1px solid #e2e8f0',
            overflow: 'hidden',
            boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)'
          }}
        >
          <div
            style={{
              padding: '1rem 1.35rem',
              borderBottom: '1px solid #e2e8f0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.5rem',
              backgroundColor: '#f8fafc'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Users size={17} color="#0284c7" />
              <h2 style={{ fontSize: '0.98rem', fontWeight: 800, margin: 0 }}>
                Active Staff PINs ({pins.length})
              </h2>
            </div>

            <button
              type="button"
              onClick={() => setShowAllPins((prev) => !prev)}
              style={{
                backgroundColor: '#ffffff',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                padding: '0.35rem 0.7rem',
                fontSize: '0.78rem',
                fontWeight: 700,
                color: '#334155',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem'
              }}
            >
              {showAllPins ? <EyeOff size={14} /> : <Eye size={14} />}
              {showAllPins ? 'Hide PINs' : 'Show PINs'}
            </button>
          </div>

          {editError && (
            <div style={{ padding: '0.65rem 1.35rem', backgroundColor: '#fef2f2', color: '#dc2626', fontSize: '0.82rem', fontWeight: 700, borderBottom: '1px solid #fecaca' }}>
              {editError}
            </div>
          )}

          {pins.length === 0 ? (
            <div style={{ padding: '2.25rem 1.5rem', textAlign: 'center', color: '#64748b', fontSize: '0.88rem' }}>
              No staff PINs configured yet. Add a staff name and 4-digit PIN above.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {pins.map((entry, idx) => {
                const isEditing = editingId === entry.id;
                return (
                  <div
                    key={entry.id}
                    style={{
                      padding: '0.9rem 1.35rem',
                      borderBottom: idx < pins.length - 1 ? '1px solid #f1f5f9' : 'none',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.85rem',
                      flexWrap: 'wrap'
                    }}
                  >
                    {isEditing ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flex: 1, flexWrap: 'wrap' }}>
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          placeholder="Staff Name"
                          style={{
                            flex: '1 1 160px',
                            padding: '0.45rem 0.7rem',
                            borderRadius: '8px',
                            border: '1.5px solid #0284c7',
                            fontSize: '0.9rem',
                            fontWeight: 700
                          }}
                        />
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={4}
                          value={editPin}
                          onChange={(e) => setEditPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                          placeholder="4-digit PIN"
                          style={{
                            width: '110px',
                            padding: '0.45rem 0.7rem',
                            borderRadius: '8px',
                            border: '1.5px solid #0284c7',
                            fontSize: '0.9rem',
                            fontWeight: 800,
                            fontFamily: 'var(--font-mono, monospace)',
                            letterSpacing: '0.18em',
                            textAlign: 'center'
                          }}
                        />
                        <div style={{ display: 'inline-flex', gap: '0.4rem' }}>
                          <button
                            type="button"
                            onClick={() => void handleSaveEdit(entry.id)}
                            style={{
                              backgroundColor: '#16a34a',
                              color: '#ffffff',
                              border: 'none',
                              borderRadius: '7px',
                              padding: '0.45rem 0.75rem',
                              fontSize: '0.8rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.25rem'
                            }}
                          >
                            <Check size={14} /> Save
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(null);
                              setEditError(null);
                            }}
                            style={{
                              backgroundColor: '#e2e8f0',
                              color: '#334155',
                              border: 'none',
                              borderRadius: '7px',
                              padding: '0.45rem 0.7rem',
                              fontSize: '0.8rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.25rem'
                            }}
                          >
                            <X size={14} /> Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 800, fontSize: '0.96rem', color: '#0f172a' }}>
                            {entry.name}
                          </span>
                          <span
                            style={{
                              backgroundColor: '#eff6ff',
                              color: '#1d4ed8',
                              border: '1px solid #bfdbfe',
                              padding: '3px 10px',
                              borderRadius: '6px',
                              fontFamily: 'var(--font-mono, monospace)',
                              fontWeight: 800,
                              fontSize: '0.88rem',
                              letterSpacing: '0.18em'
                            }}
                          >
                            {showAllPins ? entry.pin : '••••'}
                          </span>
                        </div>

                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
                          <button
                            type="button"
                            onClick={() => handleStartEdit(entry)}
                            style={{
                              backgroundColor: '#f1f5f9',
                              color: '#334155',
                              border: '1px solid #cbd5e1',
                              borderRadius: '7px',
                              padding: '0.4rem 0.7rem',
                              fontSize: '0.78rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem'
                            }}
                          >
                            <Edit2 size={13} /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeletePin(entry)}
                            style={{
                              backgroundColor: '#fef2f2',
                              color: '#dc2626',
                              border: '1px solid #fecaca',
                              borderRadius: '7px',
                              padding: '0.4rem 0.7rem',
                              fontSize: '0.78rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem'
                            }}
                          >
                            <Trash2 size={13} /> Delete
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Deleted Sheets Recycle Bin */}
        <section
          style={{
            backgroundColor: '#ffffff',
            borderRadius: '14px',
            border: '1px solid #fecaca',
            overflow: 'hidden',
            boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)'
          }}
        >
          <div
            style={{
              padding: '1rem 1.35rem',
              borderBottom: '1px solid #fecaca',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.5rem',
              backgroundColor: '#fef2f2'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <ArchiveRestore size={18} color="#dc2626" />
              <div>
                <h2 style={{ fontSize: '0.98rem', fontWeight: 800, margin: 0, color: '#7f1d1d' }}>
                  Deleted Sheets — Recycle Bin ({deletedSheets.length})
                </h2>
                <p style={{ fontSize: '0.74rem', color: '#991b1b', margin: '0.1rem 0 0' }}>
                  Every sheet deleted in Calcy, AI, or CRM is moved here. Restore anytime or delete permanently.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void loadDeletedSheets()}
              disabled={loadingTrash}
              style={{
                backgroundColor: '#ffffff',
                border: '1px solid #fca5a5',
                borderRadius: '8px',
                padding: '0.35rem 0.7rem',
                fontSize: '0.76rem',
                fontWeight: 700,
                color: '#991b1b',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.3rem'
              }}
            >
              <RefreshCw size={13} className={loadingTrash ? 'animate-spin' : ''} />
              Refresh Bin
            </button>
          </div>

          {trashNotice && (
            <div
              style={{
                padding: '0.65rem 1.35rem',
                backgroundColor: trashNotice.type === 'success' ? '#ecfdf5' : '#fef2f2',
                color: trashNotice.type === 'success' ? '#047857' : '#dc2626',
                fontSize: '0.82rem',
                fontWeight: 700,
                borderBottom: `1px solid ${trashNotice.type === 'success' ? '#a7f3d0' : '#fecaca'}`,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.5rem'
              }}
            >
              <span>{trashNotice.message}</span>
              <button
                type="button"
                onClick={() => setTrashNotice(null)}
                style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }}
              >
                <X size={14} />
              </button>
            </div>
          )}

          {loadingTrash && deletedSheets.length === 0 ? (
            <div style={{ padding: '2rem 1.5rem', textAlign: 'center', color: '#64748b', fontSize: '0.86rem' }}>
              Loading deleted sheets...
            </div>
          ) : deletedSheets.length === 0 ? (
            <div style={{ padding: '2.25rem 1.5rem', textAlign: 'center', color: '#64748b', fontSize: '0.88rem' }}>
              Recycle bin is empty. Any sheet deleted from Calcy will appear here with who deleted it.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {deletedSheets.map((entry, idx) => {
                const isRestoring = restoringTrashId === entry.id;
                const isDeleting = deletingTrashId === entry.id;
                const isConfirming = confirmPermDeleteId === entry.id;
                const sourceLabel =
                  entry.deleteSource === 'ai' ? 'AI' : entry.deleteSource === 'crm' ? 'CRM' : 'Calcy';

                return (
                  <div
                    key={entry.id}
                    style={{
                      padding: '0.95rem 1.35rem',
                      borderBottom: idx < deletedSheets.length - 1 ? '1px solid #f1f5f9' : 'none',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.55rem'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.6rem' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 800, fontSize: '0.94rem', color: '#0f172a' }}>
                            {entry.referenceNumber || entry.sheetName || 'Untitled Sheet'}
                          </span>
                          <span
                            style={{
                              fontSize: '0.66rem',
                              fontWeight: 800,
                              padding: '1px 7px',
                              borderRadius: '999px',
                              backgroundColor: entry.voucherType === 'purchase' ? '#ede9fe' : '#e0f2fe',
                              color: entry.voucherType === 'purchase' ? '#5b21b6' : '#0369a1'
                            }}
                          >
                            {entry.voucherType === 'purchase' ? 'Purchase' : 'Sales'}
                          </span>
                          {entry.logType === 'round' && (
                            <span
                              style={{
                                fontSize: '0.66rem',
                                fontWeight: 800,
                                padding: '1px 7px',
                                borderRadius: '999px',
                                backgroundColor: '#fef3c7',
                                color: '#92400e'
                              }}
                            >
                              Round Log
                            </span>
                          )}
                          <span
                            style={{
                              fontSize: '0.66rem',
                              fontWeight: 800,
                              padding: '1px 7px',
                              borderRadius: '999px',
                              backgroundColor: '#f1f5f9',
                              color: '#475569'
                            }}
                          >
                            via {sourceLabel}
                          </span>
                        </div>

                        <div style={{ fontSize: '0.8rem', color: '#334155', fontWeight: 600 }}>
                          {entry.customerName || 'Direct / Walk-in'}
                          {entry.customerPhone ? ` • ${entry.customerPhone}` : ''}
                          {entry.billTotal > 0 ? ` • ₹${formatIndianCurrency(entry.billTotal)}` : ''}
                        </div>

                        <div style={{ fontSize: '0.74rem', color: '#64748b', display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
                          <span>
                            Created by: <strong style={{ color: '#334155' }}>{entry.createdByName || '—'}</strong>
                          </span>
                          <span
                            style={{
                              backgroundColor: '#fef2f2',
                              color: '#b91c1c',
                              border: '1px solid #fecaca',
                              borderRadius: '5px',
                              padding: '0 6px',
                              fontWeight: 800
                            }}
                          >
                            Deleted by: {entry.deletedByName || 'Unknown'}
                          </span>
                          <span>{formatInvoiceTimestamp(entry.deletedAt)}</span>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          disabled={isRestoring || isDeleting}
                          onClick={() => void handleRestoreDeletedSheet(entry)}
                          style={{
                            backgroundColor: '#15803d',
                            color: '#ffffff',
                            border: 'none',
                            borderRadius: '7px',
                            padding: '0.42rem 0.78rem',
                            fontSize: '0.78rem',
                            fontWeight: 700,
                            cursor: isRestoring ? 'wait' : 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.32rem'
                          }}
                        >
                          <RotateCcw size={13} />
                          {isRestoring ? 'Restoring...' : 'Restore to Calcy'}
                        </button>

                        {!isConfirming && (
                          <button
                            type="button"
                            disabled={isRestoring || isDeleting}
                            onClick={() => setConfirmPermDeleteId(entry.id)}
                            style={{
                              backgroundColor: '#fef2f2',
                              color: '#dc2626',
                              border: '1px solid #fecaca',
                              borderRadius: '7px',
                              padding: '0.42rem 0.75rem',
                              fontSize: '0.78rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem'
                            }}
                          >
                            <Trash2 size={13} /> Delete Permanently
                          </button>
                        )}
                      </div>
                    </div>

                    {isConfirming && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: '0.5rem',
                          padding: '0.5rem 0.75rem',
                          borderRadius: '8px',
                          backgroundColor: '#fef2f2',
                          border: '1px solid #fca5a5',
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          color: '#991b1b'
                        }}
                      >
                        <span>Permanently delete this sheet? This cannot be undone.</span>
                        <div style={{ display: 'inline-flex', gap: '0.4rem' }}>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => void handlePermanentDeleteTrash(entry)}
                            style={{
                              backgroundColor: '#dc2626',
                              color: '#ffffff',
                              border: 'none',
                              borderRadius: '6px',
                              padding: '0.3rem 0.7rem',
                              fontSize: '0.75rem',
                              fontWeight: 800,
                              cursor: 'pointer'
                            }}
                          >
                            {isDeleting ? 'Deleting...' : 'Yes, Delete Forever'}
                          </button>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => setConfirmPermDeleteId(null)}
                            style={{
                              backgroundColor: '#ffffff',
                              color: '#334155',
                              border: '1px solid #cbd5e1',
                              borderRadius: '6px',
                              padding: '0.3rem 0.7rem',
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              cursor: 'pointer'
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
