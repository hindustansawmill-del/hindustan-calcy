import React, { useState, useRef, useEffect } from 'react';
import {
  Sparkles,
  Send,
  Trash2,
  CheckCircle2,
  XCircle,
  ExternalLink,
  AlertTriangle,
  Loader2,
  ShieldCheck
} from 'lucide-react';
import type { MeasurementSheet } from '../types';
import { dbService } from '../services/db';
import { useAuth } from '../contexts/AuthContext';

export interface PendingAiAction {
  id: string;
  type: 'create_sheet' | 'record_payment' | 'confirm_sheet' | 'update_customer' | 'delete_sheet';
  badge: string;
  title: string;
  summary: string;
  targetSheetId?: string;
  targetRef?: string;
  expectedUpdatedAt?: string;
  warning?: string;
  highlights: Array<{ label: string; value: string }>;
  diffs?: Array<{ label: string; before: string; after: string }>;
  lines?: Array<{ title: string; subtitle: string; metric: string; amount?: string }>;
  payload: Record<string, any>;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolsUsed?: string[];
  pendingAction?: PendingAiAction;
  actionState?: 'pending' | 'executing' | 'executed' | 'cancelled' | 'error';
  actionResultMessage?: string;
  executedSheetId?: string;
  isError?: boolean;
}

interface AiPageProps {
  activeStaffName?: string;
  onOpenSheet: (sheet: MeasurementSheet, initialStep?: 6 | 8) => void;
}

const QUICK_PROMPTS = [
  "Today's sales vs purchase",
  'Total due this month',
  'Create measurement sheet for 10 teak logs',
  'How do Round Log slabs work?'
];

/** Safe inline bold formatter without dangerouslySetInnerHTML */
function renderFormattedText(text: string): React.ReactNode {
  const lines = text.split('\n');
  return lines.map((line, lineIdx) => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    const renderedParts = parts.map((part, pIdx) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return <strong key={pIdx}>{part.slice(2, -2)}</strong>;
      }
      return <React.Fragment key={pIdx}>{part}</React.Fragment>;
    });
    return (
      <React.Fragment key={lineIdx}>
        {renderedParts}
        {lineIdx < lines.length - 1 && <br />}
      </React.Fragment>
    );
  });
}

function createWelcomeMessage(): ChatMessage {
  return {
    id: 'welcome',
    role: 'assistant',
    content:
      'Hello! I am **Calcy AI** for Hindustan Saw Mills and Wood Industries.\nAsk me about live **sales, purchases, dues, customers, or timber formulas** — or ask me to **prepare** a new measurement sheet, bill, payment, or confirmation. Nothing is saved until you click **Confirm & Save**.'
  };
}

export const AiPage: React.FC<AiPageProps> = ({ activeStaffName, onOpenSheet }) => {
  const { user } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>(() => [createWelcomeMessage()]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [openingSheetId, setOpeningSheetId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const staffName = activeStaffName || user?.fullName || 'Staff';

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  const sendMessage = async (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text || sending) return;

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    if (rawText === undefined) setInput('');
    setSending(true);

    try {
      const apiHistory = nextMessages
        .filter((m) => m.id !== 'welcome' && !m.isError)
        .map((m) => ({ role: m.role, content: m.content }));

      const response = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: apiHistory,
          staffName
        })
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: `e_${Date.now()}`,
            role: 'assistant',
            content: data?.error || `Request failed (HTTP ${response.status}). Check that GEMINI_API_KEY is configured.`,
            isError: true
          }
        ]);
        return;
      }

      const pendingAction = data.pendingAction as PendingAiAction | undefined;
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          content: String(data.reply || ''),
          toolsUsed: Array.isArray(data.toolsUsed) ? data.toolsUsed : [],
          ...(pendingAction ? { pendingAction, actionState: 'pending' as const } : {})
        }
      ]);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          content: err?.message || 'Unable to reach /api/ai right now. Please try again.',
          isError: true
        }
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleConfirmAction = async (messageId: string, action: PendingAiAction) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? { ...m, actionState: 'executing', actionResultMessage: undefined }
          : m
      )
    );

    try {
      const response = await fetch('/api/ai-execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pendingAction: action,
          staffName
        })
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.ok) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  actionState: 'error',
                  actionResultMessage: data?.error || `Could not save (HTTP ${response.status}).`
                }
              : m
          )
        );
        return;
      }

      const sheetId = typeof data.sheetId === 'string' ? data.sheetId : action.targetSheetId;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                actionState: 'executed',
                actionResultMessage: data.summary || 'Saved successfully to Supabase.',
                executedSheetId: action.type === 'delete_sheet' ? undefined : sheetId
              }
            : m
        )
      );

      // Notify Dashboard / Sales / Purchase / Customers / Analytics to refresh live data
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('timberpro_cloud_sheets_updated', { detail: { sheetId } })
        );
      }
    } catch (err: any) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                actionState: 'error',
                actionResultMessage: err?.message || 'Network error while saving.'
              }
            : m
        )
      );
    }
  };

  const handleCancelAction = (messageId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? {
              ...m,
              actionState: 'cancelled',
              actionResultMessage: 'Cancelled — no changes were made.'
            }
          : m
      )
    );
  };

  const handleOpenExecutedSheet = async (sheetId: string) => {
    setOpeningSheetId(sheetId);
    try {
      const full = await dbService.getSheetById(sheetId, user?.id || 'guest', user?.role || 'admin');
      if (full) {
        onOpenSheet(full, full.sheetMode === 'measurement' ? 8 : 6);
      } else {
        alert('Sheet saved to cloud, please refresh if it does not appear immediately.');
      }
    } finally {
      setOpeningSheetId(null);
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '0.75rem',
        maxWidth: '860px',
        margin: '0 auto',
        width: '100%'
      }}
    >
      {/* Header Card (Warm Walnut Wood Theme) */}
      <div
        className="card"
        style={{
          padding: '0.85rem 1rem',
          borderRadius: '18px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.6rem',
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}>
          <div
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '12px',
              background: 'linear-gradient(155deg, #543926 0%, #332217 60%, #1d120c 100%)',
              color: '#f3e4be',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              boxShadow: '0 4px 12px rgba(35, 22, 14, 0.24)'
            }}
          >
            <Sparkles size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 900, color: '#231710', lineHeight: 1.2 }}>
              Calcy AI
            </h2>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.25rem',
                fontSize: '0.68rem',
                fontWeight: 800,
                color: '#462f20',
                backgroundColor: '#f5f0e7',
                border: '1px solid #e6ddd0',
                padding: '1px 7px',
                borderRadius: '999px',
                marginTop: '0.18rem'
              }}
            >
              <ShieldCheck size={11} /> Confirm-Before-Write &bull; Live DB
            </span>
          </div>
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => setMessages([createWelcomeMessage()])}
          disabled={sending}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontWeight: 700 }}
        >
          <Trash2 size={13} /> Clear
        </button>
      </div>

      {/* Quick Prompt Chips */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
        {QUICK_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={sending}
            onClick={() => void sendMessage(prompt)}
            style={{
              padding: '0.38rem 0.72rem',
              borderRadius: '999px',
              border: '1px solid #dfd5c7',
              backgroundColor: '#ffffff',
              color: '#462f20',
              fontSize: '0.76rem',
              fontWeight: 700,
              cursor: 'pointer',
              boxShadow: '0 1px 4px rgba(35, 22, 14, 0.05)'
            }}
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Conversation Thread */}
      <div
        className="card"
        style={{
          padding: '0.85rem',
          borderRadius: '18px',
          minHeight: '50vh',
          maxHeight: '62vh',
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.75rem',
          backgroundColor: '#faf7f2'
        }}
      >
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          const action = msg.pendingAction;
          const isDelete = action?.type === 'delete_sheet';

          return (
            <div
              key={msg.id}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: isUser ? 'flex-end' : 'flex-start',
                gap: '0.35rem'
              }}
            >
              {/* Source / Tool Chips */}
              {!isUser && msg.toolsUsed && msg.toolsUsed.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.28rem', paddingLeft: '0.15rem' }}>
                  {msg.toolsUsed.map((label, idx) => (
                    <span
                      key={`${msg.id}-tool-${idx}`}
                      style={{
                        fontSize: '0.64rem',
                        fontWeight: 800,
                        padding: '1px 7px',
                        borderRadius: '999px',
                        backgroundColor: '#ebe3d7',
                        color: '#462f20'
                      }}
                    >
                      {label}
                    </span>
                  ))}
                </div>
              )}

              {/* Message Bubble */}
              <div
                style={{
                  maxWidth: isUser ? '86%' : '94%',
                  padding: '0.65rem 0.85rem',
                  borderRadius: isUser ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
                  backgroundColor: isUser
                    ? '#231710'
                    : msg.isError
                      ? '#fef2f2'
                      : '#ffffff',
                  color: isUser
                    ? '#ffffff'
                    : msg.isError
                      ? '#991b1b'
                      : '#1f150e',
                  border: isUser
                    ? '1px solid #231710'
                    : msg.isError
                      ? '1px solid #fecaca'
                      : '1px solid #e8dfd3',
                  fontSize: '0.88rem',
                  lineHeight: 1.48,
                  boxShadow: '0 2px 8px rgba(35, 22, 14, 0.05)'
                }}
              >
                {renderFormattedText(msg.content)}
              </div>

              {/* Action Confirmation Card (Propose -> Confirm -> Execute) */}
              {action && (
                <div
                  style={{
                    width: '100%',
                    maxWidth: '560px',
                    backgroundColor: '#ffffff',
                    borderRadius: '16px',
                    border: isDelete ? '1.5px solid #fca5a5' : '1.5px solid #c8b8a4',
                    boxShadow: '0 6px 18px rgba(35, 22, 14, 0.08)',
                    overflow: 'hidden'
                  }}
                >
                  {/* Card Top Bar */}
                  <div
                    style={{
                      padding: '0.6rem 0.85rem',
                      backgroundColor: isDelete ? '#fef2f2' : '#f5f0e7',
                      borderBottom: `1px solid ${isDelete ? '#fecaca' : '#e8dfd3'}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.45rem',
                      flexWrap: 'wrap'
                    }}
                  >
                    <span
                      style={{
                        fontSize: '0.68rem',
                        fontWeight: 900,
                        textTransform: 'uppercase',
                        letterSpacing: '0.03em',
                        padding: '2px 8px',
                        borderRadius: '999px',
                        backgroundColor: isDelete ? '#dc2626' : '#231710',
                        color: '#ffffff'
                      }}
                    >
                      {action.badge}
                    </span>
                    <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#6b5b4c' }}>
                      {msg.actionState === 'executed'
                        ? 'Executed'
                        : msg.actionState === 'cancelled'
                          ? 'Cancelled'
                          : 'Awaiting Confirmation'}
                    </span>
                  </div>

                  {/* Card Body */}
                  <div style={{ padding: '0.75rem 0.85rem', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                    <div>
                      <div style={{ fontSize: '0.94rem', fontWeight: 900, color: '#231710' }}>
                        {action.title}
                      </div>
                      <div style={{ fontSize: '0.76rem', color: '#6b5b4c', marginTop: '0.12rem' }}>
                        {action.summary}
                      </div>
                    </div>

                    {action.warning && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.35rem',
                          padding: '0.4rem 0.6rem',
                          borderRadius: '9px',
                          backgroundColor: '#fef2f2',
                          border: '1px solid #fecaca',
                          color: '#991b1b',
                          fontSize: '0.74rem',
                          fontWeight: 700
                        }}
                      >
                        <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                        <span>{action.warning}</span>
                      </div>
                    )}

                    {/* Server-Computed Highlights */}
                    {action.highlights && action.highlights.length > 0 && (
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
                          gap: '0.4rem'
                        }}
                      >
                        {action.highlights.map((h, i) => (
                          <div
                            key={i}
                            style={{
                              backgroundColor: '#faf7f2',
                              border: '1px solid #e8dfd3',
                              borderRadius: '10px',
                              padding: '0.38rem 0.55rem'
                            }}
                          >
                            <div style={{ fontSize: '0.65rem', fontWeight: 700, color: '#8a7969', textTransform: 'uppercase' }}>
                              {h.label}
                            </div>
                            <div style={{ fontSize: '0.82rem', fontWeight: 900, color: '#231710', marginTop: '0.08rem' }}>
                              {h.value}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Line Item Previews */}
                    {action.lines && action.lines.length > 0 && (
                      <div
                        style={{
                          border: '1px solid #e8dfd3',
                          borderRadius: '10px',
                          overflow: 'hidden'
                        }}
                      >
                        {action.lines.map((line, i) => (
                          <div
                            key={i}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: '0.5rem',
                              padding: '0.4rem 0.6rem',
                              borderBottom: i < action.lines!.length - 1 ? '1px solid #f4efe6' : 'none',
                              fontSize: '0.76rem'
                            }}
                          >
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 800, color: '#231710' }}>{line.title}</div>
                              <div style={{ fontSize: '0.7rem', color: '#6b5b4c' }}>{line.subtitle}</div>
                            </div>
                            <div style={{ textAlign: 'right', flexShrink: 0, fontFamily: 'var(--font-mono)' }}>
                              <div style={{ fontWeight: 800, color: '#231710' }}>{line.metric}</div>
                              {line.amount && (
                                <div style={{ fontSize: '0.7rem', color: '#6b5b4c', fontWeight: 700 }}>{line.amount}</div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Before -> After Diffs */}
                    {action.diffs && action.diffs.length > 0 && (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.28rem',
                          backgroundColor: '#faf7f2',
                          border: '1px solid #e8dfd3',
                          borderRadius: '10px',
                          padding: '0.48rem 0.62rem'
                        }}
                      >
                        {action.diffs.map((d, i) => (
                          <div
                            key={i}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: '0.5rem',
                              fontSize: '0.75rem',
                              flexWrap: 'wrap'
                            }}
                          >
                            <span style={{ fontWeight: 700, color: '#6b5b4c' }}>{d.label}</span>
                            <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 800, color: '#231710' }}>
                              <span style={{ color: '#8a7969', textDecoration: 'line-through', marginRight: '0.35rem' }}>
                                {d.before}
                              </span>
                              → {d.after}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Status / Result Feedback */}
                    {msg.actionResultMessage && (
                      <div
                        style={{
                          padding: '0.42rem 0.65rem',
                          borderRadius: '9px',
                          fontSize: '0.76rem',
                          fontWeight: 700,
                          backgroundColor:
                            msg.actionState === 'executed'
                              ? '#f0fdf4'
                              : msg.actionState === 'error'
                                ? '#fef2f2'
                                : '#f5f0e7',
                          color:
                            msg.actionState === 'executed'
                              ? '#15803d'
                              : msg.actionState === 'error'
                                ? '#b91c1c'
                                : '#6b5b4c',
                          border: `1px solid ${
                            msg.actionState === 'executed'
                              ? '#bbf7d0'
                              : msg.actionState === 'error'
                                ? '#fecaca'
                                : '#e8dfd3'
                          }`
                        }}
                      >
                        {msg.actionResultMessage}
                      </div>
                    )}

                    {/* Action Buttons */}
                    {(msg.actionState === 'pending' || msg.actionState === 'executing' || msg.actionState === 'error') && (
                      <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          disabled={msg.actionState === 'executing'}
                          onClick={() => void handleConfirmAction(msg.id, action)}
                          className="btn btn-sm"
                          style={{
                            flex: 1,
                            minHeight: '38px',
                            justifyContent: 'center',
                            backgroundColor: isDelete ? '#dc2626' : '#15803d',
                            color: '#ffffff',
                            border: 'none',
                            borderRadius: '11px',
                            fontWeight: 800,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem'
                          }}
                        >
                          {msg.actionState === 'executing' ? (
                            <>
                              <Loader2 size={14} className="spin" /> Saving...
                            </>
                          ) : (
                            <>
                              <CheckCircle2 size={15} /> {isDelete ? 'Confirm Delete' : 'Confirm & Save'}
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={msg.actionState === 'executing'}
                          onClick={() => handleCancelAction(msg.id)}
                          className="btn btn-secondary btn-sm"
                          style={{
                            minHeight: '38px',
                            padding: '0 0.9rem',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.3rem',
                            fontWeight: 700
                          }}
                        >
                          <XCircle size={14} /> Cancel
                        </button>
                      </div>
                    )}

                    {msg.actionState === 'executed' && msg.executedSheetId && (
                      <button
                        type="button"
                        disabled={openingSheetId === msg.executedSheetId}
                        onClick={() => void handleOpenExecutedSheet(msg.executedSheetId!)}
                        className="btn btn-primary btn-sm"
                        style={{
                          minHeight: '36px',
                          justifyContent: 'center',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.35rem',
                          fontWeight: 800
                        }}
                      >
                        <ExternalLink size={14} />
                        {openingSheetId === msg.executedSheetId ? 'Opening...' : 'Open Sheet'}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {sending && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', color: '#6b5b4c', fontSize: '0.82rem', fontWeight: 700, padding: '0.25rem 0.4rem' }}>
            <Loader2 size={15} className="spin" /> Thinking &amp; checking live DB...
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Composer Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage();
        }}
        className="card"
        style={{
          padding: '0.5rem 0.55rem 0.5rem 0.85rem',
          borderRadius: '16px',
          display: 'flex',
          alignItems: 'center',
          gap: '0.45rem'
        }}
      >
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={sending}
          placeholder="Ask about sales, dues, customers, or create a sheet..."
          style={{
            flex: 1,
            border: 'none',
            background: 'transparent',
            boxShadow: 'none',
            padding: '0.4rem 0',
            fontSize: '0.9rem',
            color: '#1f150e',
            outline: 'none'
          }}
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="btn btn-primary btn-sm"
          style={{
            height: '38px',
            padding: '0 0.95rem',
            borderRadius: '12px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.35rem',
            fontWeight: 800,
            flexShrink: 0
          }}
        >
          <Send size={14} /> Send
        </button>
      </form>
    </div>
  );
};
