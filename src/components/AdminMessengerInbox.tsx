import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Globe,
  Loader2,
  MessageCircle,
  RefreshCw,
  Search,
  Send,
  Settings,
  Trash2,
} from 'lucide-react';
import { auth, authFetch } from '../lib/firebase';
import type {
  MessengerConversation,
  MessengerConversationStatus,
  MessengerMessage,
  MessengerSetupStatus,
} from '../types';

interface AdminMessengerInboxProps {
  onUnreadTotalChange?: (unread: number) => void;
}

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function DeliveryStatusBadge({ status }: { status: MessengerMessage['deliveryStatus'] }) {
  if (status === 'read') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] text-white font-semibold">
        <CheckCheck className="w-3 h-3" />
        Read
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
  if (status === 'sent') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] text-sky-100">
        <Check className="w-3 h-3" />
        Sent
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] text-red-100 font-semibold">
        <AlertCircle className="w-3 h-3" />
        Failed
      </span>
    );
  }
  return <span className="text-[10px] text-sky-100">Sending</span>;
}

export function AdminMessengerInbox({ onUnreadTotalChange }: AdminMessengerInboxProps) {
  const [conversations, setConversations] = useState<MessengerConversation[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [messages, setMessages] = useState<MessengerMessage[]>([]);
  const [setupStatus, setSetupStatus] = useState<MessengerSetupStatus | null>(null);

  const [statusFilter, setStatusFilter] = useState<'all' | MessengerConversationStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [replyText, setReplyText] = useState('');

  const [loadingList, setLoadingList] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const selectedIdRef = useRef(selectedId);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    const totalUnread = conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
    onUnreadTotalChange?.(totalUnread);
  }, [conversations, onUnreadTotalChange]);

  const loadConversations = useCallback(async () => {
    setLoadingList(true);
    setErrorMsg('');
    try {
      const res = await authFetch('/api/messenger/admin/conversations');
      const data = (await res.json()) as {
        ok?: boolean;
        conversations?: MessengerConversation[];
        setupStatus?: MessengerSetupStatus;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Unable to load Messenger conversations.');
      }
      const list = data.conversations ?? [];
      setConversations(list);
      if (data.setupStatus) {
        setSetupStatus(data.setupStatus);
      }
      if (!selectedIdRef.current && list.length > 0) {
        setSelectedId(list[0].id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load Messenger conversations.');
    } finally {
      setLoadingList(false);
    }
  }, []);

  const loadMessages = useCallback(async (convId: string) => {
    if (!convId) {
      setMessages([]);
      return;
    }
    setLoadingMessages(true);
    setErrorMsg('');
    try {
      const res = await authFetch(
        `/api/messenger/admin/conversations/${encodeURIComponent(convId)}/messages`,
      );
      const data = (await res.json()) as {
        ok?: boolean;
        messages?: MessengerMessage[];
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Unable to load messages.');
      }
      setMessages(data.messages ?? []);
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c)),
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load messages.');
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (selectedId) {
      void loadMessages(selectedId);
    }
  }, [selectedId, loadMessages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Real-time authenticated SSE stream using fetch + ReadableStream (keeps Bearer token out of URLs)
  useEffect(() => {
    if (!auth.currentUser) return;
    const controller = new AbortController();

    const connectStream = async () => {
      try {
        const res = await authFetch('/api/messenger/admin/stream', {
          signal: controller.signal,
        });
        if (!res.ok || !res.body) return;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            const lines = frame.split('\n');
            let eventName = 'message';
            let dataLine = '';
            for (const line of lines) {
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLine += line.slice(5).trim();
              }
            }
            if (!dataLine) continue;

            try {
              const payload = JSON.parse(dataLine) as {
                conversationId?: string;
                conversation?: MessengerConversation;
                message?: MessengerMessage;
                status?: 'delivered' | 'read';
                watermark?: number;
              };

              if (eventName === 'message:created' && payload.message && payload.conversationId) {
                const incoming = payload.message;
                const convId = payload.conversationId;

                if (selectedIdRef.current === convId) {
                  setMessages((prev) =>
                    prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming],
                  );
                }

                setConversations((prev) => {
                  const exists = prev.some((c) => c.id === convId);
                  if (!exists) {
                    void loadConversations();
                    return prev;
                  }
                  const updated = prev.map((c) => {
                    if (c.id !== convId) return c;
                    const isViewing = selectedIdRef.current === convId;
                    return {
                      ...c,
                      lastMessagePreview: incoming.text.slice(0, 140),
                      lastMessageAt: incoming.createdAt,
                      status: 'open' as const,
                      unreadCount:
                        incoming.senderType === 'customer' && !isViewing
                          ? (c.unreadCount || 0) + 1
                          : 0,
                    };
                  });
                  return [...updated].sort(
                    (a, b) =>
                      new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime(),
                  );
                });
              }

              if (
                eventName === 'message:status' &&
                payload.conversationId === selectedIdRef.current &&
                payload.status &&
                payload.watermark
              ) {
                const cutoff = payload.watermark;
                const nextStatus = payload.status;
                setMessages((prev) =>
                  prev.map((m) => {
                    if (m.senderType !== 'admin') return m;
                    const ts = new Date(m.createdAt).getTime();
                    if (Number.isNaN(ts) || ts > cutoff) return m;
                    return { ...m, deliveryStatus: nextStatus };
                  }),
                );
              }
            } catch {
              // ignore malformed SSE JSON
            }
          }
        }
      } catch {
        // stream aborted or disconnected cleanly
      }
    };

    void connectStream();
    return () => {
      controller.abort();
    };
  }, [loadConversations]);

  const selectedConversation = useMemo(
    () => conversations.find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId],
  );

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.customerName.toLowerCase().includes(q) ||
        c.lastMessagePreview.toLowerCase().includes(q)
      );
    });
  }, [conversations, statusFilter, searchQuery]);

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = replyText.trim();
    if (!selectedConversation || !text || sendingReply) return;

    setSendingReply(true);
    setErrorMsg('');
    try {
      const res = await authFetch('/api/messenger/admin/reply', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: selectedConversation.id,
          text,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        message?: MessengerMessage;
        error?: string;
      };

      if (data.message) {
        const saved = data.message;
        setMessages((prev) => (prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]));
      }

      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to send reply.');
      }

      setReplyText('');
      setConversations((prev) =>
        prev.map((c) =>
          c.id === selectedConversation.id
            ? {
                ...c,
                lastMessagePreview: text.slice(0, 140),
                lastMessageAt: new Date().toISOString(),
                unreadCount: 0,
              }
            : c,
        ),
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send reply.');
    } finally {
      setSendingReply(false);
    }
  };

  const handleStatusChange = async (status: MessengerConversationStatus) => {
    if (!selectedConversation) return;
    try {
      const res = await authFetch(
        `/api/messenger/admin/conversations/${encodeURIComponent(selectedConversation.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status }),
        },
      );
      if (!res.ok) throw new Error('Unable to update conversation status.');
      setConversations((prev) =>
        prev.map((c) => (c.id === selectedConversation.id ? { ...c, status } : c)),
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update status.');
    }
  };

  const handleDeleteConversation = async () => {
    if (!selectedConversation) return;
    const idToRemove = selectedConversation.id;
    try {
      const res = await authFetch(
        `/api/messenger/admin/conversations/${encodeURIComponent(idToRemove)}`,
        { method: 'DELETE' },
      );
      if (!res.ok) throw new Error('Unable to delete conversation.');
      const nextList = conversations.filter((c) => c.id !== idToRemove);
      setConversations(nextList);
      setSelectedId(nextList[0]?.id ?? '');
      if (nextList.length === 0) setMessages([]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete conversation.');
    }
  };

  const webhookUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/api/messenger/webhook` : '';

  const copyWebhookUrl = async () => {
    if (!webhookUrl) return;
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopiedWebhook(true);
      window.setTimeout(() => setCopiedWebhook(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const metaAllReady = Boolean(
    setupStatus?.hasPageAccessToken &&
      setupStatus?.hasAppSecret &&
      setupStatus?.hasVerifyToken,
  );

  return (
    <div className="space-y-4">
      {/* Meta Messenger Platform Status & Setup Guide Toggle */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-sky-50 text-[#0084FF] flex items-center justify-center shrink-0">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  Meta Messenger Platform Integration
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                    metaAllReady
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border border-amber-200'
                  }`}
                >
                  {metaAllReady ? 'Webhook & Token Ready' : 'Configuration Needed'}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Manage website visitor live chats and official Facebook Page Messenger threads.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadConversations()}
              disabled={loadingList}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setShowSetupGuide((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0073E6] bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg cursor-pointer"
            >
              Setup &amp; Webhook Guide
              {showSetupGuide ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {showSetupGuide && (
          <div className="px-5 pb-5 pt-3 border-t border-slate-200 bg-slate-50/70 space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
                <p className="font-bold text-slate-900">1. Callback Webhook URL</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 px-2.5 py-1.5 bg-slate-100 border border-slate-200 rounded text-[11px] font-mono text-slate-800 truncate">
                    {webhookUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyWebhookUrl()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-900 text-white rounded text-[11px] font-semibold cursor-pointer shrink-0"
                  >
                    <Copy className="w-3 h-3" />
                    {copiedWebhook ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="text-slate-600 leading-relaxed">
                  Paste this URL into <strong>Meta App Dashboard → Messenger → Webhooks</strong> and
                  subscribe to <code className="font-mono">messages</code>,{' '}
                  <code className="font-mono">messaging_postbacks</code>,{' '}
                  <code className="font-mono">message_deliveries</code>, and{' '}
                  <code className="font-mono">message_reads</code>.
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
                <p className="font-bold text-slate-900">2. Server Environment Secrets Status</p>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { key: 'META_PAGE_ACCESS_TOKEN', ok: setupStatus?.hasPageAccessToken },
                    { key: 'META_APP_SECRET', ok: setupStatus?.hasAppSecret },
                    { key: 'META_VERIFY_TOKEN', ok: setupStatus?.hasVerifyToken },
                    { key: 'META_PAGE_ID', ok: setupStatus?.hasPageId },
                  ].map((item) => (
                    <div
                      key={item.key}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded border border-slate-200 bg-slate-50"
                    >
                      <span className="font-mono text-[10px] text-slate-700 truncate">
                        {item.key}
                      </span>
                      <span
                        className={`font-semibold text-[10px] ml-2 shrink-0 ${
                          item.ok ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {item.ok ? 'Configured' : 'Missing'}
                      </span>
                    </div>
                  ))}
                </div>
                <p className="text-slate-500">
                  Credentials remain strictly server-side in environment Secrets and are never
                  exposed to browser JavaScript.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Main Split Inbox */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[34rem]">
        {/* Customer Conversation List */}
        <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col">
          <div className="p-3.5 border-b border-slate-200 space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search customer conversations..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0084FF]"
              />
            </div>

            <div className="flex items-center gap-1">
              {(['all', 'open', 'resolved'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md capitalize cursor-pointer ${
                    statusFilter === status
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 max-h-[28rem] lg:max-h-[32rem]">
            {loadingList && conversations.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
                <Loader2 className="w-5 h-5 animate-spin text-[#0084FF]" />
                Loading conversations...
              </div>
            ) : filteredConversations.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No customer conversations match this view yet.
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const isSelected = conv.id === selectedId;
                const isFb = conv.channel === 'facebook_messenger';
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => setSelectedId(conv.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer flex items-start gap-3 ${
                      isSelected ? 'bg-sky-50/80' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${
                        isFb ? 'bg-[#0084FF] text-white' : 'bg-emerald-700 text-white'
                      }`}
                    >
                      {conv.customerName.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-slate-900 truncate">
                          {conv.customerName}
                        </span>
                        <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
                          {formatShortTime(conv.lastMessageAt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className="text-xs text-slate-600 truncate">
                          {conv.lastMessagePreview || 'New conversation'}
                        </p>
                        {conv.unreadCount > 0 && (
                          <span className="min-w-4 h-4 px-1 rounded bg-[#0084FF] text-white text-[10px] font-bold font-mono tabular-nums inline-flex items-center justify-center shrink-0">
                            {conv.unreadCount}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-1.5">
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500">
                          {isFb ? (
                            <MessageCircle className="w-3 h-3 text-[#0084FF]" />
                          ) : (
                            <Globe className="w-3 h-3 text-emerald-700" />
                          )}
                          {isFb ? 'Facebook Page' : 'Website Widget'}
                        </span>
                        {conv.status !== 'open' && (
                          <span className="text-[10px] font-semibold uppercase text-slate-500">
                            · {conv.status}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Active Conversation Thread */}
        <section className="lg:col-span-8 flex flex-col bg-slate-50/50">
          {!selectedConversation ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
              <MessageCircle className="w-8 h-8 text-slate-300" />
              <p className="text-sm font-semibold text-slate-700">Select a conversation</p>
              <p className="text-xs text-slate-500 max-w-sm">
                Choose a customer thread from the left to view full message history and send
                real-time replies.
              </p>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      {selectedConversation.customerName}
                    </h3>
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-[10px] font-semibold text-slate-700">
                      {selectedConversation.channel === 'facebook_messenger'
                        ? `Meta PSID: ${selectedConversation.psid}`
                        : 'Website Visitor Chat'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Status: <span className="capitalize font-medium">{selectedConversation.status}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void handleStatusChange(
                        selectedConversation.status === 'resolved' ? 'open' : 'resolved',
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-50 rounded-lg text-slate-700 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                    {selectedConversation.status === 'resolved' ? 'Reopen' : 'Resolve'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleStatusChange('archived')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-50 rounded-lg text-slate-700 cursor-pointer"
                    title="Archive conversation"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    Archive
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteConversation()}
                    className="p-1.5 text-red-600 hover:bg-red-50 border border-slate-200 bg-white rounded-lg cursor-pointer"
                    title="Delete conversation"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Message History */}
              <div className="flex-1 overflow-y-auto p-5 space-y-3 max-h-[26rem]">
                {loadingMessages ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500 gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-[#0084FF]" />
                    Loading history...
                  </div>
                ) : messages.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500">
                    No messages in this thread yet.
                  </div>
                ) : (
                  messages.map((m) => {
                    const isAdminMsg = m.senderType === 'admin';
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isAdminMsg ? 'items-end' : 'items-start'}`}
                      >
                        <span className="text-[10px] font-semibold text-slate-500 mb-0.5 px-1">
                          {m.senderName}
                        </span>
                        <div
                          className={`max-w-[78%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed break-words ${
                            isAdminMsg
                              ? m.deliveryStatus === 'failed'
                                ? 'bg-red-600 text-white rounded-br-sm'
                                : 'bg-[#0084FF] text-white rounded-br-sm'
                              : 'bg-white border border-slate-200 text-slate-900 rounded-bl-sm'
                          }`}
                        >
                          <p className="whitespace-pre-wrap">{m.text}</p>
                          <div
                            className={`mt-1 flex items-center justify-end gap-2 text-[10px] font-mono tabular-nums ${
                              isAdminMsg ? 'text-sky-100' : 'text-slate-400'
                            }`}
                          >
                            <span>{formatShortTime(m.createdAt)}</span>
                            {isAdminMsg && <DeliveryStatusBadge status={m.deliveryStatus} />}
                          </div>
                        </div>
                        {m.errorMessage && (
                          <span className="text-[11px] text-red-700 mt-1">{m.errorMessage}</span>
                        )}
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Admin Reply Composer */}
              <form
                onSubmit={handleSendReply}
                className="p-4 bg-white border-t border-slate-200 flex items-center gap-2.5"
              >
                <input
                  type="text"
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder={
                    selectedConversation.channel === 'facebook_messenger'
                      ? 'Reply via Meta Graph API Messenger...'
                      : 'Reply to website visitor...'
                  }
                  maxLength={2000}
                  disabled={sendingReply}
                  className="flex-1 px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0084FF]"
                />
                <button
                  type="submit"
                  disabled={sendingReply || !replyText.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-white bg-[#0084FF] hover:bg-[#0073E6] disabled:bg-slate-300 rounded-xl transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  {sendingReply ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  Send Reply
                </button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
