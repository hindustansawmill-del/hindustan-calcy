import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type {
  MeasurementSheet,
  PaymentMethodType,
  PaymentModeType,
  PaymentSplitBreakdown
} from '../types';
import { dbService } from '../services/db';
import { resolveSheetPaymentSummary } from '../utils/analytics';
import { formatIndianCurrency } from '../utils/indianNumberWords';

interface RecordPaymentModalProps {
  sheet: MeasurementSheet | null;
  userId: string;
  userRole?: string;
  onClose: () => void;
  onSaved: (savedSheet: MeasurementSheet) => void;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const parseMoney = (raw: string): number => {
  const n = parseFloat(raw);
  return Number.isFinite(n) && n > 0 ? round2(n) : 0;
};

export const RecordPaymentModal: React.FC<RecordPaymentModalProps> = ({
  sheet,
  userId,
  userRole,
  onClose,
  onSaved
}) => {
  const [paidInput, setPaidInput] = useState('');
  const [installmentInput, setInstallmentInput] = useState('');
  const [paymentNoteInput, setPaymentNoteInput] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>('cash');
  const [splitCash, setSplitCash] = useState('');
  const [splitUpi, setSplitUpi] = useState('');
  const [splitBank, setSplitBank] = useState('');
  const [savingPayment, setSavingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState('');

  useEffect(() => {
    if (!sheet) return;
    const summary = resolveSheetPaymentSummary(sheet);
    setPaidInput(String(summary.paidAmount));
    setInstallmentInput('');
    setPaymentNoteInput(summary.paymentNote || '');
    setPaymentMethod(sheet.paymentMethod || 'cash');
    setSplitCash(sheet.paymentSplit?.cash ? String(sheet.paymentSplit.cash) : '');
    setSplitUpi(sheet.paymentSplit?.upi ? String(sheet.paymentSplit.upi) : '');
    setSplitBank(sheet.paymentSplit?.bank ? String(sheet.paymentSplit.bank) : '');
    setPaymentError('');
    setSavingPayment(false);
  }, [sheet]);

  if (!sheet) return null;

  const payment = resolveSheetPaymentSummary(sheet);
  const parsedPaidNum = parseMoney(paidInput);
  const cashVal = parseMoney(splitCash);
  const upiVal = parseMoney(splitUpi);
  const bankVal = parseMoney(splitBank);
  const splitSum = round2(cashVal + upiVal + bankVal);
  const splitDiff = round2(parsedPaidNum - splitSum);
  const splitMatches = Math.abs(splitDiff) <= 0.01;

  const handleApplyInstallment = () => {
    const addVal = parseFloat(installmentInput);
    if (Number.isNaN(addVal) || addVal <= 0) return;
    const currentPaid = parseFloat(paidInput) || 0;
    const nextPaid = Math.min(
      payment.billTotal > 0 ? payment.billTotal : currentPaid + addVal,
      round2(currentPaid + addVal)
    );
    setPaidInput(String(nextPaid));
    setInstallmentInput('');
    if (paymentError) setPaymentError('');
  };

  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPaid = paidInput.trim() === '' ? 0 : Number(paidInput);
    if (Number.isNaN(parsedPaid) || parsedPaid < 0) {
      setPaymentError('Please enter a valid non-negative amount.');
      return;
    }

    const billTotal = payment.billTotal;
    const clampedPaid =
      billTotal > 0
        ? Math.min(billTotal, round2(parsedPaid))
        : round2(parsedPaid);

    let nextSplit: PaymentSplitBreakdown | undefined;
    if (clampedPaid > 0 && paymentMethod === 'split') {
      const sum = round2(cashVal + upiVal + bankVal);
      if (Math.abs(sum - clampedPaid) > 0.01) {
        setPaymentError(
          `Split total (₹${formatIndianCurrency(sum)}) must equal Total Paid Amount (₹${formatIndianCurrency(clampedPaid)}).`
        );
        return;
      }
      nextSplit = { cash: cashVal, upi: upiVal, bank: bankVal };
    }

    const nextMode: PaymentModeType =
      clampedPaid <= 0
        ? 'credit'
        : billTotal > 0 && clampedPaid >= billTotal - 0.01
          ? 'full'
          : 'advance';
    const nextMethod: PaymentMethodType | undefined =
      clampedPaid <= 0 ? undefined : paymentMethod;

    setSavingPayment(true);
    setPaymentError('');
    try {
      const existingFull =
        (await dbService.getSheetById(sheet.id, userId, userRole)) || sheet;

      const updatedPayload: Partial<MeasurementSheet> = {
        ...existingFull,
        isConfirmed: true,
        paidAmount: clampedPaid,
        paymentMode: nextMode,
        paymentMethod: nextMethod,
        paymentSplit: nextSplit,
        paymentUpdatedAt: new Date().toISOString(),
        paymentNote: paymentNoteInput.trim()
      };

      const { sheet: savedSheet } = await dbService.saveSheet(updatedPayload, userId);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('timberpro_cloud_sheets_updated', { detail: { sheetId: savedSheet.id } })
        );
      }
      onSaved(savedSheet);
      onClose();
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Failed to update payment status.');
    } finally {
      setSavingPayment(false);
    }
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      onClick={() => {
        if (!savingPayment) onClose();
      }}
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
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '470px',
          maxHeight: '92vh',
          overflowY: 'auto',
          background: '#ffffff',
          padding: '1.2rem',
          borderRadius: '16px',
          boxShadow: '0 24px 48px rgba(15, 23, 42, 0.35)'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.8rem' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: '#231710' }}>
              Record Payment Received
            </h3>
            <div style={{ fontSize: '0.76rem', color: '#6b5b4c' }}>
              {sheet.customerName || sheet.sheetName} ({sheet.referenceNumber || sheet.measurementDate})
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            disabled={savingPayment}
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
            background: '#faf7f2',
            marginBottom: '0.8rem',
            textAlign: 'center'
          }}
        >
          <div>
            <div style={{ fontSize: '0.68rem', color: '#8a7969', fontWeight: 700 }}>Bill Total</div>
            <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#231710' }}>
              ₹{formatIndianCurrency(payment.billTotal)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: '0.68rem', color: '#8a7969', fontWeight: 700 }}>Current Paid</div>
            <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#047857' }}>
              ₹{formatIndianCurrency(payment.paidAmount)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: '0.68rem', color: '#8a7969', fontWeight: 700 }}>Current Due</div>
            <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#b91c1c' }}>
              ₹{formatIndianCurrency(payment.dueAmount)}
            </div>
          </div>
        </div>

        <form onSubmit={handleSavePayment} style={{ display: 'flex', flexDirection: 'column', gap: '0.72rem' }}>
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
              onChange={(e) => {
                setPaidInput(e.target.value);
                if (paymentError) setPaymentError('');
              }}
              placeholder="Enter total amount paid so far"
              required
            />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginTop: '0.45rem' }}>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  setPaidInput(String(payment.billTotal));
                  if (paymentError) setPaymentError('');
                }}
                style={{ fontSize: '0.7rem', padding: '0.25rem 0.5rem' }}
              >
                Full Paid (₹{formatIndianCurrency(payment.billTotal)})
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  setPaidInput(String(round2(payment.billTotal / 2)));
                  if (paymentError) setPaymentError('');
                }}
                style={{ fontSize: '0.7rem', padding: '0.25rem 0.5rem' }}
              >
                50%
              </button>
              {payment.advanceAmount > 0 && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setPaidInput(String(payment.advanceAmount));
                    if (paymentError) setPaymentError('');
                  }}
                  style={{ fontSize: '0.7rem', padding: '0.25rem 0.5rem' }}
                >
                  Advance Only (₹{formatIndianCurrency(payment.advanceAmount)})
                </button>
              )}
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  setPaidInput('0');
                  setSplitCash('');
                  setSplitUpi('');
                  setSplitBank('');
                  if (paymentError) setPaymentError('');
                }}
                style={{ fontSize: '0.7rem', padding: '0.25rem 0.5rem', color: '#b91c1c' }}
              >
                Clear / ₹0 Paid
              </button>
            </div>
          </div>

          {/* Paid by: Cash / UPI / Bank / Split */}
          {parsedPaidNum > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#462f20' }}>Paid by</span>
                <div style={{ display: 'flex', gap: '0.32rem', flexWrap: 'wrap' }}>
                  {([
                    { id: 'cash', label: 'Cash' },
                    { id: 'upi', label: 'UPI' },
                    { id: 'bank', label: 'Bank' },
                    { id: 'split', label: 'Split' }
                  ] as const).map((opt) => {
                    const active = paymentMethod === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setPaymentMethod(opt.id);
                          if (paymentError) setPaymentError('');
                        }}
                        style={{
                          padding: '0.28rem 0.72rem',
                          borderRadius: '999px',
                          fontSize: '0.74rem',
                          fontWeight: 800,
                          cursor: 'pointer',
                          border: active ? '1px solid #231710' : '1px solid #dfd5c7',
                          backgroundColor: active ? '#231710' : '#ffffff',
                          color: active ? '#ffffff' : '#462f20'
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {paymentMethod === 'split' && (
                <div
                  style={{
                    border: '1px solid #e6ddd0',
                    borderRadius: '12px',
                    padding: '0.6rem 0.7rem',
                    backgroundColor: '#faf7f2',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.42rem'
                  }}
                >
                  {([
                    { label: 'Cash', dot: '#16a34a', value: splitCash, setter: setSplitCash },
                    { label: 'UPI', dot: '#2563eb', value: splitUpi, setter: setSplitUpi },
                    { label: 'Bank', dot: '#7c3aed', value: splitBank, setter: setSplitBank }
                  ] as const).map((row) => (
                    <div
                      key={row.label}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.6rem'
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', fontWeight: 800, color: '#231710' }}>
                        <span style={{ width: '8px', height: '8px', borderRadius: '999px', backgroundColor: row.dot }} />
                        {row.label}
                      </span>
                      <div style={{ position: 'relative', width: '150px' }}>
                        <span style={{ position: 'absolute', left: '0.6rem', top: '50%', transform: 'translateY(-50%)', color: '#8a7969', fontSize: '0.8rem', fontWeight: 700 }}>
                          ₹
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          className="form-input"
                          value={row.value}
                          onChange={(e) => {
                            row.setter(e.target.value);
                            if (paymentError) setPaymentError('');
                          }}
                          placeholder="0"
                          style={{
                            width: '100%',
                            height: '34px',
                            paddingLeft: '1.5rem',
                            textAlign: 'right',
                            fontFamily: 'var(--font-mono)',
                            fontSize: '0.84rem',
                            fontWeight: 700
                          }}
                        />
                      </div>
                    </div>
                  ))}

                  <div
                    style={{
                      marginTop: '0.15rem',
                      padding: '0.38rem 0.55rem',
                      borderRadius: '8px',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      backgroundColor: splitMatches ? '#ecfdf5' : '#fff7ed',
                      color: splitMatches ? '#047857' : '#9a3412',
                      border: `1px solid ${splitMatches ? '#a7f3d0' : '#fed7aa'}`
                    }}
                  >
                    {splitMatches
                      ? `Split matches ₹${formatIndianCurrency(parsedPaidNum)} (Cash + UPI + Bank)`
                      : splitDiff > 0
                        ? `₹${formatIndianCurrency(splitDiff)} still to enter (Cash + UPI + Bank must equal ₹${formatIndianCurrency(parsedPaidNum)})`
                        : `₹${formatIndianCurrency(Math.abs(splitDiff))} over Total Paid Amount`}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Quick Installment Adder */}
          <div style={{ padding: '0.6rem', borderRadius: '10px', background: '#f4efe6' }}>
            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#462f20', marginBottom: '0.3rem' }}>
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

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.2rem' }}>
            <button
              type="button"
              className="btn btn-outline"
              onClick={onClose}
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
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
