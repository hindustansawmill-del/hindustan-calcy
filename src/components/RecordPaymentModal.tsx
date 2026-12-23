import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { MeasurementSheet } from '../types';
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
  const [savingPayment, setSavingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState('');

  useEffect(() => {
    if (!sheet) return;
    const summary = resolveSheetPaymentSummary(sheet);
    setPaidInput(String(summary.paidAmount));
    setInstallmentInput('');
    setPaymentNoteInput(summary.paymentNote || '');
    setPaymentError('');
    setSavingPayment(false);
  }, [sheet]);

  if (!sheet) return null;

  const payment = resolveSheetPaymentSummary(sheet);

  const handleApplyInstallment = () => {
    const addVal = parseFloat(installmentInput);
    if (Number.isNaN(addVal) || addVal <= 0) return;
    const currentPaid = parseFloat(paidInput) || 0;
    const nextPaid = Math.min(
      payment.billTotal > 0 ? payment.billTotal : currentPaid + addVal,
      Math.round((currentPaid + addVal) * 100) / 100
    );
    setPaidInput(String(nextPaid));
    setInstallmentInput('');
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
        ? Math.min(billTotal, Math.round(parsedPaid * 100) / 100)
        : Math.round(parsedPaid * 100) / 100;

    setSavingPayment(true);
    setPaymentError('');
    try {
      const existingFull =
        (await dbService.getSheetById(sheet.id, userId, userRole)) || sheet;

      const updatedPayload: Partial<MeasurementSheet> = {
        ...existingFull,
        isConfirmed: true,
        paidAmount: clampedPaid,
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
          maxWidth: '460px',
          background: '#ffffff',
          padding: '1.25rem',
          borderRadius: '16px',
          boxShadow: '0 24px 48px rgba(15, 23, 42, 0.35)'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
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
            marginBottom: '0.85rem',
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
                onClick={() => setPaidInput(String(payment.billTotal))}
                style={{ fontSize: '0.7rem', padding: '0.25rem 0.5rem' }}
              >
                Full Paid (₹{formatIndianCurrency(payment.billTotal)})
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setPaidInput(String(Math.round((payment.billTotal / 2) * 100) / 100))}
                style={{ fontSize: '0.7rem', padding: '0.25rem 0.5rem' }}
              >
                50%
              </button>
              {payment.advanceAmount > 0 && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => setPaidInput(String(payment.advanceAmount))}
                  style={{ fontSize: '0.7rem', padding: '0.25rem 0.5rem' }}
                >
                  Advance Only (₹{formatIndianCurrency(payment.advanceAmount)})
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

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.25rem' }}>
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
