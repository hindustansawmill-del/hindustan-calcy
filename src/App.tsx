import React, { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { AuthProvider } from './contexts/AuthContext';
import { Navbar } from './components/Navbar';
import { PinLoginScreen } from './components/PinLoginScreen';
import { staffPinService, type StaffPinSession } from './services/staffPinService';
import type { BusinessSettings, MeasurementSheet } from './types';
import { dbService } from './services/db';
import {
  DEFAULT_BUSINESS_SETTINGS,
  applyDocumentBranding,
  loadBusinessSettings,
  saveBusinessSettings
} from './utils/businessSettings';
import {
  loadActiveView,
  saveActiveView,
  loadCalcSession,
  saveCalcSession,
  clearAllCalculatorSession,
  type AppNavView
} from './utils/sessionDraft';

const CalculatorPage = lazy(() =>
  import('./pages/CalculatorPage').then((m) => ({ default: m.CalculatorPage }))
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const HistoryPage = lazy(() =>
  import('./pages/HistoryPage').then((m) => ({ default: m.HistoryPage }))
);
const CustomersPage = lazy(() =>
  import('./pages/CustomersPage').then((m) => ({ default: m.CustomersPage }))
);
const MeasurementSheetsPage = lazy(() =>
  import('./pages/MeasurementSheetsPage').then((m) => ({ default: m.MeasurementSheetsPage }))
);
const AnalyticsPage = lazy(() =>
  import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage }))
);
const AiPage = lazy(() =>
  import('./pages/AiPage').then((m) => ({ default: m.AiPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const AdminDashboardPage = lazy(() =>
  import('./pages/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage }))
);
const PublicInvoicePage = lazy(() =>
  import('./components/PublicInvoicePage').then((m) => ({ default: m.PublicInvoicePage }))
);

const PageLoadingFallback: React.FC<{ label?: string }> = ({ label = 'Loading...' }) => (
  <div style={{
    minHeight: '45vh',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.65rem',
    color: 'var(--text-muted, #475569)',
    fontSize: '0.88rem',
    fontWeight: 700
  }}>
    <div style={{
      width: '32px',
      height: '32px',
      borderRadius: '50%',
      border: '3px solid rgba(100, 116, 139, 0.2)',
      borderTopColor: 'var(--primary-800, #1e293b)',
      animation: 'spin 0.7s linear infinite'
    }} />
    <span>{label}</span>
  </div>
);

const MainApp: React.FC<{
  onNavigateToAdmin?: () => void;
  activeStaffName?: string;
  onPinLogout?: () => void;
}> = ({ onNavigateToAdmin, activeStaffName, onPinLogout }) => {
  const [currentView, setCurrentView] = useState<AppNavView>(() => loadActiveView() || 'calculator');
  const [activeSheet, setActiveSheet] = useState<MeasurementSheet | null>(null);
  const [defaultLogType, setDefaultLogType] = useState<'cut' | 'round'>('cut');
  const [defaultSheetMode, setDefaultSheetMode] = useState<'invoice' | 'measurement'>('invoice');
  const [defaultVoucherType, setDefaultVoucherType] = useState<'sales' | 'purchase'>('sales');
  const [initialCalcStep, setInitialCalcStep] = useState<6 | 8 | undefined>(undefined);
  const [calcInstanceKey, setCalcInstanceKey] = useState<number>(0);
  const [calcHeaderStep1, setCalcHeaderStep1] = useState<{
    isStep1: boolean;
    voucherType: 'sales' | 'purchase';
  }>({ isStep1: false, voucherType: 'sales' });

  const handleCalcStep1StateChange = useCallback(
    (isStep1: boolean, voucherType: 'sales' | 'purchase') => {
      setCalcHeaderStep1((prev) =>
        prev.isStep1 === isStep1 && prev.voucherType === voucherType
          ? prev
          : { isStep1, voucherType }
      );
    },
    []
  );

  useEffect(() => {
    saveActiveView(currentView);
  }, [currentView]);

  // Business settings state
  const [settings, setSettings] = useState<BusinessSettings>(() => loadBusinessSettings());

  useEffect(() => {
    applyDocumentBranding(settings);
  }, [settings]);

  const handleUpdateSettings = (newSettings: BusinessSettings) => {
    const saved = saveBusinessSettings(newSettings);
    setSettings(saved);
  };

  // Purge any legacy demo draft from previous sessions on startup
  useEffect(() => {
    const draft = dbService.loadDraft();
    if (draft?.items?.some((it) => it.woodType === 'Teak Wood Batten' || it.woodType === 'Pine Plank')) {
      dbService.clearDraft();
      clearAllCalculatorSession();
    }
  }, []);

  // Automatically flush offline pending saves and listen for live CRM/cloud sheet updates
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const notifyUpdated = (sheetId?: string) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent('timberpro_cloud_sheets_updated', { detail: { sheetId } })
        );
      }, 350);
    };

    const handleOnlineFlush = () => {
      dbService.syncPendingSheets().then((count) => {
        if (count > 0) notifyUpdated();
      }).catch(() => {});
    };

    handleOnlineFlush();
    window.addEventListener('online', handleOnlineFlush);
    const unsubscribeRealtime = dbService.subscribeToCloudSheetChanges((sheetId) => {
      notifyUpdated(sheetId);
    });

    return () => {
      window.removeEventListener('online', handleOnlineFlush);
      unsubscribeRealtime();
      if (timer) clearTimeout(timer);
    };
  }, []);

  const handleOpenSheet = (sheet: MeasurementSheet, step: 6 | 8 = 6) => {
    const mode: 'invoice' | 'measurement' =
      sheet.sheetMode === 'measurement' ? 'measurement' : 'invoice';
    const resolvedStep: 6 | 8 = step === 8 && mode === 'measurement' ? 8 : 6;
    dbService.saveDraft(sheet);
    clearAllCalculatorSession();
    saveCalcSession({
      sheetId: sheet.id,
      sheetMode: mode,
      currentStep: resolvedStep,
      roundLogStage: 'entry',
      hasProceededPastStep1: true,
      isSheetPersisted: true,
      scrollY: 0
    });
    setDefaultLogType(sheet.logType || 'cut');
    setDefaultSheetMode(mode);
    setDefaultVoucherType(sheet.voucherType === 'purchase' ? 'purchase' : 'sales');
    setInitialCalcStep(resolvedStep);
    setCalcInstanceKey((k) => k + 1);
    setActiveSheet(sheet);
    setCurrentView('calculator');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleNewSheet = (
    logTypeParam: 'cut' | 'round' = 'cut',
    voucherTypeParam: 'sales' | 'purchase' = 'sales'
  ) => {
    const safeLogType: 'cut' | 'round' = logTypeParam === 'round' ? 'round' : 'cut';
    const safeVoucher: 'sales' | 'purchase' = voucherTypeParam === 'purchase' ? 'purchase' : 'sales';
    dbService.clearDraft();
    clearAllCalculatorSession();
    setDefaultLogType(safeLogType);
    setDefaultSheetMode('invoice');
    setDefaultVoucherType(safeVoucher);
    setInitialCalcStep(undefined);
    setCalcInstanceKey((k) => k + 1);
    setActiveSheet(null);
    setCurrentView('calculator');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleNewMeasurementSheet = (
    logTypeParam: 'cut' | 'round' = 'cut',
    voucherTypeParam: 'sales' | 'purchase' = 'sales'
  ) => {
    const safeLogType: 'cut' | 'round' = logTypeParam === 'round' ? 'round' : 'cut';
    const safeVoucher: 'sales' | 'purchase' = voucherTypeParam === 'purchase' ? 'purchase' : 'sales';
    dbService.clearDraft();
    clearAllCalculatorSession();
    setDefaultLogType(safeLogType);
    setDefaultSheetMode('measurement');
    setDefaultVoucherType(safeVoucher);
    setInitialCalcStep(undefined);
    setCalcInstanceKey((k) => k + 1);
    setActiveSheet(null);
    setCurrentView('calculator');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <div className="app-container">
      <Navbar
        currentView={currentView}
        onNavigate={(view) => {
          if (view === 'calculator' && currentView !== 'calculator') {
            // Keep active sheet if set
          }
          setCurrentView(view);
        }}
        activeStaffName={activeStaffName}
        onPinLogout={onPinLogout}
        activeSheetName={activeSheet?.sheetName}
        businessSettings={settings}
        showStep1VoucherToggle={currentView === 'calculator' && calcHeaderStep1.isStep1}
        step1VoucherType={calcHeaderStep1.voucherType}
        onSelectStep1Voucher={(vt) => {
          setCalcHeaderStep1((prev) => ({ ...prev, voucherType: vt }));
          window.dispatchEvent(new CustomEvent('calcy-set-voucher', { detail: vt }));
        }}
      />

      <main className="main-content">
        <Suspense fallback={<PageLoadingFallback />}>
          {currentView === 'dashboard' && (
            <DashboardPage
              onNewSheet={() => handleNewSheet('cut')}
              onNewMeasurementSheet={() => handleNewMeasurementSheet('cut')}
              onOpenSheet={handleOpenSheet}
              onViewAllSheets={() => setCurrentView('sales')}
              businessSettings={settings}
            />
          )}

          {currentView === 'calculator' && (
            <CalculatorPage
              key={calcInstanceKey}
              sheetToEdit={activeSheet}
              defaultLogType={defaultLogType}
              defaultSheetMode={defaultSheetMode}
              defaultVoucherType={defaultVoucherType}
              initialStep={initialCalcStep}
              onStep1StateChange={handleCalcStep1StateChange}
              onSaved={(savedSheet) => {
                setActiveSheet(savedSheet);
              }}
              onNewSheet={() => {
                setDefaultLogType('cut');
                setDefaultSheetMode('invoice');
                setDefaultVoucherType('sales');
                setInitialCalcStep(undefined);
                setActiveSheet(null);
              }}
              onNewMeasurementSheet={() => {
                setDefaultLogType('cut');
                setDefaultSheetMode('measurement');
                setDefaultVoucherType('sales');
                setInitialCalcStep(undefined);
                setActiveSheet(null);
              }}
              businessSettings={settings}
              activeStaffName={activeStaffName}
            />
          )}

          {(currentView === 'sales' || currentView === 'purchase') && (
            <HistoryPage
              key={currentView}
              activeVoucherView={currentView}
              onSwitchVoucherView={(vt) => setCurrentView(vt)}
              onOpenSheet={handleOpenSheet}
              onNewSheet={(logType, voucher) => handleNewSheet(logType || 'cut', voucher || currentView)}
              onNewMeasurementSheet={(logType, voucher) => handleNewMeasurementSheet(logType || 'cut', voucher || currentView)}
              onSheetUpdated={(updatedSheet) => {
                setActiveSheet((prev) => (prev?.id === updatedSheet.id ? updatedSheet : prev));
              }}
              businessSettings={settings}
              onUpdateSettings={handleUpdateSettings}
            />
          )}

          {currentView === 'customers' && (
            <CustomersPage
              businessSettings={settings}
              onOpenSheet={handleOpenSheet}
              onNewBillForCustomer={(prefill) => {
                dbService.clearDraft();
                clearAllCalculatorSession();
                dbService.saveDraft({
                  customerName: prefill.customerName,
                  customerPhone: prefill.customerPhone,
                  customerAddress: prefill.customerAddress,
                  customerGstin: prefill.customerGstin,
                  customerState: prefill.customerState,
                  customerStateCode: prefill.customerStateCode,
                  consigneeDistrict: prefill.consigneeDistrict,
                  customerType: prefill.customerType,
                  voucherType: 'sales'
                });
                setDefaultLogType('cut');
                setDefaultSheetMode('invoice');
                setDefaultVoucherType('sales');
                setInitialCalcStep(undefined);
                setCalcInstanceKey((k) => k + 1);
                setActiveSheet(null);
                setCurrentView('calculator');
                if (typeof window !== 'undefined') {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
              }}
              onSheetUpdated={(updatedSheet) => {
                setActiveSheet((prev) => (prev?.id === updatedSheet.id ? updatedSheet : prev));
              }}
            />
          )}

          {currentView === 'measurement_sheets' && (
            <MeasurementSheetsPage
              businessSettings={settings}
              onOpenSheet={handleOpenSheet}
              onNewMeasurementSheet={(logType) => handleNewMeasurementSheet(logType || 'cut')}
              onSheetUpdated={(updatedSheet) => {
                setActiveSheet((prev) => (prev?.id === updatedSheet.id ? updatedSheet : prev));
              }}
              onSheetDeleted={(deletedId) => {
                setActiveSheet((prev) => (prev?.id === deletedId ? null : prev));
                if (loadCalcSession()?.sheetId === deletedId) {
                  clearAllCalculatorSession();
                }
              }}
            />
          )}

          {currentView === 'analytics' && (
            <AnalyticsPage
              onOpenSheet={handleOpenSheet}
              onSheetUpdated={(updatedSheet) => {
                setActiveSheet((prev) => (prev?.id === updatedSheet.id ? updatedSheet : prev));
              }}
              businessSettings={settings}
            />
          )}

          {currentView === 'ai' && (
            <AiPage
              activeStaffName={activeStaffName}
              onOpenSheet={handleOpenSheet}
            />
          )}

          {currentView === 'settings' && (
            <SettingsPage
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
            />
          )}
        </Suspense>
      </main>

      {/* Footer */}
      <footer className="app-footer no-print">
        <div className="app-footer-inner">
          <div className="app-footer-brand">
            <img
              src={settings.logoDataUrl || '/logo-icon-transparent.png'}
              alt="Logo"
              className="app-footer-logo"
            />
            <span>
              {settings.companyName || DEFAULT_BUSINESS_SETTINGS.companyName}
              {settings.sinceBadge ? ` • ${settings.sinceBadge}` : ''}
            </span>
            {onNavigateToAdmin && (
              <a
                href="/admin"
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                    e.preventDefault();
                    onNavigateToAdmin();
                  }
                }}
                style={{
                  color: 'var(--text-muted)',
                  fontSize: '0.78rem',
                  textDecoration: 'underline',
                  cursor: 'pointer',
                  marginLeft: '0.5rem'
                }}
              >
                Admin
              </a>
            )}
          </div>
          <div className="app-footer-formula">
            CFT = (L &times; W &times; T &times; Pcs) / 144
          </div>
        </div>
      </footer>
    </div>
  );
};

export function App() {
  const [publicInvoiceId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('invoice');
  });

  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const path = window.location.pathname.toLowerCase();
    const hash = window.location.hash.toLowerCase();
    const search = window.location.search.toLowerCase();
    return path.startsWith('/admin') || hash.includes('admin') || search.includes('admin');
  });

  // Detect URL change
  useEffect(() => {
    const handleUrlChange = () => {
      const path = window.location.pathname.toLowerCase();
      const hash = window.location.hash.toLowerCase();
      const search = window.location.search.toLowerCase();
      setIsAdminRoute(path.startsWith('/admin') || hash.includes('admin') || search.includes('admin'));
    };

    window.addEventListener('popstate', handleUrlChange);
    window.addEventListener('hashchange', handleUrlChange);
    return () => {
      window.removeEventListener('popstate', handleUrlChange);
      window.removeEventListener('hashchange', handleUrlChange);
    };
  }, []);

  const [pinSession, setPinSession] = useState<StaffPinSession | null>(() => {
    return staffPinService.getActiveSession();
  });

  const [initialBiz] = useState<BusinessSettings>(() => loadBusinessSettings());

  useEffect(() => {
    applyDocumentBranding(initialBiz);
  }, [initialBiz]);

  // 0. Public Read-Only Shared Invoice PDF Route (from WhatsApp invoice link)
  if (publicInvoiceId) {
    return (
      <Suspense fallback={<PageLoadingFallback label="Loading..." />}>
        <PublicInvoicePage sheetId={publicInvoiceId} businessSettings={initialBiz} />
      </Suspense>
    );
  }

  const handleNavigateToAdmin = () => {
    window.history.pushState({}, '', '/admin');
    setIsAdminRoute(true);
  };

  const handleBackToApp = () => {
    window.history.pushState({}, '', '/');
    setIsAdminRoute(false);
  };

  // 1. Dedicated /admin Route (Password Protected)
  if (isAdminRoute) {
    return (
      <Suspense fallback={<PageLoadingFallback label="Loading Admin..." />}>
        <AdminDashboardPage onBackToApp={handleBackToApp} />
      </Suspense>
    );
  }

  // 2. Staff 4-Digit PIN Login Gate for Main Website
  if (!pinSession) {
    return (
      <PinLoginScreen
        businessSettings={initialBiz}
        onLoginSuccess={(entry) => {
          // Opening via PIN code always starts fresh on Step 1 with an empty sheet
          // (subsequent page refreshes without re-entering PIN preserve the user's progress).
          dbService.clearDraft();
          clearAllCalculatorSession();
          saveActiveView('calculator');
          const session = staffPinService.setActiveSession(entry);
          setPinSession(session);
        }}
        onNavigateToAdmin={handleNavigateToAdmin}
      />
    );
  }

  // 3. Authenticated via 4-Digit Staff PIN: Render full timber calculation app
  return (
    <AuthProvider>
      <MainApp
        key={pinSession.loggedInAt}
        onNavigateToAdmin={handleNavigateToAdmin}
        activeStaffName={pinSession.name}
        onPinLogout={() => {
          dbService.clearDraft();
          clearAllCalculatorSession();
          saveActiveView('calculator');
          staffPinService.clearActiveSession();
          setPinSession(null);
        }}
      />
    </AuthProvider>
  );
}

export default App;
