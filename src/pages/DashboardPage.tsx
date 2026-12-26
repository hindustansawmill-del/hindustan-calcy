import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Plus,
  FileSpreadsheet,
  Layers,
  Box,
  Maximize2,
  Calendar,
  Clock,
  User,
  ArrowRight,
  Search,
  ExternalLink,
  Trash2,
  Copy,
  FileDown
} from 'lucide-react';
import type { BusinessSettings, MeasurementSheet } from '../types';
import { dbService } from '../services/db';
import { formatCompact, formatValue, formatInvoiceTimestamp } from '../utils/calculator';
import { useAuth } from '../contexts/AuthContext';
import { ConfirmModal } from '../components/ConfirmModal';
import { resolveBusinessSettings } from '../utils/businessSettings';

interface DashboardPageProps {
  onNewSheet: () => void;
  onNewMeasurementSheet?: () => void;
  onOpenSheet: (sheet: MeasurementSheet) => void;
  onViewAllSheets: () => void;
  businessSettings?: BusinessSettings;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  onNewSheet,
  onNewMeasurementSheet,
  onOpenSheet,
  onViewAllSheets,
  businessSettings
}) => {
  const { user } = useAuth();
  const biz = resolveBusinessSettings(businessSettings);
  const [sheets, setSheets] = useState<MeasurementSheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [sheetToDelete, setSheetToDelete] = useState<MeasurementSheet | null>(null);

  const loadUserSheets = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    const uid = user?.id || 'guest';
    const role = user?.role;
    const data = await dbService.getSheets(uid, role);
    setSheets(data);
    if (showSpinner) setLoading(false);
  }, [user]);

  // Load sheets on mount and refresh quietly on cloud/CRM updates
  useEffect(() => {
    loadUserSheets(true);
    const onCloudUpdate = () => {
      loadUserSheets(false);
    };
    window.addEventListener('timberpro_cloud_sheets_updated', onCloudUpdate);
    return () => {
      window.removeEventListener('timberpro_cloud_sheets_updated', onCloudUpdate);
    };
  }, [loadUserSheets]);

  // Compute aggregate stats across all sheets (memoized to avoid looping on search input)
  const totalSheetsCount = sheets.length;
  const { totalCumulativePieces, totalCumulativeCft, totalCumulativeSqft } = useMemo(() => {
    let pieces = 0;
    let cft = 0;
    let sqft = 0;
    for (const s of sheets) {
      pieces += s.totalPieces || 0;
      cft += s.totalCft || 0;
      sqft += s.totalSqft || 0;
    }
    return {
      totalCumulativePieces: pieces,
      totalCumulativeCft: cft,
      totalCumulativeSqft: sqft
    };
  }, [sheets]);

  // Filter sheets by search query
  const recentSheets = useMemo(() => {
    const q = searchQuery.toLowerCase();
    const filtered = q
      ? sheets.filter((s) =>
          s.sheetName.toLowerCase().includes(q) ||
          (s.customerName && s.customerName.toLowerCase().includes(q)) ||
          (s.createdByName && s.createdByName.toLowerCase().includes(q)) ||
          (s.projectName && s.projectName.toLowerCase().includes(q)) ||
          (s.referenceNumber && s.referenceNumber.toLowerCase().includes(q))
        )
      : sheets;
    return filtered.slice(0, 5);
  }, [sheets, searchQuery]);

  const handleDuplicate = async (sheetId: string) => {
    const uid = user?.id || 'guest';
    const duplicated = await dbService.duplicateSheet(sheetId, uid, user?.role || 'admin');
    if (duplicated) {
      loadUserSheets();
    }
  };

  const confirmDelete = async () => {
    if (!sheetToDelete) return;
    const uid = user?.id || 'guest';
    await dbService.deleteSheet(sheetToDelete.id, uid);
    setSheetToDelete(null);
    loadUserSheets();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
      {/* Welcome Banner Card (Warm Walnut Wood Theme) */}
      <div
        className="dashboard-welcome-banner"
        style={{
          backgroundColor: '#2c1d14',
          backgroundImage:
            'linear-gradient(155deg, rgba(84, 57, 38, 0.86) 0%, rgba(56, 37, 25, 0.92) 55%, rgba(35, 22, 14, 0.96) 100%), url(/wood-bg.jpg)',
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          borderRadius: 'var(--radius-xl)',
          padding: '1.75rem 2rem',
          border: '1px solid rgba(255, 255, 255, 0.14)',
          boxShadow: '0 14px 36px -6px rgba(35, 22, 14, 0.34)',
          color: '#ffffff',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '1.25rem'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', flex: 1, minWidth: '240px' }}>
          <div
            style={{
              width: '66px',
              height: '66px',
              borderRadius: '16px',
              backgroundColor: '#ffffff',
              padding: '6px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 6px 18px rgba(15, 23, 42, 0.28)',
              flexShrink: 0
            }}
          >
            <img
              src={biz.logoDataUrl || '/logo-icon-transparent.png'}
              alt={`${biz.companyName} Logo`}
              className="welcome-banner-logo"
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain'
              }}
            />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.4rem', flexWrap: 'wrap' }}>
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 800,
                  textTransform: 'uppercase',
                  backgroundColor: 'rgba(255, 255, 255, 0.14)',
                  color: '#ffffff',
                  border: '1px solid rgba(255, 255, 255, 0.22)',
                  padding: '3px 9px',
                  borderRadius: '9999px'
                }}
              >
                {biz.companyName}{biz.sinceBadge ? ` • ${biz.sinceBadge}` : ''}
              </span>
              <span style={{ fontSize: '0.8rem', color: '#dfd5c7' }}>
                Logged in as {user?.id === 'hindustan-staff' ? biz.email : user?.email}
              </span>
            </div>
            <h1 style={{ fontSize: '1.85rem', color: '#ffffff', margin: 0 }}>
              Welcome back, {user?.id === 'hindustan-staff' ? biz.companyName : (user?.fullName || biz.companyName)}
            </h1>
            <p className="page-header-subtitle" style={{ margin: '0.5rem 0 0', color: '#dfd5c7', fontSize: '0.95rem', maxWidth: '580px' }}>
              Industrial CFT (Cubic Feet) &amp; SQFT (Square Feet) measurement platform.
              Manage lumber tallies, record sawing dimensions, and export certified reports.
            </p>
          </div>
        </div>

        {/* Primary Action Buttons */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center' }}>
          {onNewMeasurementSheet && (
            <button
              type="button"
              className="btn btn-secondary btn-lg"
              onClick={() => onNewMeasurementSheet()}
              style={{
                borderColor: 'rgba(255, 255, 255, 0.26)',
                color: '#ffffff',
                backgroundColor: 'rgba(255, 255, 255, 0.12)',
                fontWeight: 800
              }}
            >
              <Plus size={20} /> New Measurement Sheet
            </button>
          )}
          <button
            type="button"
            className="btn btn-lg"
            onClick={() => onNewSheet()}
            style={{
              backgroundColor: '#ffffff',
              color: '#231710',
              border: '1px solid #ffffff',
              fontWeight: 800,
              boxShadow: '0 6px 18px rgba(15, 23, 42, 0.25)'
            }}
          >
            <Plus size={20} /> Create New Sheet
          </button>
        </div>
      </div>

      {/* Aggregate Metric Cards across All User Sheets */}
      <div>
        <h2 style={{ fontSize: '1.2rem', marginBottom: '1rem', color: 'var(--text-main)' }}>
          Portfolio Cumulative Totals
        </h2>
        <div className="summary-grid">
          <div className="summary-card">
            <div className="summary-label">
              <FileSpreadsheet size={16} color="var(--primary-700)" />
              <span>Total Sheets</span>
            </div>
            <div className="summary-value">
              {formatCompact(totalSheetsCount)}
              <span className="summary-unit" style={{ color: 'var(--text-subtle)' }}>sheets</span>
            </div>
          </div>

          <div className="summary-card">
            <div className="summary-label">
              <Layers size={16} color="var(--primary-700)" />
              <span>Total Pieces</span>
            </div>
            <div className="summary-value">
              {formatCompact(totalCumulativePieces)}
              <span className="summary-unit">pcs</span>
            </div>
          </div>

          <div className="summary-card highlight-cft">
            <div className="summary-label">
              <Box size={16} color="var(--primary-800)" />
              <span>Total Volume</span>
            </div>
            <div className="summary-value" style={{ color: 'var(--primary-900)' }}>
              {formatValue(totalCumulativeCft, 3)}
              <span className="summary-unit" style={{ color: 'var(--primary-700)' }}>CFT</span>
            </div>
          </div>

          <div className="summary-card highlight">
            <div className="summary-label">
              <Maximize2 size={16} color="var(--primary-700)" />
              <span>Total Area</span>
            </div>
            <div className="summary-value" style={{ color: 'var(--primary-900)' }}>
              {formatValue(totalCumulativeSqft, 3)}
              <span className="summary-unit">SQFT</span>
            </div>
          </div>
        </div>
      </div>

      {/* Recent Measurement Sheets List */}
      <div className="card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '1rem',
            marginBottom: '1.25rem',
            paddingBottom: '1rem',
            borderBottom: '1px solid var(--border-light)'
          }}
        >
          <div>
            <h3 style={{ fontSize: '1.2rem', margin: 0 }}>Recently Edited Sheets</h3>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
              Open and continue editing your saved timber tallies
            </p>
          </div>

          {/* Quick Search & View All */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', width: '240px' }}>
              <Search
                size={16}
                color="var(--text-subtle)"
                style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                type="text"
                placeholder="Search sheets, customer..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ paddingLeft: '2.25rem', fontSize: '0.85rem' }}
              />
            </div>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onViewAllSheets}
            >
              View All ({totalSheetsCount}) <ArrowRight size={14} />
            </button>
          </div>
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-muted)' }}>
            Loading measurement sheets...
          </div>
        ) : recentSheets.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '3.5rem 1rem', color: 'var(--text-muted)' }}>
            <FileSpreadsheet size={40} color="var(--primary-600)" style={{ marginBottom: '0.75rem' }} />
            <h4 style={{ color: 'var(--text-main)', fontSize: '1.1rem', margin: '0 0 0.5rem' }}>
              {searchQuery ? 'No sheets matching your search' : 'No saved sheets yet'}
            </h4>
            <p style={{ fontSize: '0.9rem', margin: '0 0 1.25rem', maxWidth: '380px', marginInline: 'auto' }}>
              Get started by creating your first timber measurement sheet. Calculate CFT &amp; SQFT in real time.
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              {onNewMeasurementSheet && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNewMeasurementSheet()}>
                  <Plus size={16} /> New Measurement Sheet
                </button>
              )}
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onNewSheet()}>
                <Plus size={16} /> Create New Sheet
              </button>
            </div>
          </div>
        ) : (
          <div className="table-responsive">
            <table className="calc-table">
              <thead>
                <tr>
                  <th>Sheet Details</th>
                  <th>Customer / Project</th>
                  <th>Date</th>
                  <th style={{ textAlign: 'right' }}>Pieces</th>
                  <th style={{ textAlign: 'right' }}>Total CFT</th>
                  <th style={{ textAlign: 'right' }}>Total SQFT</th>
                  <th style={{ textAlign: 'center' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {recentSheets.map((sheet) => (
                  <tr key={sheet.id}>
                    <td>
                      <div>
                        <span
                          style={{
                            fontWeight: 700,
                            color: 'var(--text-main)',
                            cursor: 'pointer',
                            fontSize: '0.95rem'
                          }}
                          onClick={async () => {
                            const full = await dbService.getSheetById(
                              sheet.id,
                              user?.id || sheet.userId || 'guest',
                              user?.role || 'admin'
                            );
                            if (full) {
                              onOpenSheet(full);
                            } else if ((sheet.items && sheet.items.length > 0) || sheet.totalEntries === 0) {
                              onOpenSheet(sheet);
                            }
                          }}
                        >
                          {sheet.sheetName}
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap', marginTop: '0.2rem' }}>
                          {sheet.sheetMode === 'measurement' && (
                            <span
                              style={{
                                fontSize: '0.65rem',
                                fontWeight: 800,
                                color: '#1d4ed8',
                                backgroundColor: '#eff6ff',
                                border: '1px solid #bfdbfe',
                                padding: '1px 5px',
                                borderRadius: '3px'
                              }}
                            >
                              No Price
                            </span>
                          )}
                          <span style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)', color: 'var(--text-subtle)' }}>
                            {sheet.referenceNumber || 'NO-REF'}
                          </span>
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-subtle)' }}>
                            &bull; {sheet.totalEntries} entries
                          </span>
                        </div>
                        {sheet.createdByName && (
                          <div style={{ fontSize: '0.73rem', color: 'var(--primary-700)', fontWeight: 700, marginTop: '0.15rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                            <User size={11} /> Created by: {sheet.createdByName}
                          </div>
                        )}
                      </div>
                    </td>

                    <td>
                      <div style={{ fontSize: '0.88rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-main)' }}>
                          <User size={13} color="var(--primary-400)" />
                          <span>{sheet.customerName || 'Direct Customer'}</span>
                        </div>
                        {sheet.projectName && (
                          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                            {sheet.projectName}
                          </div>
                        )}
                      </div>
                    </td>

                    <td style={{ fontSize: '0.85rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <Calendar size={13} /> {sheet.measurementDate}
                      </div>
                      {(sheet.invoiceStartedAt || sheet.createdAt) && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.72rem', color: 'var(--text-subtle)', marginTop: '0.15rem' }}>
                          <Clock size={11} /> {formatInvoiceTimestamp(sheet.invoiceStartedAt || sheet.createdAt)}
                        </div>
                      )}
                    </td>

                    <td className="col-numeric" style={{ color: 'var(--text-main)' }}>
                      {formatCompact(sheet.totalPieces)}
                    </td>

                    <td className="col-numeric col-cft">
                      {formatValue(sheet.totalCft, 3)}
                    </td>

                    <td className="col-numeric col-sqft">
                      {formatValue(sheet.totalSqft, 3)}
                    </td>

                    <td style={{ textAlign: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ padding: '4px 8px', fontSize: '0.8rem' }}
                          title="Open & Continue Editing"
                          onClick={async () => {
                            const full = await dbService.getSheetById(sheet.id, user?.id || sheet.userId || 'guest', user?.role || 'admin');
                            if (full) {
                              onOpenSheet(full);
                            } else if ((sheet.items && sheet.items.length > 0) || sheet.totalEntries === 0) {
                              onOpenSheet(sheet);
                            } else {
                              alert('Could not load measurement rows from the database. Please check your connection and try again.');
                            }
                          }}
                        >
                          <ExternalLink size={13} /> Open
                        </button>

                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Download PDF"
                          style={{ padding: '5px' }}
                          onClick={async () => {
                            const full = await dbService.getSheetById(sheet.id, user?.id || sheet.userId || 'guest', user?.role || 'admin');
                            const targetSheet = full || (((sheet.items && sheet.items.length > 0) || sheet.totalEntries === 0) ? sheet : null);
                            if (!targetSheet) {
                              alert('Could not load measurement rows from the database. Please check your connection and try again.');
                              return;
                            }
                            const { exportSheetToPdf } = await import('../utils/exportPdf');
                            exportSheetToPdf(targetSheet);
                          }}
                        >
                          <FileDown size={14} />
                        </button>

                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Duplicate sheet"
                          style={{ padding: '5px' }}
                          onClick={() => handleDuplicate(sheet.id)}
                        >
                          <Copy size={14} />
                        </button>

                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Delete sheet"
                          style={{ padding: '5px', color: 'var(--danger-400)' }}
                          onClick={() => setSheetToDelete(sheet)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={Boolean(sheetToDelete)}
        title="Delete Measurement Sheet?"
        message={`Are you sure you want to permanently delete "${sheetToDelete?.sheetName}"? All ${sheetToDelete?.totalEntries || 0} measurement rows and calculated records will be removed.`}
        confirmLabel="Delete Sheet"
        isDestructive={true}
        onConfirm={confirmDelete}
        onCancel={() => setSheetToDelete(null)}
      />
    </div>
  );
};
