import React, { useState, useEffect } from 'react';
import {
  Calculator,
  LayoutDashboard,
  Settings,
  Database,
  UserCheck,
  ChevronRight,
  SlidersHorizontal,
  Printer,
  BarChart3,
  LogOut,
  Menu,
  Search,
  ShoppingCart,
  Sparkles,
  Truck,
  Users,
  X
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { SupabaseConfigModal } from './SupabaseConfigModal';
import type { BusinessSettings } from '../types';
import { resolveBusinessSettings } from '../utils/businessSettings';
import { normalizeDefaultSheetName } from '../services/db';

export type NavView = 'dashboard' | 'calculator' | 'sales' | 'purchase' | 'customers' | 'measurement_sheets' | 'analytics' | 'ai' | 'settings';

interface NavbarProps {
  currentView: NavView;
  onNavigate: (view: NavView) => void;
  activeStaffName?: string;
  onPinLogout?: () => void;
  activeSheetName?: string;
  businessSettings?: BusinessSettings;
  showStep1VoucherToggle?: boolean;
  step1VoucherType?: 'sales' | 'purchase';
  onSelectStep1Voucher?: (voucherType: 'sales' | 'purchase') => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentView,
  onNavigate,
  activeStaffName,
  onPinLogout,
  activeSheetName,
  businessSettings,
  showStep1VoucherToggle = false,
  step1VoucherType = 'sales',
  onSelectStep1Voucher
}) => {
  const { user, isSupabaseConnected, switchDemoUser } = useAuth();
  const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [sidebarSearch, setSidebarSearch] = useState('');
  const biz = resolveBusinessSettings(businessSettings);
  const isSharedStaffProfile = !user || user.id === 'hindustan-staff' || user.id.startsWith('demo-');
  const toggleDisplayName = activeStaffName || (isSharedStaffProfile ? biz.companyName : (user.fullName || biz.companyName));
  const toggleDisplayEmail = user?.id === 'hindustan-staff' ? biz.email : (user?.email || biz.email);
  const toggleInitial = (toggleDisplayName || 'H').trim().charAt(0).toUpperCase() || 'H';

  useEffect(() => {
    if (!isSidebarOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsSidebarOpen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isSidebarOpen]);

  const navItems: Array<{ id: NavView; label: string; icon: React.ReactNode; badge?: string }> = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={16} /> },
    {
      id: 'calculator',
      label: 'Calculator',
      icon: <Calculator size={16} />,
      badge: activeSheetName ? normalizeDefaultSheetName(activeSheetName) || activeSheetName : undefined
    },
    { id: 'sales', label: 'Sales', icon: <ShoppingCart size={16} /> },
    { id: 'purchase', label: 'Purchase', icon: <Truck size={16} /> },
    { id: 'customers', label: 'Customers', icon: <Users size={16} /> },
    { id: 'measurement_sheets', label: 'Measurement Sheet', icon: <Printer size={16} /> },
    { id: 'analytics', label: 'Analytics', icon: <BarChart3 size={16} /> },
    { id: 'ai', label: 'AI', icon: <Sparkles size={16} /> },
    { id: 'settings', label: 'Settings & DB', icon: <Settings size={16} /> }
  ];

  const normalizedSearch = sidebarSearch.trim().toLowerCase();
  const filteredNavItems = normalizedSearch
    ? navItems.filter((item) => item.label.toLowerCase().includes(normalizedSearch))
    : navItems;

  const currentViewLabel = navItems.find((n) => n.id === currentView)?.label || 'Calculator';

  return (
    <>
      <header
        className="no-print app-header is-dark-theme"
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 100
        }}
      >
        <div
          className="header-inner"
          style={{
            maxWidth: '1440px',
            margin: '0 auto',
            padding: '0.5rem 0.9rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.6rem'
          }}
        >
          {/* Left: Sidebar Drawer Button */}
          <button
            type="button"
            className="header-dark-icon-btn"
            onClick={() => {
              setSidebarSearch('');
              setIsUserMenuOpen(false);
              setIsSidebarOpen(true);
            }}
            aria-label="Open navigation sidebar"
            title="Open Sidebar Menu"
          >
            <Menu size={18} />
          </button>

          {/* Center: Step 1 Sales/Purchase Switcher OR Brand/View Indicator + Mobile Actions */}
          {showStep1VoucherToggle ? (
            <div className="header-voucher-track" role="tablist" aria-label="Order Type">
              <button
                type="button"
                role="tab"
                aria-selected={step1VoucherType === 'sales'}
                className={`header-voucher-btn ${step1VoucherType === 'sales' ? 'active' : ''}`}
                onClick={() => onSelectStep1Voucher?.('sales')}
              >
                <ShoppingCart size={14} strokeWidth={2.3} />
                <span>Sales</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={step1VoucherType === 'purchase'}
                className={`header-voucher-btn ${step1VoucherType === 'purchase' ? 'active' : ''}`}
                onClick={() => onSelectStep1Voucher?.('purchase')}
              >
                <Truck size={14} strokeWidth={2.3} />
                <span>Purchase</span>
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', minWidth: 0, flex: 1 }}>
              <div
                className="brand-text-block"
                style={{ minWidth: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem' }}
                onClick={() => onNavigate('dashboard')}
              >
                <span className="brand-title" style={{ fontSize: '0.92rem', fontWeight: 900, letterSpacing: '0.02em', color: '#ffffff', textTransform: 'uppercase', whiteSpace: 'nowrap', maxWidth: '280px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {biz.companyName}
                </span>
                <span
                  style={{
                    fontSize: '0.68rem',
                    fontWeight: 800,
                    background: 'rgba(255, 255, 255, 0.14)',
                    border: '1px solid rgba(255, 255, 255, 0.2)',
                    padding: '2px 8px',
                    borderRadius: '20px',
                    color: '#f4efe6',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {currentViewLabel}
                </span>
              </div>

              <div className="mobile-header-buttons" style={{ display: 'none', alignItems: 'center', gap: '0.4rem', minWidth: 0 }}>
                <button
                  type="button"
                  onClick={() => {
                    setSidebarSearch('');
                    setIsUserMenuOpen(false);
                    setIsSidebarOpen(true);
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.3rem',
                    fontWeight: 800,
                    fontSize: '0.78rem',
                    padding: '0.32rem 0.65rem',
                    borderRadius: '9999px',
                    background: 'rgba(255, 255, 255, 0.14)',
                    border: '1px solid rgba(255, 255, 255, 0.22)',
                    color: '#ffffff',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  <span>{currentViewLabel}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsSidebarOpen(false);
                    if (currentView !== 'calculator') {
                      onNavigate('calculator');
                      setTimeout(() => {
                        window.dispatchEvent(new CustomEvent('open-sheet-actions'));
                      }, 50);
                    } else {
                      window.dispatchEvent(new CustomEvent('open-sheet-actions'));
                    }
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.3rem',
                    fontWeight: 800,
                    fontSize: '0.78rem',
                    padding: '0.32rem 0.7rem',
                    borderRadius: '9999px',
                    background: '#ffffff',
                    border: 'none',
                    color: '#231710',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                  title="Sheet Actions Menu"
                >
                  <SlidersHorizontal size={13} />
                  <span>Actions</span>
                </button>
              </div>
            </div>
          )}

          {/* Right: Cloud Status (Desktop) + White Logo Tile (opens User Menu) */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => setIsConfigModalOpen(true)}
              className={`badge ${isSupabaseConnected ? 'badge-connected' : 'badge-demo'} header-live-pill`}
              style={{
                cursor: 'pointer',
                border: 'none',
                padding: '0.32rem 0.55rem',
                fontSize: '0.7rem',
                whiteSpace: 'nowrap'
              }}
              title="Click to configure Supabase Cloud Database"
            >
              <Database size={12} />
              <span className="supabase-pill-long-text">
                {isSupabaseConnected ? 'Supabase Live' : 'Demo Mode'}
              </span>
              <span className="supabase-pill-short-text">
                {isSupabaseConnected ? 'Live' : 'Demo'}
              </span>
            </button>

            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className="header-logo-tile"
                onClick={() => {
                  if (user) {
                    setIsUserMenuOpen(!isUserMenuOpen);
                  } else {
                    onNavigate('dashboard');
                  }
                }}
                title={user ? `${toggleDisplayName} • Menu` : biz.companyName}
              >
                <img
                  src={biz.logoDataUrl || '/logo-icon-transparent.png'}
                  alt={biz.companyName}
                />
              </button>

              {isUserMenuOpen && (
                <div
                  style={{ position: 'fixed', inset: 0, zIndex: 199, background: 'transparent' }}
                  onClick={() => setIsUserMenuOpen(false)}
                />
              )}

              {isUserMenuOpen && user && (
                <div
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: '100%',
                    marginTop: '0.5rem',
                    width: '240px',
                    backgroundColor: '#ffffff',
                    border: '1px solid #e8dfd3',
                    borderRadius: 'var(--radius-md)',
                    boxShadow: '0 16px 36px -4px rgba(15, 23, 42, 0.18), 0 6px 12px -2px rgba(15, 23, 42, 0.08)',
                    padding: '0.75rem',
                    zIndex: 1000
                  }}
                >
                  <div style={{ paddingBottom: '0.5rem', marginBottom: '0.5rem', borderBottom: '1px solid var(--border-light)' }}>
                    <p style={{ margin: 0, fontSize: '0.88rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      {toggleDisplayName}
                    </p>
                    <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      {toggleDisplayEmail}
                    </p>
                    <div style={{ marginTop: '0.35rem' }}>
                      <span className="badge badge-role">
                        <UserCheck size={11} /> {user.role.toUpperCase()}
                      </span>
                    </div>
                  </div>

                  {!isSupabaseConnected && switchDemoUser && (
                    <div style={{ paddingBottom: '0.5rem', marginBottom: '0.5rem', borderBottom: '1px solid var(--border-light)' }}>
                      <p style={{ margin: '0 0 0.35rem', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-subtle)' }}>
                        Switch Demo Persona:
                      </p>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ justifyContent: 'flex-start', fontSize: '0.8rem', padding: '0.25rem 0.5rem' }}
                          onClick={() => {
                            switchDemoUser('user');
                            setIsUserMenuOpen(false);
                          }}
                        >
                          Sawyer / Operator (User)
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ justifyContent: 'flex-start', fontSize: '0.8rem', padding: '0.25rem 0.5rem' }}
                          onClick={() => {
                            switchDemoUser('manager');
                            setIsUserMenuOpen(false);
                          }}
                        >
                          Mill Manager (Manager)
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ justifyContent: 'flex-start', fontSize: '0.8rem', padding: '0.25rem 0.5rem' }}
                          onClick={() => {
                            switchDemoUser('admin');
                            setIsUserMenuOpen(false);
                          }}
                        >
                          Director (Admin)
                        </button>
                      </div>
                    </div>
                  )}

                  <div style={{ paddingTop: '0.25rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    {onPinLogout && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsUserMenuOpen(false);
                          onPinLogout();
                        }}
                        style={{
                          width: '100%',
                          padding: '0.5rem 0.65rem',
                          borderRadius: '6px',
                          backgroundColor: '#fef2f2',
                          border: '1px solid #fecaca',
                          color: '#dc2626',
                          fontSize: '0.8rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '0.4rem',
                          boxSizing: 'border-box'
                        }}
                      >
                        <LogOut size={14} />
                        <span>Logout</span>
                      </button>
                    )}
                    <div
                      style={{
                        fontSize: '0.78rem',
                        color: 'var(--text-muted)',
                        backgroundColor: 'rgba(59, 135, 94, 0.12)',
                        padding: '0.5rem',
                        borderRadius: '6px',
                        border: '1px solid rgba(59, 135, 94, 0.25)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.4rem'
                      }}
                    >
                      <UserCheck size={14} color="var(--primary-400)" />
                      <span>Open Access Mode: Any staff member can calculate, save, and export tally sheets.</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Slide-Over Sidebar Drawer */}
      {isSidebarOpen && (
        <>
          <div
            className="app-sidebar-backdrop no-print"
            onClick={() => setIsSidebarOpen(false)}
          />
          <aside className="app-sidebar-drawer no-print" aria-label="Main Navigation Sidebar">
            <div className="app-sidebar-header">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                <div style={{ background: '#ffffff', borderRadius: '10px', padding: '0.25rem 0.45rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                  <img
                    src={biz.logoDataUrl || '/logo-icon-transparent.png'}
                    alt={biz.companyName}
                    style={{ height: '28px', width: 'auto', maxWidth: '72px', objectFit: 'contain' }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setIsSidebarOpen(false)}
                  aria-label="Close sidebar"
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '9px',
                    border: '1px solid rgba(255, 255, 255, 0.22)',
                    background: 'rgba(255, 255, 255, 0.1)',
                    color: '#ffffff',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer'
                  }}
                >
                  <X size={16} />
                </button>
              </div>

              <div>
                <div style={{ fontSize: '0.95rem', fontWeight: 900, letterSpacing: '0.01em', lineHeight: 1.25 }}>
                  {biz.companyName}
                </div>
                {(biz.tagline || biz.sinceBadge) && (
                  <div style={{ fontSize: '0.72rem', opacity: 0.82, fontWeight: 600, marginTop: '0.12rem' }}>
                    {biz.tagline || biz.sinceBadge}
                  </div>
                )}
              </div>

              {user && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    padding: '0.45rem 0.65rem',
                    borderRadius: '11px',
                    background: 'rgba(255, 255, 255, 0.12)',
                    border: '1px solid rgba(255, 255, 255, 0.18)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
                    <span
                      style={{
                        width: '26px',
                        height: '26px',
                        borderRadius: '50%',
                        background: '#f3e4be',
                        color: '#231710',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '0.76rem',
                        fontWeight: 900,
                        flexShrink: 0
                      }}
                    >
                      {toggleInitial}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '0.8rem', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {toggleDisplayName}
                      </div>
                      <div style={{ fontSize: '0.68rem', opacity: 0.78, fontWeight: 600 }}>
                        Signed in &bull; {user.role.toUpperCase()}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="app-sidebar-body">
              <div className="calc-icon-field" style={{ minHeight: '40px', background: '#f5f0e7', border: '1px solid #e6ddd0' }}>
                <span className="calc-icon-field-icon">
                  <Search size={15} />
                </span>
                <input
                  type="text"
                  value={sidebarSearch}
                  onChange={(e) => setSidebarSearch(e.target.value)}
                  placeholder="Search menu..."
                />
                {sidebarSearch && (
                  <button
                    type="button"
                    onClick={() => setSidebarSearch('')}
                    style={{ background: 'none', border: 'none', color: '#8a7969', cursor: 'pointer', padding: '0 0.2rem', display: 'inline-flex' }}
                    aria-label="Clear search"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <nav className="app-sidebar-nav">
                {filteredNavItems.map((item) => {
                  const isActive = currentView === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`app-sidebar-item ${isActive ? 'active' : ''}`}
                      onClick={() => {
                        onNavigate(item.id);
                        setIsSidebarOpen(false);
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}>
                        <span className="app-sidebar-item-icon">
                          {item.icon}
                        </span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.label}
                        </span>
                      </span>
                      <ChevronRight size={15} style={{ opacity: 0.5, flexShrink: 0 }} />
                    </button>
                  );
                })}
              </nav>

              <div style={{ marginTop: 'auto', paddingTop: '0.5rem', borderTop: '1px solid #e8dfd3', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                <button
                  type="button"
                  className="app-sidebar-item"
                  onClick={() => {
                    setIsSidebarOpen(false);
                    setIsConfigModalOpen(true);
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                    <span className="app-sidebar-item-icon">
                      <Database size={15} />
                    </span>
                    <span>{isSupabaseConnected ? 'Supabase Live' : 'Configure Cloud DB'}</span>
                  </span>
                  <ChevronRight size={15} style={{ opacity: 0.5 }} />
                </button>

                {onPinLogout && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsSidebarOpen(false);
                      onPinLogout();
                    }}
                    style={{
                      width: '100%',
                      padding: '0.55rem 0.75rem',
                      borderRadius: '11px',
                      backgroundColor: '#fef2f2',
                      border: '1px solid #fecaca',
                      color: '#dc2626',
                      fontSize: '0.84rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.45rem'
                    }}
                  >
                    <LogOut size={15} />
                    <span>Logout</span>
                  </button>
                )}
              </div>
            </div>

            <div className="app-sidebar-footer">
              <span>{typeof window !== 'undefined' ? window.location.hostname || 'calcy' : 'calcy'}</span>
              <span>{biz.sinceBadge || 'EST. 1971'}</span>
            </div>
          </aside>
        </>
      )}

      {/* Supabase Connection Setup Modal */}
      <SupabaseConfigModal
        isOpen={isConfigModalOpen}
        onClose={() => setIsConfigModalOpen(false)}
      />
    </>
  );
};
