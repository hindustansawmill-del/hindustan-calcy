import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Sparkles,
  Send,
  Trash2,
  CheckCircle2,
  XCircle,
  ExternalLink,
  AlertTriangle,
  Loader2,
  ShieldCheck,
  History,
  MessageSquarePlus,
  RotateCcw,
  X,
  Cloud,
  HardDrive
} from 'lucide-react';
import type { MeasurementSheet } from '../types';
import { dbService } from '../services/db';
import { staffPinService } from '../services/staffPinService';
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
  retryPrompt?: string;
  model?: string;
}

interface SavedAiConversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  knownSheetIds: string[];
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

interface AiPageProps {
  activeStaffName?: string;
  onOpenSheet: (sheet: MeasurementSheet, initialStep?: 6 | 8) => void;
}

const LOCAL_CONV_KEY_PREFIX = 'calcy_ai_conversations_v1_';
const MAX_API_HISTORY_MESSAGES = 8;

const QUICK_PROMPTS = [
  "Today's sales vs purchase",
  'Total due this month',
  'Create measurement sheet for 10 teak logs',
  'How do Round Log slabs work?'
];

function generateConversationUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function makeMessageId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function createTitleFromPrompt(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New Chat';
  return clean.length > 42 ? `${clean.slice(0, 42).trim()}…` : clean;
}

function formatConvTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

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

function getLocalStorageKey(staffName: string): string {
  const slug = staffName.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32) || 'staff';
  return `${LOCAL_CONV_KEY_PREFIX}${slug}`;
}

function readLocalConversations(staffName: string): SavedAiConversation[] {
  try {
    const raw = localStorage.getItem(getLocalStorageKey(staffName));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((c: any) => c && typeof c.id === 'string' && Array.isArray(c.messages))
      .sort((a: SavedAiConversation, b: SavedAiConversation) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
  } catch {
    return [];
  }
}

function writeLocalConversations(staffName: string, list: SavedAiConversation[]): void {
  try {
    const trimmed = list
      .slice()
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, 40);
    localStorage.setItem(getLocalStorageKey(staffName), JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

function sanitizeMessagesForLoad(msgs: ChatMessage[]): ChatMessage[] {
  if (!Array.isArray(msgs) || msgs.length === 0) return [createWelcomeMessage()];
  return msgs.map((m) => ({
    ...m,
    actionState: m.actionState === 'executing' ? 'pending' : m.actionState
  }));
}

function countUserAndAssistantMessages(msgs: ChatMessage[]): number {
  return msgs.filter((m) => m.id !== 'welcome' && !m.isError).length;
}

export const AiPage: React.FC<AiPageProps> = ({ activeStaffName, onOpenSheet }) => {
  const { user } = useAuth();
  const staffSession = staffPinService.getActiveSession();
  const staffName = activeStaffName || staffSession?.name || user?.fullName || 'Staff';
  const staffPin = staffSession?.pin || '';

  const [conversationId, setConversationId] = useState<string>(() => generateConversationUuid());
  const [conversationCreatedAt, setConversationCreatedAt] = useState<string>(() => new Date().toISOString());
  const [messages, setMessages] = useState<ChatMessage[]>(() => [createWelcomeMessage()]);
  const [knownSheetIds, setKnownSheetIds] = useState<string[]>([]);
  const [savedConversations, setSavedConversations] = useState<SavedAiConversation[]>([]);
  const [storageMode, setStorageMode] = useState<'cloud' | 'local'>('local');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [openingSheetId, setOpeningSheetId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const authHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (staffPin) h['x-staff-pin'] = staffPin;
    return h;
  }, [staffPin]);

  const loadConversations = useCallback(async () => {
    const localList = readLocalConversations(staffName);
    setSavedConversations(localList);
    try {
      const qs = new URLSearchParams({ staffName }).toString();
      const res = await fetch(`/api/ai-conversations?${qs}`, {
        headers: staffPin ? { 'x-staff-pin': staffPin } : undefined
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (!data?.ok) return;
      if (data.storage === 'cloud' && Array.isArray(data.conversations)) {
        setStorageMode('cloud');
        const cloudList: SavedAiConversation[] = data.conversations.map((c: any) => ({
          id: c.id,
          title: c.title || 'New Chat',
          messages: Array.isArray(c.messages) ? c.messages : [],
          knownSheetIds: Array.isArray(c.knownSheetIds) ? c.knownSheetIds : [],
          messageCount: typeof c.messageCount === 'number' ? c.messageCount : countUserAndAssistantMessages(c.messages || []),
          createdAt: c.createdAt || c.updatedAt || new Date().toISOString(),
          updatedAt: c.updatedAt || new Date().toISOString()
        }));
        setSavedConversations(cloudList);
        writeLocalConversations(staffName, cloudList);
      } else {
        setStorageMode('local');
      }
    } catch {
      setStorageMode('local');
    }
  }, [staffName, staffPin]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  const persistConversation = useCallback(
    async (
      targetId: string,
      targetCreatedAt: string,
      nextMsgs: ChatMessage[],
      nextKnownIds: string[]
    ) => {
      const meaningfulMsgs = nextMsgs.filter((m) => m.id !== 'welcome' && !m.isError);
      if (meaningfulMsgs.length === 0) return;

      const firstUserMsg = meaningfulMsgs.find((m) => m.role === 'user');
      const title = createTitleFromPrompt(firstUserMsg?.content || 'New Chat');
      const nowIso = new Date().toISOString();

      const record: SavedAiConversation = {
        id: targetId,
        title,
        messages: nextMsgs.filter((m) => !m.isError).slice(-120),
        knownSheetIds: Array.from(new Set(nextKnownIds)).slice(-40),
        messageCount: meaningfulMsgs.length,
        createdAt: targetCreatedAt,
        updatedAt: nowIso
      };

      setSavedConversations((prev) => {
        const merged = [record, ...prev.filter((c) => c.id !== targetId)].sort(
          (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        );
        writeLocalConversations(staffName, merged);
        return merged;
      });

      try {
        const res = await fetch('/api/ai-conversations', {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            id: record.id,
            title: record.title,
            messages: record.messages,
            knownSheetIds: record.knownSheetIds,
            staffName,
            staffPin
          })
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.storage === 'cloud') {
          setStorageMode('cloud');
        } else if (data?.storage === 'local') {
          setStorageMode('local');
        }
      } catch {
        setStorageMode('local');
      }
    },
    [authHeaders, staffName, staffPin]
  );

  const startNewChat = () => {
    setConversationId(generateConversationUuid());
    setConversationCreatedAt(new Date().toISOString());
    setMessages([createWelcomeMessage()]);
    setKnownSheetIds([]);
    setConfirmDeleteId(null);
    setHistoryOpen(false);
    inputRef.current?.focus();
  };

  const handleLoadConversation = (conv: SavedAiConversation) => {
    setConversationId(conv.id);
    setConversationCreatedAt(conv.createdAt || conv.updatedAt);
    setMessages(sanitizeMessagesForLoad(conv.messages));
    setKnownSheetIds(Array.isArray(conv.knownSheetIds) ? conv.knownSheetIds : []);
    setConfirmDeleteId(null);
    setHistoryOpen(false);
  };

  const handleDeleteConversation = async (id: string) => {
    setSavedConversations((prev) => {
      const next = prev.filter((c) => c.id !== id);
      writeLocalConversations(staffName, next);
      return next;
    });
    setConfirmDeleteId(null);

    if (id === conversationId) {
      setConversationId(generateConversationUuid());
      setConversationCreatedAt(new Date().toISOString());
      setMessages([createWelcomeMessage()]);
      setKnownSheetIds([]);
    }

    try {
      const qs = new URLSearchParams({ id, staffName }).toString();
      await fetch(`/api/ai-conversations?${qs}`, {
        method: 'DELETE',
        headers: staffPin ? { 'x-staff-pin': staffPin } : undefined
      });
    } catch {
      // Local deletion already applied
    }
  };

  const sendMessage = async (rawText?: string, isRetry = false) => {
    const text = (rawText ?? input).trim();
    if (!text || sending) return;

    const baseMessages = isRetry
      ? messages.filter((m) => !m.isError)
      : [...messages.filter((m) => !m.isError), { id: makeMessageId('u'), role: 'user' as const, content: text }];

    setMessages(baseMessages);
    if (rawText === undefined && !isRetry) setInput('');
    setSending(true);

    try {
      // Token-lean context: only send the most recent 8 non-error messages to Gemini
      const apiHistory = baseMessages
        .filter((m) => m.id !== 'welcome' && !m.isError)
        .slice(-MAX_API_HISTORY_MESSAGES)
        .map((m) => ({ role: m.role, content: m.content }));

      const response = await fetch('/api/ai', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          messages: apiHistory,
          knownSheetIds,
          staffName,
          staffPin
        })
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.ok) {
        const errorText =
          data?.error ||
          (response.status === 429 || response.status === 503
            ? 'Calcy AI is busy right now, please try again in a few seconds.'
            : `Request failed (HTTP ${response.status}). Please try again.`);

        setMessages((prev) => [
          ...prev,
          {
            id: makeMessageId('e'),
            role: 'assistant',
            content: errorText,
            isError: true,
            retryPrompt: text
          }
        ]);
        return;
      }

      const pendingAction = data.pendingAction as PendingAiAction | undefined;
      const mergedKnownIds = Array.from(
        new Set([
          ...knownSheetIds,
          ...(Array.isArray(data.knownSheetIds) ? data.knownSheetIds : [])
        ])
      ).slice(-40);
      setKnownSheetIds(mergedKnownIds);

      const assistantMsg: ChatMessage = {
        id: makeMessageId('a'),
        role: 'assistant',
        content: String(data.reply || ''),
        toolsUsed: Array.isArray(data.toolsUsed) ? data.toolsUsed : [],
        model: typeof data.model === 'string' ? data.model : undefined,
        ...(pendingAction ? { pendingAction, actionState: 'pending' as const } : {})
      };

      const finalMsgs = [...baseMessages, assistantMsg];
      setMessages(finalMsgs);
      void persistConversation(conversationId, conversationCreatedAt, finalMsgs, mergedKnownIds);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: makeMessageId('e'),
          role: 'assistant',
          content: err?.message || 'Unable to reach Calcy AI right now. Please try again.',
          isError: true,
          retryPrompt: text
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
        headers: authHeaders(),
        body: JSON.stringify({
          pendingAction: action,
          staffName,
          staffPin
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
      let updatedSnapshot: ChatMessage[] = [];
      setMessages((prev) => {
        updatedSnapshot = prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                actionState: 'executed',
                actionResultMessage: data.summary || 'Saved successfully to Supabase.',
                executedSheetId: action.type === 'delete_sheet' ? undefined : sheetId
              }
            : m
        );
        return updatedSnapshot;
      });

      if (updatedSnapshot.length > 0) {
        void persistConversation(conversationId, conversationCreatedAt, updatedSnapshot, knownSheetIds);
      }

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
    let updatedSnapshot: ChatMessage[] = [];
    setMessages((prev) => {
      updatedSnapshot = prev.map((m) =>
        m.id === messageId
          ? {
              ...m,
              actionState: 'cancelled',
              actionResultMessage: 'Cancelled — no changes were made.'
            }
          : m
      );
      return updatedSnapshot;
    });
    if (updatedSnapshot.length > 0) {
      void persistConversation(conversationId, conversationCreatedAt, updatedSnapshot, knownSheetIds);
    }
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
        maxWidth: '900px',
        margin: '0 auto',
        width: '100%',
        position: 'relative'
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

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setHistoryOpen((prev) => !prev)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.32rem', fontWeight: 700 }}
          >
            <History size={13} /> History ({savedConversations.length})
          </button>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={startNewChat}
            disabled={sending}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.32rem', fontWeight: 700 }}
          >
            <MessageSquarePlus size={13} /> New Chat
          </button>
        </div>
      </div>

      {/* History Slide-Over Drawer */}
      {historyOpen && (
        <div
          role="dialog"
          aria-label="Conversation history"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 80,
            display: 'flex',
            justifyContent: 'flex-end',
            backgroundColor: 'rgba(29, 18, 12, 0.36)'
          }}
          onClick={() => setHistoryOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(360px, 92vw)',
              height: '100%',
              backgroundColor: '#faf7f2',
              borderLeft: '1px solid #dfd5c7',
              boxShadow: '-8px 0 28px rgba(35, 22, 14, 0.16)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden'
            }}
          >
            <div
              style={{
                padding: '0.9rem 1rem',
                backgroundColor: '#231710',
                color: '#faf7f2',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.5rem'
              }}
            >
              <div>
                <div style={{ fontWeight: 900, fontSize: '0.96rem' }}>Chat History</div>
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.25rem',
                    fontSize: '0.68rem',
                    color: '#e6d8c4',
                    marginTop: '0.1rem'
                  }}
                >
                  {storageMode === 'cloud' ? <Cloud size={11} /> : <HardDrive size={11} />}
                  {storageMode === 'cloud' ? 'Saved in Supabase' : 'Saved locally on device'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                aria-label="Close history"
                style={{
                  background: 'rgba(255,255,255,0.12)',
                  border: 'none',
                  borderRadius: '9px',
                  width: '32px',
                  height: '32px',
                  color: '#ffffff',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <X size={16} />
              </button>
            </div>

            <div style={{ padding: '0.65rem 0.85rem', borderBottom: '1px solid #e8dfd3' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={startNewChat}
                style={{ width: '100%', justifyContent: 'center', fontWeight: 800, gap: '0.35rem' }}
              >
                <MessageSquarePlus size={14} /> Start New Chat
              </button>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '0.65rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              {savedConversations.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '2rem 1rem', fontSize: '0.82rem', color: '#8a7969' }}>
                  No saved conversations yet. Start chatting and your threads will auto-save here.
                </div>
              ) : (
                savedConversations.map((conv) => {
                  const isActive = conv.id === conversationId;
                  const isConfirmingDel = confirmDeleteId === conv.id;
                  return (
                    <div
                      key={conv.id}
                      style={{
                        backgroundColor: isActive ? '#efe6d8' : '#ffffff',
                        border: isActive ? '1.5px solid #8d6e52' : '1px solid #e8dfd3',
                        borderRadius: '12px',
                        padding: '0.58rem 0.68rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.4rem'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.45rem' }}>
                        <button
                          type="button"
                          onClick={() => handleLoadConversation(conv)}
                          style={{
                            flex: 1,
                            minWidth: 0,
                            background: 'none',
                            border: 'none',
                            padding: 0,
                            textAlign: 'left',
                            cursor: 'pointer'
                          }}
                        >
                          <div
                            style={{
                              fontSize: '0.84rem',
                              fontWeight: 800,
                              color: '#231710',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {conv.title}
                          </div>
                          <div style={{ fontSize: '0.7rem', color: '#7a6857', marginTop: '0.15rem' }}>
                            {formatConvTime(conv.updatedAt)} &bull; {conv.messageCount} msg{conv.messageCount === 1 ? '' : 's'}
                          </div>
                        </button>

                        {!isConfirmingDel && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(conv.id)}
                            aria-label="Delete conversation"
                            style={{
                              background: 'none',
                              border: 'none',
                              color: '#9c7d65',
                              cursor: 'pointer',
                              padding: '4px',
                              borderRadius: '7px',
                              flexShrink: 0
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>

                      {isConfirmingDel && (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '0.4rem',
                            backgroundColor: '#fef2f2',
                            border: '1px solid #fecaca',
                            borderRadius: '8px',
                            padding: '0.35rem 0.5rem',
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            color: '#991b1b'
                          }}
                        >
                          <span>Delete this conversation?</span>
                          <div style={{ display: 'flex', gap: '0.3rem' }}>
                            <button
                              type="button"
                              onClick={() => void handleDeleteConversation(conv.id)}
                              style={{
                                backgroundColor: '#dc2626',
                                color: '#ffffff',
                                border: 'none',
                                borderRadius: '6px',
                                padding: '2px 8px',
                                fontSize: '0.7rem',
                                fontWeight: 800,
                                cursor: 'pointer'
                              }}
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              style={{
                                backgroundColor: '#ffffff',
                                color: '#462f20',
                                border: '1px solid #dfd5c7',
                                borderRadius: '6px',
                                padding: '2px 8px',
                                fontSize: '0.7rem',
                                fontWeight: 700,
                                cursor: 'pointer'
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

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
                      ? '#fffbeb'
                      : '#ffffff',
                  color: isUser
                    ? '#ffffff'
                    : msg.isError
                      ? '#92400e'
                      : '#1f150e',
                  border: isUser
                    ? '1px solid #231710'
                    : msg.isError
                      ? '1px solid #fcd34d'
                      : '1px solid #e8dfd3',
                  fontSize: '0.88rem',
                  lineHeight: 1.48,
                  boxShadow: '0 2px 8px rgba(35, 22, 14, 0.05)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: msg.isError && msg.retryPrompt ? '0.45rem' : 0
                }}
              >
                <div>{renderFormattedText(msg.content)}</div>
                {msg.isError && msg.retryPrompt && (
                  <div>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void sendMessage(msg.retryPrompt, true)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.3rem',
                        backgroundColor: '#231710',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: '8px',
                        padding: '0.32rem 0.7rem',
                        fontSize: '0.75rem',
                        fontWeight: 800,
                        cursor: 'pointer'
                      }}
                    >
                      <RotateCcw size={12} /> Retry
                    </button>
                  </div>
                )}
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
                    overflow: 'hidden',
                    opacity: msg.actionState === 'cancelled' ? 0.85 : 1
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
                    <span
                      style={{
                        fontSize: '0.7rem',
                        fontWeight: 800,
                        color:
                          msg.actionState === 'executed'
                            ? '#15803d'
                            : msg.actionState === 'cancelled'
                              ? '#8a7969'
                              : '#6b5b4c'
                      }}
                    >
                      {msg.actionState === 'executed'
                        ? 'Completed ✓'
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

                    {/* Action Buttons (only when still pending / retrying error) */}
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
