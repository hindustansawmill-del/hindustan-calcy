import React, { useState, useRef, useEffect } from 'react';
import { Lock, KeyRound, Eye, EyeOff, ArrowRight, ShieldCheck } from 'lucide-react';
import type { BusinessSettings } from '../types';
import { staffPinService, type StaffPinEntry } from '../services/staffPinService';

interface PinLoginScreenProps {
  businessSettings: BusinessSettings;
  onLoginSuccess: (entry: StaffPinEntry) => void;
  onNavigateToAdmin: () => void;
}

export const PinLoginScreen: React.FC<PinLoginScreenProps> = ({
  businessSettings,
  onLoginSuccess,
  onNavigateToAdmin
}) => {
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [hasPinsConfigured, setHasPinsConfigured] = useState<boolean | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let mounted = true;
    staffPinService.getAllPins().then((pins) => {
      if (mounted) {
        setHasPinsConfigured(pins.length > 0);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  const submitPin = async (pinValue: string) => {
    const clean = pinValue.replace(/\D/g, '').slice(0, 4);
    if (clean.length !== 4) {
      setError('Please enter your 4-digit PIN.');
      inputRef.current?.focus();
      return;
    }

    setIsVerifying(true);
    setError(null);
    try {
      const matched = await staffPinService.verifyPin(clean);
      if (matched) {
        staffPinService.setActiveSession(matched);
        onLoginSuccess(matched);
      } else {
        setError('Invalid 4-digit PIN. Please try again.');
        setPin('');
        inputRef.current?.focus();
      }
    } catch {
      setError('Unable to verify PIN right now. Please try again.');
    } finally {
      setIsVerifying(false);
    }
  };

  const handlePinChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 4);
    setPin(digits);
    if (error) setError(null);
    if (digits.length === 4) {
      void submitPin(digits);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitPin(pin);
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        backgroundColor: '#2c1d14',
        backgroundImage:
          'linear-gradient(155deg, rgba(84, 57, 38, 0.88) 0%, rgba(56, 37, 25, 0.94) 55%, rgba(35, 22, 14, 0.98) 100%), url(/wood-bg.jpg)',
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1.5rem',
        fontFamily: 'Inter, system-ui, -apple-system, sans-serif'
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '400px',
          backgroundColor: '#ffffff',
          borderRadius: '18px',
          padding: '2rem 1.75rem',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.45)',
          border: '1px solid #e8dfd3'
        }}
      >
        <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
          <img
            src={businessSettings.logoDataUrl || '/logo-icon-transparent.png'}
            alt={businessSettings.companyName}
            style={{
              width: '56px',
              height: '56px',
              objectFit: 'contain',
              marginBottom: '0.65rem'
            }}
          />
          <h1
            style={{
              fontSize: '1.15rem',
              fontWeight: 900,
              color: '#231710',
              margin: '0 0 0.25rem',
              letterSpacing: '-0.02em'
            }}
          >
            {businessSettings.companyName}
          </h1>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              backgroundColor: '#eff6ff',
              color: '#1d4ed8',
              padding: '4px 12px',
              borderRadius: '9999px',
              fontSize: '0.76rem',
              fontWeight: 800,
              marginTop: '0.35rem'
            }}
          >
            <KeyRound size={13} /> Staff 4-Digit PIN Login
          </div>
          <p style={{ fontSize: '0.84rem', color: '#8a7969', margin: '0.65rem 0 0' }}>
            Enter your 4-digit PIN to access the calculator &amp; billing
          </p>
        </div>

        {hasPinsConfigured === false && (
          <div
            style={{
              backgroundColor: '#fffbeb',
              border: '1px solid #fde68a',
              color: '#92400e',
              padding: '0.75rem 0.9rem',
              borderRadius: '10px',
              fontSize: '0.8rem',
              fontWeight: 600,
              marginBottom: '1rem',
              textAlign: 'center'
            }}
          >
            No staff PINs have been added yet. Please open{' '}
            <button
              type="button"
              onClick={onNavigateToAdmin}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                color: '#1d4ed8',
                fontWeight: 800,
                textDecoration: 'underline',
                cursor: 'pointer'
              }}
            >
              Hindustan Admin (/admin)
            </button>{' '}
            to create staff PINs.
          </div>
        )}

        <form onSubmit={handleFormSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div>
            <label
              htmlFor="staff-pin-input"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.35rem',
                fontSize: '0.82rem',
                fontWeight: 800,
                color: '#462f20',
                marginBottom: '0.45rem'
              }}
            >
              <Lock size={14} color="#0284c7" /> 4-Digit PIN
            </label>
            <div style={{ position: 'relative' }}>
              <input
                ref={inputRef}
                id="staff-pin-input"
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={4}
                autoFocus
                value={pin}
                onChange={(e) => handlePinChange(e.target.value)}
                placeholder="• • • •"
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '0.85rem 2.75rem 0.85rem 1rem',
                  fontSize: '1.5rem',
                  fontWeight: 900,
                  letterSpacing: '0.55em',
                  textAlign: 'center',
                  fontFamily: 'var(--font-mono, monospace)',
                  borderRadius: '12px',
                  border: error ? '2px solid #dc2626' : '2px solid #dfd5c7',
                  backgroundColor: '#faf7f2',
                  color: '#231710',
                  outline: 'none'
                }}
              />
              <button
                type="button"
                onClick={() => setShowPin((prev) => !prev)}
                aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                style={{
                  position: 'absolute',
                  right: '10px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  color: '#8a7969',
                  cursor: 'pointer',
                  padding: '4px',
                  display: 'flex',
                  alignItems: 'center'
                }}
              >
                {showPin ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {error && (
              <div style={{ color: '#dc2626', fontSize: '0.8rem', fontWeight: 700, marginTop: '0.45rem', textAlign: 'center' }}>
                {error}
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={isVerifying || pin.length !== 4}
            style={{
              width: '100%',
              padding: '0.85rem 1rem',
              borderRadius: '12px',
              border: 'none',
              background: pin.length === 4 ? 'linear-gradient(180deg, #332217 0%, #231710 100%)' : '#b8a693',
              color: '#ffffff',
              fontSize: '0.92rem',
              fontWeight: 800,
              cursor: pin.length === 4 && !isVerifying ? 'pointer' : 'not-allowed',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.4rem',
              boxShadow: pin.length === 4 ? '0 8px 20px rgba(15, 23, 42, 0.25)' : 'none'
            }}
          >
            <span>{isVerifying ? 'Verifying...' : 'Login to Website'}</span>
            <ArrowRight size={16} />
          </button>
        </form>

        <div
          style={{
            marginTop: '1.35rem',
            paddingTop: '1rem',
            borderTop: '1px solid #e8dfd3',
            display: 'flex',
            justifyContent: 'center'
          }}
        >
          <button
            type="button"
            onClick={onNavigateToAdmin}
            style={{
              background: 'none',
              border: 'none',
              color: '#6b5b4c',
              fontSize: '0.8rem',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem'
            }}
          >
            <ShieldCheck size={14} color="#0284c7" /> Manage Staff PINs (Admin)
          </button>
        </div>
      </div>
    </div>
  );
};
