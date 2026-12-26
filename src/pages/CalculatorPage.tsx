import React, { useState, useEffect, useRef, useMemo, lazy, Suspense } from 'react';
import {
  Save,
  FileDown,
  Printer,
  Trash2,
  FilePlus,
  CheckCircle,
  Clock,
  Building,
  User,
  Calendar,
  Hash,
  Share2,
  FileText,
  Phone,
  MapPin,
  ArrowLeft,
  SlidersHorizontal,
  X,
  Edit3,
  Search,
  MessageCircle,
  Truck,
  ShieldCheck,
  ChevronDown,
  Eye
} from 'lucide-react';
import type {
  MeasurementItem,
  MeasurementSheet,
  MeasurementSheetAttachment,
  BusinessSettings,
  LogType,
  RoundLogOutputUnit,
  RoundLogInputUnitType,
  RoundLogItem,
  PaymentModeType,
  PaymentMethodType,
  PaymentSplitBreakdown,
  DispatchStatusType
} from '../types';
import { MeasurementTable } from '../components/MeasurementTable';
import { RoundLogTable } from '../components/RoundLogTable';
import { RoundLogGirthSorting } from '../components/RoundLogGirthSorting';
import { RoundLogSlabPricing } from '../components/RoundLogSlabPricing';
import { MeasurementSheetPreviewPanel } from '../components/MeasurementSheetPreviewPanel';
import { ConfirmModal } from '../components/ConfirmModal';
import { calculateRFT, calculateTotals, calculateSheetAmount, extractWhatsAppDigits, isCftRftOnlyWood, isTimberRftBilled, isTimberSqftBilled, resolveSheetRateUnit, resolveSheetWidth, formatValue, sortTimberEntries, getCutLogItemDescription, getCutLogItemSectionHeading, normalizeTeakGrade } from '../utils/calculator';
import {
  calculateRoundLogTotals,
  groupRoundLogsBySpeciesAndSlab
} from '../utils/roundLogCalculator';
import { formatIndianCurrency } from '../utils/indianNumberWords';
import { exportSheetToCsv } from '../utils/exportCsv';
import type { ProformaInvoiceExportData } from '../utils/exportPdf';

const ProformaInvoiceModal = lazy(() =>
  import('../components/ProformaInvoiceModal').then((m) => ({ default: m.ProformaInvoiceModal }))
);
const PrintableProformaInvoice = lazy(() =>
  import('../components/PrintableProformaInvoice').then((m) => ({ default: m.PrintableProformaInvoice }))
);
import { resolveBusinessSettings } from '../utils/businessSettings';
import { dbService, generateId, normalizeDefaultSheetName, sanitizeAndComputeSheet } from '../services/db';
import { useAuth } from '../contexts/AuthContext';
import {
  extractGstinAddress,
  extractGstinCompanyName,
  fetchGstinDetails,
  sanitizeGstinInput
} from '../services/gstinService';
import {
  attachPageHideFlush,
  clearAllCalculatorSession,
  loadCalcSession,
  saveCalcSession,
  type CalculatorSessionState
} from '../utils/sessionDraft';

interface CalculatorPageProps {
  sheetToEdit?: MeasurementSheet | null;
  defaultLogType?: 'cut' | 'round';
  defaultSheetMode?: 'invoice' | 'measurement';
  defaultVoucherType?: 'sales' | 'purchase';
  initialStep?: CalcWorkflowStep;
  onStep1StateChange?: (isStep1: boolean, voucherType: 'sales' | 'purchase') => void;
  onSaved?: (sheet: MeasurementSheet) => void;
  onNewSheet?: () => void;
  onNewMeasurementSheet?: () => void;
  businessSettings?: BusinessSettings;
  activeStaffName?: string;
}

export interface SavedCustomer {
  name: string;
  phone?: string;
  address?: string;
  gstin?: string;
  state?: string;
  stateCode?: string;
  projectName?: string;
}

const CUSTOMERS_STORAGE_KEY = 'timberpro_saved_customers';

const INDIAN_GST_STATES: Record<string, string> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh'
};

function getStoredCustomers(): SavedCustomer[] {
  try {
    const raw = localStorage.getItem(CUSTOMERS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveCustomerToDirectory(cust: SavedCustomer): void {
  if (!cust.name || cust.name.trim().length < 1) return;
  try {
    const list = getStoredCustomers();
    const cleanName = cust.name.trim();
    const existingIndex = list.findIndex(c => c.name.toLowerCase() === cleanName.toLowerCase());
    const newEntry: SavedCustomer = {
      name: cleanName,
      phone: cust.phone?.trim() || '',
      address: cust.address?.trim() || '',
      gstin: cust.gstin?.trim() || '',
      state: cust.state?.trim() || 'Karnataka',
      stateCode: cust.stateCode?.trim() || '29',
      projectName: cust.projectName?.trim() || ''
    };
    if (existingIndex >= 0) {
      list[existingIndex] = { ...list[existingIndex], ...newEntry };
    } else {
      list.unshift(newEntry);
    }
    localStorage.setItem(CUSTOMERS_STORAGE_KEY, JSON.stringify(list));
  } catch (e) {
    console.error('Failed to save customer to directory', e);
  }
}

function formatToInvoiceDate(dateStr?: string): string {
  try {
    const d = dateStr ? new Date(dateStr) : new Date();
    if (isNaN(d.getTime())) return '';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const day = String(d.getDate()).padStart(2, '0');
    const month = months[d.getMonth()];
    const year = String(d.getFullYear()).slice(-2);
    return `${day}-${month}-${year}`;
  } catch {
    return '';
  }
}

const EMPTY_PAYMENT_SPLIT: PaymentSplitBreakdown = { cash: 0, upi: 0, bank: 0 };

function resolveInitialPaymentMode(sheet?: Partial<MeasurementSheet> | null): PaymentModeType | undefined {
  if (sheet?.paymentMode === 'full' || sheet?.paymentMode === 'advance' || sheet?.paymentMode === 'credit') {
    return sheet.paymentMode;
  }
  const total = sheet?.finalGrandTotal || 0;
  const paid = typeof sheet?.paidAmount === 'number' ? sheet.paidAmount : (sheet?.advanceAmount || 0);
  if (paid > 0 && total > 0 && paid >= total - 0.01) return 'full';
  if ((sheet?.advanceAmount || 0) > 0 || paid > 0) return 'advance';
  return undefined;
}

function resolveInitialDispatchStatus(sheet?: Partial<MeasurementSheet> | null): DispatchStatusType | undefined {
  if (sheet?.dispatchStatus === 'pending' || sheet?.dispatchStatus === 'dispatched') {
    return sheet.dispatchStatus;
  }
  if (sheet?.isConfirmed && sheet?.sheetMode !== 'measurement') {
    return 'dispatched';
  }
  return undefined;
}

function getTomorrowIsoDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function resolveInitialPaymentMethod(sheet?: Partial<MeasurementSheet> | null): PaymentMethodType {
  if (
    sheet?.paymentMethod === 'cash' ||
    sheet?.paymentMethod === 'upi' ||
    sheet?.paymentMethod === 'bank' ||
    sheet?.paymentMethod === 'split'
  ) {
    return sheet.paymentMethod;
  }
  const split = sheet?.paymentSplit;
  if (split && ((split.cash || 0) > 0 || (split.upi || 0) > 0 || (split.bank || 0) > 0)) {
    return 'split';
  }
  return 'cash';
}

function resolveInitialPaymentSplit(sheet?: Partial<MeasurementSheet> | null): PaymentSplitBreakdown {
  const split = sheet?.paymentSplit;
  if (!split) return { ...EMPTY_PAYMENT_SPLIT };
  return {
    cash: Math.max(0, Number(split.cash) || 0),
    upi: Math.max(0, Number(split.upi) || 0),
    bank: Math.max(0, Number(split.bank) || 0)
  };
}

function buildAutoPaymentNote(
  mode: PaymentModeType | undefined,
  method: PaymentMethodType,
  split: PaymentSplitBreakdown,
  existingNote?: string
): string | undefined {
  const trimmed = existingNote?.trim();
  if (trimmed && !trimmed.startsWith('Paid by ') && !trimmed.startsWith('Split:')) {
    return trimmed;
  }
  if (!mode || mode === 'credit') return undefined;
  if (method === 'split') {
    const parts: string[] = [];
    if (split.cash > 0) parts.push(`Cash ₹${formatIndianCurrency(split.cash)}`);
    if (split.upi > 0) parts.push(`UPI ₹${formatIndianCurrency(split.upi)}`);
    if (split.bank > 0) parts.push(`Bank ₹${formatIndianCurrency(split.bank)}`);
    return parts.length > 0 ? `Split: ${parts.join(', ')}` : 'Paid by Split';
  }
  const label = method === 'upi' ? 'UPI' : method === 'bank' ? 'Bank' : 'Cash';
  return `Paid by ${label}`;
}

const WhatsAppLogo: React.FC<{ size?: number }> = ({ size = 24 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    style={{ flexShrink: 0 }}
  >
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M16 3C8.82 3 3 8.82 3 16C3 18.42 3.66 20.69 4.81 22.64L3.08 28.92L9.52 27.23C11.41 28.26 13.63 28.86 16 28.86C23.18 28.86 29 23.04 29 15.86C29 8.68 23.18 3 16 3ZM23.38 20.77C23.07 21.64 21.58 22.43 20.88 22.54C20.24 22.64 19.43 22.68 18.54 22.4C17.99 22.22 17.28 21.98 16.38 21.59C12.57 19.95 10.08 16.12 9.89 15.86C9.7 15.61 8.33 13.79 8.33 11.91C8.33 10.03 9.31 9.11 9.67 8.72C10.02 8.33 10.44 8.23 10.7 8.23C10.96 8.23 11.21 8.23 11.44 8.24C11.68 8.25 12 8.15 12.31 8.9C12.63 9.67 13.41 11.55 13.5 11.74C13.6 11.93 13.66 12.16 13.53 12.41C13.4 12.67 13.34 12.83 13.15 13.05C12.95 13.28 12.74 13.56 12.57 13.73C12.38 13.92 12.18 14.13 12.4 14.52C12.63 14.9 13.41 16.18 14.57 17.21C16.06 18.54 17.32 18.95 17.71 19.14C18.09 19.33 18.32 19.3 18.54 19.04C18.77 18.79 19.51 17.91 19.77 17.52C20.02 17.14 20.28 17.2 20.63 17.33C20.99 17.46 22.9 18.4 23.29 18.59C23.68 18.79 23.94 18.88 24.03 19.04C24.13 19.2 24.13 19.91 23.38 20.77Z"
      fill="currentColor"
    />
  </svg>
);

type CalcWorkflowStep = 1 | 3 | 4 | 5 | 6 | 7 | 8 | 12;
const CALC_STEP_ORDER: CalcWorkflowStep[] = [1, 4, 6, 7];

const normalizeWorkflowStep = (step: unknown): CalcWorkflowStep => {
  if (step === 12 || step === 15) return 7;
  if (step === 3 || step === 5) return 1;
  if (step === 1 || step === 4 || step === 6 || step === 7 || step === 8) {
    return step;
  }
  return 1;
};

export const CalculatorPage: React.FC<CalculatorPageProps> = ({
  sheetToEdit,
  defaultLogType = 'cut',
  defaultSheetMode = 'invoice',
  defaultVoucherType = 'sales',
  initialStep,
  onStep1StateChange,
  onSaved,
  onNewSheet,
  onNewMeasurementSheet,
  businessSettings,
  activeStaffName
}) => {
  const { user } = useAuth();

  // Resolve initial sheet + UI step/session once so accidental page refreshes restore exact progress
  const [initialSeed] = useState<{
    sheet: Partial<MeasurementSheet> | null;
    session: CalculatorSessionState | null;
    isRestoredFromDraft: boolean;
  }>(() => {
    const savedSession = loadCalcSession();
    if (sheetToEdit) {
      const matchedSession = savedSession && savedSession.sheetId === sheetToEdit.id ? savedSession : null;
      return {
        sheet: sheetToEdit,
        session: matchedSession,
        isRestoredFromDraft: false
      };
    }
    const draft = dbService.loadDraft();
    const hasLegacyDemo = draft?.items?.some(
      (it) => it.woodType === 'Teak Wood Batten' || it.woodType === 'Pine Plank'
    );
    const validDraft = draft && !hasLegacyDemo ? draft : null;
    const matchedSession = validDraft && savedSession && savedSession.sheetId === validDraft.id ? savedSession : null;
    return {
      sheet: validDraft,
      session: matchedSession,
      isRestoredFromDraft: Boolean(validDraft)
    };
  });
  const seedSheet = initialSeed.sheet;
  const seedSession = initialSeed.session;

  const [sheetMode, setSheetMode] = useState<'invoice' | 'measurement'>(() => {
    if (sheetToEdit) return 'invoice';
    if (seedSheet?.sheetMode === 'measurement') return 'measurement';
    if (seedSession?.sheetMode === 'measurement') return 'measurement';
    if (!seedSheet && defaultSheetMode === 'measurement') return 'measurement';
    return 'invoice';
  });
  const isMeasurementMode = sheetMode === 'measurement';

  // Linear Workflow State (opening an existing saved sheet lands in Step 7 if confirmed, else Step 6)
  const [currentStep, setCurrentStep] = useState<CalcWorkflowStep>(() => {
    if (sheetToEdit) return sheetToEdit.isConfirmed ? 7 : 6;
    if (initialStep && defaultSheetMode === 'measurement') {
      return normalizeWorkflowStep(initialStep);
    }
    if (seedSession?.currentStep) return normalizeWorkflowStep(seedSession.currentStep);
    return 1;
  });

  // Sheet Metadata State
  const [sheetId, setSheetId] = useState<string>(seedSheet?.id || seedSession?.sheetId || generateId());
  const [sheetName, setSheetName] = useState<string>(
    normalizeDefaultSheetName(seedSheet?.sheetName) || 'K Timber Tally Sheet'
  );
  const isConfirmedRef = useRef<boolean>(Boolean(seedSheet?.isConfirmed));

  // Step 1: Order / Voucher Type (Sales vs Purchase)
  const [voucherType, setVoucherType] = useState<'sales' | 'purchase'>(seedSheet?.voucherType || defaultVoucherType);

  // Step 2: Customer Type & Creator Tracking (internal office tracking, excluded from invoice)
  const [customerType, setCustomerType] = useState<'b2b' | 'b2c'>(
    seedSheet?.customerGstin?.trim() ? 'b2b' : (seedSheet?.customerType || 'b2c')
  );
  const [createdByName, setCreatedByName] = useState<string>(seedSheet?.createdByName || activeStaffName || '');
  const [invoiceStartedAt, setInvoiceStartedAt] = useState<string>(
    () => seedSheet?.invoiceStartedAt || seedSheet?.createdAt || new Date().toISOString()
  );
  const [customerName, setCustomerName] = useState<string>(seedSheet?.customerName || '');
  const [customerPhone, setCustomerPhone] = useState<string>(seedSheet?.customerPhone || '');
  const [billToPhoneError, setBillToPhoneError] = useState<string | null>(null);
  const billToPhoneInputRef = useRef<HTMLInputElement | null>(null);
  const [customerAddress, setCustomerAddress] = useState<string>(seedSheet?.customerAddress || '');
  const [customerGstin, setCustomerGstin] = useState<string>(seedSheet?.customerGstin || '');
  const [customerState, setCustomerState] = useState<string>(seedSheet?.customerState || '');
  const [customerStateCode, setCustomerStateCode] = useState<string>(seedSheet?.customerStateCode || '');
  const [billToDistrict, setBillToDistrict] = useState<string>(() => {
    const d = seedSheet?.consigneeDistrict || seedSheet?.destination || '';
    return d && !/^karnataka$/i.test(d.trim()) ? d : '';
  });
  const [projectName, setProjectName] = useState<string>(seedSheet?.projectName || '');
  const [referenceNumber, setReferenceNumber] = useState<string>(
    seedSheet?.referenceNumber || `REF-${Math.floor(100000 + Math.random() * 900000)}`
  );
  const [measurementDate, setMeasurementDate] = useState<string>(
    seedSheet?.measurementDate || new Date().toISOString().split('T')[0]
  );
  const [notes, setNotes] = useState<string>(seedSheet?.notes || '');
  const [isGstSearching, setIsGstSearching] = useState(false);
  const [gstSearchNotice, setGstSearchNotice] = useState<string | null>(null);
  const [isExtraBillToOpen, setIsExtraBillToOpen] = useState(false);

  // Step 4: Consignee (Ship to) Details
  const [consigneeName, setConsigneeName] = useState<string>(seedSheet?.consigneeName || '');
  const [consigneePhone, setConsigneePhone] = useState<string>(seedSheet?.consigneePhone || '');
  const [consigneeAddress, setConsigneeAddress] = useState<string>(seedSheet?.consigneeAddress || '');
  const [consigneeGstin, setConsigneeGstin] = useState<string>(seedSheet?.consigneeGstin || '');
  const [consigneeDistrict, setConsigneeDistrict] = useState<string>(seedSheet?.consigneeDistrict || '');
  const [consigneeStateCode, setConsigneeStateCode] = useState<string>(seedSheet?.consigneeStateCode || '');
  const [consigneeState, setConsigneeState] = useState<string>(seedSheet?.consigneeState || '');
  const [isShipToTouched, setIsShipToTouched] = useState<boolean>(Boolean(seedSheet?.consigneeName));

  const syncShipToFromBillTo = () => {
    setConsigneeName(customerName);
    setConsigneePhone(customerPhone);
    setConsigneeAddress(customerAddress);
    setConsigneeGstin(customerGstin);
    if (billToDistrict.trim()) {
      setConsigneeDistrict(billToDistrict.trim());
    }
    setConsigneeStateCode(customerStateCode || '29');
    setConsigneeState(customerState || destination || 'Karnataka');
  };

  const validateBillToPhone = (): boolean => {
    if (!customerPhone.trim()) {
      setBillToPhoneError('Phone number is required.');
      billToPhoneInputRef.current?.focus();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return false;
    }
    setBillToPhoneError(null);
    return true;
  };
  const [isShipToGstSearching, setIsShipToGstSearching] = useState<boolean>(false);
  const [shipToGstNotice, setShipToGstNotice] = useState<string | null>(null);
  const [shipToCopyNotice, setShipToCopyNotice] = useState<string | null>(null);

  // Step 2: Timber Items & Rate
  const [items, setItems] = useState<MeasurementItem[]>(
    seedSheet?.items && seedSheet.items.length > 0 ? sortTimberEntries(seedSheet.items) : []
  );
  const [ratePerCft] = useState<number>(businessSettings?.ratePerCft || 1200);

  // Round Log Flow State
  const [logType, setLogType] = useState<LogType>(() =>
    seedSheet?.logType === 'round' || defaultLogType === 'round' ? 'round' : 'cut'
  );
  const [roundLogOutputUnit, setRoundLogOutputUnit] = useState<RoundLogOutputUnit>(seedSheet?.roundLogOutputUnit || 'CFT');
  const [roundLogInputUnit, setRoundLogInputUnit] = useState<RoundLogInputUnitType>(seedSheet?.roundLogInputUnit || 'girth_in_length_ft');
  const [roundLogItems, setRoundLogItems] = useState<RoundLogItem[]>(seedSheet?.roundLogItems || []);
  const [roundLogStage, setRoundLogStage] = useState<'entry' | 'sorting' | 'pricing'>(seedSession?.roundLogStage || 'entry');
  const [roundLogSlabRates, setRoundLogSlabRates] = useState<Record<string, number>>(seedSheet?.roundLogSlabRates || {});

  // Step 3: Additional Charges State
  const [carpentryCharges, setCarpentryCharges] = useState<number>(
    (seedSheet?.additionalCharges?.carpentry || 0) + (seedSheet?.additionalCharges?.sawing || 0)
  );
  const [transportationCharges, setTransportationCharges] = useState<number>(seedSheet?.additionalCharges?.transportation || 0);
  const [planingCharges, setPlaningCharges] = useState<number>(seedSheet?.additionalCharges?.planing || 0);
  const [planingRatePerCft, setPlaningRatePerCft] = useState<number>(seedSheet?.additionalCharges?.planingRatePerCft || 0);
  const [planingInputMode, setPlaningInputMode] = useState<'rate' | 'total'>('rate');
  const [sawingCharges, setSawingCharges] = useState<number>(0);
  const [otherCharges, setOtherCharges] = useState<number>(seedSheet?.additionalCharges?.other || 0);
  const [otherChargesLabel, setOtherChargesLabel] = useState<string>(seedSheet?.additionalCharges?.otherLabel || 'Other Charges');
  const [isConfirmSectionOpen, setIsConfirmSectionOpen] = useState<boolean>(
    () => seedSession?.currentStep === 12 || Boolean(seedSheet?.isConfirmed)
  );
  const confirmSectionRef = useRef<HTMLDivElement | null>(null);

  // Step 4: Discount & GST State (with Custom Taxable Base & Custom GST Rate)
  const [discountType, setDiscountType] = useState<'rupees' | 'percentage'>(seedSheet?.discount?.type || 'rupees');
  const [discountValue, setDiscountValue] = useState<number>(seedSheet?.discount?.value || 0);
  const [discountMode, setDiscountMode] = useState<'target_payable' | 'rupees' | 'percentage'>(() => {
    if (seedSession?.discountMode) return seedSession.discountMode;
    if (seedSheet?.discount?.type === 'percentage') return 'percentage';
    return 'target_payable';
  });
  const [targetPayableAmount, setTargetPayableAmount] = useState<string>(() => {
    if (seedSession?.targetPayableAmount !== undefined) return seedSession.targetPayableAmount;
    if (seedSheet?.discount?.type !== 'percentage' && seedSheet?.discount?.amount && seedSheet.discount.amount > 0 && seedSheet.finalGrandTotal) {
      return String(seedSheet.finalGrandTotal);
    }
    return '';
  });

  const [customGstTaxableAmount, setCustomGstTaxableAmount] = useState<number>(
    seedSheet?.customGstTaxableAmount || 0
  );

  const [gstPercent, setGstPercent] = useState<number>(
    seedSheet?.gstPercent && seedSheet.gstPercent > 0 ? seedSheet.gstPercent : 18
  );
  const [gstAmountDraft, setGstAmountDraft] = useState<string | null>(null);
  const [advanceAmount, setAdvanceAmount] = useState<number>(seedSheet?.advanceAmount || 0);
  const [paymentMode, setPaymentMode] = useState<PaymentModeType | undefined>(() => resolveInitialPaymentMode(seedSheet));
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>(() => resolveInitialPaymentMethod(seedSheet));
  const [paymentSplit, setPaymentSplit] = useState<PaymentSplitBreakdown>(() => resolveInitialPaymentSplit(seedSheet));
  const [splitValidationError, setSplitValidationError] = useState<string | null>(null);
  const [dispatchStatus, setDispatchStatus] = useState<DispatchStatusType | undefined>(() =>
    resolveInitialDispatchStatus(seedSheet)
  );
  const [expectedDispatchDate, setExpectedDispatchDate] = useState<string>(
    seedSheet?.expectedDispatchDate || ''
  );
  const [dispatchedAt, setDispatchedAt] = useState<string | undefined>(seedSheet?.dispatchedAt);
  const [dispatchValidationError, setDispatchValidationError] = useState<string | null>(null);

  // Invoice & Dispatch editable fields for Final Invoice
  const [invoiceNo, setInvoiceNo] = useState<string>(
    seedSession?.invoiceNo ||
    seedSheet?.proformaExportData?.invoiceNo ||
    (seedSheet?.referenceNumber ? seedSheet.referenceNumber.replace('REF-', '') : `${Math.floor(100000 + Math.random() * 900000)}`)
  );
  const [eWayBillNo, setEWayBillNo] = useState<string>(
    seedSession?.eWayBillNo || seedSheet?.proformaExportData?.eWayBillNo || ''
  );
  const [invoiceDate, setInvoiceDate] = useState<string>(
    seedSession?.invoiceDate ||
    seedSheet?.proformaExportData?.invoiceDate ||
    formatToInvoiceDate(seedSheet?.measurementDate || new Date().toISOString().split('T')[0])
  );
  const [paymentTerms, setPaymentTerms] = useState<string>(
    seedSheet?.paymentTerms || seedSheet?.proformaExportData?.paymentTerms || 'IMMEDIATE PAYMENT'
  );
  const [buyerOrderNo, setBuyerOrderNo] = useState<string>(
    seedSheet?.buyerOrderNo || seedSheet?.proformaExportData?.buyerOrderNo || ''
  );
  const [buyerOrderDate, setBuyerOrderDate] = useState<string>(
    seedSheet?.buyerOrderDate || seedSheet?.proformaExportData?.buyerOrderDate || ''
  );
  const [destination, setDestination] = useState<string>(
    seedSheet?.destination || 'Karnataka'
  );
  const [motorVehicleNo, setMotorVehicleNo] = useState<string>(
    seedSheet?.motorVehicleNo || seedSheet?.proformaExportData?.motorVehicleNo || ''
  );
  const [gstNumber, setGstNumber] = useState<string>(
    seedSheet?.gstNumber || seedSheet?.proformaExportData?.gstNumber || ''
  );
  const [billOfEntryNo, setBillOfEntryNo] = useState<string>(
    seedSheet?.billOfEntryNo || seedSheet?.proformaExportData?.billOfEntryNo || ''
  );
  const [boeDate, setBoeDate] = useState<string>(
    seedSheet?.boeDate || seedSheet?.proformaExportData?.boeDate || ''
  );
  const [containerNo, setContainerNo] = useState<string>(
    seedSheet?.containerNo || seedSheet?.proformaExportData?.containerNo || ''
  );
  const [isImportedSheet, setIsImportedSheet] = useState<boolean>(
    Boolean(seedSheet?.isImported)
  );
  const [attachedFiles, setAttachedFiles] = useState<MeasurementSheetAttachment[] | undefined>(
    seedSheet?.attachedFiles
  );
  const [pageOrder, setPageOrder] = useState<string[] | undefined>(
    seedSheet?.pageOrder
  );
  const [termsOfDelivery, setTermsOfDelivery] = useState<string>(
    seedSheet?.termsOfDelivery || seedSheet?.proformaExportData?.termsOfDelivery || 'TRANSPORTATION EXTRA\nAPPLICABLE GST EXTRA'
  );

  // Customer Autocomplete Suggestions State
  const [customerSuggestions, setCustomerSuggestions] = useState<SavedCustomer[]>([]);
  const [showCustomerSuggestions, setShowCustomerSuggestions] = useState<boolean>(false);
  const [phoneSuggestions, setPhoneSuggestions] = useState<SavedCustomer[]>([]);
  const [showPhoneSuggestions, setShowPhoneSuggestions] = useState<boolean>(false);

  // Status & Feedback State
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved' | 'error'>('saved');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isClearModalOpen, setIsClearModalOpen] = useState(false);
  const [isProformaModalOpen, setIsProformaModalOpen] = useState(false);
  const [isActionsModalOpen, setIsActionsModalOpen] = useState(false);
  const [editModalTarget, setEditModalTarget] = useState<'bill_to' | 'ship_to' | null>(null);
  const [isWhatsAppModalOpen, setIsWhatsAppModalOpen] = useState(false);
  const [whatsAppPhoneInput, setWhatsAppPhoneInput] = useState('');
  const [isSendingWhatsApp, setIsSendingWhatsApp] = useState(false);
  const [isSharingPdf, setIsSharingPdf] = useState(false);
  const [isBillSavedFeedback, setIsBillSavedFeedback] = useState(false);
  const [whatsAppRedirectInfo, setWhatsAppRedirectInfo] = useState<{ url: string; phone: string; filename: string } | null>(null);

  // Global listener so the top header Actions button on mobile can trigger sheet actions
  useEffect(() => {
    const handleOpenActions = () => setIsActionsModalOpen(true);
    window.addEventListener('open-sheet-actions', handleOpenActions);
    return () => window.removeEventListener('open-sheet-actions', handleOpenActions);
  }, []);

  // Keep Navbar header Sales/Purchase toggle synchronized on Step 1
  useEffect(() => {
    onStep1StateChange?.(currentStep === 1, voucherType);
  }, [currentStep, voucherType, onStep1StateChange]);

  useEffect(() => {
    const handleHeaderVoucherSelect = (e: Event) => {
      const vt = (e as CustomEvent<'sales' | 'purchase'>).detail;
      if (vt !== 'sales' && vt !== 'purchase') return;
      if (!sheetToEdit && !isSheetPersistedRef.current && !hasProceededPastStep1Ref.current) {
        setInvoiceStartedAt(new Date().toISOString());
      }
      setVoucherType(vt);
    };
    window.addEventListener('calcy-set-voucher', handleHeaderVoucherSelect);
    return () => window.removeEventListener('calcy-set-voucher', handleHeaderVoucherSelect);
  }, [sheetToEdit]);

  const isInitialMount = useRef(true);
  // Track the ID of the sheet currently loaded in state so auto-save/onSaved never overwrites active user selections
  const loadedSheetIdRef = useRef<string | null>(sheetId);
  const activeSheetIdRef = useRef<string>(sheetId);
  const sheetMetaRef = useRef<Partial<MeasurementSheet> | null>(seedSheet || null);
  useEffect(() => {
    activeSheetIdRef.current = sheetId;
  }, [sheetId]);
  const pendingDraftFlushRef = useRef<(() => void) | null>(null);
  const pendingSavePayloadRef = useRef<{ build: () => Partial<MeasurementSheet>; userId: string } | null>(null);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    if (sheetToEdit && sheetToEdit.id === sheetId) {
      sheetMetaRef.current = {
        ...sheetMetaRef.current,
        ...sheetToEdit
      };
      if (sheetToEdit.isConfirmed !== undefined) {
        isConfirmedRef.current = Boolean(sheetToEdit.isConfirmed);
      }
    }
  }, [sheetToEdit, sheetId]);

  useEffect(() => {
    return () => {
      const flushDraft = pendingDraftFlushRef.current;
      if (flushDraft) {
        pendingDraftFlushRef.current = null;
        try {
          flushDraft();
        } catch {
          // Ignore draft storage errors on unmount
        }
      }
      const pending = pendingSavePayloadRef.current;
      if (!pending) return;
      pendingSavePayloadRef.current = null;
      try {
        const sanitized = sanitizeAndComputeSheet(pending.build(), pending.userId);
        void dbService.saveSheet(sanitized, pending.userId);
        onSavedRef.current?.(sanitized);
      } catch (err) {
        console.warn('Unmount flush save notice:', err);
      }
    };
  }, []);

  // Persistence gating:
  // Existing sheets being edited or restored past Step 1 are persisted.
  // Brand new sheets are ONLY saved into permanent saved_sheets once the user proceeds past Step 1 or adds items or clicks manual save.
  const isSheetPersistedRef = useRef<boolean>(
    Boolean(
      sheetToEdit ||
      seedSession?.isSheetPersisted ||
      (seedSheet?.items && seedSheet.items.length > 0) ||
      (seedSheet?.roundLogItems && seedSheet.roundLogItems.length > 0)
    )
  );
  const hasProceededPastStep1Ref = useRef<boolean>(
    Boolean(
      sheetToEdit ||
      seedSession?.hasProceededPastStep1 ||
      (seedSession?.currentStep && ![1, 3, 5].includes(seedSession.currentStep))
    )
  );

  // Restore exact vertical scroll offset when reloading a restored Calculator session
  useEffect(() => {
    if (!initialSeed.isRestoredFromDraft || !seedSession?.scrollY || seedSession.scrollY <= 0) return;
    if (typeof window === 'undefined') return;
    const targetY = seedSession.scrollY;
    const rafId = window.requestAnimationFrame(() => {
      window.scrollTo({ top: targetY, behavior: 'auto' });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [initialSeed, seedSession]);

  // Sync state ONLY when a DIFFERENT sheet is passed to edit (e.g. from Dashboard or History)
  useEffect(() => {
    if (sheetToEdit && sheetToEdit.id !== loadedSheetIdRef.current) {
      loadedSheetIdRef.current = sheetToEdit.id;
      activeSheetIdRef.current = sheetToEdit.id;
      sheetMetaRef.current = sheetToEdit;
      isSheetPersistedRef.current = true;
      hasProceededPastStep1Ref.current = true;
      setSheetId(sheetToEdit.id);
      setSheetName(normalizeDefaultSheetName(sheetToEdit.sheetName) || 'K Timber Tally Sheet');
      // Open any existing sheet (including measurement-only sheets) as a normal sheet
      // so the pricing, charges, GST & payment sections are available.
      const nextMode: 'invoice' | 'measurement' = 'invoice';
      setSheetMode(nextMode);
      isConfirmedRef.current = Boolean(sheetToEdit.isConfirmed);
      setVoucherType(sheetToEdit.voucherType || 'sales');
      setCustomerType(sheetToEdit.customerGstin?.trim() ? 'b2b' : (sheetToEdit.customerType || 'b2c'));
      setCreatedByName(sheetToEdit.createdByName || activeStaffName || '');
      setInvoiceStartedAt(sheetToEdit.invoiceStartedAt || sheetToEdit.createdAt || new Date().toISOString());
      setCustomerName(sheetToEdit.customerName || '');
      setCustomerPhone(sheetToEdit.customerPhone || '');
      setCustomerAddress(sheetToEdit.customerAddress || '');
      setCustomerGstin(sheetToEdit.customerGstin || '');
      setCustomerState(sheetToEdit.customerState || '');
      setCustomerStateCode(sheetToEdit.customerStateCode || '');
      setProjectName(sheetToEdit.projectName || '');
      setReferenceNumber(sheetToEdit.referenceNumber || `REF-${Math.floor(100000 + Math.random() * 900000)}`);
      setMeasurementDate(sheetToEdit.measurementDate || new Date().toISOString().split('T')[0]);
      setNotes(sheetToEdit.notes || '');
      setItems(sortTimberEntries(sheetToEdit.items || []));
      setCarpentryCharges((sheetToEdit.additionalCharges?.carpentry || 0) + (sheetToEdit.additionalCharges?.sawing || 0));
      setTransportationCharges(sheetToEdit.additionalCharges?.transportation || 0);
      setPlaningCharges(sheetToEdit.additionalCharges?.planing || 0);
      setPlaningRatePerCft(sheetToEdit.additionalCharges?.planingRatePerCft || 0);
      setSawingCharges(0);
      setOtherCharges(sheetToEdit.additionalCharges?.other || 0);
      setOtherChargesLabel(sheetToEdit.additionalCharges?.otherLabel || 'Other Charges');
      if (sheetToEdit.discount?.type === 'percentage') {
        setDiscountType('percentage');
        setDiscountMode('percentage');
        setDiscountValue(sheetToEdit.discount?.value || 0);
        setTargetPayableAmount('');
      } else if (sheetToEdit.discount?.amount && sheetToEdit.discount.amount > 0) {
        setDiscountType('rupees');
        setDiscountMode('target_payable');
        setDiscountValue(sheetToEdit.discount.amount);
        setTargetPayableAmount(sheetToEdit.finalGrandTotal ? String(sheetToEdit.finalGrandTotal) : '');
      } else {
        setDiscountType('rupees');
        setDiscountMode('target_payable');
        setDiscountValue(0);
        const rawItemSum =
          sheetToEdit.logType === 'round'
            ? (sheetToEdit.roundLogItems || []).reduce((acc, it) => acc + (Number(it.amount) || 0), 0)
            : (sheetToEdit.items || []).reduce((acc, it) => acc + (Number(it.amount) || 0), 0);
        const rawCharges =
          (sheetToEdit.additionalCharges?.carpentry || 0) +
          (sheetToEdit.additionalCharges?.transportation || 0) +
          (sheetToEdit.additionalCharges?.planing || 0) +
          (sheetToEdit.additionalCharges?.sawing || 0) +
          (sheetToEdit.additionalCharges?.other || 0);
        const rawGst =
          sheetToEdit.customGstTaxableAmount && sheetToEdit.customGstTaxableAmount > 0 && sheetToEdit.gstPercent
            ? Math.round(((sheetToEdit.customGstTaxableAmount * sheetToEdit.gstPercent) / 100) * 100) / 100
            : 0;
        const rawTotal = Math.round((rawItemSum + rawCharges + rawGst) * 100) / 100;
        if (
          sheetToEdit.finalGrandTotal &&
          sheetToEdit.finalGrandTotal > 0 &&
          Math.abs(sheetToEdit.finalGrandTotal - rawTotal) > 0.01
        ) {
          setTargetPayableAmount(String(sheetToEdit.finalGrandTotal));
        } else {
          setTargetPayableAmount('');
        }
      }
      setCustomGstTaxableAmount(sheetToEdit.customGstTaxableAmount || 0);
      setGstPercent(sheetToEdit.gstPercent && sheetToEdit.gstPercent > 0 ? sheetToEdit.gstPercent : 18);
      setGstAmountDraft(null);
      setAdvanceAmount(sheetToEdit.advanceAmount || 0);
      setPaymentMode(resolveInitialPaymentMode(sheetToEdit));
      setPaymentMethod(resolveInitialPaymentMethod(sheetToEdit));
      setPaymentSplit(resolveInitialPaymentSplit(sheetToEdit));
      setSplitValidationError(null);
      setDispatchStatus(resolveInitialDispatchStatus(sheetToEdit));
      setExpectedDispatchDate(sheetToEdit.expectedDispatchDate || '');
      setDispatchedAt(sheetToEdit.dispatchedAt);
      setDispatchValidationError(null);
      setInvoiceNo(
        sheetToEdit.proformaExportData?.invoiceNo ||
        (sheetToEdit.referenceNumber ? sheetToEdit.referenceNumber.replace('REF-', '') : '8')
      );
      setEWayBillNo(sheetToEdit.proformaExportData?.eWayBillNo || '');
      setInvoiceDate(sheetToEdit.proformaExportData?.invoiceDate || formatToInvoiceDate(sheetToEdit.measurementDate));
      setPaymentTerms(sheetToEdit.paymentTerms || sheetToEdit.proformaExportData?.paymentTerms || 'IMMEDIATE PAYMENT');
      setBuyerOrderNo(sheetToEdit.buyerOrderNo || sheetToEdit.proformaExportData?.buyerOrderNo || '');
      setBuyerOrderDate(sheetToEdit.buyerOrderDate || sheetToEdit.proformaExportData?.buyerOrderDate || '');
      setMotorVehicleNo(sheetToEdit.motorVehicleNo || sheetToEdit.proformaExportData?.motorVehicleNo || '');
      setGstNumber(sheetToEdit.gstNumber || sheetToEdit.proformaExportData?.gstNumber || '');
      setBillOfEntryNo(sheetToEdit.billOfEntryNo || sheetToEdit.proformaExportData?.billOfEntryNo || '');
      setBoeDate(sheetToEdit.boeDate || sheetToEdit.proformaExportData?.boeDate || '');
      setContainerNo(sheetToEdit.containerNo || sheetToEdit.proformaExportData?.containerNo || '');
      setIsImportedSheet(Boolean(sheetToEdit.isImported));
      setAttachedFiles(sheetToEdit.attachedFiles);
      setPageOrder(sheetToEdit.pageOrder);
      setTermsOfDelivery(
        sheetToEdit.termsOfDelivery ||
        sheetToEdit.proformaExportData?.termsOfDelivery ||
        'TRANSPORTATION EXTRA\nAPPLICABLE GST EXTRA'
      );
      setDestination(sheetToEdit.destination || 'Karnataka');
      const incomingDistrict =
        sheetToEdit.consigneeDistrict ||
        (sheetToEdit.destination && !/^karnataka$/i.test(sheetToEdit.destination.trim())
          ? sheetToEdit.destination
          : '');
      setBillToDistrict(incomingDistrict || '');
      setConsigneeName(sheetToEdit.consigneeName || '');
      setConsigneePhone(sheetToEdit.consigneePhone || '');
      setConsigneeAddress(sheetToEdit.consigneeAddress || '');
      setConsigneeGstin(sheetToEdit.consigneeGstin || '');
      setConsigneeDistrict(sheetToEdit.consigneeDistrict || '');
      setConsigneeStateCode(sheetToEdit.consigneeStateCode || '');
      setConsigneeState(sheetToEdit.consigneeState || '');
      setIsShipToTouched(Boolean(sheetToEdit.consigneeName));
      setLogType(sheetToEdit.logType || 'cut');
      setRoundLogOutputUnit(sheetToEdit.roundLogOutputUnit || 'CFT');
      setRoundLogInputUnit(sheetToEdit.roundLogInputUnit || 'girth_in_length_ft');
      setRoundLogItems(sheetToEdit.roundLogItems || []);
      setRoundLogSlabRates(sheetToEdit.roundLogSlabRates || {});
      setRoundLogStage('entry');
      const openAsConfirmed = Boolean(sheetToEdit.isConfirmed);
      setIsConfirmSectionOpen(openAsConfirmed);
      const targetStep: CalcWorkflowStep = openAsConfirmed ? 7 : 6;
      setCurrentStep(targetStep);
      setSaveStatus('saved');
      dbService.saveDraft(sheetToEdit);
      saveCalcSession({
        sheetId: sheetToEdit.id,
        sheetMode: nextMode,
        currentStep: openAsConfirmed && targetStep === 7 ? 12 : targetStep,
        roundLogStage: 'entry',
        hasProceededPastStep1: true,
        isSheetPersisted: true,
        scrollY: 0
      });
    }
  }, [sheetToEdit]);

  // Cache customer directory in memory so typing into Customer Name / Phone never parses localStorage JSON on every keystroke
  const knownCustomersCacheRef = useRef<SavedCustomer[] | null>(null);

  const loadKnownCustomersFromStorage = (): SavedCustomer[] => {
    const map = new Map<string, SavedCustomer>();
    try {
      const data = localStorage.getItem('timberpro_local_sheets');
      if (data) {
        const past: MeasurementSheet[] = JSON.parse(data);
        for (const s of past) {
          if (s.customerName && s.customerName.trim()) {
            const key = s.customerName.trim().toLowerCase();
            map.set(key, {
              name: s.customerName.trim(),
              phone: s.customerPhone || '',
              address: s.customerAddress || '',
              gstin: s.customerGstin || '',
              state: s.customerState || 'Karnataka',
              stateCode: s.customerStateCode || '29',
              projectName: s.projectName || ''
            });
          }
        }
      }
    } catch { }
    try {
      const saved = getStoredCustomers();
      for (const c of saved) {
        if (c.name && c.name.trim()) {
          map.set(c.name.trim().toLowerCase(), c);
        }
      }
    } catch { }
    const list = Array.from(map.values());
    knownCustomersCacheRef.current = list;
    return list;
  };

  // Retrieve cached customer list across past sheets & customer directory
  const getAllKnownCustomers = (): SavedCustomer[] => {
    return knownCustomersCacheRef.current || loadKnownCustomersFromStorage();
  };

  const handlePhoneInputChange = (val: string) => {
    setCustomerPhone(val);
    if (val.trim()) setBillToPhoneError(null);
    const digits = val.replace(/\D/g, '');
    if (digits.length >= 2) {
      const all = getAllKnownCustomers();
      const matches = all.filter(c => (c.phone || '').replace(/\D/g, '').includes(digits));
      setPhoneSuggestions(matches);
      setShowPhoneSuggestions(matches.length > 0);
    } else {
      setShowPhoneSuggestions(false);
    }
  };

  const handleCustomerNameInputChange = (val: string) => {
    setCustomerName(val);
    if (val.trim().length >= 1) {
      const all = getAllKnownCustomers();
      const q = val.trim().toLowerCase();
      const matches = all.filter(c => c.name.toLowerCase().includes(q));
      setCustomerSuggestions(matches);
      setShowCustomerSuggestions(matches.length > 0);
    } else {
      setShowCustomerSuggestions(false);
    }
  };

  const handleSelectCustomer = (c: SavedCustomer) => {
    setCustomerName(c.name);
    if (c.phone) {
      setCustomerPhone(c.phone);
      setBillToPhoneError(null);
    }
    if (c.address) setCustomerAddress(c.address);
    if (c.gstin) {
      setCustomerGstin(c.gstin);
      setCustomerType('b2b');
      if (c.gstin.length >= 2) {
        const code = c.gstin.slice(0, 2);
        if (INDIAN_GST_STATES[code]) {
          setCustomerState(INDIAN_GST_STATES[code]);
          setCustomerStateCode(code);
        }
      }
    }
    if (c.state) {
      setCustomerState(c.state);
      setDestination(c.state.toUpperCase());
    }
    if (c.stateCode) setCustomerStateCode(c.stateCode);
    if (c.projectName) setProjectName(c.projectName);
    setShowCustomerSuggestions(false);
    setShowPhoneSuggestions(false);
  };

  const persistCurrentCustomer = () => {
    if (customerName.trim().length >= 1) {
      saveCustomerToDirectory({
        name: customerName,
        phone: customerPhone,
        address: customerAddress,
        gstin: customerGstin,
        state: customerState,
        stateCode: customerStateCode,
        projectName
      });
      knownCustomersCacheRef.current = null;
    }
  };

  // Handle GSTIN typing/pasting: auto-switches B2C -> B2B, sets state/code, and auto-fetches on 15 chars
  const handleCustomerGstinChange = (rawVal: string) => {
    const clean = sanitizeGstinInput(rawVal);
    const prevClean = sanitizeGstinInput(customerGstin);
    setCustomerGstin(clean);

    if (clean.length > 0) {
      setCustomerType('b2b');
      const code = clean.slice(0, 2);
      if (code.length === 2 && INDIAN_GST_STATES[code]) {
        const matchedState = INDIAN_GST_STATES[code];
        setCustomerState(matchedState);
        setDestination(matchedState.toUpperCase());
        setCustomerStateCode(code);
      }
      if (clean.length === 15 && clean !== prevClean) {
        void handleSearchGst(clean);
      }
    } else {
      setCustomerType('b2c');
      setGstSearchNotice(null);
    }
  };

  // B2B GST Search & Auto-Fill from https://www.gstinapi.in
  const handleSearchGst = async (overrideGstin?: string) => {
    const raw = overrideGstin !== undefined ? overrideGstin : customerGstin;
    const clean = sanitizeGstinInput(raw);
    if (clean.length > 0) {
      setCustomerType('b2b');
    }
    if (!clean || clean.length < 2) {
      setGstSearchNotice('Please enter a valid 15-character GSTIN (e.g. 29APYPK6256P1ZL).');
      return;
    }

    const code = clean.slice(0, 2);
    const matchedState = INDIAN_GST_STATES[code] || customerState || 'Karnataka';
    setCustomerState(matchedState);
    setDestination(matchedState.toUpperCase());
    setCustomerStateCode(code);

    if (clean.length !== 15) {
      setGstSearchNotice(`State identified: ${matchedState} (${code}). Please enter the full 15-digit GSTIN to fetch details.`);
      return;
    }

    setIsGstSearching(true);
    setGstSearchNotice(null);

    try {
      const res = await fetchGstinDetails(clean);

      if (res.success && res.data) {
        const d = res.data;
        const companyName = extractGstinCompanyName(d);
        if (companyName) {
          setCustomerName(companyName);
        }

        const formattedAddress = extractGstinAddress(d);
        if (formattedAddress) {
          setCustomerAddress(formattedAddress);
        }

        const resolvedCode = d.state_code || code;
        const resolvedState = INDIAN_GST_STATES[resolvedCode] || d.address_details?.state || matchedState;
        const resolvedDistrict = (d.address_details?.district || d.address_details?.city || d.city || '').trim();
        setCustomerState(resolvedState);
        if (resolvedDistrict) {
          setBillToDistrict(resolvedDistrict);
          setDestination(resolvedDistrict.toUpperCase());
          if (!isShipToTouched) {
            setConsigneeDistrict(resolvedDistrict);
          }
        } else {
          setDestination(resolvedState.toUpperCase());
        }
        setCustomerStateCode(resolvedCode);

        const statusTag = d.status ? ` • Status: ${d.status}` : '';
        const typeTag = d.taxpayer_type ? ` (${d.taxpayer_type})` : '';
        setGstSearchNotice(`✓ Verified: ${companyName}${statusTag}${typeTag}`);

        // Persist to local customer directory
        if (companyName) {
          saveCustomerToDirectory({
            name: companyName,
            phone: customerPhone,
            address: formattedAddress || customerAddress,
            gstin: clean,
            state: resolvedState,
            stateCode: resolvedCode
          });
          knownCustomersCacheRef.current = null;
        }
      } else {
        // Fallback to local saved customers check if offline or not in API
        const all = getAllKnownCustomers();
        const found = all.find(c => c.gstin && c.gstin.trim().toUpperCase() === clean);
        if (found) {
          if (found.name) setCustomerName(found.name);
          if (found.phone) setCustomerPhone(found.phone);
          if (found.address) setCustomerAddress(found.address);
          setGstSearchNotice(`✓ Auto-Filled from Saved Directory: ${found.name} (${matchedState}, State Code ${code})`);
        } else {
          setGstSearchNotice(`⚠️ ${res.error || 'GSTIN details not found'}. State verified: ${matchedState} (${code}). You can enter details manually.`);
        }
      }
    } catch (_err) {
      setGstSearchNotice(`⚠️ Could not reach GST verification service. State verified: ${matchedState} (${code}).`);
    } finally {
      setIsGstSearching(false);
    }
  };

  // Consignee (Ship To) GST search
  const handleSearchConsigneeGst = async (gstinOverride?: string) => {
    const rawGst = gstinOverride !== undefined ? gstinOverride : consigneeGstin;
    const clean = sanitizeGstinInput(rawGst);

    if (!clean || clean.length < 2) {
      setShipToGstNotice('Please enter a valid 15-character GSTIN (e.g. 29APYPK6256P1ZL).');
      return;
    }

    const code = clean.slice(0, 2);
    const matchedState = INDIAN_GST_STATES[code] || consigneeState || 'Karnataka';
    setConsigneeState(matchedState);
    setConsigneeStateCode(code);

    if (clean.length !== 15) {
      setShipToGstNotice(`State identified: ${matchedState} (${code}). Please enter the full 15-digit GSTIN to fetch details.`);
      return;
    }

    setIsShipToGstSearching(true);
    setShipToGstNotice(null);

    try {
      const res = await fetchGstinDetails(clean);

      if (res.success && res.data) {
        const d = res.data;
        const companyName = extractGstinCompanyName(d);
        if (companyName) {
          setConsigneeName(companyName);
        }

        const formattedAddress = extractGstinAddress(d);
        if (formattedAddress) {
          setConsigneeAddress(formattedAddress);
        }

        const resolvedCode = d.state_code || code;
        const resolvedState = INDIAN_GST_STATES[resolvedCode] || d.address_details?.state || matchedState;
        const resolvedDistrict = (d.address_details?.district || d.address_details?.city || d.city || '').trim();
        setConsigneeState(resolvedState);
        setConsigneeStateCode(resolvedCode);
        if (resolvedDistrict) {
          setConsigneeDistrict(resolvedDistrict);
          setDestination(resolvedDistrict.toUpperCase());
        }

        const statusTag = d.status ? ` • Status: ${d.status}` : '';
        const typeTag = d.taxpayer_type ? ` (${d.taxpayer_type})` : '';
        setShipToGstNotice(`✓ Verified: ${companyName}${statusTag}${typeTag}`);
      } else {
        const all = getAllKnownCustomers();
        const found = all.find(c => c.gstin && c.gstin.trim().toUpperCase() === clean);
        if (found) {
          if (found.name) setConsigneeName(found.name);
          if (found.phone) setConsigneePhone(found.phone);
          if (found.address) setConsigneeAddress(found.address);
          setShipToGstNotice(`✓ Auto-Filled from Saved Directory: ${found.name} (${matchedState}, State Code ${code})`);
        } else {
          setShipToGstNotice(`⚠️ ${res.error || 'GSTIN details not found'}. State verified: ${matchedState} (${code}). You can enter details manually.`);
        }
      }
    } catch (_err) {
      setShipToGstNotice(`⚠️ Could not reach GST verification service. State verified: ${matchedState} (${code}).`);
    } finally {
      setIsShipToGstSearching(false);
    }
  };

  // Real-time unrounded totals calculation for cut logs
  const totals = useMemo(() => {
    return calculateTotals(
      items,
      businessSettings?.sqftFormulaType,
      isMeasurementMode ? 0 : ratePerCft,
      isMeasurementMode
    );
  }, [items, businessSettings?.sqftFormulaType, ratePerCft, isMeasurementMode]);

  // Real-time totals calculation for round logs
  const roundLogTotals = useMemo(() => {
    return calculateRoundLogTotals(roundLogItems, roundLogOutputUnit);
  }, [roundLogItems, roundLogOutputUnit]);

  // Financial calculations with additional charges, discounts, and GST
  // Delegates cleanly to totals.totalAmount so Cut Logs, Plywood, and Readywood are all included consistently
  const timberSubtotal = useMemo(() => {
    if (isMeasurementMode) return 0;
    return Math.round((totals.totalAmount || 0) * 100) / 100;
  }, [totals.totalAmount, isMeasurementMode]);



  // Round logs grouped by species and girth slabs for preview & invoice syncing
  const roundLogSpeciesSlabData = useMemo(() => {
    if (logType !== 'round') {
      return {
        speciesGroups: [],
        overallTotals: { totalPieces: 0, totalVolume: 0, totalCft: 0, totalCbm: 0, totalAmount: 0, slabs: {} as any }
      };
    }
    return groupRoundLogsBySpeciesAndSlab(
      roundLogItems,
      roundLogOutputUnit,
      roundLogInputUnit,
      roundLogSlabRates
    );
  }, [logType, roundLogItems, roundLogOutputUnit, roundLogInputUnit, roundLogSlabRates]);

  // Active timber subtotal, volume, unit, and pieces depending on selected LogType (Cut Logs vs Round Logs)
  const activeTimberSubtotal = useMemo(() => {
    if (isMeasurementMode) return 0;
    if (logType === 'round') {
      return roundLogSpeciesSlabData.overallTotals.totalAmount > 0
        ? roundLogSpeciesSlabData.overallTotals.totalAmount
        : roundLogTotals.totalAmount;
    }
    return timberSubtotal;
  }, [isMeasurementMode, logType, roundLogSpeciesSlabData.overallTotals.totalAmount, roundLogTotals.totalAmount, timberSubtotal]);

  const activeTotalVolume = useMemo(() => {
    if (logType === 'round') {
      return roundLogTotals.totalVolume;
    }
    return totals.totalCft;
  }, [logType, roundLogTotals.totalVolume, totals.totalCft]);

  const activeVolumeUnit = useMemo(() => {
    if (logType === 'round') {
      return roundLogOutputUnit;
    }
    return 'CFT';
  }, [logType, roundLogOutputUnit]);

  // Auto-sync Planing Charges when rate per CFT or total volume changes
  useEffect(() => {
    if (planingRatePerCft > 0 && activeTotalVolume > 0) {
      setPlaningCharges(Math.round(activeTotalVolume * planingRatePerCft * 100) / 100);
    }
  }, [activeTotalVolume, planingRatePerCft]);

  const additionalChargesTotal = (carpentryCharges || 0) + (transportationCharges || 0) + (planingCharges || 0) + (sawingCharges || 0) + (otherCharges || 0);
  const subtotalWithCharges = activeTimberSubtotal + additionalChargesTotal;

  // The specific amount on which GST is applied:
  // Defaults to 0 when blank; user enters taxable base explicitly to apply GST
  const gstTaxableBase = customGstTaxableAmount > 0 ? customGstTaxableAmount : 0;

  // GST Amount is calculated strictly on the gstTaxableBase
  const gstAmount = Math.round((gstTaxableBase * ((gstPercent || 0) / 100)) * 100) / 100;

  // Total bill amount before customer discount (Timber + Additional Charges + GST)
  const totalBeforeDiscount = Math.round((subtotalWithCharges + gstAmount) * 100) / 100;

  // Customer Discount / Concession:
  // - If target_payable: user enters total amount to pay (e.g. 3000 when total is 3300) -> discount is 300
  // - If flat rupees: flat deduction amount directly entered
  // - If percentage: calculated as % of subtotal with charges
  const discountAmount = useMemo(() => {
    if (discountMode === 'percentage') {
      if (!discountValue || discountValue <= 0) return 0;
      return Math.round((subtotalWithCharges * (discountValue / 100)) * 100) / 100;
    }
    if (discountMode === 'target_payable') {
      if (!targetPayableAmount || targetPayableAmount.trim() === '') return 0;
      const target = parseFloat(targetPayableAmount);
      if (isNaN(target) || target < 0) return 0;
      if (target >= totalBeforeDiscount) return 0;
      return Math.max(0, Math.round((totalBeforeDiscount - target) * 100) / 100);
    }
    // direct rupees deduction mode
    if (!discountValue || discountValue <= 0) return 0;
    return Math.min(discountValue, totalBeforeDiscount);
  }, [discountMode, targetPayableAmount, discountValue, subtotalWithCharges, totalBeforeDiscount]);

  // If "To Pay" mode has a valid numeric value, honor it directly (works for both rounding down and rounding up!)
  const parsedTargetPayable = useMemo(() => {
    if (discountMode !== 'target_payable') return null;
    if (!targetPayableAmount || targetPayableAmount.trim() === '') return null;
    const target = parseFloat(targetPayableAmount);
    if (isNaN(target) || target < 0) return null;
    return Math.round(target * 100) / 100;
  }, [discountMode, targetPayableAmount]);

  // Grand Total = explicit To Pay override, else Total Before Discount - Discount Deducted
  const finalGrandTotal =
    parsedTargetPayable !== null
      ? parsedTargetPayable
      : Math.max(0, Math.round((totalBeforeDiscount - discountAmount) * 100) / 100);
  const splitEnteredTotal = useMemo(
    () =>
      Math.max(
        0,
        Math.round(((paymentSplit.cash || 0) + (paymentSplit.upi || 0) + (paymentSplit.bank || 0)) * 100) / 100
      ),
    [paymentSplit]
  );
  const effectiveAdvanceAmount =
    paymentMode === 'advance'
      ? paymentMethod === 'split'
        ? splitEnteredTotal
        : Math.max(0, advanceAmount)
      : 0;
  const displayedReceivedAmount =
    paymentMode === 'full'
      ? finalGrandTotal
      : paymentMode === 'advance'
        ? effectiveAdvanceAmount
        : 0;
  const remainingPayableAmount = Math.max(0, Math.round((finalGrandTotal - displayedReceivedAmount) * 100) / 100);
  const splitRemainingDiff = Math.round((finalGrandTotal - splitEnteredTotal) * 100) / 100;

  // Sorted timber entries according to strict sawmill specifications:
  // Wood Species Grouping -> Width (IN) Ascending -> Length (FT) Descending -> Thickness (IN) Descending
  const sortedItems = useMemo(() => sortTimberEntries(items), [items]);

  // Build unified live sheet payload so Calculator, Saved Sheets, and Measurement Sheet PDF always stay in sync
  const buildLiveSheetDraft = (draftItems: MeasurementItem[]): Partial<MeasurementSheet> => {
    const pickNonGenericDest = (val?: string) => {
      const clean = val ? val.trim() : '';
      return clean && !/^karnataka$/i.test(clean) ? clean.toUpperCase() : '';
    };
    const resolvedDestination =
      consigneeDistrict?.trim().toUpperCase() ||
      pickNonGenericDest(consigneeState) ||
      pickNonGenericDest(destination) ||
      pickNonGenericDest(customerState) ||
      destination?.trim().toUpperCase() ||
      consigneeState?.trim().toUpperCase() ||
      customerState?.trim().toUpperCase() ||
      'Karnataka';

    const resolvedCustomerState = customerState || destination || 'Karnataka';
    const resolvedConsigneeState = consigneeState || customerState || destination || 'Karnataka';
    const liveInvoiceNo = referenceNumber ? referenceNumber.replace(/^REF-/i, '') : invoiceNo;
    const liveInvoiceDate = formatToInvoiceDate(measurementDate) || invoiceDate;

    const existingMeta =
      sheetMetaRef.current && sheetMetaRef.current.id === sheetId
        ? sheetMetaRef.current
        : (sheetToEdit && sheetToEdit.id === sheetId ? sheetToEdit : null);

    const syncedExportData = existingMeta?.proformaExportData
      ? {
        ...existingMeta.proformaExportData,
        voucherType,
        customerName: customerName || undefined,
        buyerName: customerName || consigneeName || '',
        buyerPhone: customerPhone || consigneePhone || '',
        buyerAddress: customerAddress || consigneeAddress || '',
        buyerGstin: customerGstin || consigneeGstin || '',
        buyerState: resolvedCustomerState,
        buyerStateCode: customerStateCode || consigneeStateCode || '29',
        consigneeName: consigneeName || customerName || '',
        consigneePhone: consigneePhone || customerPhone || '',
        consigneeAddress: consigneeAddress || customerAddress || '',
        consigneeGstin: consigneeGstin || customerGstin || '',
        consigneeState: resolvedConsigneeState,
        consigneeStateCode: consigneeStateCode || customerStateCode || '29',
        destination: resolvedDestination,
        invoiceNo: liveInvoiceNo,
        eWayBillNo,
        invoiceDate: liveInvoiceDate,
        motorVehicleNo: motorVehicleNo || existingMeta.proformaExportData.motorVehicleNo || existingMeta.motorVehicleNo || '',
        gstNumber: gstNumber || existingMeta.proformaExportData.gstNumber || existingMeta.gstNumber || '',
        billOfEntryNo: billOfEntryNo || existingMeta.proformaExportData.billOfEntryNo || existingMeta.billOfEntryNo || '',
        boeDate: boeDate || existingMeta.proformaExportData.boeDate || existingMeta.boeDate || '',
        containerNo: containerNo || existingMeta.proformaExportData.containerNo || existingMeta.containerNo || '',
        termsOfDelivery: termsOfDelivery || existingMeta.proformaExportData.termsOfDelivery,
        paymentTerms: paymentTerms || existingMeta.proformaExportData.paymentTerms,
        buyerOrderNo: buyerOrderNo || existingMeta.proformaExportData.buyerOrderNo || '',
        buyerOrderDate: buyerOrderDate || existingMeta.proformaExportData.buyerOrderDate || '',
        logType,
        roundLogOutputUnit,
        roundLogInputUnit,
        roundLogItems,
        roundLogSlabRates: isMeasurementMode ? {} : roundLogSlabRates,
        finalGrandTotal: isMeasurementMode ? 0 : existingMeta.proformaExportData.finalGrandTotal,
        items: undefined
      }
      : {
        eWayBillNo,
        invoiceNo: liveInvoiceNo,
        invoiceDate: liveInvoiceDate,
        gstNumber: gstNumber || '',
        billOfEntryNo: billOfEntryNo || '',
        boeDate: boeDate || '',
        containerNo: containerNo || ''
      };

    return {
      id: sheetId,
      sheetName,
      sheetMode: isMeasurementMode ? 'measurement' : undefined,
      voucherType,
      customerType,
      createdByName: createdByName || activeStaffName || '',
      invoiceStartedAt,
      customerName,
      customerPhone,
      customerAddress,
      customerGstin,
      customerState: resolvedCustomerState,
      customerStateCode,
      destination: resolvedDestination,
      consigneeName,
      consigneePhone,
      consigneeAddress,
      consigneeGstin,
      consigneeDistrict,
      consigneeState: resolvedConsigneeState,
      consigneeStateCode,
      motorVehicleNo: motorVehicleNo || existingMeta?.motorVehicleNo || '',
      gstNumber: gstNumber || existingMeta?.gstNumber || '',
      billOfEntryNo: billOfEntryNo || existingMeta?.billOfEntryNo || '',
      boeDate: boeDate || existingMeta?.boeDate || '',
      containerNo: containerNo || existingMeta?.containerNo || '',
      paymentTerms: paymentTerms || existingMeta?.paymentTerms || 'IMMEDIATE PAYMENT',
      buyerOrderNo: buyerOrderNo || existingMeta?.buyerOrderNo || '',
      buyerOrderDate: buyerOrderDate || existingMeta?.buyerOrderDate || '',
      termsOfDelivery: termsOfDelivery || existingMeta?.termsOfDelivery || 'TRANSPORTATION EXTRA\nAPPLICABLE GST EXTRA',
      projectName,
      referenceNumber,
      measurementDate,
      notes,
      items: draftItems,
      logType,
      roundLogOutputUnit,
      roundLogInputUnit,
      roundLogItems,
      roundLogSlabRates: isMeasurementMode ? undefined : roundLogSlabRates,
      additionalCharges: isMeasurementMode
        ? undefined
        : {
          carpentry: carpentryCharges,
          transportation: transportationCharges,
          planing: planingCharges,
          planingRatePerCft,
          sawing: sawingCharges,
          other: otherCharges,
          otherLabel: otherChargesLabel
        },
      discount: isMeasurementMode
        ? undefined
        : {
          type: discountMode === 'percentage' ? 'percentage' : 'rupees',
          value: discountMode === 'percentage' ? discountValue : discountAmount,
          amount: discountAmount
        },
      customGstTaxableAmount: isMeasurementMode ? 0 : (customGstTaxableAmount > 0 ? customGstTaxableAmount : 0),
      gstPercent: isMeasurementMode ? 0 : (customGstTaxableAmount > 0 ? gstPercent : 0),
      finalGrandTotal: isMeasurementMode
        ? undefined
        : ((finalGrandTotal && finalGrandTotal > 0) ? finalGrandTotal : totalBeforeDiscount),
      advanceAmount: isMeasurementMode ? undefined : (paymentMode === 'advance' && effectiveAdvanceAmount > 0 ? effectiveAdvanceAmount : undefined),
      paymentMode: isMeasurementMode ? undefined : paymentMode,
      paymentMethod: isMeasurementMode || !paymentMode || paymentMode === 'credit' ? undefined : paymentMethod,
      paymentSplit:
        isMeasurementMode || !paymentMode || paymentMode === 'credit' || paymentMethod !== 'split'
          ? undefined
          : paymentSplit,
      dispatchStatus: isMeasurementMode ? undefined : dispatchStatus,
      expectedDispatchDate:
        isMeasurementMode || dispatchStatus !== 'pending'
          ? undefined
          : (expectedDispatchDate.trim() || undefined),
      dispatchedAt:
        isMeasurementMode || dispatchStatus !== 'dispatched'
          ? undefined
          : (dispatchedAt || undefined),
      isConfirmed: isMeasurementMode ? false : isConfirmedRef.current,
      attachedFiles,
      pageOrder,
      isImported: isImportedSheet,
      proformaExportData: syncedExportData,
      ...(isMeasurementMode
        ? {}
        : {
          paidAmount:
            paymentMode === 'full'
              ? ((finalGrandTotal && finalGrandTotal > 0) ? finalGrandTotal : totalBeforeDiscount)
              : paymentMode === 'advance'
                ? effectiveAdvanceAmount
                : paymentMode === 'credit'
                  ? 0
                  : undefined,
          paymentUpdatedAt: existingMeta?.paymentUpdatedAt,
          paymentNote: buildAutoPaymentNote(
            paymentMode,
            paymentMethod,
            paymentSplit,
            existingMeta?.paymentNote
          )
        })
    };
  };

  // Construct current full sheet object
  const getCurrentSheetObject = (): MeasurementSheet => {
    return sanitizeAndComputeSheet(buildLiveSheetDraft(sortTimberEntries(items)), user?.id || 'guest');
  };

  // Activate persistence once user navigates past step 1 or adds timber items
  useEffect(() => {
    if (currentStep !== 1) {
      hasProceededPastStep1Ref.current = true;
      isSheetPersistedRef.current = true;
    }
  }, [currentStep]);

  useEffect(() => {
    if (items.length > 0 || roundLogItems.length > 0) {
      isSheetPersistedRef.current = true;
    }
  }, [items.length, roundLogItems.length]);

  // Auto-save sheet to database on changes (debounced so mobile typing stays lag-free, flushed on unmount)
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }

    const shouldSaveToDatabase =
      isSheetPersistedRef.current ||
      hasProceededPastStep1Ref.current ||
      currentStep !== 1 ||
      items.length > 0 ||
      roundLogItems.length > 0;

    const uid = user?.id || 'guest';

    // Always capture a flush callback without stringifying JSON synchronously on every keystroke
    pendingDraftFlushRef.current = () => {
      dbService.saveDraft(buildLiveSheetDraft(items));
    };

    const draftTimer = setTimeout(() => {
      pendingDraftFlushRef.current = null;
      dbService.saveDraft(buildLiveSheetDraft(items));
    }, 220);

    if (!shouldSaveToDatabase) {
      pendingSavePayloadRef.current = null;
      setSaveStatus((prev) => (prev === 'saved' ? prev : 'saved'));
      return () => clearTimeout(draftTimer);
    }

    pendingSavePayloadRef.current = {
      build: () => buildLiveSheetDraft(items),
      userId: uid
    };
    setSaveStatus((prev) => (prev === 'saving' ? prev : 'saving'));

    const timer = setTimeout(async () => {
      try {
        pendingSavePayloadRef.current = null;
        pendingDraftFlushRef.current = null;
        const draftSheet = buildLiveSheetDraft(items);
        dbService.saveDraft(draftSheet);
        const sheetObj = sanitizeAndComputeSheet(draftSheet, uid);
        const res = await dbService.saveSheet(sheetObj, uid);
        if (activeSheetIdRef.current !== res.sheet.id) return;
        sheetMetaRef.current = res.sheet;
        isSheetPersistedRef.current = true;
        loadedSheetIdRef.current = res.sheet.id;
        if (onSavedRef.current) {
          onSavedRef.current(res.sheet);
        }
        setSaveStatus(res.error ? 'error' : 'saved');
        setErrorMessage(res.error || null);
      } catch (err) {
        console.warn('Auto-save notice:', err);
        setSaveStatus('error');
      }
    }, 350);

    return () => {
      clearTimeout(draftTimer);
      clearTimeout(timer);
    };
  }, [
    currentStep,
    sheetName,
    voucherType,
    customerType,
    createdByName,
    invoiceStartedAt,
    customerName,
    customerPhone,
    customerAddress,
    customerGstin,
    customerState,
    customerStateCode,
    destination,
    consigneeName,
    consigneePhone,
    consigneeAddress,
    consigneeGstin,
    consigneeDistrict,
    consigneeState,
    consigneeStateCode,
    projectName,
    referenceNumber,
    measurementDate,
    notes,
    items,
    logType,
    roundLogOutputUnit,
    roundLogInputUnit,
    roundLogItems,
    roundLogSlabRates,
    carpentryCharges,
    transportationCharges,
    planingCharges,
    planingRatePerCft,
    sawingCharges,
    otherCharges,
    otherChargesLabel,
    discountType,
    discountValue,
    discountAmount,
    discountMode,
    targetPayableAmount,
    customGstTaxableAmount,
    gstPercent,
    finalGrandTotal,
    advanceAmount,
    paymentMode,
    paymentMethod,
    paymentSplit,
    dispatchStatus,
    expectedDispatchDate,
    dispatchedAt,
    invoiceNo,
    eWayBillNo,
    invoiceDate,
    paymentTerms,
    buyerOrderNo,
    buyerOrderDate,
    motorVehicleNo,
    gstNumber,
    billOfEntryNo,
    boeDate,
    containerNo,
    isImportedSheet,
    attachedFiles,
    pageOrder,
    sheetMode,
    termsOfDelivery,
    sheetId,
    user?.id
  ]);

  // Persist current Calculator step/stage/session UI immediately so accidental page refreshes stay right where left off
  const persistCurrentCalcSession = (includeScroll = false) => {
    saveCalcSession({
      sheetId,
      sheetMode,
      currentStep: currentStep === 7 && isConfirmSectionOpen ? 12 : currentStep,
      roundLogStage,
      invoiceNo,
      eWayBillNo,
      invoiceDate,
      discountMode,
      targetPayableAmount,
      hasProceededPastStep1: hasProceededPastStep1Ref.current,
      isSheetPersisted: isSheetPersistedRef.current,
      scrollY: includeScroll && typeof window !== 'undefined' ? Math.round(window.scrollY) : 0
    });
  };
  const persistSessionRef = useRef<() => void>(() => { });
  persistSessionRef.current = () => persistCurrentCalcSession(true);

  useEffect(() => {
    saveCalcSession({
      sheetId,
      sheetMode,
      currentStep: currentStep === 7 && isConfirmSectionOpen ? 12 : currentStep,
      roundLogStage,
      invoiceNo,
      eWayBillNo,
      invoiceDate,
      discountMode,
      targetPayableAmount,
      hasProceededPastStep1: hasProceededPastStep1Ref.current,
      isSheetPersisted: isSheetPersistedRef.current,
      scrollY: typeof window !== 'undefined' ? Math.round(window.scrollY) : 0
    });
  }, [
    sheetId,
    sheetMode,
    currentStep,
    isConfirmSectionOpen,
    roundLogStage,
    invoiceNo,
    eWayBillNo,
    invoiceDate,
    discountMode,
    targetPayableAmount
  ]);

  // Flush draft + active step + scroll synchronously on browser refresh, backgrounding, or mobile pull-to-refresh
  useEffect(() => {
    const flushAllForReload = () => {
      try {
        persistSessionRef.current();
      } catch {
        // Ignore session storage errors on page hide
      }
      const flushDraft = pendingDraftFlushRef.current;
      if (flushDraft) {
        pendingDraftFlushRef.current = null;
        try {
          flushDraft();
        } catch {
          // Ignore draft storage errors on page hide
        }
      }
      const pending = pendingSavePayloadRef.current;
      if (pending) {
        pendingSavePayloadRef.current = null;
        try {
          const sanitized = sanitizeAndComputeSheet(pending.build(), pending.userId);
          dbService.saveDraft(sanitized);
          void dbService.saveSheet(sanitized, pending.userId);
        } catch {
          // Ignore cloud flush errors during page unload
        }
      }
    };

    const detachPageHide = attachPageHideFlush(flushAllForReload);
    return () => {
      detachPageHide();
      flushAllForReload();
    };
  }, []);

  const prepareSheetSaveSnapshot = (): { sheetObj: MeasurementSheet; uid: string } => {
    pendingDraftFlushRef.current = null;
    pendingSavePayloadRef.current = null;
    isSheetPersistedRef.current = true;
    hasProceededPastStep1Ref.current = true;
    setErrorMessage(null);
    persistCurrentCustomer();
    return {
      sheetObj: getCurrentSheetObject(),
      uid: user?.id || 'guest'
    };
  };

  const persistSheetInBackground = async (sheetObj: MeasurementSheet, uid: string) => {
    try {
      const result = await dbService.saveSheet(sheetObj, uid);
      if (activeSheetIdRef.current !== sheetObj.id) return result;
      sheetMetaRef.current = result.sheet;
      loadedSheetIdRef.current = result.sheet.id;
      setSaveStatus(result.error ? 'error' : 'saved');
      setErrorMessage(result.error || null);
      if (onSavedRef.current) {
        onSavedRef.current(result.sheet);
      }
      return result;
    } catch (err) {
      console.warn('Cloud save notice:', err);
      if (activeSheetIdRef.current === sheetObj.id) {
        setSaveStatus('error');
      }
      return { sheet: sheetObj };
    }
  };

  // Save to database (explicit await when user clicks Save)
  const handleSave = async () => {
    setSaveStatus('saving');
    const { sheetObj, uid } = prepareSheetSaveSnapshot();
    const result = await persistSheetInBackground(sheetObj, uid);
    if (activeSheetIdRef.current === sheetObj.id) {
      dbService.saveDraft(result.sheet);
      persistCurrentCalcSession(true);
    }
    setIsActionsModalOpen(false);
  };

  const [isFinalizingStatus, setIsFinalizingStatus] = useState(false);
  const [enquiryConfirmPopup, setEnquiryConfirmPopup] = useState<{
    open: boolean;
    ref: string;
    customer: string;
  } | null>(null);

  const handleFinalizeSheetStatus = (confirmed: boolean) => {
    if (isFinalizingStatus) return;
    setIsFinalizingStatus(true);
    try {
      isConfirmedRef.current = confirmed;
      setSaveStatus('saving');
      const { sheetObj, uid } = prepareSheetSaveSnapshot();
      dbService.saveDraft(sheetObj);
      void persistSheetInBackground(sheetObj, uid);
      if (confirmed) {
        setIsConfirmSectionOpen(true);
        setTimeout(() => {
          confirmSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }, 60);
      } else {
        setIsConfirmSectionOpen(false);
        setEnquiryConfirmPopup({
          open: true,
          ref: sheetObj.referenceNumber || sheetObj.sheetName || 'Enquiry',
          customer: sheetObj.customerName || 'Direct Customer'
        });
      }
      setIsActionsModalOpen(false);
    } finally {
      setIsFinalizingStatus(false);
    }
  };

  const handleCompleteConfirmedDiscount = () => {
    if (isFinalizingStatus) return;
    setIsFinalizingStatus(true);
    try {
      isConfirmedRef.current = true;
      const { sheetObj, uid } = prepareSheetSaveSnapshot();
      handleNewCleanSheet();
      void dbService.saveSheet(sheetObj, uid);
    } finally {
      setIsFinalizingStatus(false);
    }
  };

  const handleSaveConfirmedBill = async () => {
    if (isFinalizingStatus) return;
    if (!dispatchStatus) {
      setDispatchValidationError('Please select Yet to Dispatch or Dispatched before saving.');
      return;
    }
    if (paymentMode === 'full' && paymentMethod === 'split' && finalGrandTotal > 0 && Math.abs(splitRemainingDiff) > 0.01) {
      setSplitValidationError(
        `Cash + UPI + Bank must equal ₹${formatIndianCurrency(finalGrandTotal)} before saving.`
      );
      return;
    }
    if (paymentMode === 'advance' && paymentMethod === 'split' && splitEnteredTotal > finalGrandTotal + 0.01) {
      setSplitValidationError(
        `Advance split cannot exceed ₹${formatIndianCurrency(finalGrandTotal)}.`
      );
      return;
    }
    setDispatchValidationError(null);
    setSplitValidationError(null);
    setIsFinalizingStatus(true);
    try {
      isConfirmedRef.current = true;
      setSaveStatus('saving');
      const { sheetObj, uid } = prepareSheetSaveSnapshot();
      dbService.saveDraft(sheetObj);
      const result = await persistSheetInBackground(sheetObj, uid);
      if (activeSheetIdRef.current === sheetObj.id) {
        dbService.saveDraft(result.sheet);
        persistCurrentCalcSession(true);
      }
      setIsBillSavedFeedback(true);
      setTimeout(() => setIsBillSavedFeedback(false), 2200);
    } finally {
      setIsFinalizingStatus(false);
    }
  };

  // Clear all measurement rows
  const handleClearAll = () => {
    setItems([]);
    setIsClearModalOpen(false);
    setIsActionsModalOpen(false);
  };

  // Switch Round Log billing unit cleanly while keeping item volumes & slab amounts synchronized
  const handleSwitchRoundLogOutputUnit = (outU: RoundLogOutputUnit) => {
    setRoundLogOutputUnit(outU);
    setRoundLogItems((prev) =>
      prev.map((item) => {
        const cftVal =
          typeof item.cft === 'number' && item.cft > 0
            ? item.cft
            : item.outputUnit === 'CFT'
              ? item.volume
              : Math.round(item.volume * 35.3147 * 10000) / 10000;
        const cbmVal =
          typeof item.cbm === 'number' && item.cbm > 0
            ? item.cbm
            : item.outputUnit === 'CBM'
              ? item.volume
              : Math.round((item.volume / 35.3147) * 10000) / 10000;
        const activeVol = outU === 'CFT' ? cftVal : cbmVal;
        const w = (item.woodType || 'Mahagony').trim().toUpperCase();
        const s = item.slabId || 'upto_23';
        const key = `${w}__${s}`;
        let r = roundLogSlabRates[key];
        if (r === undefined) {
          const foundKey = Object.keys(roundLogSlabRates).find((k) => k.trim().toUpperCase() === key);
          r = foundKey ? roundLogSlabRates[foundKey] : (typeof item.rate === 'number' ? item.rate : 0);
        }
        return {
          ...item,
          outputUnit: outU,
          cft: cftVal,
          cbm: cbmVal,
          volume: activeVol,
          rate: r,
          amount: r > 0 ? Math.round(activeVol * r * 100) / 100 : 0
        };
      })
    );
  };

  // Create new clean sheet
  const handleNewCleanSheet = (
    nextLogType: LogType = 'cut',
    nextSheetMode: 'invoice' | 'measurement' = sheetMode
  ) => {
    pendingDraftFlushRef.current = null;
    const pending = pendingSavePayloadRef.current;
    pendingSavePayloadRef.current = null;
    if (pending) {
      try {
        const sanitized = sanitizeAndComputeSheet(pending.build(), pending.userId);
        void dbService.saveSheet(sanitized, pending.userId);
      } catch (err) {
        console.warn('Pre-reset flush save notice:', err);
      }
    }
    sheetMetaRef.current = null;
    isSheetPersistedRef.current = false;
    hasProceededPastStep1Ref.current = false;
    const newId = generateId();
    loadedSheetIdRef.current = newId;
    activeSheetIdRef.current = newId;
    setSheetId(newId);
    setSheetMode(nextSheetMode);
    setSheetName('K Timber Tally Sheet');
    isConfirmedRef.current = false;
    setCustomerType('b2c');
    setCreatedByName(activeStaffName || '');
    setInvoiceStartedAt(new Date().toISOString());
    setCustomerName('');
    setCustomerPhone('');
    setCustomerAddress('');
    setCustomerGstin('');
    setCustomerState('');
    setCustomerStateCode('');
    setBillToDistrict('');
    setGstSearchNotice(null);
    setDestination('Karnataka');
    setConsigneeName('');
    setConsigneePhone('');
    setConsigneeAddress('');
    setConsigneeGstin('');
    setConsigneeDistrict('');
    setConsigneeStateCode('');
    setConsigneeState('Karnataka');
    setIsShipToTouched(false);
    setShipToGstNotice(null);
    setShipToCopyNotice(null);
    setProjectName('');
    const newRef = `REF-${Math.floor(100000 + Math.random() * 900000)}`;
    setReferenceNumber(newRef);
    setInvoiceNo(newRef.replace('REF-', ''));
    setEWayBillNo('');
    setMeasurementDate(new Date().toISOString().split('T')[0]);
    setInvoiceDate(formatToInvoiceDate());
    setPaymentTerms('IMMEDIATE PAYMENT');
    setBuyerOrderNo('');
    setBuyerOrderDate('');
    setMotorVehicleNo('');
    setGstNumber('');
    setBillOfEntryNo('');
    setBoeDate('');
    setContainerNo('');
    setIsImportedSheet(false);
    setAttachedFiles(undefined);
    setPageOrder(undefined);
    setTermsOfDelivery('TRANSPORTATION EXTRA\nAPPLICABLE GST EXTRA');
    setNotes('');
    setItems([]);
    setLogType(nextLogType === 'round' ? 'round' : 'cut');
    setRoundLogOutputUnit('CFT');
    setRoundLogInputUnit('girth_in_length_ft');
    setRoundLogItems([]);
    setRoundLogStage('entry');
    setRoundLogSlabRates({});
    setCarpentryCharges(0);
    setTransportationCharges(0);
    setPlaningCharges(0);
    setPlaningRatePerCft(0);
    setSawingCharges(0);
    setOtherCharges(0);
    setOtherChargesLabel('Other Charges');
    setDiscountValue(0);
    setDiscountMode('target_payable');
    setTargetPayableAmount('');
    setDiscountType('rupees');
    setCustomGstTaxableAmount(0);
    setGstPercent(18);
    setGstAmountDraft(null);
    setAdvanceAmount(0);
    setPaymentMode(undefined);
    setPaymentMethod('cash');
    setPaymentSplit({ ...EMPTY_PAYMENT_SPLIT });
    setSplitValidationError(null);
    setDispatchStatus(undefined);
    setExpectedDispatchDate('');
    setDispatchedAt(undefined);
    setDispatchValidationError(null);
    setVoucherType('sales');
    setWhatsAppPhoneInput('');
    setWhatsAppRedirectInfo(null);
    setIsProformaModalOpen(false);
    setIsConfirmSectionOpen(false);
    setIsBillSavedFeedback(false);
    setBillToPhoneError(null);
    setIsExtraBillToOpen(false);
    setErrorMessage(null);
    setCurrentStep(1);
    setSaveStatus('saved');
    dbService.clearDraft();
    clearAllCalculatorSession();
    setIsActionsModalOpen(false);
    if (nextSheetMode === 'measurement') {
      onNewMeasurementSheet?.();
    } else {
      onNewSheet?.();
    }
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Export handlers
  const handleExportCsv = () => {
    const current = getCurrentSheetObject();
    exportSheetToCsv(current, businessSettings);
    setIsActionsModalOpen(false);
  };

  const getFullInvoiceExportData = () => {
    const current = getCurrentSheetObject();
    const sortedCurrentItems = sortTimberEntries(current.items);

    // Map items including additional charges as line items if present
    const cutInvoiceItems = sortedCurrentItems
      .filter((it) => {
        const itDesc = (it.remarks || '').toUpperCase();
        const itWood = (it.woodType || '').toUpperCase();
        const isExplicitSheetWood = itWood.includes('PLYWOOD') || itWood.includes('READY');
        const isPlywood = (it.itemCategory === 'plywood' || itWood.includes('PLYWOOD') || itDesc.includes('PLYWOOD')) && it.itemCategory !== 'timber';
        const isReady = (it.itemCategory === 'ready_board' || itWood.includes('READY') || itDesc.includes('READY')) && it.itemCategory !== 'timber';
        const isSheet = (isPlywood || isReady) && (isExplicitSheetWood || !it.woodType || it.woodType === 'Plywood' || it.woodType === 'Ready Board');
        if (isSheet) {
          const p = typeof it.pieces === 'number' ? it.pieces : (parseFloat(String(it.pieces)) || 0);
          return p > 0;
        }
        return typeof it.lengthFeet === 'number' && it.lengthFeet > 0 && typeof it.pieces === 'number' && it.pieces > 0;
      })
      .map((it, idx) => {
        const itDesc = (it.remarks || '').toUpperCase();
        const itWood = (it.woodType || '').toUpperCase();
        const isExplicitSheetWood = itWood.includes('PLYWOOD') || itWood.includes('READY');
        const isPlywood = (it.itemCategory === 'plywood' || itWood.includes('PLYWOOD') || itDesc.includes('PLYWOOD')) && it.itemCategory !== 'timber';
        const isReady = (it.itemCategory === 'ready_board' || itWood.includes('READY') || itDesc.includes('READY')) && it.itemCategory !== 'timber';
        const isSheet = (isPlywood || isReady) && (isExplicitSheetWood || !it.woodType || it.woodType === 'Plywood' || it.woodType === 'Ready Board');

        if (isSheet) {
          const p = typeof it.pieces === 'number' ? it.pieces : (parseFloat(String(it.pieces)) || 0);
          const rowRate = typeof it.rate === 'number' && it.rate > 0 ? it.rate : 0;
          const brand = it.brand || (isPlywood ? 'Red Tag' : 'Mine Gold');
          const woodType = getCutLogItemSectionHeading(it);
          const desc = getCutLogItemDescription({ ...it, brand, itemCategory: isPlywood ? 'plywood' : 'ready_board', woodType });
          const sheetW = resolveSheetWidth(isPlywood, it.widthInches, it.boardSize);
          const sheetUnit = resolveSheetRateUnit(it.rateUnit);
          const sheetCalc = calculateSheetAmount(isPlywood, p, rowRate, sheetUnit, sheetW, it.boardSize);

          return {
            id: it.id,
            sourceIndex: idx,
            slNo: idx + 1,
            description: desc,
            woodType,
            itemCategory: isPlywood ? ('plywood' as const) : ('ready_board' as const),
            brand,
            hsn: '4412',
            cft: 0,
            sqft: sheetCalc.sqft,
            widthInches: sheetW,
            rateUnit: sheetCalc.rateUnit,
            pieces: p,
            rate: rowRate,
            per: sheetCalc.rateUnit,
            discPercent: '',
            amount: sheetCalc.amount
          };
        }

        const isCftRftOnly = isCftRftOnlyWood(it.woodType);
        const isRftBilled = isTimberRftBilled(it);
        const isSqftBilled = isTimberSqftBilled(it);
        const defaultRowRate = (isMeasurementMode || isRftBilled) ? 0 : (isSqftBilled ? 120 : ratePerCft);
        const rowRate = isMeasurementMode ? 0 : (typeof it.rate === 'number' && it.rate > 0 ? it.rate : defaultRowRate);
        const rftVal = calculateRFT(it.lengthFeet, it.pieces);
        const mult = isRftBilled ? rftVal : (isSqftBilled ? (typeof it.sqft === 'number' ? it.sqft : 0) : it.cft);
        const rowAmount = isMeasurementMode ? 0 : (typeof it.amount === 'number' && it.amount > 0 ? it.amount : Math.round(mult * rowRate * 100) / 100);
        const woodKey = getCutLogItemSectionHeading(it);
        return {
          id: it.id,
          sourceIndex: idx,
          slNo: idx + 1,
          description: `${it.lengthFeet}X${it.widthInches}X${it.thicknessInches} ${woodKey}`,
          woodType: woodKey,
          teakGrade: it.teakGrade ? normalizeTeakGrade(it.teakGrade) : undefined,
          hsn: '4407',
          cft: it.cft,
          sqft: isCftRftOnly ? 0 : it.sqft,
          rft: rftVal,
          widthInches: it.widthInches,
          rateUnit: isRftBilled ? ('RFT' as const) : (isSqftBilled ? ('SQFT' as const) : ('CFT' as const)),
          pieces: typeof it.pieces === 'number' ? it.pieces : 0,
          rate: rowRate,
          per: isRftBilled ? 'RFT' : (isSqftBilled ? 'SQFT' : 'CFT'),
          discPercent: '',
          amount: rowAmount
        };
      });

    const roundInvoiceItems = (roundLogItems || []).map((it, idx) => ({
      slNo: idx + 1,
      woodType: (it.woodType || 'ROUND LOG').trim().toUpperCase(),
      description: `Log ${idx + 1}: ${it.girthFtInStr ? `G: ${it.girthFtInStr}` : `G: ${it.girth}"`} × L: ${it.length}'${it.slabLabel ? ` [${it.slabLabel}]` : ''}`,
      hsn: '4403',
      cft: roundLogOutputUnit === 'CFT' ? it.volume : (it.cft || 0),
      sqft: 0,
      widthInches: typeof it.girthInches === 'number' ? it.girthInches : (typeof it.girth === 'number' ? it.girth : 0),
      rateUnit: (roundLogOutputUnit === 'CBM' ? 'CBM' : 'CFT') as any,
      pieces: 1,
      rate: isMeasurementMode ? 0 : (typeof it.rate === 'number' ? it.rate : 0),
      per: roundLogOutputUnit,
      discPercent: '',
      amount: isMeasurementMode ? 0 : (it.amount || 0)
    }));

    const invoiceItems = logType === 'round' ? roundInvoiceItems : cutInvoiceItems;

    const exportData: ProformaInvoiceExportData = {
      voucherType,
      customerName: customerName || undefined,
      logType,
      roundLogOutputUnit,
      roundLogInputUnit,
      roundLogItems,
      roundLogSlabRates: isMeasurementMode ? {} : roundLogSlabRates,
      invoiceNo,
      eWayBillNo,
      invoiceDate,
      paymentTerms,
      buyerOrderNo,
      buyerOrderDate,
      destination: consigneeDistrict?.toUpperCase() || consigneeState?.toUpperCase() || destination?.toUpperCase() || 'KARNATAKA',
      motorVehicleNo,
      gstNumber,
      billOfEntryNo,
      boeDate,
      containerNo,
      termsOfDelivery,
      consigneeName: consigneeName || customerName || '',
      consigneePhone: consigneePhone || customerPhone || '',
      consigneeAddress: consigneeAddress || customerAddress || '',
      consigneeGstin: consigneeGstin || customerGstin || '',
      consigneeState: consigneeState || destination || 'Karnataka',
      consigneeStateCode: consigneeStateCode || customerStateCode || '29',
      buyerName: customerName || consigneeName || '',
      buyerPhone: customerPhone || consigneePhone || '',
      buyerAddress: customerAddress || consigneeAddress || '',
      buyerGstin: customerGstin || consigneeGstin || '',
      buyerState: customerState || destination || consigneeState || 'Karnataka',
      buyerStateCode: customerStateCode || consigneeStateCode || '29',
      additionalCharges: isMeasurementMode
        ? undefined
        : {
          carpentry: carpentryCharges,
          transportation: transportationCharges,
          planing: planingCharges,
          planingRatePerCft,
          sawing: sawingCharges,
          other: otherCharges,
          otherLabel: otherChargesLabel
        },
      discountAmount: isMeasurementMode ? 0 : discountAmount,
      discountDesc: isMeasurementMode ? undefined : (discountMode === 'percentage' ? `${discountValue}%` : undefined),
      gstPercent: isMeasurementMode ? 0 : (customGstTaxableAmount > 0 ? gstPercent : 0),
      gstTaxableBase: isMeasurementMode ? 0 : (customGstTaxableAmount > 0 ? gstTaxableBase : 0),
      finalGrandTotal: isMeasurementMode ? 0 : finalGrandTotal,
      advanceAmount: isMeasurementMode ? undefined : (effectiveAdvanceAmount > 0 ? effectiveAdvanceAmount : undefined),
      gstAmount: isMeasurementMode ? 0 : gstAmount,
      bankHolder: businessSettings?.bankAccountHolder,
      bankName: businessSettings?.bankName,
      bankAccountNo: businessSettings?.bankAccountNo,
      bankIfsc: businessSettings?.bankBranchIfsc,
      upiId: businessSettings?.upiId,
      sellerCompanyName: businessSettings?.companyName,
      upiQrDataUrl: businessSettings?.upiQrDataUrl || undefined,
      items: invoiceItems
    };

    return { current, exportData };
  };

  // Preload PDF/print chunk when entering Step 7, Step 8 (Measurement Preview), or Step 12 so click-handlers remain instant
  useEffect(() => {
    if (currentStep === 7 || currentStep === 8 || currentStep === 12) {
      void import('../utils/exportPdf');
    }
  }, [currentStep]);

  const handleExportPdf = async () => {
    persistCurrentCustomer();
    const { current, exportData } = getFullInvoiceExportData();
    setIsActionsModalOpen(false);
    if (isMeasurementMode) {
      const { exportMeasurementSheetToPdf } = await import('../utils/exportPdf');
      exportMeasurementSheetToPdf(current, businessSettings, exportData);
      return;
    }
    const { exportSheetToPdf } = await import('../utils/exportPdf');
    exportSheetToPdf(current, businessSettings, exportData);
  };

  const handlePrint = async () => {
    persistCurrentCustomer();
    setIsActionsModalOpen(false);
    const { current, exportData } = getFullInvoiceExportData();
    if (isMeasurementMode) {
      const { printMeasurementSheetPdf } = await import('../utils/exportPdf');
      printMeasurementSheetPdf(current, businessSettings, exportData);
      return;
    }
    const { printProformaInvoicePdf } = await import('../utils/exportPdf');
    printProformaInvoicePdf(current, businessSettings, exportData);
  };

  const handleSharePdf = async () => {
    if (isSharingPdf) return;
    setIsSharingPdf(true);
    persistCurrentCustomer();
    try {
      const { current, exportData } = getFullInvoiceExportData();
      const { shareInvoicePdfFile } = await import('../utils/exportPdf');
      await shareInvoicePdfFile(
        current,
        businessSettings,
        exportData,
        isMeasurementMode ? 'measurement' : 'proforma'
      );
    } finally {
      setIsSharingPdf(false);
    }
  };

  // Sync back edits made in Proforma Invoice Modal to form state and storage
  const handleUpdateFromProforma = async (updated: Partial<MeasurementSheet>) => {
    if (updated.consigneeName !== undefined) setConsigneeName(updated.consigneeName);
    if (updated.consigneePhone !== undefined) setConsigneePhone(updated.consigneePhone);
    if (updated.consigneeAddress !== undefined) setConsigneeAddress(updated.consigneeAddress);
    if (updated.consigneeGstin !== undefined) setConsigneeGstin(updated.consigneeGstin);
    if (updated.consigneeState !== undefined) setConsigneeState(updated.consigneeState);
    if (updated.consigneeStateCode !== undefined) setConsigneeStateCode(updated.consigneeStateCode);
    if (updated.consigneeDistrict !== undefined) setConsigneeDistrict(updated.consigneeDistrict);

    if (updated.customerName !== undefined) setCustomerName(updated.customerName);
    if (updated.customerPhone !== undefined) setCustomerPhone(updated.customerPhone);
    if (updated.customerAddress !== undefined) setCustomerAddress(updated.customerAddress);
    if (updated.customerGstin !== undefined) setCustomerGstin(updated.customerGstin);
    if (updated.customerState !== undefined) setCustomerState(updated.customerState);
    if (updated.customerStateCode !== undefined) setCustomerStateCode(updated.customerStateCode);

    if (updated.destination !== undefined) setDestination(updated.destination);
    if (updated.motorVehicleNo !== undefined) setMotorVehicleNo(updated.motorVehicleNo);
    if (updated.termsOfDelivery !== undefined) setTermsOfDelivery(updated.termsOfDelivery);
    if (updated.paymentTerms !== undefined) setPaymentTerms(updated.paymentTerms);
    if (updated.buyerOrderNo !== undefined) setBuyerOrderNo(updated.buyerOrderNo);
    if (updated.buyerOrderDate !== undefined) setBuyerOrderDate(updated.buyerOrderDate);

    if (updated.items !== undefined && updated.items.length > 0) {
      setItems(updated.items);
    }
    if (updated.roundLogSlabRates !== undefined) {
      setRoundLogSlabRates(updated.roundLogSlabRates);
    }

    setIsShipToTouched(true);
    isSheetPersistedRef.current = true;
    hasProceededPastStep1Ref.current = true;

    try {
      const current = getCurrentSheetObject();
      const merged = sanitizeAndComputeSheet(
        {
          ...current,
          ...updated,
          items: (updated.items && updated.items.length > 0) ? updated.items : current.items
        },
        user?.id || 'guest'
      );
      dbService.saveDraft(merged);
      const res = await dbService.saveSheet(merged, user?.id || 'guest');
      sheetMetaRef.current = res.sheet;
      loadedSheetIdRef.current = res.sheet.id;
      if (onSaved) {
        onSaved(res.sheet);
      }
      setSaveStatus(res.error ? 'error' : 'saved');
      setErrorMessage(res.error || null);
    } catch (e) {
      console.warn('Sync notice:', e);
      setSaveStatus('error');
    }
  };

  // Persist full invoice snapshot and open customer's WhatsApp chat directly with the Invoice PDF link
  const executeWhatsAppSend = async (targetDigits: string, phoneOverride?: string) => {
    setIsSendingWhatsApp(true);
    persistCurrentCustomer();

    try {
      const { current, exportData } = getFullInvoiceExportData();
      if (phoneOverride) {
        current.customerPhone = phoneOverride;
        exportData.buyerPhone = phoneOverride;
        if (!exportData.consigneePhone) {
          exportData.consigneePhone = phoneOverride;
        }
      }

      // 1. Persist complete invoice snapshot (with proformaExportData) to Supabase + local storage
      // so the direct Invoice PDF link in the WhatsApp message works on the customer's phone immediately
      const sheetWithSnapshot: MeasurementSheet = {
        ...current,
        proformaExportData: {
          ...(current.proformaExportData || {}),
          ...exportData
        }
      };
      dbService.saveDraft(sheetWithSnapshot);
      try {
        const res = await dbService.saveSheet(sheetWithSnapshot, user?.id || 'guest');
        sheetMetaRef.current = res.sheet;
      } catch (saveErr) {
        console.warn('Cloud sync warning before WhatsApp redirect:', saveErr);
      }

      // 2. Construct direct Invoice PDF URL + WhatsApp deep link targeting exact customer number
      const { getInvoiceFilename } = await import('../utils/exportPdf');
      const filename = getInvoiceFilename(current, exportData);
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const invoiceUrl = `${origin}/?invoice=${encodeURIComponent(current.id)}`;
      const invNo = exportData.invoiceNo || 'Invoice';
      const clientName = (customerName || consigneeName || '').trim() || 'Valued Customer';
      const shareCompany = resolveBusinessSettings(businessSettings).companyName;
      const shareMessage =
        `*${shareCompany}*\n` +
        `*Proforma Invoice:* #${invNo}\n` +
        `*Customer:* ${clientName}\n\n` +
        `*View / Download Invoice PDF:*\n${invoiceUrl}\n\n` +
        `Thank you for your business!`;

      const waUrl = `https://wa.me/${targetDigits}?text=${encodeURIComponent(shareMessage)}`;
      setWhatsAppRedirectInfo({ url: waUrl, phone: targetDigits, filename });

      // 3. Redirect directly to the customer's WhatsApp chat (no generic share sheet intercepting the phone number)
      const isMobile = /Android|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || '');
      setTimeout(() => {
        if (isMobile) {
          window.location.href = waUrl;
        } else {
          const opened = window.open(waUrl, '_blank', 'noopener,noreferrer');
          if (!opened) {
            window.location.href = waUrl;
          }
        }
      }, 450);
    } finally {
      setIsSendingWhatsApp(false);
      setIsActionsModalOpen(false);
    }
  };

  const renderWhatsAppRedirectBanner = () =>
    whatsAppRedirectInfo ? (
      <div
        style={{
          marginTop: '0.25rem',
          padding: '0.6rem 0.75rem',
          borderRadius: '8px',
          backgroundColor: '#f0fdf4',
          border: '1.5px solid #86efac',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.35rem'
        }}
      >
        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#166534' }}>
          ✓ Invoice Link Prepared for +{whatsAppRedirectInfo.phone}
        </div>
        <a
          href={whatsAppRedirectInfo.url}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.35rem',
            backgroundColor: '#16a34a',
            color: '#ffffff',
            padding: '0.45rem 0.75rem',
            borderRadius: '6px',
            fontSize: '0.8rem',
            fontWeight: 800,
            textDecoration: 'none'
          }}
        >
          <WhatsAppLogo size={15} /> Open WhatsApp Chat Now &rarr;
        </a>
      </div>
    ) : null;

  // Share Invoice PDF directly to customer's WhatsApp mobile number from Customer Details
  const handleShareWhatsApp = async () => {
    const rawPhone = (customerPhone || consigneePhone || '').trim();
    const digits = extractWhatsAppDigits(rawPhone);

    if (!digits) {
      setWhatsAppPhoneInput(rawPhone);
      setIsWhatsAppModalOpen(true);
      return;
    }

    await executeWhatsAppSend(digits);
  };

  return (
    <>
      {/* On-Screen Calculator Workspace (Hidden during print) */}
      <div className="calc-main-container no-print">

        {/* 1. Header Toolbar (Sheet Title, Status, and Actions Button) */}
        <div className="calc-top-toolbar">
          {/* Left: Sheet Title & Status */}
          <div className="calc-toolbar-title-wrap">
            <input
              type="text"
              value={sheetName}
              onChange={(e) => setSheetName(e.target.value)}
              className="calc-sheet-title-input"
              onFocus={(e) => (e.target.style.borderColor = 'var(--primary-500)')}
              onBlur={(e) => (e.target.style.borderColor = 'transparent')}
              title="Click to rename sheet"
            />

            {/* Auto-Save Status Badge */}
            <div className="calc-toolbar-status" style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
              {isMeasurementMode && (
                <span
                  className="badge"
                  style={{
                    backgroundColor: '#eff6ff',
                    color: '#1d4ed8',
                    border: '1px solid #bfdbfe',
                    fontWeight: 800
                  }}
                >
                  Measurement Sheet • No Price
                </span>
              )}
              {saveStatus === 'saved' && (
                <span className="badge badge-connected" title="All changes automatically saved">
                  <CheckCircle size={11} /> Auto-Saved
                </span>
              )}
              {saveStatus === 'saving' && (
                <span className="badge badge-demo" title="Saving changes automatically...">
                  <Clock size={11} /> Auto-Saving...
                </span>
              )}
              {saveStatus === 'unsaved' && (
                <span className="badge" style={{ backgroundColor: '#f4efe6', color: '#462f20', border: '1px solid #dfd5c7' }}>
                  <Clock size={11} /> Saving...
                </span>
              )}
              {saveStatus === 'error' && (
                <span className="badge badge-connected">
                  <CheckCircle size={11} /> Saved Locally
                </span>
              )}
            </div>
          </div>

          {/* Right: Actions Menu Button (Desktop only; on mobile replaced by bottom-right round button) */}
          <div className="calc-desktop-actions-btn-wrap">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setIsActionsModalOpen(true)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.35rem',
                fontWeight: 700,
                padding: '0.4rem 0.75rem',
                fontSize: '0.82rem'
              }}
              title="Sheet Actions Menu: Save, Invoice, PDF, Print, CSV"
            >
              <SlidersHorizontal size={14} />
              <span>Actions ▾</span>
            </button>
          </div>
        </div>

        {/* Feedback alert */}
        {errorMessage && (
          <div
            style={{
              padding: '0.65rem 0.85rem',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              color: 'var(--danger-400)',
              fontSize: '0.85rem'
            }}
          >
            {errorMessage}
          </div>
        )}

        {/* =========================================================================
            STEP 1: UNIFIED BILL TO SETUP (Top Header holds Sales/Purchase; Bottom Dock holds Sawn/Round)
            ========================================================================= */}
        {currentStep === 1 && (
          <div className="calc-unified-setup-wrap calc-step1-wrap">
            {/* Unified White Form Card */}
            <div className="calc-unified-card" style={{ borderRadius: '20px', gap: '0.52rem' }}>
              {/* 1. Phone Number (Top, Compulsory) */}
              <div style={{ position: 'relative' }}>
                <div className={`calc-icon-field is-soft ${billToPhoneError ? 'has-error' : ''}`}>
                  <span className="calc-icon-field-icon">
                    <Phone size={17} strokeWidth={2.2} />
                  </span>
                  <input
                    ref={billToPhoneInputRef}
                    type="tel"
                    required
                    value={customerPhone}
                    onChange={(e) => handlePhoneInputChange(e.target.value)}
                    onFocus={() => {
                      if (customerPhone.trim().length >= 2) {
                        const digits = customerPhone.replace(/\D/g, '');
                        const all = getAllKnownCustomers();
                        const matches = all.filter((c) => (c.phone || '').replace(/\D/g, '').includes(digits));
                        setPhoneSuggestions(matches);
                        setShowPhoneSuggestions(matches.length > 0);
                      }
                    }}
                    onBlur={() => {
                      setTimeout(() => setShowPhoneSuggestions(false), 250);
                      persistCurrentCustomer();
                    }}
                    placeholder="Phone Number *"
                  />
                </div>
                {billToPhoneError && (
                  <div style={{ color: '#dc2626', fontSize: '0.78rem', fontWeight: 700, marginTop: '0.25rem', paddingLeft: '0.25rem' }}>
                    {billToPhoneError}
                  </div>
                )}
                {showPhoneSuggestions && phoneSuggestions.length > 0 && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      zIndex: 9999,
                      backgroundColor: '#ffffff',
                      border: '1.5px solid #b8a693',
                      borderRadius: '10px',
                      boxShadow: '0 12px 28px rgba(0, 0, 0, 0.22), 0 2px 6px rgba(0, 0, 0, 0.12)',
                      maxHeight: '220px',
                      overflowY: 'auto',
                      marginTop: '4px'
                    }}
                  >
                    <div style={{ padding: '0.35rem 0.65rem', fontSize: '0.72rem', fontWeight: 800, color: '#6b5b4c', backgroundColor: '#faf7f2', borderBottom: '1px solid #e8dfd3' }}>
                      Saved Contacts (Click to auto-fill)
                    </div>
                    {phoneSuggestions.map((c, i) => (
                      <div
                        key={i}
                        onMouseDown={() => handleSelectCustomer(c)}
                        onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f4efe6')}
                        onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#ffffff')}
                        style={{
                          padding: '0.5rem 0.65rem',
                          cursor: 'pointer',
                          backgroundColor: '#ffffff',
                          borderBottom: i < phoneSuggestions.length - 1 ? '1px solid #e8dfd3' : 'none',
                          transition: 'background 0.15s ease'
                        }}
                      >
                        <div style={{ fontWeight: 800, fontSize: '0.85rem', color: '#231710' }}>
                          {c.name}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: '#8a7969', display: 'flex', gap: '0.65rem', marginTop: '0.1rem', flexWrap: 'wrap', fontWeight: 600 }}>
                          {c.phone && <span>📞 {c.phone}</span>}
                          {c.gstin && <span style={{ fontWeight: 700, color: 'var(--primary-700)' }}>GST: {c.gstin}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 2. GST Number (15-digit) + Separate Side Fetch Button */}
              <div>
                <div className="calc-gst-row-split">
                  <div className="calc-icon-field is-soft">
                    <span className="calc-icon-field-icon">
                      <ShieldCheck size={17} strokeWidth={2.2} />
                    </span>
                    <input
                      type="text"
                      value={customerGstin}
                      onChange={(e) => handleCustomerGstinChange(e.target.value)}
                      onBlur={persistCurrentCustomer}
                      maxLength={15}
                      placeholder={customerType === 'b2b' ? '15-Digit GST Number (B2B)' : 'GST Number (15-digit)'}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleSearchGst();
                        }
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="calc-gst-fetch-side-btn"
                    onClick={() => void handleSearchGst()}
                    disabled={isGstSearching || !customerGstin.trim()}
                    title="Fetch GSTIN details"
                  >
                    <Search size={14} />
                    <span>{isGstSearching ? 'Fetching...' : 'Fetch'}</span>
                  </button>
                </div>
                {gstSearchNotice && (
                  <div style={{ marginTop: '0.3rem', paddingLeft: '0.25rem', fontSize: '0.76rem', fontWeight: 800, color: gstSearchNotice.startsWith('✓') ? '#15803d' : '#b45309' }}>
                    {gstSearchNotice}
                  </div>
                )}
              </div>

              {/* 3. Customer / Company Name */}
              <div style={{ position: 'relative' }}>
                <div className="calc-icon-field is-soft">
                  <span className="calc-icon-field-icon">
                    <User size={17} strokeWidth={2.2} />
                  </span>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => handleCustomerNameInputChange(e.target.value)}
                    onFocus={() => {
                      if (customerName.trim().length >= 1) {
                        const all = getAllKnownCustomers();
                        const q = customerName.trim().toLowerCase();
                        const matches = all.filter((c) => c.name.toLowerCase().includes(q));
                        setCustomerSuggestions(matches);
                        setShowCustomerSuggestions(matches.length > 0);
                      }
                    }}
                    onBlur={() => {
                      setTimeout(() => setShowCustomerSuggestions(false), 250);
                      persistCurrentCustomer();
                    }}
                    autoComplete="off"
                    placeholder={customerType === 'b2b' ? 'Company / Firm Name' : 'Customer Name'}
                  />
                </div>
                {showCustomerSuggestions && customerSuggestions.length > 0 && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      zIndex: 9999,
                      backgroundColor: '#ffffff',
                      border: '1.5px solid #b8a693',
                      borderRadius: '10px',
                      boxShadow: '0 12px 28px rgba(0, 0, 0, 0.22), 0 2px 6px rgba(0, 0, 0, 0.12)',
                      maxHeight: '220px',
                      overflowY: 'auto',
                      marginTop: '4px'
                    }}
                  >
                    <div style={{ padding: '0.35rem 0.65rem', fontSize: '0.72rem', fontWeight: 800, color: '#6b5b4c', backgroundColor: '#faf7f2', borderBottom: '1px solid #e8dfd3' }}>
                      {customerType === 'b2b' ? 'Saved Companies (Click to auto-fill)' : 'Saved Customers (Click to auto-fill)'}
                    </div>
                    {customerSuggestions.map((c, i) => (
                      <div
                        key={i}
                        onMouseDown={() => handleSelectCustomer(c)}
                        onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f4efe6')}
                        onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#ffffff')}
                        style={{
                          padding: '0.5rem 0.65rem',
                          cursor: 'pointer',
                          backgroundColor: '#ffffff',
                          borderBottom: i < customerSuggestions.length - 1 ? '1px solid #e8dfd3' : 'none',
                          transition: 'background 0.15s ease'
                        }}
                      >
                        <div style={{ fontWeight: 800, fontSize: '0.85rem', color: '#231710' }}>
                          {c.name}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: '#8a7969', display: 'flex', gap: '0.65rem', marginTop: '0.1rem', flexWrap: 'wrap', fontWeight: 600 }}>
                          {c.phone && <span>📞 {c.phone}</span>}
                          {c.gstin && <span style={{ fontWeight: 700, color: 'var(--primary-700)' }}>GST: {c.gstin}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 4. Address / Delivery Site + Inline Edit Ship To Pill */}
              <div className="calc-icon-field is-soft is-textarea" style={{ position: 'relative' }}>
                <span className="calc-icon-field-icon">
                  <MapPin size={17} strokeWidth={2.2} />
                </span>
                <textarea
                  rows={2}
                  value={customerAddress}
                  onChange={(e) => setCustomerAddress(e.target.value)}
                  onBlur={persistCurrentCustomer}
                  placeholder="Address / Delivery Site"
                  style={{ paddingRight: '5.1rem' }}
                />
                <button
                  type="button"
                  className="calc-inline-shipto-pill"
                  onClick={() => {
                    if (!validateBillToPhone()) return;
                    persistCurrentCustomer();
                    if (!isShipToTouched) {
                      syncShipToFromBillTo();
                    }
                    if (!sheetToEdit && !isSheetPersistedRef.current && !hasProceededPastStep1Ref.current) {
                      setInvoiceStartedAt(new Date().toISOString());
                    }
                    hasProceededPastStep1Ref.current = true;
                    setCurrentStep(4);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                >
                  <Edit3 size={11} />
                  <span>Ship To</span>
                </button>
              </div>

              {/* 5. District & State (2 Columns below Address) */}
              <div className="calc-toggle-pair">
                <div className="calc-icon-field is-soft">
                  <span className="calc-icon-field-icon">
                    <Building size={16} strokeWidth={2.2} />
                  </span>
                  <input
                    type="text"
                    value={billToDistrict}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBillToDistrict(val);
                      if (val.trim()) {
                        setDestination(val.trim().toUpperCase());
                      } else {
                        setDestination((customerState || 'Karnataka').trim() || 'Karnataka');
                      }
                      if (!isShipToTouched) {
                        setConsigneeDistrict(val);
                      }
                    }}
                    onBlur={persistCurrentCustomer}
                    placeholder="District"
                  />
                </div>

                <div className="calc-icon-field is-soft">
                  <span className="calc-icon-field-icon">
                    <Truck size={16} strokeWidth={2.2} />
                  </span>
                  <input
                    type="text"
                    value={customerState}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomerState(val);
                      if (!billToDistrict.trim()) {
                        setDestination(val.trim() || 'Karnataka');
                      }
                      const matchedEntry = Object.entries(INDIAN_GST_STATES).find(
                        ([, name]) => name.toLowerCase() === val.trim().toLowerCase()
                      );
                      if (matchedEntry) {
                        setCustomerStateCode(matchedEntry[0]);
                      }
                    }}
                    onBlur={persistCurrentCustomer}
                    placeholder="State"
                  />
                </div>
              </div>

              {/* 6. Date Input */}
              <div className="calc-icon-field is-soft">
                <span className="calc-icon-field-icon">
                  <Calendar size={17} strokeWidth={2.2} />
                </span>
                <input
                  type="date"
                  value={measurementDate}
                  onChange={(e) => setMeasurementDate(e.target.value)}
                  aria-label="Date"
                />
              </div>

              {/* Subtle B2C / B2B & Optional Ref Number Toggle Strip */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.05rem 0.2rem 0' }}>
                <span style={{ fontSize: '0.7rem', fontWeight: 800, color: customerType === 'b2b' ? '#231710' : '#8a7969' }}>
                  {customerType === 'b2b' ? '✓ BILL TO (B2B GST)' : 'BILL TO (B2C)'}
                </span>
                <button
                  type="button"
                  onClick={() => setIsExtraBillToOpen((prev) => !prev)}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    fontSize: '0.7rem',
                    fontWeight: 800,
                    color: '#6b5b4c',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.2rem',
                    cursor: 'pointer'
                  }}
                >
                  <span>{referenceNumber}</span>
                  <ChevronDown
                    size={13}
                    style={{
                      transform: isExtraBillToOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                      transition: 'transform 0.15s ease'
                    }}
                  />
                </button>
              </div>

              {isExtraBillToOpen && (
                <div style={{ paddingTop: '0.25rem', borderTop: '1px dashed #dfd5c7' }}>
                  <div className="calc-icon-field is-soft" style={{ minHeight: '38px' }}>
                    <span className="calc-icon-field-icon">
                      <Hash size={14} />
                    </span>
                    <input
                      type="text"
                      value={referenceNumber}
                      onChange={(e) => setReferenceNumber(e.target.value)}
                      placeholder="REF-"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* =========================================================================
            STEP 4: CONSIGNEE (SHIP TO) DETAILS (UNIFIED UI MATCHING BILL TO)
            ========================================================================= */}
        {currentStep === 4 && (
          <div className="calc-unified-setup-wrap">
            {/* Top Bar: SHIP TO pill & Copy / Clear actions */}
            <div className="calc-unified-top-bar">
              <span className={`calc-billto-pill ${customerType === 'b2b' ? 'is-b2b' : ''}`} style={{ cursor: 'default' }}>
                SHIP TO ({customerType.toUpperCase()})
              </span>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="calc-gst-inline-fetch"
                  onClick={() => {
                    setConsigneeName(customerName);
                    setConsigneePhone(customerPhone);
                    setConsigneeAddress(customerAddress);
                    setConsigneeGstin(customerGstin);
                    setConsigneeDistrict(billToDistrict);
                    if (billToDistrict.trim()) {
                      setDestination(billToDistrict.trim().toUpperCase());
                    }
                    setConsigneeStateCode(customerStateCode || '29');
                    setConsigneeState(customerState || destination || 'Karnataka');
                    setIsShipToTouched(true);
                    setShipToCopyNotice('✓ Copied from Bill To');
                    setTimeout(() => setShipToCopyNotice(null), 2500);
                  }}
                  style={{ padding: '0.42rem 0.85rem', borderRadius: '10px', fontSize: '0.78rem' }}
                >
                  <FileText size={13} />
                  <span>Copy from Bill To</span>
                </button>

                {(consigneeName || consigneePhone || consigneeAddress || consigneeGstin || consigneeDistrict) && (
                  <button
                    type="button"
                    className="calc-b2b-hint-pill"
                    onClick={() => {
                      setConsigneeName('');
                      setConsigneePhone('');
                      setConsigneeAddress('');
                      setConsigneeGstin('');
                      setConsigneeDistrict('');
                      setConsigneeStateCode('');
                      setConsigneeState('');
                      setShipToGstNotice(null);
                      setIsShipToTouched(false);
                    }}
                    style={{ cursor: 'pointer' }}
                  >
                    ✕ Clear
                  </button>
                )}
              </div>
            </div>

            {shipToCopyNotice && (
              <div style={{ padding: '0.42rem 0.75rem', background: '#dcfce7', color: '#15803d', borderRadius: '10px', fontSize: '0.78rem', fontWeight: 800 }}>
                {shipToCopyNotice}
              </div>
            )}

            {/* Unified White Form Card (matching Bill To layout) */}
            <div className="calc-unified-card">
              {/* 1. Phone Number */}
              <div className="calc-icon-field">
                <span className="calc-icon-field-icon">
                  <Phone size={18} strokeWidth={2.2} />
                </span>
                <input
                  type="tel"
                  value={consigneePhone}
                  onChange={(e) => {
                    setIsShipToTouched(true);
                    setConsigneePhone(e.target.value.replace(/[^0-9+ ]/g, ''));
                  }}
                  placeholder="Phone Number"
                />
              </div>

              {/* 2. GST Number (Optional + Live GSTIN Fetch) */}
              <div>
                <div className="calc-icon-field">
                  <span className="calc-icon-field-icon">
                    <ShieldCheck size={18} strokeWidth={2.2} />
                  </span>
                  <input
                    type="text"
                    value={consigneeGstin}
                    onChange={(e) => {
                      setIsShipToTouched(true);
                      const prevVal = sanitizeGstinInput(consigneeGstin);
                      const val = sanitizeGstinInput(e.target.value);
                      setConsigneeGstin(val);
                      if (val.length >= 2) {
                        const code = val.slice(0, 2);
                        if (INDIAN_GST_STATES[code]) {
                          setConsigneeState(INDIAN_GST_STATES[code]);
                          setConsigneeStateCode(code);
                        }
                      }
                      if (val.length === 15 && val !== prevVal) {
                        void handleSearchConsigneeGst(val);
                      }
                    }}
                    maxLength={15}
                    placeholder={customerType === 'b2b' ? '15-Digit GST Number' : 'GST Number (Optional)'}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSearchConsigneeGst();
                      }
                    }}
                  />
                  {consigneeGstin.trim().length > 0 && (
                    <button
                      type="button"
                      className="calc-gst-inline-fetch"
                      onClick={() => void handleSearchConsigneeGst()}
                      disabled={isShipToGstSearching}
                      title="Fetch GSTIN details"
                    >
                      <Search size={13} />
                      <span>{isShipToGstSearching ? 'Fetching...' : 'Fetch'}</span>
                    </button>
                  )}
                </div>
                {shipToGstNotice && (
                  <div style={{ marginTop: '0.3rem', paddingLeft: '0.25rem', fontSize: '0.78rem', fontWeight: 800, color: shipToGstNotice.startsWith('✓') ? '#15803d' : '#b45309' }}>
                    {shipToGstNotice}
                  </div>
                )}
              </div>

              {/* 3. Receiving Person / Company Name */}
              <div className="calc-icon-field">
                <span className="calc-icon-field-icon">
                  <User size={18} strokeWidth={2.2} />
                </span>
                <input
                  type="text"
                  value={consigneeName}
                  onChange={(e) => {
                    setIsShipToTouched(true);
                    setConsigneeName(e.target.value);
                  }}
                  placeholder={customerType === 'b2b' ? 'Receiving Company / Firm Name' : 'Receiving Person / Customer Name'}
                />
              </div>

              {/* 4. Delivery Site / Shipping Address */}
              <div className="calc-icon-field is-textarea">
                <span className="calc-icon-field-icon">
                  <MapPin size={18} strokeWidth={2.2} />
                </span>
                <textarea
                  rows={2}
                  value={consigneeAddress}
                  onChange={(e) => {
                    setIsShipToTouched(true);
                    setConsigneeAddress(e.target.value);
                  }}
                  placeholder="Delivery Site / Shipping Address"
                />
              </div>

              {/* 5. District & State (2 Columns below Address) */}
              <div className="calc-toggle-pair">
                <div className="calc-icon-field">
                  <span className="calc-icon-field-icon">
                    <Building size={17} strokeWidth={2.2} />
                  </span>
                  <input
                    type="text"
                    value={consigneeDistrict}
                    onChange={(e) => {
                      setIsShipToTouched(true);
                      setConsigneeDistrict(e.target.value);
                      if (e.target.value.trim()) setDestination(e.target.value.trim().toUpperCase());
                    }}
                    placeholder="District"
                  />
                </div>

                <div className="calc-icon-field">
                  <span className="calc-icon-field-icon">
                    <Truck size={17} strokeWidth={2.2} />
                  </span>
                  <input
                    type="text"
                    value={consigneeState}
                    onChange={(e) => {
                      const val = e.target.value;
                      setIsShipToTouched(true);
                      setConsigneeState(val);
                      const matchedEntry = Object.entries(INDIAN_GST_STATES).find(
                        ([, name]) => name.toLowerCase() === val.trim().toLowerCase()
                      );
                      if (matchedEntry) {
                        setConsigneeStateCode(matchedEntry[0]);
                      }
                    }}
                    placeholder="State"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* =========================================================================
            STEP 6: TIMBER CALCULATOR (CUT LOGS vs ROUND LOGS)
            ========================================================================= */}
        {currentStep === 6 && (
          logType === 'round' ? (
            roundLogStage === 'entry' ? (
              <RoundLogTable
                key={sheetId}
                sheetId={sheetId}
                items={roundLogItems}
                outputUnit={roundLogOutputUnit}
                inputUnit={roundLogInputUnit}
                onChange={(newItems) => {
                  const withRates = newItems.map(item => {
                    const w = (item.woodType || 'Mahagony').trim().toUpperCase();
                    const s = item.slabId || 'upto_23';
                    const key = `${w}__${s}`;
                    let r = roundLogSlabRates[key];
                    if (r === undefined) {
                      const foundKey = Object.keys(roundLogSlabRates).find(k => k.trim().toUpperCase() === key);
                      r = foundKey ? roundLogSlabRates[foundKey] : (typeof item.rate === 'number' ? item.rate : 0);
                    }
                    const activeVol = roundLogOutputUnit === 'CFT' ? (item.cft || item.volume) : (item.cbm || item.volume);
                    const amt = r > 0 ? Math.round(activeVol * r * 100) / 100 : (item.amount || 0);
                    return { ...item, rate: r, amount: amt };
                  });
                  setRoundLogItems(withRates);
                }}
                onOutputUnitChange={handleSwitchRoundLogOutputUnit}
                onInputUnitChange={(inU) => setRoundLogInputUnit(inU)}
                customerName={customerName}
                onNewSheet={() => {
                  if (roundLogItems.length > 0 && !window.confirm('Start a new clean sheet?')) return;
                  handleNewCleanSheet('round', sheetMode);
                }}
              />
            ) : roundLogStage === 'sorting' ? (
              <RoundLogGirthSorting
                items={roundLogItems}
                outputUnit={roundLogOutputUnit}
                inputUnit={roundLogInputUnit}
                customerName={customerName}
                onNewSheet={() => {
                  if (roundLogItems.length > 0 && !window.confirm('Start a new clean sheet?')) return;
                  handleNewCleanSheet('round', sheetMode);
                }}
              />
            ) : !isMeasurementMode ? (
              <RoundLogSlabPricing
                items={roundLogItems}
                outputUnit={roundLogOutputUnit}
                inputUnit={roundLogInputUnit}
                slabRates={roundLogSlabRates}
                onSlabRateChange={(woodType, slabId, rate) => {
                  const normW = woodType.trim().toUpperCase();
                  const key = `${normW}__${slabId}`;
                  const nextRates = { ...roundLogSlabRates, [key]: rate };
                  setRoundLogSlabRates(nextRates);

                  const updated = roundLogItems.map(item => {
                    const w = (item.woodType || 'Mahagony').trim().toUpperCase();
                    if (w === normW && item.slabId === slabId) {
                      const activeVol = roundLogOutputUnit === 'CFT' ? (item.cft || item.volume) : (item.cbm || item.volume);
                      const amt = rate > 0 ? Math.round(activeVol * rate * 100) / 100 : 0;
                      return { ...item, rate, amount: amt };
                    }
                    return item;
                  });
                  setRoundLogItems(updated);
                }}
                customerName={customerName}
                onNewSheet={() => {
                  if (roundLogItems.length > 0 && !window.confirm('Start a new clean sheet?')) return;
                  handleNewCleanSheet('round', sheetMode);
                }}
              />
            ) : null
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div className="card calc-table-card" style={{ padding: '0.85rem' }}>
                <div className="calc-step2-top-summary" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem', flexWrap: 'wrap', gap: '0.4rem' }}>
                  <div className="calc-step2-title-block">
                    <h3 style={{ fontSize: '1.15rem', margin: 0, color: 'var(--text-main)', fontWeight: 800 }}>
                      Timber Measurement Daily Tally
                    </h3>
                    <p style={{ margin: '0.15rem 0 0', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                      Customer: <strong>{customerName || 'Direct Cash Buyer'}</strong> &bull; CFT = (L &times; W &times; T &times; Pcs) &divide; 144
                    </p>
                  </div>

                  <div className="calc-step2-actions-block" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', width: '100%', justifyContent: 'space-between' }}>
                    <span className="badge calc-step2-total-badge" style={{ backgroundColor: 'var(--primary-100)', color: 'var(--primary-800)', border: '1px solid var(--primary-200)', fontSize: '0.74rem', padding: '0.22rem 0.5rem', fontWeight: 800, whiteSpace: 'nowrap' }}>
                      <span className="mobile-hide">{customerName ? `${customerName} • ` : ''}</span>
                      {isMeasurementMode
                        ? `Total: ${formatValue(totals.totalCft, 3)} CFT • ${totals.totalPieces} Pcs`
                        : `Total: ${formatValue(totals.totalCft, 3)} CFT • ₹ ${formatIndianCurrency(totals.totalAmount || 0)}`}
                    </span>

                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        if (items.length > 0 && !window.confirm('Start a new clean sheet?')) return;
                        handleNewCleanSheet('cut', sheetMode);
                      }}
                      style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.74rem', fontWeight: 700, padding: '0.22rem 0.55rem', whiteSpace: 'nowrap' }}
                    >
                      <FilePlus size={13} color="var(--primary-600)" />
                      <span className="mobile-hide">{isMeasurementMode ? 'New Measurement Sheet' : 'New Sheet'}</span>
                      <span className="mobile-show">New</span>
                    </button>
                  </div>
                </div>

                {/* Measurement Table with Wood Species Dropdown & Rapid Row Entry */}
                <MeasurementTable
                  key={sheetId}
                  sheetId={sheetId}
                  items={items}
                  onChange={(newItems) => setItems(newItems)}
                  sqftConvention={businessSettings?.sqftFormulaType}
                  defaultRate={isMeasurementMode ? 0 : ratePerCft}
                  hidePricing={isMeasurementMode}
                />
              </div>
            </div>
          )
        )}

        {/* =========================================================================
            STEP 7: CHARGES, CONFIRM / ENQUIRY, INLINE DISCOUNT/ADVANCE & ACTION STRIP
            ========================================================================= */}
        {currentStep === 7 && (
          <div className="calc-unified-setup-wrap">
            {/* Compact Horizontal Charges List + GST Row */}
            <div className="calc-charge-list-card">
              {/* 1. Planing & Milling */}
              <div className="calc-charge-row">
                <div className="calc-charge-row-label">
                  <span className="calc-charge-row-title">Plaining &amp; Milling</span>
                  <span className="calc-charge-row-sub">
                    {activeTotalVolume > 0 ? activeTotalVolume.toFixed(3) : '0.000'} {activeVolumeUnit}
                    {planingCharges > 0 ? ` = ₹${formatIndianCurrency(planingCharges)}` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  className="calc-charge-unit-pill"
                  onClick={() => setPlaningInputMode((prev) => (prev === 'rate' ? 'total' : 'rate'))}
                  title="Switch between Rate per unit and Total amount"
                >
                  {planingInputMode === 'rate' ? `${activeVolumeUnit} ⇄` : '₹ Total ⇄'}
                </button>
                <div className="calc-charge-input-pill">
                  <span>₹</span>
                  {planingInputMode === 'rate' ? (
                    <input
                      type="number"
                      step="any"
                      placeholder="0"
                      value={planingRatePerCft === 0 ? '' : planingRatePerCft}
                      onChange={(e) => {
                        const rate = Math.max(0, parseFloat(e.target.value) || 0);
                        setPlaningRatePerCft(rate);
                        setPlaningCharges(Math.round(activeTotalVolume * rate * 100) / 100);
                      }}
                    />
                  ) : (
                    <input
                      type="number"
                      placeholder="0"
                      value={planingCharges === 0 ? '' : planingCharges}
                      onChange={(e) => {
                        const val = Math.max(0, Number(e.target.value) || 0);
                        setPlaningCharges(val);
                        if (activeTotalVolume > 0 && val > 0) {
                          setPlaningRatePerCft(Math.round((val / activeTotalVolume) * 100) / 100);
                        } else if (val === 0) {
                          setPlaningRatePerCft(0);
                        }
                      }}
                    />
                  )}
                </div>
              </div>

              {/* 2. Carpentry */}
              <div className="calc-charge-row">
                <div className="calc-charge-row-label">
                  <span className="calc-charge-row-title">Carpentry</span>
                </div>
                <div className="calc-charge-input-pill">
                  <span>₹</span>
                  <input
                    type="number"
                    placeholder="0"
                    value={carpentryCharges === 0 ? '' : carpentryCharges}
                    onChange={(e) => setCarpentryCharges(Math.max(0, Number(e.target.value) || 0))}
                  />
                </div>
              </div>

              {/* 3. Transportation */}
              <div className="calc-charge-row">
                <div className="calc-charge-row-label">
                  <span className="calc-charge-row-title">Transportation</span>
                </div>
                <div className="calc-charge-input-pill">
                  <span>₹</span>
                  <input
                    type="number"
                    placeholder="0"
                    value={transportationCharges === 0 ? '' : transportationCharges}
                    onChange={(e) => setTransportationCharges(Math.max(0, Number(e.target.value) || 0))}
                  />
                </div>
              </div>

              {/* 4. Other charges */}
              <div className="calc-charge-row">
                <div className="calc-charge-row-label">
                  <span className="calc-charge-row-title">Other charges</span>
                </div>
                <div className="calc-charge-input-pill">
                  <span>₹</span>
                  <input
                    type="number"
                    placeholder="0"
                    value={otherCharges === 0 ? '' : otherCharges}
                    onChange={(e) => setOtherCharges(Math.max(0, Number(e.target.value) || 0))}
                  />
                </div>
              </div>

              {/* 5. GST Taxable Base | GST % | GST Amount */}
              {(() => {
                const isGstActive = customGstTaxableAmount > 0;
                const previewBase = subtotalWithCharges > 0 ? Math.round(subtotalWithCharges) : 0;
                const previewGstAmount = Math.round((previewBase * ((gstPercent || 0) / 100)) * 100) / 100;
                const formattedPreviewGst = Number.isInteger(previewGstAmount)
                  ? String(previewGstAmount)
                  : previewGstAmount.toFixed(2);
                const formattedActiveGst = Number.isInteger(gstAmount)
                  ? String(gstAmount)
                  : gstAmount.toFixed(2);
                const gstRateOptions = Array.from(new Set([5, 12, 18, 28, gstPercent].filter((v) => v > 0))).sort(
                  (a, b) => a - b
                );
                return (
                  <div className="calc-gst-summary-row">
                    <label className={`calc-gst-field-box ${isGstActive ? 'active' : ''}`}>
                      <span className="calc-gst-field-label">Taxable Base</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        placeholder={previewBase > 0 ? String(previewBase) : '0'}
                        value={customGstTaxableAmount === 0 ? '' : customGstTaxableAmount}
                        onChange={(e) => {
                          setGstAmountDraft(null);
                          setCustomGstTaxableAmount(Math.max(0, Number(e.target.value) || 0));
                        }}
                      />
                    </label>

                    <div className={`calc-gst-rate-select-wrap ${isGstActive ? 'active' : ''}`} title={`GST Rate: ${gstPercent}%`}>
                      <select
                        aria-label="GST Rate"
                        value={gstPercent}
                        onChange={(e) => {
                          setGstAmountDraft(null);
                          setGstPercent(Math.max(0, Number(e.target.value) || 0));
                        }}
                      >
                        {gstRateOptions.map((rate) => (
                          <option key={rate} value={rate}>
                            {rate}%
                          </option>
                        ))}
                      </select>
                      <span className="calc-gst-rate-chevron" aria-hidden="true">▾</span>
                    </div>

                    <label className={`calc-gst-amount-box ${isGstActive ? 'active' : ''}`}>
                      <span className="calc-gst-amount-rupee">₹</span>
                      <div className="calc-gst-amount-text">
                        <span className="calc-gst-field-label">GST</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="any"
                          aria-label="GST Amount"
                          className="calc-gst-amount-input"
                          placeholder={formattedPreviewGst}
                          value={gstAmountDraft !== null ? gstAmountDraft : isGstActive ? formattedActiveGst : ''}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setGstAmountDraft(raw);
                            const enteredGst = Math.max(0, parseFloat(raw) || 0);
                            if (raw.trim() === '' || enteredGst === 0) {
                              setCustomGstTaxableAmount(0);
                            } else if (gstPercent > 0) {
                              const derivedBase = Math.round(((enteredGst * 100) / gstPercent) * 100) / 100;
                              setCustomGstTaxableAmount(derivedBase);
                            }
                          }}
                          onBlur={() => setGstAmountDraft(null)}
                        />
                      </div>
                    </label>
                  </div>
                );
              })()}

              {/* 6. Total */}
              <div className="calc-charge-total-row">
                <span className="calc-charge-row-title">Total</span>
                <div className="calc-charge-total-pill">
                  <span>₹</span>
                  <strong>{formatIndianCurrency(totalBeforeDiscount)}</strong>
                </div>
              </div>
            </div>

            {/* Enquiry & Confirm / Confirmed Buttons Row */}
            <div className="calc-toggle-pair">
              <button
                type="button"
                disabled={isFinalizingStatus}
                className="calc-toggle-btn"
                style={{ minHeight: '44px', fontSize: '0.94rem' }}
                onClick={() => void handleFinalizeSheetStatus(false)}
              >
                <Clock size={16} />
                <span>Enquiry</span>
              </button>

              <button
                type="button"
                disabled={isFinalizingStatus}
                className={`calc-toggle-btn ${isConfirmSectionOpen ? 'active' : ''}`}
                style={{ minHeight: '44px', fontSize: '0.94rem' }}
                onClick={() => void handleFinalizeSheetStatus(true)}
              >
                <CheckCircle size={16} />
                <span>{isConfirmSectionOpen ? 'Confirmed' : 'Confirm'}</span>
              </button>
            </div>

            {/* Expanded Confirmed Panel: To Pay / Discount, Advance & Balance Due, Save Bill */}
            {isConfirmSectionOpen && (
              <div ref={confirmSectionRef} className="calc-confirmed-panel">
                {/* Discount Toggle + Amount Input */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.45rem' }}>
                  <div style={{ display: 'inline-flex', borderRadius: '9px', border: '1px solid #dfd5c7', overflow: 'hidden', background: '#faf7f2', flexShrink: 0 }}>
                    <button
                      type="button"
                      onClick={() => {
                        setDiscountMode('target_payable');
                        setDiscountType('rupees');
                        if (discountAmount > 0) {
                          setTargetPayableAmount(String(Math.max(0, Math.round((totalBeforeDiscount - discountAmount) * 100) / 100)));
                        }
                      }}
                      style={{
                        padding: '0.3rem 0.65rem',
                        fontSize: '0.76rem',
                        fontWeight: 800,
                        background: discountMode === 'target_payable' ? 'linear-gradient(180deg, #462f20 0%, #231710 100%)' : 'transparent',
                        color: discountMode === 'target_payable' ? '#ffffff' : '#462f20',
                        border: 'none',
                        cursor: 'pointer'
                      }}
                    >
                      To Pay
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDiscountMode('rupees');
                        setDiscountType('rupees');
                        setDiscountValue(discountAmount);
                      }}
                      style={{
                        padding: '0.3rem 0.65rem',
                        fontSize: '0.76rem',
                        fontWeight: 800,
                        background: discountMode === 'rupees' ? 'linear-gradient(180deg, #462f20 0%, #231710 100%)' : 'transparent',
                        color: discountMode === 'rupees' ? '#ffffff' : '#462f20',
                        border: 'none',
                        borderLeft: '1px solid #dfd5c7',
                        cursor: 'pointer'
                      }}
                    >
                      Discount
                    </button>
                  </div>

                  <div className="calc-charge-input-pill" style={{ flex: 1, maxWidth: '175px' }}>
                    <span>₹</span>
                    {discountMode === 'target_payable' ? (
                      <input
                        type="number"
                        value={targetPayableAmount}
                        placeholder="Final amount"
                        onChange={(e) => {
                          const val = e.target.value;
                          setTargetPayableAmount(val);
                          if (val && !isNaN(Number(val))) {
                            const num = Number(val);
                            if (num < totalBeforeDiscount) {
                              setDiscountValue(Math.max(0, Math.round((totalBeforeDiscount - num) * 100) / 100));
                            } else {
                              setDiscountValue(0);
                            }
                          } else {
                            setDiscountValue(0);
                          }
                        }}
                      />
                    ) : (
                      <input
                        type="number"
                        value={discountValue === 0 ? '' : discountValue}
                        placeholder="Discount ₹"
                        onChange={(e) => setDiscountValue(Math.max(0, Number(e.target.value) || 0))}
                      />
                    )}
                  </div>
                </div>

                {/* Payable Summary Row */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.84rem', padding: '0.1rem 0.15rem' }}>
                  <span style={{ color: '#6b5b4c', fontWeight: 700 }}>
                    Payable
                    {discountAmount > 0 && (
                      <span style={{ fontSize: '0.72rem', color: '#15803d', fontWeight: 800, marginLeft: '0.35rem' }}>
                        (-₹{formatIndianCurrency(discountAmount)})
                      </span>
                    )}
                  </span>
                  <strong style={{ fontSize: '0.98rem', fontWeight: 900, color: '#231710' }}>
                    ₹{formatIndianCurrency(finalGrandTotal)}
                  </strong>
                </div>

                {/* 3-Card Payment Status Selector: Full Paid | Advance | Credit */}
                <div className="calc-pay-mode-grid">
                  <button
                    type="button"
                    className={`calc-pay-mode-card is-full ${paymentMode === 'full' ? 'active' : ''}`}
                    onClick={() => {
                      setPaymentMode('full');
                      setAdvanceAmount(0);
                      setSplitValidationError(null);
                    }}
                  >
                    <span className="calc-pay-mode-dot" />
                    <strong>Full Paid</strong>
                    <span>Cash / UPI</span>
                  </button>

                  <button
                    type="button"
                    className={`calc-pay-mode-card is-advance ${paymentMode === 'advance' ? 'active' : ''}`}
                    onClick={() => {
                      setPaymentMode('advance');
                      setSplitValidationError(null);
                    }}
                  >
                    <span className="calc-pay-mode-dot" />
                    <strong>Advance</strong>
                    <span>Part paid</span>
                  </button>

                  <button
                    type="button"
                    className={`calc-pay-mode-card is-credit ${paymentMode === 'credit' ? 'active' : ''}`}
                    onClick={() => {
                      setPaymentMode('credit');
                      setAdvanceAmount(0);
                      setPaymentSplit({ ...EMPTY_PAYMENT_SPLIT });
                      setSplitValidationError(null);
                    }}
                  >
                    <span className="calc-pay-mode-dot" />
                    <strong>Credit</strong>
                    <span>Pay later</span>
                  </button>
                </div>

                {/* Paid By Method Pills (Cash | UPI | Bank | Split) when Full Paid or Advance */}
                {(paymentMode === 'full' || paymentMode === 'advance') && (
                  <div className="calc-paid-by-row">
                    <span className="calc-paid-by-label">Paid by</span>
                    <div className="calc-paid-by-pills">
                      {([
                        { key: 'cash', label: 'Cash' },
                        { key: 'upi', label: 'UPI' },
                        { key: 'bank', label: 'Bank' },
                        { key: 'split', label: 'Split' }
                      ] as const).map(({ key, label }) => (
                        <button
                          key={key}
                          type="button"
                          className={`calc-paid-by-pill ${paymentMethod === key ? 'active' : ''}`}
                          onClick={() => {
                            if (paymentMode === 'advance' && paymentMethod === 'split' && key !== 'split' && splitEnteredTotal > 0) {
                              setAdvanceAmount(splitEnteredTotal);
                            }
                            setPaymentMethod(key);
                            setSplitValidationError(null);
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Split Payment Breakdown Card (Cash + UPI + Bank) */}
                {(paymentMode === 'full' || paymentMode === 'advance') && paymentMethod === 'split' && (
                  <div className="calc-split-card">
                    {([
                      { key: 'cash', label: 'Cash', dotClass: 'is-cash' },
                      { key: 'upi', label: 'UPI', dotClass: 'is-upi' },
                      { key: 'bank', label: 'Bank', dotClass: 'is-bank' }
                    ] as const).map(({ key, label, dotClass }) => {
                      const val = paymentSplit[key] || 0;
                      return (
                        <div key={key} className="calc-split-row">
                          <span className="calc-split-label">
                            <span className={`calc-split-dot ${dotClass}`} />
                            {label}
                          </span>
                          <div className="calc-split-input-pill">
                            <span>₹</span>
                            <input
                              type="number"
                              inputMode="decimal"
                              min="0"
                              step="any"
                              value={val === 0 ? '' : val}
                              placeholder="0"
                              onChange={(e) => {
                                const parsed = Math.max(0, Number(e.target.value) || 0);
                                const nextSplit = { ...paymentSplit, [key]: parsed };
                                setPaymentSplit(nextSplit);
                                if (paymentMode === 'advance') {
                                  const nextSum = Math.round(((nextSplit.cash || 0) + (nextSplit.upi || 0) + (nextSplit.bank || 0)) * 100) / 100;
                                  setAdvanceAmount(nextSum);
                                }
                                setSplitValidationError(null);
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}

                    {/* Live Split Match / Difference Notice */}
                    {paymentMode === 'full' ? (
                      splitRemainingDiff > 0.01 ? (
                        <div className="calc-split-notice is-warn">
                          ₹{formatIndianCurrency(splitRemainingDiff)} still to enter (Cash + UPI + Bank must equal ₹{formatIndianCurrency(finalGrandTotal)})
                        </div>
                      ) : splitRemainingDiff < -0.01 ? (
                        <div className="calc-split-notice is-error">
                          ₹{formatIndianCurrency(Math.abs(splitRemainingDiff))} extra entered (Cash + UPI + Bank must equal ₹{formatIndianCurrency(finalGrandTotal)})
                        </div>
                      ) : finalGrandTotal > 0 ? (
                        <div className="calc-split-notice is-ok">
                          ✓ Split matched (Cash + UPI + Bank = ₹{formatIndianCurrency(finalGrandTotal)})
                        </div>
                      ) : null
                    ) : splitEnteredTotal > finalGrandTotal + 0.01 ? (
                      <div className="calc-split-notice is-error">
                        ₹{formatIndianCurrency(splitEnteredTotal - finalGrandTotal)} over Payable (Advance split cannot exceed ₹{formatIndianCurrency(finalGrandTotal)})
                      </div>
                    ) : splitEnteredTotal > 0 ? (
                      <div className="calc-split-notice is-ok">
                        ✓ Advance split: ₹{formatIndianCurrency(splitEnteredTotal)} • Balance due ₹{formatIndianCurrency(remainingPayableAmount)}
                      </div>
                    ) : (
                      <div className="calc-split-notice is-warn">
                        Enter Cash, UPI &amp; Bank amounts received for Advance
                      </div>
                    )}
                  </div>
                )}

                {/* Advance Paid Input (shown when Advance / Part paid is active with single payment method) */}
                {paymentMode === 'advance' && paymentMethod !== 'split' && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#231710' }}>
                      Advance Paid
                      {advanceAmount > 0 && (
                        <button
                          type="button"
                          onClick={() => setAdvanceAmount(0)}
                          style={{ background: 'none', border: 'none', color: '#dc2626', fontSize: '0.7rem', fontWeight: 800, marginLeft: '0.4rem', cursor: 'pointer' }}
                        >
                          Clear
                        </button>
                      )}
                    </span>
                    <div className="calc-charge-input-pill" style={{ width: '145px' }}>
                      <span>₹</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="any"
                        value={advanceAmount === 0 ? '' : advanceAmount}
                        placeholder="0"
                        onChange={(e) => setAdvanceAmount(Math.max(0, Number(e.target.value) || 0))}
                      />
                    </div>
                  </div>
                )}

                {/* 2-Column Received & Balance Due Tiles */}
                <div className="calc-split-metrics">
                  <div className="calc-metric-box is-received">
                    <span style={{ fontSize: '0.7rem', fontWeight: 700 }}>Received</span>
                    <strong style={{ fontSize: '0.94rem', fontWeight: 900 }}>₹{formatIndianCurrency(displayedReceivedAmount)}</strong>
                  </div>
                  <div className="calc-metric-box is-due">
                    <span style={{ fontSize: '0.7rem', fontWeight: 700 }}>Balance due</span>
                    <strong style={{ fontSize: '0.94rem', fontWeight: 900 }}>₹{formatIndianCurrency(remainingPayableAmount)}</strong>
                  </div>
                </div>

                {/* Compulsory Dispatch Status Selector: Yet to Dispatch | Dispatched */}
                <div
                  className={`calc-dispatch-box ${dispatchValidationError ? 'has-error' : ''}`}
                >
                  <div className="calc-dispatch-header">
                    <span className="calc-dispatch-title">
                      <Truck size={13} />
                      Dispatch Status <span className="calc-dispatch-req">*</span>
                    </span>
                    {!dispatchStatus && (
                      <span className="calc-dispatch-hint">Select required</span>
                    )}
                  </div>
                  <div className="calc-dispatch-grid">
                    <button
                      type="button"
                      className={`calc-dispatch-btn is-pending ${dispatchStatus === 'pending' ? 'active' : ''}`}
                      onClick={() => {
                        setDispatchStatus('pending');
                        setDispatchedAt(undefined);
                        setDispatchValidationError(null);
                      }}
                    >
                      <Clock size={14} />
                      <span>Yet to Dispatch</span>
                    </button>
                    <button
                      type="button"
                      className={`calc-dispatch-btn is-dispatched ${dispatchStatus === 'dispatched' ? 'active' : ''}`}
                      onClick={() => {
                        setDispatchStatus('dispatched');
                        setDispatchedAt((prev) => prev || new Date().toISOString());
                        setExpectedDispatchDate('');
                        setDispatchValidationError(null);
                      }}
                    >
                      <CheckCircle size={14} />
                      <span>Dispatched</span>
                    </button>
                  </div>

                  {dispatchStatus === 'pending' && (
                    <div className="calc-dispatch-date-row">
                      <label htmlFor="expected-dispatch-date" className="calc-dispatch-date-label">
                        Dispatch date
                      </label>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', minWidth: 0 }}>
                        <button
                          type="button"
                          className={`calc-dispatch-chip ${expectedDispatchDate === getTomorrowIsoDate() ? 'active' : ''}`}
                          onClick={() => setExpectedDispatchDate(getTomorrowIsoDate())}
                        >
                          Tomorrow
                        </button>
                        <input
                          id="expected-dispatch-date"
                          type="date"
                          className="calc-dispatch-date-input"
                          value={expectedDispatchDate}
                          onChange={(e) => setExpectedDispatchDate(e.target.value)}
                        />
                      </div>
                    </div>
                  )}

                  {dispatchValidationError && (
                    <div className="calc-split-notice is-error" style={{ marginTop: '0.2rem' }}>
                      {dispatchValidationError}
                    </div>
                  )}
                </div>

                {splitValidationError && (
                  <div className="calc-split-notice is-error" style={{ marginTop: 0 }}>
                    {splitValidationError}
                  </div>
                )}

                {/* Save Bill Button (Obsidian Titanium Theme) */}
                <button
                  type="button"
                  disabled={isFinalizingStatus}
                  className="btn btn-primary"
                  onClick={() => void handleSaveConfirmedBill()}
                  style={{ width: '100%', justifyContent: 'center', minHeight: '42px', fontSize: '0.88rem', fontWeight: 800 }}
                >
                  <Save size={16} />
                  <span>{isBillSavedFeedback ? '✓ Bill Saved' : 'Save Bill'}</span>
                </button>
              </div>
            )}

            {/* 4-Icon Quick Action Bar: WhatsApp | Share PDF | Print | Preview */}
            <div className="calc-quick-icon-strip">
              <button
                type="button"
                className="calc-quick-icon-btn"
                onClick={handleShareWhatsApp}
                disabled={isSendingWhatsApp}
                title="Sends direct Invoice link to customer's WhatsApp number"
              >
                <span className="calc-quick-icon-tile is-wa">
                  <WhatsAppLogo size={18} />
                </span>
                <span style={{ fontSize: '0.7rem', fontWeight: 800 }}>
                  {isSendingWhatsApp ? 'Opening...' : 'WhatsApp'}
                </span>
                {(customerPhone || consigneePhone) && (
                  <span style={{ fontSize: '0.56rem', fontWeight: 700, color: '#8a7969', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {(customerPhone || consigneePhone).trim()}
                  </span>
                )}
              </button>

              <button
                type="button"
                className="calc-quick-icon-btn"
                onClick={handleSharePdf}
                disabled={isSharingPdf}
                title="Share Proforma Invoice PDF"
              >
                <span className="calc-quick-icon-tile is-share">
                  <Share2 size={17} />
                </span>
                <span style={{ fontSize: '0.7rem', fontWeight: 800 }}>
                  {isSharingPdf ? 'Sharing...' : 'Share PDF'}
                </span>
              </button>

              <button
                type="button"
                className="calc-quick-icon-btn"
                onClick={handlePrint}
                title="Sends official Proforma Invoice directly to printer"
              >
                <span className="calc-quick-icon-tile is-print">
                  <Printer size={17} />
                </span>
                <span style={{ fontSize: '0.7rem', fontWeight: 800 }}>Print</span>
              </button>

              <button
                type="button"
                className="calc-quick-icon-btn"
                onClick={() => setIsProformaModalOpen(true)}
                title="Preview full Proforma Invoice"
              >
                <span className="calc-quick-icon-tile is-preview">
                  <Eye size={17} />
                </span>
                <span style={{ fontSize: '0.7rem', fontWeight: 800 }}>Preview</span>
              </button>
            </div>

            {renderWhatsAppRedirectBanner()}
          </div>
        )}

        {/* =========================================================================
            STEP 8: MEASUREMENT SHEET PREVIEW (Measurement-Only Mode, No Price)
            ========================================================================= */}
        {currentStep === 8 && (
          <MeasurementSheetPreviewPanel
            sheet={getCurrentSheetObject()}
            businessSettings={businessSettings}
            onUpdateSheetMeta={(updates) => {
              if (updates.gstNumber !== undefined) setGstNumber(updates.gstNumber);
              if (updates.billOfEntryNo !== undefined) setBillOfEntryNo(updates.billOfEntryNo);
              if (updates.boeDate !== undefined) setBoeDate(updates.boeDate);
              if (updates.motorVehicleNo !== undefined) setMotorVehicleNo(updates.motorVehicleNo);
              if (updates.containerNo !== undefined) setContainerNo(updates.containerNo);
              if (updates.isImported !== undefined) setIsImportedSheet(updates.isImported);
              if ('attachedFiles' in updates) setAttachedFiles(updates.attachedFiles);
              if ('pageOrder' in updates) setPageOrder(updates.pageOrder);
              isSheetPersistedRef.current = true;
              hasProceededPastStep1Ref.current = true;
            }}
            onEditMeasurements={() => {
              setCurrentStep(6);
              if (logType === 'round') {
                setRoundLogStage('entry');
              }
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onNewMeasurementSheet={() => handleNewCleanSheet(logType, 'measurement')}
          />
        )}

        {/* Sticky Step Dock Bar (Persistent bottom navigation across all viewports) */}
        <div className={`calc-mobile-docked-nav no-print ${currentStep === 1 ? 'is-continue-dock' : ''}`}>
          {currentStep === 1 ? (
            <div className="calc-dock-inner" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '0.32rem' }}>
              <div className="calc-continue-heading" style={{ marginTop: 0 }}>Continue With</div>
              <div className="calc-continue-grid">
                <button
                  type="button"
                  className={`calc-continue-card ${logType === 'round' ? 'active' : ''}`}
                  onClick={() => {
                    if (!validateBillToPhone()) return;
                    persistCurrentCustomer();
                    if (!isShipToTouched) {
                      syncShipToFromBillTo();
                    }
                    if (!sheetToEdit && !isSheetPersistedRef.current && !hasProceededPastStep1Ref.current) {
                      setInvoiceStartedAt(new Date().toISOString());
                    }
                    hasProceededPastStep1Ref.current = true;
                    setLogType('round');
                    setCurrentStep(6);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                >
                  <span className="calc-continue-card-icon">
                    <svg width="20" height="18" viewBox="0 0 28 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <ellipse cx="7" cy="14" rx="4.5" ry="6" transform="rotate(-12 7 14)" />
                      <path d="M5.5 8.5 L20 4.5 C22.5 4 25 6.8 25.5 10.2 C26 13.4 24.4 16.2 22 16.8 L8.5 20" />
                      <circle cx="7" cy="14" r="1.4" />
                      <path d="M12.5 8.5 L16 7.5 M16.5 12.2 L22 10.6 M12 15.8 L17.5 14.3" strokeWidth="1.3" opacity="0.85" />
                    </svg>
                  </span>
                  <span className="calc-continue-card-text">
                    <strong>Round Logs</strong>
                    <span>Girth &times; Length</span>
                  </span>
                </button>

                <button
                  type="button"
                  className={`calc-continue-card ${logType === 'cut' ? 'active' : ''}`}
                  onClick={() => {
                    if (!validateBillToPhone()) return;
                    persistCurrentCustomer();
                    if (!isShipToTouched) {
                      syncShipToFromBillTo();
                    }
                    if (!sheetToEdit && !isSheetPersistedRef.current && !hasProceededPastStep1Ref.current) {
                      setInvoiceStartedAt(new Date().toISOString());
                    }
                    hasProceededPastStep1Ref.current = true;
                    setLogType('cut');
                    setCurrentStep(6);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                >
                  <span className="calc-continue-card-icon">
                    <svg width="20" height="18" viewBox="0 0 28 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <ellipse cx="7" cy="14" rx="4.5" ry="6" transform="rotate(-12 7 14)" />
                      <path d="M5.5 8.5 L20 4.5 C22.5 4 25 6.8 25.5 10.2 C26 13.4 24.4 16.2 22 16.8 L8.5 20" />
                      <ellipse cx="7" cy="14" rx="2.1" ry="3.1" transform="rotate(-12 7 14)" />
                      <path d="M12 9.5 L22.5 6.8 M13 13 L23.5 10.2 M12.5 16.2 L23 13.5" strokeWidth="1.3" opacity="0.85" />
                    </svg>
                  </span>
                  <span className="calc-continue-card-text">
                    <strong>Sawn Sizes</strong>
                    <span>L &times; W &times; T</span>
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div className="calc-dock-inner">
              <button
                type="button"
                className="btn btn-secondary calc-dock-btn calc-dock-prev"
                onClick={() => {
                  if (currentStep === 8) {
                    if (logType === 'round') {
                      setCurrentStep(6);
                      setRoundLogStage('sorting');
                    } else {
                      setCurrentStep(6);
                    }
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                    return;
                  }
                  if (currentStep === 12) {
                    setCurrentStep(7);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                    return;
                  }
                  if (currentStep === 6 && logType === 'round') {
                    if (roundLogStage === 'pricing') {
                      setRoundLogStage('sorting');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                      return;
                    }
                    if (roundLogStage === 'sorting') {
                      setRoundLogStage('entry');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                      return;
                    }
                    setCurrentStep(1);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                    return;
                  }
                  if (currentStep === 6) {
                    setCurrentStep(1);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                    return;
                  }
                  if (currentStep === 7 && logType === 'round') {
                    setCurrentStep(6);
                    setRoundLogStage('pricing');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                    return;
                  }
                  const idx = CALC_STEP_ORDER.indexOf(currentStep);
                  if (idx > 0) {
                    setCurrentStep(CALC_STEP_ORDER[idx - 1]);
                  }
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                style={{ flex: '0 0 auto', padding: '0.45rem 0.85rem' }}
              >
                <ArrowLeft size={15} /> Back
              </button>

            {currentStep === 8 ? (
              <>
                <button
                  type="button"
                  className="btn btn-primary calc-dock-btn"
                  onClick={() => void handlePrint()}
                  style={{ flex: 1, padding: '0.45rem 0.75rem', fontSize: '0.82rem' }}
                >
                  <Printer size={14} /> Print Sheet
                </button>
                <button
                  type="button"
                  className="btn btn-secondary calc-dock-btn"
                  onClick={() => handleNewCleanSheet(logType, 'measurement')}
                  style={{
                    flex: 1,
                    padding: '0.45rem 0.75rem',
                    fontSize: '0.82rem',
                    backgroundColor: '#231710',
                    color: '#ffffff',
                    borderColor: '#231710'
                  }}
                >
                  <FilePlus size={14} /> New Measurement Sheet
                </button>
              </>
            ) : currentStep !== 7 ? (
              <button
                type="button"
                className="btn btn-primary calc-dock-btn calc-dock-next"
                style={{ flex: 1 }}
                onClick={() => {
                  if (currentStep === 12) {
                    void handleCompleteConfirmedDiscount();
                    return;
                  }

                  if (currentStep === 6 && logType === 'round') {
                    if (roundLogStage === 'entry') {
                      if (roundLogItems.length === 0) {
                        alert('Please add at least one round log before proceeding to Girth Sorting.');
                        return;
                      }
                      setRoundLogStage('sorting');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                      return;
                    }
                    if (roundLogStage === 'sorting') {
                      if (isMeasurementMode) {
                        setCurrentStep(8);
                      } else {
                        setRoundLogStage('pricing');
                      }
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                      return;
                    }
                    if (roundLogStage === 'pricing') {
                      setCurrentStep(isMeasurementMode ? 8 : 7);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                      return;
                    }
                  }

                  if (currentStep === 6 && isMeasurementMode) {
                    setCurrentStep(8);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                    return;
                  }

                  const idx = CALC_STEP_ORDER.indexOf(currentStep);
                  if (idx >= 0 && idx < CALC_STEP_ORDER.length - 1) {
                    setCurrentStep(CALC_STEP_ORDER[idx + 1]);
                  }
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                <span>{currentStep === 6 && isMeasurementMode && (logType !== 'round' || roundLogStage === 'sorting') ? 'Preview Measurement →' : 'Next →'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isFinalizingStatus}
                className="btn btn-primary calc-dock-btn calc-dock-next"
                onClick={() => {
                  if (isConfirmSectionOpen) {
                    void handleCompleteConfirmedDiscount();
                  } else {
                    if ((items.length > 0 || roundLogItems.length > 0) && !window.confirm('Start a new clean sheet?')) {
                      return;
                    }
                    handleNewCleanSheet();
                  }
                }}
              >
                <FilePlus size={15} />
                <span>+ New Sheet</span>
              </button>
            )}
          </div>
          )}
        </div>

        {/* Quick Actions Drawer / Modal */}
        {isActionsModalOpen && (
          <div className="modal-overlay" onClick={() => setIsActionsModalOpen(false)}>
            <div
              className="modal-content actions-sheet-modal"
              onClick={(e) => e.stopPropagation()}
              style={{ maxWidth: '420px', padding: '1.25rem' }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid var(--border-light)', paddingBottom: '0.65rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <SlidersHorizontal size={18} color="var(--primary-600)" />
                  <h3 style={{ fontSize: '1.15rem', margin: 0, fontWeight: 800 }}>Sheet Actions</h3>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setIsActionsModalOpen(false)}
                  style={{ padding: '4px' }}
                >
                  <X size={18} />
                </button>
              </div>

              <div className="actions-menu-list">
                {isMeasurementMode ? (
                  <button
                    type="button"
                    className="action-menu-item primary"
                    onClick={() => {
                      setIsActionsModalOpen(false);
                      setCurrentStep(8);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  >
                    <Eye size={18} color="var(--primary-700)" />
                    <div>
                      <strong>Measurement Sheet Preview</strong>
                      <p>View preview, Imported pages &amp; attachments (no price)</p>
                    </div>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="action-menu-item primary"
                    onClick={() => {
                      setIsActionsModalOpen(false);
                      handleShareWhatsApp();
                    }}
                    style={{ backgroundColor: 'rgba(37, 211, 102, 0.1)', borderColor: '#25D366' }}
                  >
                    <MessageCircle size={18} color="#25D366" />
                    <div>
                      <strong style={{ color: '#128C7E' }}>Send Invoice Link to WhatsApp</strong>
                      <p>Open customer's WhatsApp chat with direct invoice link</p>
                    </div>
                  </button>
                )}

                <button
                  type="button"
                  className="action-menu-item"
                  onClick={handleExportPdf}
                >
                  <FileDown size={18} color="#dc2626" />
                  <div>
                    <strong>{isMeasurementMode ? 'Download Measurement PDF' : 'Download PDF Invoice'}</strong>
                    <p>{isMeasurementMode ? 'Price-free measurement sheet PDF' : 'Official A4 proforma invoice matching sawmill layout'}</p>
                  </div>
                </button>

                <button
                  type="button"
                  className="action-menu-item"
                  onClick={handlePrint}
                >
                  <Printer size={18} />
                  <div>
                    <strong>Print Sheet</strong>
                    <p>{isMeasurementMode ? 'Print price-free measurement sheet' : 'Print official proforma invoice'}</p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saveStatus === 'saving'}
                  className="action-menu-item"/*  */
                >
                  <Save size={18} />
                  <div>
                    <strong>Save to Cloud DB</strong>
                    <p>{saveStatus === 'saved' ? 'All changes saved' : 'Save draft to database'}</p>
                  </div>
                </button>

                <button
                  type="button"
                  className="action-menu-item"
                  onClick={handleExportCsv}
                >
                  <Share2 size={18} />
                  <div>
                    <strong>Export CSV</strong>
                    <p>Excel-compatible tally table data</p>
                  </div>
                </button>

                <button
                  type="button"
                  className="action-menu-item"
                  onClick={() => handleNewCleanSheet(logType, sheetMode)}
                >
                  <FilePlus size={18} />
                  <div>
                    <strong>{isMeasurementMode ? 'New Measurement Sheet' : 'New Clean Sheet'}</strong>
                    <p>{isMeasurementMode ? 'Start a blank price-free measurement sheet' : 'Start a new blank tally'}</p>
                  </div>
                </button>

                <button
                  type="button"
                  className="action-menu-item danger"
                  onClick={() => {
                    setIsActionsModalOpen(false);
                    setIsClearModalOpen(true);
                  }}
                  disabled={items.length === 0}
                >
                  <Trash2 size={18} />
                  <div>
                    <strong>Clear All Measurements</strong>
                    <p>Remove all rows from this sheet</p>
                  </div>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Clear All Rows Confirmation Modal */}
        <ConfirmModal
          isOpen={isClearModalOpen}
          title="Clear All Measurement Rows?"
          message="This will remove all measurement rows from this sheet. You can start over with a clean table."
          confirmLabel="Clear All Rows"
          isDestructive={true}
          onConfirm={handleClearAll}
          onCancel={() => setIsClearModalOpen(false)}
        />

        {/* Proforma Invoice A4 Industrial Modal */}
        {isProformaModalOpen && (
          <Suspense fallback={null}>
            <ProformaInvoiceModal
              isOpen={isProformaModalOpen}
              onClose={() => setIsProformaModalOpen(false)}
              sheet={getCurrentSheetObject()}
              businessSettings={businessSettings}
              onUpdateSheet={handleUpdateFromProforma}
            />
          </Suspense>
        )}

        {/* Direct In-Place Edit Modal for Bill To / Ship To (Top Aligned, Compact & Live Synced) */}
        {editModalTarget && (
          <div
            className="modal-overlay calc-edit-compact-overlay"
            onClick={() => {
              persistCurrentCustomer();
              setEditModalTarget(null);
            }}
            style={{
              zIndex: 10000,
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'center',
              paddingTop: 'max(0.6rem, env(safe-area-inset-top, 0.6rem))',
              paddingBottom: '3rem',
              overflowY: 'auto'
            }}
          >
            <div
              className="modal-content calc-edit-compact-modal"
              onClick={(e) => e.stopPropagation()}
              style={{
                maxWidth: '430px',
                width: '94%',
                padding: '0.85rem 1rem',
                borderRadius: '12px',
                border: '1.5px solid var(--border-medium)',
                marginTop: '0.2rem',
                maxHeight: 'calc(100vh - 2rem)',
                overflowY: 'auto',
                boxShadow: '0 10px 30px rgba(0, 0, 0, 0.3)'
              }}
            >
              {/* Modal Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.55rem', borderBottom: '1px solid var(--border-light)', paddingBottom: '0.45rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Edit3 size={15} color="var(--primary-600)" />
                  <h3 style={{ fontSize: '0.94rem', margin: 0, fontWeight: 800 }}>
                    {editModalTarget === 'bill_to' ? 'Edit Bill To Details' : 'Edit Ship To Details'}
                  </h3>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    persistCurrentCustomer();
                    setEditModalTarget(null);
                  }}
                  style={{ padding: '3px' }}
                >
                  <X size={16} />
                </button>
              </div>

              {/* Tab switchers */}
              <div style={{ display: 'flex', gap: '0.35rem', marginBottom: '0.65rem', backgroundColor: '#f4efe6', padding: '3px', borderRadius: '7px' }}>
                <button
                  type="button"
                  onClick={() => setEditModalTarget('bill_to')}
                  style={{
                    flex: 1,
                    padding: '4px 8px',
                    fontSize: '0.72rem',
                    fontWeight: 800,
                    borderRadius: '5px',
                    border: 'none',
                    cursor: 'pointer',
                    backgroundColor: editModalTarget === 'bill_to' ? '#1d4ed8' : 'transparent',
                    color: editModalTarget === 'bill_to' ? '#ffffff' : '#6b5b4c',
                    transition: 'all 0.15s ease'
                  }}
                >
                  BILL TO DETAILS
                </button>
                <button
                  type="button"
                  onClick={() => setEditModalTarget('ship_to')}
                  style={{
                    flex: 1,
                    padding: '4px 8px',
                    fontSize: '0.72rem',
                    fontWeight: 800,
                    borderRadius: '5px',
                    border: 'none',
                    cursor: 'pointer',
                    backgroundColor: editModalTarget === 'ship_to' ? '#0284c7' : 'transparent',
                    color: editModalTarget === 'ship_to' ? '#ffffff' : '#6b5b4c',
                    transition: 'all 0.15s ease'
                  }}
                >
                  SHIP TO DETAILS
                </button>
              </div>

              {/* Form Body: Bill To */}
              {editModalTarget === 'bill_to' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.42rem' }}>
                  <div>
                    <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#6b5b4c', display: 'block', marginBottom: '0.12rem' }}>
                      Customer / Company Name:
                    </label>
                    <input
                      type="text"
                      className="calc-input"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="👤"
                      style={{ width: '100%', fontWeight: 700, fontSize: '0.78rem', height: '29px', minHeight: '29px', padding: '0.22rem 0.5rem' }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#6b5b4c', display: 'block', marginBottom: '0.12rem' }}>
                      Phone Number:
                    </label>
                    <input
                      type="tel"
                      className="calc-input"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="📞"
                      style={{ width: '100%', fontSize: '0.78rem', height: '29px', minHeight: '29px', padding: '0.22rem 0.5rem' }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#6b5b4c', display: 'block', marginBottom: '0.12rem' }}>
                      Address / Delivery Site:
                    </label>
                    <textarea
                      className="calc-input"
                      rows={2}
                      value={customerAddress}
                      onChange={(e) => setCustomerAddress(e.target.value)}
                      placeholder="📍"
                      style={{ width: '100%', resize: 'vertical', fontSize: '0.78rem', minHeight: '40px', padding: '0.22rem 0.5rem' }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#6b5b4c', display: 'block', marginBottom: '0.12rem' }}>
                      GSTIN Number (Auto B2B &amp; Fetch):
                    </label>
                    <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
                      <input
                        type="text"
                        className="calc-input font-mono"
                        value={customerGstin}
                        maxLength={15}
                        onChange={(e) => handleCustomerGstinChange(e.target.value)}
                        placeholder="📄"
                        style={{ flex: 1, fontSize: '0.78rem', height: '29px', minHeight: '29px', padding: '0.22rem 0.5rem' }}
                      />
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void handleSearchGst()}
                        disabled={isGstSearching || !customerGstin.trim()}
                        style={{ height: '29px', padding: '0 0.55rem', fontSize: '0.72rem', fontWeight: 800, whiteSpace: 'nowrap' }}
                      >
                        {isGstSearching ? '...' : 'Fetch'}
                      </button>
                    </div>
                    {gstSearchNotice && (
                      <div style={{ marginTop: '0.2rem', fontSize: '0.68rem', fontWeight: 700, color: gstSearchNotice.startsWith('✓') ? '#15803d' : '#b45309' }}>
                        {gstSearchNotice}
                      </div>
                    )}
                  </div>

                  <div>
                    <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#6b5b4c', display: 'block', marginBottom: '0.12rem' }}>
                      State:
                    </label>
                    <input
                      type="text"
                      className="calc-input"
                      value={customerState}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCustomerState(val);
                        const matchedEntry = Object.entries(INDIAN_GST_STATES).find(
                          ([, name]) => name.toLowerCase() === val.trim().toLowerCase()
                        );
                        if (matchedEntry) {
                          setCustomerStateCode(matchedEntry[0]);
                        }
                      }}
                      placeholder="🚚"
                      style={{ width: '100%', fontSize: '0.78rem', height: '29px', minHeight: '29px', padding: '0.22rem 0.5rem' }}
                    />
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.42rem' }}>
                    <div>
                      <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#6b5b4c', display: 'block', marginBottom: '0.12rem' }}>
                        Ref Number:
                      </label>
                      <input
                        type="text"
                        className="calc-input font-mono"
                        value={referenceNumber}
                        onChange={(e) => setReferenceNumber(e.target.value)}
                        placeholder="#"
                        style={{ width: '100%', fontSize: '0.78rem', height: '29px', minHeight: '29px', padding: '0.22rem 0.5rem' }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#6b5b4c', display: 'block', marginBottom: '0.12rem' }}>
                        Invoice Date:
                      </label>
                      <input
                        type="date"
                        className="calc-input"
                        value={measurementDate}
                        onChange={(e) => {
                          setMeasurementDate(e.target.value);
                          setInvoiceDate(formatToInvoiceDate(e.target.value));
                        }}
                        style={{ width: '100%', fontSize: '0.74rem', height: '29px', minHeight: '29px', padding: '0.22rem 0.35rem' }}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Form Body: Ship To */}
              {editModalTarget === 'ship_to' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.42rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setConsigneeName(customerName);
                        setConsigneePhone(customerPhone);
                        setConsigneeAddress(customerAddress);
                        setConsigneeGstin(customerGstin);
                        setConsigneeStateCode(customerStateCode || '29');
                        setConsigneeState(destination || customerState || 'Karnataka');
                        setIsShipToTouched(true);
                      }}
                      style={{ fontSize: '0.68rem', padding: '2px 7px', fontWeight: 700, height: '22px', minHeight: '22px' }}
                    >
                      📋 Copy from Bill To
                    </button>
                  </div>

                  <div>
                    <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#6b5b4c', display: 'block', marginBottom: '0.12rem' }}>
                      Receiving Person / Customer Name:
                    </label>
                    <input
                      type="text"
                      className="calc-input"
                      value={consigneeName}
                      onChange={(e) => {
                        setConsigneeName(e.target.value);
                        setIsShipToTouched(true);
                      }}
                      placeholder="👤"
                      style={{ width: '100%', fontWeight: 700, fontSize: '0.78rem', height: '29px', minHeight: '29px', padding: '0.22rem 0.5rem' }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#6b5b4c', display: 'block', marginBottom: '0.12rem' }}>
                      Contact Phone:
                    </label>
                    <input
                      type="tel"
                      className="calc-input"
                      value={consigneePhone}
                      onChange={(e) => {
                        setConsigneePhone(e.target.value);
                        setIsShipToTouched(true);
                      }}
                      placeholder="📞"
                      style={{ width: '100%', fontSize: '0.78rem', height: '29px', minHeight: '29px', padding: '0.22rem 0.5rem' }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#6b5b4c', display: 'block', marginBottom: '0.12rem' }}>
                      Delivery Site / Shipping Address:
                    </label>
                    <textarea
                      className="calc-input"
                      rows={2}
                      value={consigneeAddress}
                      onChange={(e) => {
                        setConsigneeAddress(e.target.value);
                        setIsShipToTouched(true);
                      }}
                      placeholder="📍"
                      style={{ width: '100%', resize: 'vertical', fontSize: '0.78rem', minHeight: '40px', padding: '0.22rem 0.5rem' }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#6b5b4c', display: 'block', marginBottom: '0.12rem' }}>
                      GSTIN Number (Optional):
                    </label>
                    <input
                      type="text"
                      className="calc-input font-mono"
                      value={consigneeGstin}
                      onChange={(e) => {
                        setConsigneeGstin(e.target.value.toUpperCase());
                        setIsShipToTouched(true);
                      }}
                      placeholder="📄"
                      style={{ width: '100%', fontSize: '0.78rem', height: '29px', minHeight: '29px', padding: '0.22rem 0.5rem' }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#6b5b4c', display: 'block', marginBottom: '0.12rem' }}>
                      District:
                    </label>
                    <input
                      type="text"
                      className="calc-input"
                      value={consigneeDistrict}
                      onChange={(e) => {
                        setConsigneeDistrict(e.target.value);
                        if (e.target.value.trim()) setDestination(e.target.value.trim().toUpperCase());
                        setIsShipToTouched(true);
                      }}
                      placeholder="🏙️"
                      style={{ width: '100%', fontSize: '0.78rem', height: '29px', minHeight: '29px', padding: '0.22rem 0.5rem' }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: '0.68rem', fontWeight: 700, color: '#6b5b4c', display: 'block', marginBottom: '0.12rem' }}>
                      State:
                    </label>
                    <input
                      type="text"
                      className="calc-input"
                      value={consigneeState}
                      onChange={(e) => {
                        const val = e.target.value;
                        setConsigneeState(val);
                        if (!consigneeDistrict && val.trim()) setDestination(val.trim().toUpperCase());
                        const matchedEntry = Object.entries(INDIAN_GST_STATES).find(
                          ([, name]) => name.toLowerCase() === val.trim().toLowerCase()
                        );
                        if (matchedEntry) {
                          setConsigneeStateCode(matchedEntry[0]);
                        }
                        setIsShipToTouched(true);
                      }}
                      placeholder="🚚"
                      style={{ width: '100%', fontSize: '0.78rem', height: '29px', minHeight: '29px', padding: '0.22rem 0.5rem' }}
                    />
                  </div>
                </div>
              )}

              {/* Modal Footer */}
              <div style={{ marginTop: '0.65rem', paddingTop: '0.45rem', borderTop: '1px solid var(--border-light)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '0.72rem', color: '#16a34a', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
                  <CheckCircle size={13} /> Auto-synced
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    persistCurrentCustomer();
                    setEditModalTarget(null);
                  }}
                  style={{ padding: '0.35rem 0.95rem', fontSize: '0.8rem', fontWeight: 800, backgroundColor: '#15803d', height: '30px' }}
                >
                  ✓ Save &amp; Done
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Customer WhatsApp Number Modal (Prompted cleanly when Customer Details phone is empty) */}
        {isWhatsAppModalOpen && (
          <div className="modal-overlay" onClick={() => setIsWhatsAppModalOpen(false)}>
            <div
              className="modal-content"
              onClick={(e) => e.stopPropagation()}
              style={{ maxWidth: '400px', padding: '1.25rem', borderRadius: '14px' }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '0.45rem', color: '#15803d' }}>
                  <MessageCircle size={19} /> Send Invoice to WhatsApp
                </h3>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setIsWhatsAppModalOpen(false)}
                  style={{ padding: '4px' }}
                >
                  <X size={18} />
                </button>
              </div>

              <p style={{ margin: '0 0 0.85rem', fontSize: '0.84rem', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                No phone number was entered in Customer Details. Enter the customer&apos;s 10-digit WhatsApp mobile number below to redirect directly to their chat with the invoice link:
              </p>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const cleanDigits = extractWhatsAppDigits(whatsAppPhoneInput);
                  if (!cleanDigits) {
                    alert('Please enter a valid 10-digit mobile number.');
                    return;
                  }
                  const enteredPhone = whatsAppPhoneInput.trim();
                  setCustomerPhone(enteredPhone);
                  setIsWhatsAppModalOpen(false);
                  executeWhatsAppSend(cleanDigits, enteredPhone);
                }}
              >
                <div style={{ position: 'relative', marginBottom: '1rem' }}>
                  <span style={{
                    position: 'absolute',
                    left: '12px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    fontWeight: 700,
                    fontSize: '0.95rem',
                    color: 'var(--text-muted)'
                  }}>
                    +91
                  </span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    autoFocus
                    required
                    placeholder="98765 43210"
                    value={whatsAppPhoneInput}
                    onChange={(e) => setWhatsAppPhoneInput(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '0.7rem 0.85rem 0.7rem 2.75rem',
                      fontSize: '1.05rem',
                      fontWeight: 700,
                      borderRadius: '8px',
                      border: '1.5px solid var(--border-medium)',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>

                <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setIsWhatsAppModalOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    style={{ backgroundColor: '#25D366', borderColor: '#25D366', fontWeight: 800 }}
                  >
                    <MessageCircle size={16} /> Open WhatsApp &amp; Send
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>

      {/* Printable Official Proforma Invoice (Mounted only on final Charges/Discount steps so earlier steps stay fast) */}
      {!isMeasurementMode && (currentStep === 7 || currentStep === 12) && (
        <div className="sheet-print-container">
          <Suspense fallback={null}>
            <PrintableProformaInvoice
              businessSettings={businessSettings}
              voucherType={voucherType}
              invoiceNo={invoiceNo}
              eWayBillNo={eWayBillNo}
              invoiceDate={invoiceDate}
              paymentTerms={paymentTerms}
              buyerOrderNo={buyerOrderNo}
              buyerOrderDate={buyerOrderDate}
              destination={consigneeDistrict?.toUpperCase() || consigneeState?.toUpperCase() || destination?.toUpperCase() || 'KARNATAKA'}
              motorVehicleNo={motorVehicleNo}
              termsOfDelivery={termsOfDelivery}
              consigneeName={consigneeName || customerName || ''}
              consigneePhone={consigneePhone || customerPhone || ''}
              consigneeAddress={consigneeAddress || customerAddress || ''}
              consigneeGstin={consigneeGstin || customerGstin || ''}
              consigneeState={consigneeState || destination || 'Karnataka'}
              consigneeStateCode={consigneeStateCode || customerStateCode || '29'}
              buyerName={customerName || consigneeName || ''}
              buyerPhone={customerPhone || consigneePhone || ''}
              buyerAddress={customerAddress || consigneeAddress || ''}
              buyerGstin={customerGstin || consigneeGstin || ''}
              buyerState={customerState || destination || consigneeState || 'Karnataka'}
              buyerStateCode={customerStateCode || consigneeStateCode || '29'}
              logType={logType}
              roundLogOutputUnit={roundLogOutputUnit}
              roundLogInputUnit={roundLogInputUnit}
              roundLogItems={roundLogItems}
              roundLogSlabRates={roundLogSlabRates}
              items={sortedItems}
              ratePerCft={ratePerCft}
              additionalCharges={{
                carpentry: carpentryCharges,
                transportation: transportationCharges,
                planing: planingCharges,
                planingRatePerCft,
                sawing: sawingCharges,
                other: otherCharges,
                otherLabel: otherChargesLabel
              }}
              discountAmount={discountAmount}
              discountDesc={discountMode === 'percentage' ? `${discountValue}%` : undefined}
              gstPercent={customGstTaxableAmount > 0 ? gstPercent : 0}
              gstTaxableBase={customGstTaxableAmount > 0 ? gstTaxableBase : 0}
              gstAmount={gstAmount}
              finalGrandTotal={finalGrandTotal}
              advanceAmount={effectiveAdvanceAmount}
              paymentMode={paymentMode}
              paymentMethod={paymentMode === 'full' || paymentMode === 'advance' ? paymentMethod : undefined}
              paymentSplit={paymentMode === 'full' || paymentMode === 'advance' ? paymentSplit : undefined}
            />
          </Suspense>
        </div>
      )}

      {/* Enquiry Confirmation Popup (remains in same section) */}
      {enquiryConfirmPopup?.open && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setEnquiryConfirmPopup(null)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(29, 18, 12, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            zIndex: 1200
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '340px',
              backgroundColor: '#ffffff',
              borderRadius: '18px',
              padding: '1.35rem 1.25rem',
              textAlign: 'center',
              boxShadow: '0 20px 48px rgba(35, 22, 14, 0.28)',
              border: '1px solid #e6ddd0',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '0.65rem'
            }}
          >
            <div
              style={{
                width: '48px',
                height: '48px',
                borderRadius: '999px',
                backgroundColor: '#f5f0e7',
                border: '1px solid #dfd5c7',
                color: '#231710',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <CheckCircle size={24} color="#15803d" />
            </div>
            <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 900, color: '#231710' }}>
              Added to Enquiry
            </h3>
            <p style={{ margin: 0, fontSize: '0.84rem', color: '#6b5b4c', lineHeight: 1.4 }}>
              <strong>{enquiryConfirmPopup.customer}</strong> ({enquiryConfirmPopup.ref}) has been saved to Enquiry.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setEnquiryConfirmPopup(null)}
              style={{
                marginTop: '0.35rem',
                width: '100%',
                minHeight: '42px',
                justifyContent: 'center',
                borderRadius: '12px',
                fontWeight: 800
              }}
            >
              OK
            </button>
          </div>
        </div>
      )}
    </>
  );
};
