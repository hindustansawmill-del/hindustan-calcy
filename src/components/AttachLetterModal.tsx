import React, { useMemo, useState } from 'react';
import { Calendar, Check, Eye, FileText, Loader2, Trash2, X } from 'lucide-react';
import type { MeasurementSheet, TransportPermitLetterData } from '../types';
import { HSM_TIMBER_MARK_STAMP_BASE64 } from '../utils/hsmStampBase64';
import {
  DEFAULT_PERMIT_CHECK_POST,
  DEFAULT_PERMIT_DEPOT,
  DEFAULT_PERMIT_STATION,
  DEFAULT_PERMIT_TIME_ALLOWED,
  extractDestinationFromBillToAddress,
  formatPermitDate,
  formatPermitTime,
  resolveSheetBillToText,
  resolveSheetProduceAndVolume,
  resolveSheetShipToText,
  type PermitExportLike
} from '../utils/transportPermitLetter';

interface AttachLetterModalProps {
  sheet: MeasurementSheet | null;
  subtitle?: string;
  saving?: boolean;
  onClose: () => void;
  onSave: (letter: TransportPermitLetterData | undefined, andPreview: boolean) => Promise<void>;
}

interface AttachLetterModalInnerProps {
  sheet: MeasurementSheet;
  subtitle?: string;
  saving: boolean;
  onClose: () => void;
  onSave: (letter: TransportPermitLetterData | undefined, andPreview: boolean) => Promise<void>;
}

const AttachLetterModalInner: React.FC<AttachLetterModalInnerProps> = ({
  sheet,
  subtitle,
  saving,
  onClose,
  onSave
}) => {
  const baselineAuto = useMemo(() => {
    const exp = (sheet.proformaExportData || {}) as PermitExportLike;
    const billAddr = (sheet.customerAddress || exp.buyerAddress || sheet.consigneeAddress || '').trim();
    const produce = resolveSheetProduceAndVolume(sheet, exp);
    return {
      privateDepot: DEFAULT_PERMIT_DEPOT,
      toPlace: resolveSheetShipToText(sheet, exp),
      issuedToNameAddress: resolveSheetBillToText(sheet, exp),
      whenceLocation: DEFAULT_PERMIT_DEPOT,
      route: extractDestinationFromBillToAddress(billAddr, {
        consigneeDistrict: sheet.consigneeDistrict || exp.consigneeDistrict,
        destination: sheet.destination || exp.destination,
        customerState: sheet.customerState || sheet.consigneeState
      }),
      vehicleNo: (sheet.motorVehicleNo || exp.motorVehicleNo || '').trim(),
      checkPost: DEFAULT_PERMIT_CHECK_POST,
      timeAllowed: DEFAULT_PERMIT_TIME_ALLOWED,
      produceDescription: produce.kindOfTimber,
      quantityText: produce.quantityText,
      volumeCbmText: produce.volumeCbmText,
      station: DEFAULT_PERMIT_STATION
    };
  }, [sheet]);

  const saved = sheet.transportPermitLetter;
  // Pass No. applies only to Point 10; Date applies to both Point 4 and Point 10
  const [passNo, setPassNo] = useState(() => saved?.formPassNo || '');
  const [entryDate, setEntryDate] = useState(() => saved?.whenceDate || saved?.formPassDate || '');
  const [station, setStation] = useState(() => saved?.station || baselineAuto.station);
  const [privateDepot, setPrivateDepot] = useState(() => saved?.privateDepot || baselineAuto.privateDepot);
  const [toPlace, setToPlace] = useState(() => saved?.toPlace || baselineAuto.toPlace);
  const [issuedToNameAddress, setIssuedToNameAddress] = useState(
    () => saved?.issuedToNameAddress || baselineAuto.issuedToNameAddress
  );
  const [whenceLocation, setWhenceLocation] = useState(() => saved?.whenceLocation || baselineAuto.whenceLocation);
  const [route, setRoute] = useState(() => saved?.route || baselineAuto.route);
  const [vehicleNo, setVehicleNo] = useState(() => saved?.vehicleNo || baselineAuto.vehicleNo);
  const [checkPost, setCheckPost] = useState(() => saved?.checkPost || baselineAuto.checkPost);
  const [timeAllowed, setTimeAllowed] = useState(() => saved?.timeAllowed || baselineAuto.timeAllowed);
  const [produceDescription, setProduceDescription] = useState(
    () => saved?.produceDescription || baselineAuto.produceDescription
  );
  const [permitCreatedDate, setPermitCreatedDate] = useState(
    () => saved?.permitCreatedDate || formatPermitDate(new Date())
  );
  const [permitCreatedTime, setPermitCreatedTime] = useState(
    () =>
      saved?.permitCreatedTime ||
      (saved?.updatedAt ? formatPermitTime(saved.updatedAt) : formatPermitTime(new Date()))
  );

  const isAlreadyAttached = Boolean(saved?.attached);

  const buildPayload = (): TransportPermitLetterData => {
    const optDiff = (current: string, baseline: string): string | undefined => {
      const c = current.trim();
      if (!c || c === baseline.trim()) return undefined;
      return c;
    };

    const cleanPassNo = passNo.trim();
    const cleanDate = entryDate.trim();

    return {
      attached: true,
      passANo: undefined,
      privateDepot: optDiff(privateDepot, baselineAuto.privateDepot),
      toPlace: optDiff(toPlace, baselineAuto.toPlace),
      issuedToNameAddress: optDiff(issuedToNameAddress, baselineAuto.issuedToNameAddress),
      whenceLocation: optDiff(whenceLocation, baselineAuto.whenceLocation),
      whenceDate: cleanDate,
      route: optDiff(route, baselineAuto.route),
      vehicleNo: optDiff(vehicleNo, baselineAuto.vehicleNo),
      checkPost: optDiff(checkPost, baselineAuto.checkPost),
      timeAllowed: optDiff(timeAllowed, baselineAuto.timeAllowed),
      formPassNo: cleanPassNo,
      formPassDate: cleanDate,
      produceDescription: optDiff(produceDescription, baselineAuto.produceDescription),
      permitCreatedDate: permitCreatedDate.trim() || formatPermitDate(new Date()),
      permitCreatedTime: permitCreatedTime.trim() || formatPermitTime(new Date()),
      station: optDiff(station, baselineAuto.station),
      updatedAt: new Date().toISOString()
    };
  };

  const handleSubmit = async (andPreview: boolean) => {
    if (saving) return;
    await onSave(buildPayload(), andPreview);
  };

  const handleDetach = async () => {
    if (saving) return;
    await onSave(undefined, false);
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.6)',
        backdropFilter: 'blur(3px)',
        zIndex: 10060,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0.75rem'
      }}
      onClick={() => !saving && onClose()}
    >
      <div
        className="card"
        style={{
          width: 'min(96vw, 660px)',
          maxHeight: '92vh',
          backgroundColor: '#ffffff',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.3)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          padding: 0
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            flexShrink: 0,
            padding: '0.9rem 1.15rem',
            backgroundColor: '#f8fafc',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '0.75rem'
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
              <FileText size={18} color="#78350f" />
              <h3 style={{ margin: 0, fontSize: '1.05rem', color: '#0f172a' }}>
                Attach Transport Permit Letter (Form No. 29)
              </h3>
              {isAlreadyAttached && (
                <span
                  style={{
                    fontSize: '0.7rem',
                    fontWeight: 800,
                    padding: '2px 8px',
                    borderRadius: '999px',
                    backgroundColor: '#dcfce7',
                    color: '#166534',
                    border: '1px solid #86efac'
                  }}
                >
                  Attached
                </span>
              )}
            </div>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: '#64748b' }}>
              {subtitle || `${sheet.customerName || 'Direct Customer'} • Karnataka Forest Rules—1969 [Rule 145 (4)]`}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={saving}
            onClick={onClose}
            aria-label="Close"
            style={{ padding: '0.3rem 0.45rem' }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            padding: '1rem 1.15rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '1rem'
          }}
        >
          {/* Manual Entry Box (Pass No. + Date — each entered once and applied in both places) */}
          <div
            style={{
              backgroundColor: '#fffbeb',
              border: '1.5px solid #fcd34d',
              borderRadius: '10px',
              padding: '0.85rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.7rem'
            }}
          >
            <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#92400e', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              Manual Permit Entry Fields
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, marginBottom: '0.25rem', color: '#0f172a' }}>
                  10. Form 27 / 28 / Imp. Pass No.
                </label>
                <input
                  type="text"
                  placeholder="e.g. 1234"
                  value={passNo}
                  onChange={(e) => setPassNo(e.target.value)}
                  style={{ width: '100%' }}
                />
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
                  <label style={{ fontSize: '0.8rem', fontWeight: 700, color: '#0f172a' }}>
                    Date (Points 4 &amp; 10)
                  </label>
                  <button
                    type="button"
                    onClick={() => setEntryDate(formatPermitDate(new Date()))}
                    style={{
                      border: '1px solid #cbd5e1',
                      background: '#fff',
                      borderRadius: '6px',
                      padding: '0.1rem 0.45rem',
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      color: '#0f172a',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.2rem'
                    }}
                  >
                    <Calendar size={11} /> Today
                  </button>
                </div>
                <input
                  type="text"
                  placeholder="e.g. 21/12/2026"
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  style={{ width: '100%' }}
                />
              </div>
            </div>
          </div>

          {/* Auto-Filled & Default Fields */}
          <div
            style={{
              backgroundColor: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '10px',
              padding: '0.85rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.65rem'
            }}
          >
            <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              Auto-Filled From Measurement Sheet &amp; Defaults
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0.65rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.2rem', color: '#334155' }}>
                  1. Private Depot (Default)
                </label>
                <input
                  type="text"
                  value={privateDepot}
                  onChange={(e) => setPrivateDepot(e.target.value)}
                  style={{ width: '100%', fontSize: '0.82rem' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.2rem', color: '#334155' }}>
                  4. Whence Location (Default)
                </label>
                <input
                  type="text"
                  value={whenceLocation}
                  onChange={(e) => setWhenceLocation(e.target.value)}
                  style={{ width: '100%', fontSize: '0.82rem' }}
                />
              </div>

              <div style={{ gridColumn: '1 / -1' }}>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.2rem', color: '#334155' }}>
                  2. To What Place to be Removed (Ship To)
                </label>
                <input
                  type="text"
                  placeholder="Ship To name & address"
                  value={toPlace}
                  onChange={(e) => setToPlace(e.target.value)}
                  style={{ width: '100%', fontSize: '0.82rem' }}
                />
              </div>

              <div style={{ gridColumn: '1 / -1' }}>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.2rem', color: '#334155' }}>
                  3. Name &amp; Address of Person to Whom Pass is Issued (Bill To)
                </label>
                <input
                  type="text"
                  placeholder="Bill To name & address"
                  value={issuedToNameAddress}
                  onChange={(e) => setIssuedToNameAddress(e.target.value)}
                  style={{ width: '100%', fontSize: '0.82rem' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.2rem', color: '#334155' }}>
                  6. Route (Default: Mysore to Bill To District)
                </label>
                <input
                  type="text"
                  placeholder="Destination city / state"
                  value={route}
                  onChange={(e) => setRoute(e.target.value)}
                  style={{ width: '100%', fontSize: '0.82rem' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.2rem', color: '#334155' }}>
                  7. Vehicle No. (From Measurement Sheet)
                </label>
                <input
                  type="text"
                  placeholder="e.g. KA-09-AB-1234"
                  value={vehicleNo}
                  onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
                  style={{ width: '100%', fontSize: '0.82rem' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.2rem', color: '#334155' }}>
                  8. Check Post Enroute (Default)
                </label>
                <input
                  type="text"
                  value={checkPost}
                  onChange={(e) => setCheckPost(e.target.value)}
                  style={{ width: '100%', fontSize: '0.82rem' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.2rem', color: '#334155' }}>
                  9. Time Allowed (Default)
                </label>
                <input
                  type="text"
                  value={timeAllowed}
                  onChange={(e) => setTimeAllowed(e.target.value)}
                  style={{ width: '100%', fontSize: '0.82rem' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.2rem', color: '#334155' }}>
                  Kind of Timber / Produce Description
                </label>
                <input
                  type="text"
                  value={produceDescription}
                  onChange={(e) => setProduceDescription(e.target.value)}
                  style={{ width: '100%', fontSize: '0.82rem' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.2rem', color: '#334155' }}>
                  Permit Created Date
                </label>
                <input
                  type="text"
                  value={permitCreatedDate}
                  onChange={(e) => setPermitCreatedDate(e.target.value)}
                  style={{ width: '100%', fontSize: '0.82rem' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.2rem', color: '#334155' }}>
                  Permit Attached Time
                </label>
                <input
                  type="text"
                  value={permitCreatedTime}
                  onChange={(e) => setPermitCreatedTime(e.target.value)}
                  style={{ width: '100%', fontSize: '0.82rem' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.2rem', color: '#334155' }}>
                  Station (Default: Mysore)
                </label>
                <input
                  type="text"
                  value={station}
                  onChange={(e) => setStation(e.target.value)}
                  style={{ width: '100%', fontSize: '0.82rem' }}
                />
              </div>
            </div>

            {/* Table & Mark Preview Strip */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '0.75rem',
                backgroundColor: '#ffffff',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                padding: '0.55rem 0.75rem',
                marginTop: '0.15rem'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                <img
                  src={HSM_TIMBER_MARK_STAMP_BASE64}
                  alt="HSM Mark"
                  style={{ width: '34px', height: '34px', objectFit: 'contain' }}
                />
                <div style={{ fontSize: '0.75rem', lineHeight: 1.35, color: '#334155' }}>
                  <div><strong>5. Marks:</strong> HSM Stamp included automatically</div>
                  <div><strong>Dimensions Col:</strong> &quot;Measurement sheet attached&quot;</div>
                </div>
              </div>
              <div style={{ textAlign: 'right', fontSize: '0.78rem', fontWeight: 800, color: '#0f172a', fontFamily: 'var(--font-mono)' }}>
                <div>Qty: {baselineAuto.quantityText}</div>
                <div>Vol: {baselineAuto.volumeCbmText}</div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div
          style={{
            flexShrink: 0,
            padding: '0.8rem 1.15rem',
            backgroundColor: '#f8fafc',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.5rem'
          }}
        >
          <div>
            {isAlreadyAttached && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={saving}
                onClick={() => void handleDetach()}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                  color: '#dc2626',
                  backgroundColor: '#fef2f2',
                  border: '1px solid #fecaca',
                  fontWeight: 700
                }}
              >
                <Trash2 size={13} />
                Remove Letter
              </button>
            )}
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={saving}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={saving}
              onClick={() => void handleSubmit(false)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontWeight: 700 }}
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
              {isAlreadyAttached ? 'Save Letter' : 'Attach Letter'}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={saving}
              onClick={() => void handleSubmit(true)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontWeight: 700 }}
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Eye size={14} />}
              {isAlreadyAttached ? 'Save & Preview' : 'Attach & Preview'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const AttachLetterModal: React.FC<AttachLetterModalProps> = ({
  sheet,
  subtitle,
  saving = false,
  onClose,
  onSave
}) => {
  if (!sheet) return null;
  const resetKey = `${sheet.id}_${sheet.updatedAt || ''}_${sheet.transportPermitLetter?.updatedAt || ''}`;
  return (
    <AttachLetterModalInner
      key={resetKey}
      sheet={sheet}
      subtitle={subtitle}
      saving={saving}
      onClose={onClose}
      onSave={onSave}
    />
  );
};
