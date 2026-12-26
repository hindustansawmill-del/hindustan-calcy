export type WoodSpeciesCutLog =
  | 'Silver Wood'
  | 'Plywood(30kg)'
  | 'Plywood(34kg)'
  | 'ReadyBoard(30kg)'
  | 'ReadyBoard(34kg)'
  | 'Teak Wood'
  | 'Mahogany'
  | 'Mahagony'
  | 'Pine'
  | 'Neem'
  | 'Jungle'
  | 'Plywood(30)'
  | 'Plywood(34)'
  | 'Readywood(30)'
  | 'Readywood(34)'
  | 'Plywood'
  | 'Ready Board'
  | 'Other (Custom)'
  | 'Other (Custom...)';

export type TeakGrade = '1st' | 'M' | '2nd' | '1st Teak' | 'Medium Teak' | '2nd Teak';
export type SheetBrand = 'Red Tag' | 'Mine Gold' | 'Magnus' | 'K Board';
export type ReadyBoardSize = '8 × 6' | '8 × 9' | '8 × 12' | '8 × 18' | '8 × 24' | '8 × 48';

export interface MeasurementItem {
  id: string;
  serialNumber: number;
  lengthFeet: number | '';
  widthInches: number | '';
  thicknessInches: number | '';
  pieces: number | '';
  cft: number;
  sqft: number;
  rft?: number;
  rate?: number | '';
  rateUnit?: 'CFT' | 'SQFT' | 'PCS' | 'RFT';
  amount?: number;
  woodType?: string;
  remarks?: string;
  itemCategory?: 'timber' | 'plywood' | 'ready_board';
  brand?: SheetBrand | string;
  boardSize?: ReadyBoardSize | string;
  teakGrade?: TeakGrade;
}

export type LogType = 'cut' | 'round';
export type RoundLogOutputUnit = 'CFT' | 'CBM';
export type RoundLogInputUnitType =
  | 'girth_in_length_ft'
  | 'girth_ft_length_ft'
  | 'girth_m_length_m'
  | 'girth_cm_length_cm';

export type GirthSlabType =
  | 'upto_23'
  | 'above_24'
  | 'above_36'
  | 'above_48'
  | 'above_60'
  | `above_${number}`;

export interface RoundLogItem {
  id: string;
  serialNumber: number;
  isSubLog?: boolean;
  subLogSuffix?: string;
  logNumberLabel?: string;
  woodType?: string;
  girth: number | '';
  girthFt?: number | '';
  girthInPart?: number | '';
  girthInches?: number;
  girthFtInStr?: string;
  length: number | '';
  pieces: number | '';
  volume: number; // in outputUnit (CFT or CBM)
  cft?: number;
  cbm?: number;
  slabId?: GirthSlabType;
  slabLabel?: string;
  slabOverride?: 'above_58' | 'above_60' | `above_${number}`;
  customAboveGirth?: number;
  outputUnit: RoundLogOutputUnit;
  inputUnit: RoundLogInputUnitType;
  rate?: number | '';
  amount?: number;
  remarks?: string;
}

export interface RoundLogTotals {
  totalEntries: number;
  totalPieces: number;
  totalVolume: number;
  totalCft?: number;
  totalCbm?: number;
  outputUnit: RoundLogOutputUnit;
  totalAmount: number;
}

export interface SheetTotals {
  totalEntries: number;
  totalPieces: number;
  totalCft: number;
  totalSqft: number;
  totalAmount?: number;
}

export interface AdditionalCharges {
  carpentry?: number;
  transportation?: number;
  planing?: number;
  planingRatePerCft?: number;
  sawing?: number;
  other?: number;
  otherLabel?: string;
}

export interface MeasurementSheetAttachment {
  id: string;
  name: string;
  sourceType: 'image' | 'pdf';
  dataUrl: string;
  width: number;
  height: number;
}

export interface TransportPermitLetterData {
  attached: boolean;
  passANo?: string;
  privateDepot?: string;
  toPlace?: string;
  issuedToNameAddress?: string;
  whenceLocation?: string;
  whenceDate: string;
  route?: string;
  vehicleNo?: string;
  checkPost?: string;
  timeAllowed?: string;
  formPassNo: string;
  formPassDate: string;
  produceDescription?: string;
  permitCreatedDate: string;
  permitCreatedTime?: string;
  station?: string;
  updatedAt?: string;
}

export interface SubInvoiceMeta {
  invoiceNo?: string;
  gstNumber?: string;
  billOfEntryNo?: string;
  boeDate?: string;
  motorVehicleNo?: string;
  containerNo?: string;
  isImported?: boolean;
  transportPermitLetter?: TransportPermitLetterData;
}

export interface MeasurementSheetSubSplit {
  selectedItemIds: string[];
  createdAt: string;
  selectedMeta?: SubInvoiceMeta;
  remainingMeta?: SubInvoiceMeta;
}

export interface SheetDiscount {
  type: 'rupees' | 'percentage';
  value: number;
  amount?: number;
}

export type PaymentModeType = 'full' | 'advance' | 'credit';
export type PaymentMethodType = 'cash' | 'upi' | 'bank' | 'split';
export type DispatchStatusType = 'pending' | 'dispatched';

export interface PaymentSplitBreakdown {
  cash: number;
  upi: number;
  bank: number;
}

export interface MeasurementSheet {
  id: string;
  userId: string;
  sheetName: string;
  sheetMode?: 'invoice' | 'measurement';
  voucherType?: 'sales' | 'purchase';
  customerType?: 'b2b' | 'b2c';
  customerName: string;
  customerPhone?: string;
  customerAddress?: string;
  customerGstin?: string;
  customerState?: string;
  customerStateCode?: string;
  destination?: string;
  consigneeName?: string;
  consigneePhone?: string;
  consigneeAddress?: string;
  consigneeGstin?: string;
  consigneeDistrict?: string;
  consigneeState?: string;
  consigneeStateCode?: string;
  motorVehicleNo?: string;
  gstNumber?: string;
  billOfEntryNo?: string;
  boeDate?: string;
  containerNo?: string;
  termsOfDelivery?: string;
  paymentTerms?: string;
  buyerOrderNo?: string;
  buyerOrderDate?: string;
  projectName: string;
  referenceNumber: string;
  measurementDate: string;
  notes: string;
  logType?: LogType;
  roundLogOutputUnit?: RoundLogOutputUnit;
  roundLogInputUnit?: RoundLogInputUnitType;
  roundLogItems?: RoundLogItem[];
  roundLogSlabRates?: Record<string, number>;
  items: MeasurementItem[];
  additionalCharges?: AdditionalCharges;
  discount?: SheetDiscount;
  customGstTaxableAmount?: number;
  gstPercent?: number;
  isConfirmed?: boolean;
  finalGrandTotal?: number;
  advanceAmount?: number;
  paidAmount?: number;
  paymentMode?: PaymentModeType;
  paymentMethod?: PaymentMethodType;
  paymentSplit?: PaymentSplitBreakdown;
  paymentUpdatedAt?: string;
  paymentNote?: string;
  dispatchStatus?: DispatchStatusType;
  expectedDispatchDate?: string;
  dispatchedAt?: string;
  proformaExportData?: Record<string, any>;
  attachedFiles?: MeasurementSheetAttachment[];
  pageOrder?: string[];
  isImported?: boolean;
  transportPermitLetter?: TransportPermitLetterData;
  subInvoiceSplit?: MeasurementSheetSubSplit;
  createdByName?: string;
  invoiceStartedAt?: string;
  syncOrigin?: 'calcy' | 'crm';
  syncUpdatedAt?: string;
  totalEntries: number;
  totalPieces: number;
  totalCft: number;
  totalSqft: number;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: 'user' | 'manager' | 'admin';
  companyName: string;
  createdAt?: string;
}

export interface BusinessSettings {
  companyName: string;
  tagline: string;
  sinceBadge?: string;
  address: string;
  phone: string;
  email: string;
  taxId: string;
  state?: string;
  stateCode?: string;
  logoDataUrl?: string;
  bankAccountHolder?: string;
  bankName?: string;
  bankAccountNo?: string;
  bankBranchIfsc?: string;
  upiId?: string;
  upiQrDataUrl?: string;
  sqftFormulaType: 'standard_1face' | 'surface_area_2face';
  currencySymbol: string;
  ratePerCft?: number;
}

export type VisitorStatus = 'pending' | 'approved' | 'blocked';

export interface AppVisitor {
  id: string;
  deviceId: string;
  ipAddress: string;
  city?: string;
  region?: string;
  country?: string;
  isp?: string;
  deviceType?: string;
  browser?: string;
  os?: string;
  userAgent?: string;
  status: VisitorStatus;
  label?: string;
  firstSeen: string;
  lastSeen: string;
  createdAt: string;
  updatedAt: string;
}

