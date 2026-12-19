import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCheck,
  Clock,
  ExternalLink,
  Loader2,
  MessageCircle,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';
import type { MessengerMessage, MessengerPublicConfig } from '../types';

interface MessengerWidgetProps {
  farmerName?: string;
}

const SESSION_STORAGE_KEY = 'aqua_messenger_visitor_session_id';

function getOrCreateVisitorSessionId(): string {
  try {
    const existing = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{12,80}$/.test(existing)) {
      return existing;
    }
    const bytes = new Uint8Array(12);
    window.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    const created = `vis_${hex}`;
    window.localStorage.setItem(SESSION_STORAGE_KEY, created);
    return created;
  } catch {
    return `vis_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function formatMessageTime(isoOrDate: string): string {
  const date = new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function DeliveryStatusIndicator({ status }: { status: MessengerMessage['deliveryStatus'] }) {
  if (status === 'sending') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] text-sky-100">
        <Clock className="w-3 h-3" />
        Sending
      </span>
    );
  }
  if (status === 'sent') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] text-sky-100">
        <Check className="w-3 h-3" />
        Sent
      </span>
    );
  }
  if (status === 'delivered') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] text-sky-100">
        <CheckCheck className="w-3 h-3" />
        Delivered
      </span>
    );
  }
  if (status === 'read') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] text-white font-medium">
        <CheckCheck className="w-3 h-3" />
        Read
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] text-red-200 font-medium">
      <AlertCircle className="w-3 h-3" />
      Failed
    </span>
  );
}

export function MessengerWidget({ farmerName }: MessengerWidgetProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [config, setConfig] = useState<MessengerPublicConfig>({
    pageId: '',
    pageLink: '',
    metaConfigured: false,
  });
  const [messages, setMessages] = useState<MessengerMessage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [draft, setDraft] = useState('');
  const [visitorName, setVisitorName] = useState(() => farmerName?.trim() || '');
  const [unreadCount, setUnreadCount] = useState(0);

  const sessionId = useMemo(() => getOrCreateVisitorSessionId(), []);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const isOpenRef = useRef(isOpen);

  useEffect(() => {
    isOpenRef.current = isOpen;
    if (isOpen) {
      setUnreadCount(0);
    }
  }, [isOpen]);

  useEffect(() => {
    if (farmerName && !visitorName) {
      setVisitorName(farmerName.trim());
    }
  }, [farmerName, visitorName]);

  useEffect(() => {
    fetch('/api/messenger/config')
      .then((r) => r.json())
      .then((data: { ok?: boolean; pageId?: string; pageLink?: string; metaConfigured?: boolean }) => {
        if (data.ok) {
          setConfig({
            pageId: data.pageId ?? '',
            pageLink: data.pageLink ?? '',
            metaConfigured: Boolean(data.metaConfigured),
          });
        }
      })
      .catch(() => {});
  }, []);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    setErrorMsg('');
    try {
      const res = await fetch(
        `/api/messenger/visitor/history?sessionId=${encodeURIComponent(sessionId)}`,
      );
      const data = (await res.json()) as {
        ok?: boolean;
        messages?: MessengerMessage[];
        conversation?: { customerName?: string } | null;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Unable to load chat messages.');
      }
      setMessages(data.messages ?? []);
      if (data.conversation?.customerName && !visitorName) {
        setVisitorName(data.conversation.customerName);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load chat messages.');
    } finally {
      setLoadingHistory(false);
    }
  }, [sessionId, visitorName]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  // Real-time Server-Sent Events for visitor replies
  useEffect(() => {
    const es = new EventSource(
      `/api/messenger/visitor/stream?sessionId=${encodeURIComponent(sessionId)}`,
    );

    const handleNewMessage = (evt: MessageEvent) => {
      try {
        const parsed = JSON.parse(evt.data) as { message?: MessengerMessage };
        const incoming = parsed.message;
        if (!incoming) return;

        setMessages((prev) => {
          if (prev.some((m) => m.id === incoming.id)) return prev;
          return [...prev, incoming];
        });

        if (incoming.senderType === 'admin' && !isOpenRef.current) {
          setUnreadCount((c) => c + 1);
        }
      } catch {
        // ignore malformed frame
      }
    };

    es.addEventListener('message:created', handleNewMessage as EventListener);
    return () => {
      es.removeEventListener('message:created', handleNewMessage as EventListener);
      es.close();
    };
  }, [sessionId]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen]);

  const sendMessage = async (textToSend: string, retryTempId?: string) => {
    const cleanText = textToSend.trim();
    if (!cleanText || sending) return;

    const cleanName = visitorName.trim() || farmerName?.trim() || 'Website Visitor';
    const tempId = retryTempId ?? `temp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const optimistic: MessengerMessage = {
      id: tempId,
      conversationId: '',
      externalMid: '',
      senderType: 'customer',
      senderName: cleanName,
      text: cleanText,
      deliveryStatus: 'sending',
      errorMessage: '',
      createdAt: new Date().toISOString(),
    };

    setErrorMsg('');
    setSending(true);
    if (!retryTempId) {
      setDraft('');
      setMessages((prev) => [...prev, optimistic]);
    } else {
      setMessages((prev) =>
        prev.map((m) => (m.id === retryTempId ? { ...m, deliveryStatus: 'sending', errorMessage: '' } : m)),
      );
    }

    try {
      const res = await fetch('/api/messenger/visitor/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          customerName: cleanName,
          text: cleanText,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        message?: MessengerMessage;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.message) {
        throw new Error(data.error || 'Failed to deliver message.');
      }

      const saved = data.message;
      setMessages((prev) => {
        const replaced = prev.map((m) => (m.id === tempId ? saved : m));
        // Deduplicate in case SSE arrived first
        const seen = new Set<string>();
        return replaced.filter((m) => {
          if (seen.has(m.id)) return false;
          seen.add(m.id);
          return true;
        });
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Network error sending message.';
      setErrorMsg(message);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempId ? { ...m, deliveryStatus: 'failed', errorMessage: message } : m,
        ),
      );
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(draft);
  };

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-label="Open Messenger Chat"
        className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2.5 px-4 py-3.5 rounded-full bg-[#0084FF] hover:bg-[#0073E6] text-white shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98] cursor-pointer focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#0084FF]"
      >
        <MessageCircle className="w-5 h-5" />
        <span className="text-sm font-semibold hidden sm:inline">Messenger Support</span>
        {unreadCount > 0 && (
          <span className="min-w-5 h-5 px-1.5 rounded-full bg-red-600 text-white text-[11px] font-bold font-mono tabular-nums inline-flex items-center justify-center">
            {unreadCount}
          </span>
        )}
      </button>
    );
  }

  return (
    <section
      aria-label="Messenger Support Chat"
      className="fixed bottom-4 right-4 sm:bottom-5 sm:right-5 z-40 w-[calc(100vw-2rem)] sm:w-96 h-[min(34rem,calc(100vh-5rem))] bg-white border border-slate-200 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
    >
      {/* Header */}
      <header className="bg-[#0084FF] text-white px-4 py-3.5 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center shrink-0">
            <MessageCircle className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold leading-tight truncate">Aqua Alert Messenger</h2>
            <p className="text-[11px] text-sky-100 truncate">
              {config.metaConfigured
                ? 'Connected to Facebook Page Support'
                : 'Live Support Inbox'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {config.pageLink && (
            <a
              href={config.pageLink}
              target="_blank"
              rel="noopener noreferrer"
              title="Open in Facebook Messenger"
              className="p-1.5 rounded-lg text-white/90 hover:text-white hover:bg-white/15 transition-colors"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label="Close Messenger Chat"
            className="p-1.5 rounded-lg text-white/90 hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Optional Facebook Page direct link bar + Visitor Name */}
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
        <label className="sr-only" htmlFor="messenger-visitor-name">
          Your Name
        </label>
        <input
          id="messenger-visitor-name"
          type="text"
          value={visitorName}
          onChange={(e) => setVisitorName(e.target.value)}
          placeholder="Your name (optional)"
          maxLength={60}
          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#0084FF]"
        />
        {config.pageLink && (
          <a
            href={config.pageLink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0073E6] hover:underline whitespace-nowrap shrink-0"
          >
            m.me Chat
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>

      {/* Error Alert Banner */}
      {errorMsg && (
        <div
          role="alert"
          className="px-3.5 py-2 bg-red-50 border-b border-red-200 text-xs text-red-800 flex items-center justify-between gap-2 shrink-0"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
            <span className="truncate">{errorMsg}</span>
          </span>
          <button
            type="button"
            onClick={() => setErrorMsg('')}
            className="text-[11px] font-semibold text-red-700 hover:underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Messages List */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 bg-slate-50/70">
        {loadingHistory ? (
          <div className="h-full flex flex-col items-center justify-center text-slate-500 gap-2 text-xs">
            <Loader2 className="w-5 h-5 animate-spin text-[#0084FF]" />
            Loading conversation...
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 space-y-2">
            <div className="w-11 h-11 rounded-full bg-sky-50 text-[#0084FF] flex items-center justify-center">
              <MessageCircle className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-slate-900">Start a conversation</p>
            <p className="text-xs text-slate-500 leading-relaxed">
              Ask our agronomy support team about watering schedules, soil intervals, or SMS
              reminders.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isCustomer = msg.senderType === 'customer';
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isCustomer ? 'items-end' : 'items-start'}`}
              >
                {!isCustomer && (
                  <span className="text-[10px] font-semibold text-slate-500 mb-0.5 px-1">
                    {msg.senderName}
                  </span>
                )}
                <div
                  className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed break-words ${
                    isCustomer
                      ? msg.deliveryStatus === 'failed'
                        ? 'bg-red-600 text-white rounded-br-sm'
                        : 'bg-[#0084FF] text-white rounded-br-sm'
                      : 'bg-white border border-slate-200 text-slate-900 rounded-bl-sm'
                  }`}
                >
                  <p className="whitespace-pre-wrap">{msg.text}</p>
                  <div
                    className={`mt-1 flex items-center justify-end gap-2 text-[10px] font-mono tabular-nums ${
                      isCustomer ? 'text-sky-100' : 'text-slate-400'
                    }`}
                  >
                    <span>{formatMessageTime(msg.createdAt)}</span>
                    {isCustomer && <DeliveryStatusIndicator status={msg.deliveryStatus} />}
                  </div>
                </div>
                {isCustomer && msg.deliveryStatus === 'failed' && (
                  <button
                    type="button"
                    onClick={() => void sendMessage(msg.text, msg.id)}
                    className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-red-700 hover:underline cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Retry send
                  </button>
                )}
              </div>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="p-3 bg-white border-t border-slate-200 flex items-center gap-2 shrink-0"
      >
        <label className="sr-only" htmlFor="messenger-message-input">
          Message input
        </label>
        <input
          id="messenger-message-input"
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Type your message..."
          maxLength={2000}
          disabled={sending}
          className="flex-1 min-w-0 px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-full text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0084FF] disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={sending || !draft.trim()}
          aria-label="Send message"
          className="w-9 h-9 rounded-full bg-[#0084FF] hover:bg-[#0073E6] disabled:bg-slate-300 text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer disabled:cursor-not-allowed"
        >
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        </button>
      </form>
    </section>
  );
}
