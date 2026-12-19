import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  MessageSquare,
  RefreshCw,
  Send,
  Users,
} from 'lucide-react';
import {
  clearChatAccessToken,
  connectGoogleChat,
  FIREBASE_PROJECT_ID,
  getChatAccessToken,
} from '../lib/firebase';
import { formatDateTimeReadable } from '../lib/irrigation';
import type { CropSchedule, FarmerProfile } from '../types';

interface ChatSpace {
  name: string;
  displayName?: string;
  spaceType?: string;
}

interface ChatMessage {
  name: string;
  text?: string;
  createTime?: string;
  sender?: {
    displayName?: string;
    name?: string;
    type?: string;
  };
}

interface GoogleChatPanelProps {
  farmer: FarmerProfile | null;
  crops: CropSchedule[];
  onLogChatNotification: (params: {
    cropId: string;
    cropName: string;
    message: string;
    providerRef: string;
  }) => Promise<void>;
}

const CHAT_CONSOLE_URL = `https://console.cloud.google.com/apis/api/chat.googleapis.com/hangouts-chat?project=${FIREBASE_PROJECT_ID}`;

export function GoogleChatPanel({
  farmer,
  crops,
  onLogChatNotification,
}: GoogleChatPanelProps) {
  const [accessToken, setAccessToken] = useState<string | null>(() => getChatAccessToken());
  const [isConnecting, setIsConnecting] = useState(false);
  const [spaces, setSpaces] = useState<ChatSpace[]>([]);
  const [selectedSpace, setSelectedSpace] = useState<ChatSpace | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingSpaces, setLoadingSpaces] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [isAppNotConfigured, setIsAppNotConfigured] = useState(false);

  const [draftText, setDraftText] = useState('');
  const [selectedCropId, setSelectedCropId] = useState<string>('');
  const [pendingConfirmMessage, setPendingConfirmMessage] = useState<string | null>(null);
  const [sendingMessage, setSendingMessage] = useState(false);
  const [sendSuccess, setSendSuccess] = useState<string | null>(null);

  const handleChatApiFailure = useCallback((status: number, errBody: unknown) => {
    const rawMsg =
      typeof (errBody as { error?: { message?: string } })?.error?.message === 'string'
        ? (errBody as { error: { message: string } }).error.message
        : '';

    if (status === 401) {
      clearChatAccessToken();
      setAccessToken(null);
      setApiError('Google Chat session expired. Please sign in with Google again.');
      return;
    }

    if (status === 404 || rawMsg.toLowerCase().includes('google chat app not found')) {
      setIsAppNotConfigured(true);
      setApiError(
        rawMsg ||
          'Google Chat app not found. To create a Chat app, you must turn on the Chat API and configure the app in the Google Cloud console.',
      );
      return;
    }

    setApiError(
      rawMsg ||
        'Unable to reach Google Chat. Note that Google Chat API requires a Business or Enterprise Google Workspace account.',
    );
  }, []);

  const fetchSpaces = useCallback(
    async (token: string) => {
      setLoadingSpaces(true);
      setApiError(null);
      setIsAppNotConfigured(false);
      try {
        const res = await fetch('https://chat.googleapis.com/v1/spaces?pageSize=25', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await res.json().catch(() => ({}))) as {
          spaces?: ChatSpace[];
          error?: { message?: string };
        };
        if (!res.ok) {
          handleChatApiFailure(res.status, data);
          return;
        }
        const loaded = Array.isArray(data.spaces) ? data.spaces : [];
        setSpaces(loaded);
        if (loaded.length > 0) {
          setSelectedSpace((prev) =>
            prev && loaded.some((s) => s.name === prev.name) ? prev : loaded[0],
          );
        } else {
          setSelectedSpace(null);
        }
      } catch {
        setApiError('Network error while loading Google Chat spaces.');
      } finally {
        setLoadingSpaces(false);
      }
    },
    [handleChatApiFailure],
  );

  const fetchMessages = useCallback(
    async (token: string, spaceName: string) => {
      setLoadingMessages(true);
      setApiError(null);
      try {
        const res = await fetch(
          `https://chat.googleapis.com/v1/${spaceName}/messages?pageSize=25&orderBy=createTime desc`,
          {
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        const data = (await res.json().catch(() => ({}))) as {
          messages?: ChatMessage[];
          error?: { message?: string };
        };
        if (!res.ok) {
          handleChatApiFailure(res.status, data);
          return;
        }
        const list = Array.isArray(data.messages) ? [...data.messages].reverse() : [];
        setMessages(list);
      } catch {
        setApiError('Network error while loading messages.');
      } finally {
        setLoadingMessages(false);
      }
    },
    [handleChatApiFailure],
  );

  useEffect(() => {
    if (accessToken) {
      void fetchSpaces(accessToken);
    }
  }, [accessToken, fetchSpaces]);

  useEffect(() => {
    if (accessToken && selectedSpace) {
      void fetchMessages(accessToken, selectedSpace.name);
    } else {
      setMessages([]);
    }
  }, [accessToken, selectedSpace, fetchMessages]);

  const handleConnect = async () => {
    setIsConnecting(true);
    setApiError(null);
    setIsAppNotConfigured(false);
    try {
      const { accessToken: token } = await connectGoogleChat();
      setAccessToken(token);
    } catch (err) {
      setApiError(
        err instanceof Error
          ? err.message
          : 'Google sign-in was cancelled or blocked. Please allow pop-ups and try again.',
      );
    } finally {
      setIsConnecting(false);
    }
  };

  const handleApplyCropTemplate = (cropId: string) => {
    setSelectedCropId(cropId);
    const crop = crops.find((c) => c.id === cropId);
    if (!crop) return;
    setDraftText(
      `AQUA ALERT: ${crop.cropType} (${crop.soilType}, ${crop.location}) next irrigation scheduled for ${formatDateTimeReadable(crop.nextWateringIso)}.`,
    );
  };

  const handleRequestSend = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draftText.trim();
    if (!clean || !selectedSpace) return;
    setPendingConfirmMessage(clean);
  };

  const handleConfirmSend = async () => {
    if (!pendingConfirmMessage || !selectedSpace || !accessToken) return;
    setSendingMessage(true);
    setApiError(null);
    setSendSuccess(null);

    try {
      const res = await fetch(`https://chat.googleapis.com/v1/${selectedSpace.name}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: pendingConfirmMessage }),
      });

      const data = (await res.json().catch(() => ({}))) as ChatMessage & {
        error?: { message?: string };
      };
      if (!res.ok) {
        handleChatApiFailure(res.status, data);
        setPendingConfirmMessage(null);
        return;
      }

      const targetCrop = crops.find((c) => c.id === selectedCropId);
      if (farmer) {
        await onLogChatNotification({
          cropId: targetCrop?.id ?? 'general',
          cropName: targetCrop?.cropType ?? 'Farm Update',
          message: pendingConfirmMessage,
          providerRef: data.name || 'google-chat',
        });
      }

      setDraftText('');
      setPendingConfirmMessage(null);
      setSendSuccess(`Sent alert to ${selectedSpace.displayName || selectedSpace.name}.`);
      await fetchMessages(accessToken, selectedSpace.name);
    } catch {
      setApiError('Failed to send message to Google Chat.');
    } finally {
      setSendingMessage(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs font-semibold text-sky-700 mb-1">
            Google Workspace Integration · Team Irrigation Alerts
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Google Chat Irrigation Updates
          </h1>
        </div>

        {accessToken && (
          <button
            type="button"
            onClick={() => void fetchSpaces(accessToken)}
            disabled={loadingSpaces}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors self-start cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loadingSpaces ? 'animate-spin' : ''}`} />
            Refresh Spaces
          </button>
        )}
      </div>

      {/* Prerequisites Notice */}
      <div className="bg-sky-50 border border-sky-200 rounded-xl p-4 text-xs text-sky-950 space-y-1.5">
        <div className="font-semibold">Google Chat Requirements</div>
        <p className="leading-relaxed">
          Calling the Google Chat API requires a{' '}
          <strong>Business or Enterprise Google Workspace account</strong> (consumer{' '}
          <span className="font-mono">@gmail.com</span> accounts are not supported) and a one-time
          Chat app configuration in the Google Cloud Console for project{' '}
          <span className="font-mono font-semibold">{FIREBASE_PROJECT_ID}</span>.{' '}
          <a
            href={CHAT_CONSOLE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-sky-800 underline hover:text-sky-900"
          >
            Open Chat API Configuration
            <ExternalLink className="w-3 h-3" />
          </a>
        </p>
      </div>

      {apiError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-900 space-y-2">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Google Chat Connection Notice</p>
              <p className="text-xs mt-1 leading-relaxed">{apiError}</p>
            </div>
          </div>
          {isAppNotConfigured && (
            <div className="pl-7">
              <a
                href={CHAT_CONSOLE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg"
              >
                Configure Google Chat App in Cloud Console
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}
        </div>
      )}

      {sendSuccess && (
        <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900">
          {sendSuccess}
        </div>
      )}

      {!accessToken ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 sm:p-12 max-w-2xl mx-auto text-center space-y-5">
          <div className="w-12 h-12 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center mx-auto">
            <MessageSquare className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl font-bold text-slate-900">Connect Google Chat</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Sign in with your Google Workspace account to view your farm&apos;s Google Chat
              spaces, read field crew updates, and send irrigation reminders with permission.
            </p>
          </div>

          <div className="flex justify-center">
            <button
              type="button"
              onClick={handleConnect}
              disabled={isConnecting}
              className="inline-flex items-center gap-3 px-5 py-2.5 bg-white border border-slate-300 hover:bg-slate-50 rounded-full shadow-sm text-sm font-medium text-slate-800 transition-colors cursor-pointer disabled:opacity-60"
            >
              <svg className="w-5 h-5" viewBox="0 0 48 48" aria-hidden="true">
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
              <span>{isConnecting ? 'Connecting...' : 'Sign in with Google'}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Spaces List */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Users className="w-4 h-4 text-sky-700" />
                <span>Chat Spaces</span>
              </div>
              <span className="font-mono text-xs text-slate-500">{spaces.length}</span>
            </div>

            {loadingSpaces ? (
              <div className="p-4 space-y-2.5">
                {[1, 2, 3].map((k) => (
                  <div key={k} className="h-12 bg-slate-100 rounded-lg animate-pulse" />
                ))}
              </div>
            ) : spaces.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No Google Chat spaces found for this account.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {spaces.map((space) => {
                  const active = selectedSpace?.name === space.name;
                  return (
                    <button
                      key={space.name}
                      type="button"
                      onClick={() => setSelectedSpace(space)}
                      className={`w-full text-left px-5 py-3.5 transition-colors cursor-pointer ${
                        active ? 'bg-emerald-50 text-emerald-900' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-sm font-semibold truncate">
                        {space.displayName || space.name}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {space.spaceType || 'SPACE'}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Messages & Irrigation Alert Composer */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl flex flex-col min-h-[460px]">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {selectedSpace ? selectedSpace.displayName || selectedSpace.name : 'Select a Space'}
                </h2>
                <p className="text-xs text-slate-500">
                  {selectedSpace ? 'Live Google Chat space feed' : 'Choose a space from the left'}
                </p>
              </div>
              {selectedSpace && (
                <button
                  type="button"
                  onClick={() => void fetchMessages(accessToken, selectedSpace.name)}
                  className="text-xs font-semibold text-sky-700 hover:underline cursor-pointer"
                >
                  Reload Messages
                </button>
              )}
            </div>

            <div className="flex-1 p-6 space-y-3 overflow-y-auto max-h-80">
              {loadingMessages ? (
                <div className="space-y-3">
                  {[1, 2, 3].map((k) => (
                    <div key={k} className="h-14 bg-slate-100 rounded-lg animate-pulse" />
                  ))}
                </div>
              ) : !selectedSpace ? (
                <p className="text-sm text-slate-500 text-center py-10">
                  Select a Google Chat space to view and send irrigation updates.
                </p>
              ) : messages.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-10">
                  No recent messages in this space yet.
                </p>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.name}
                    className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-sm"
                  >
                    <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                      <span className="font-semibold text-slate-800">
                        {m.sender?.displayName || m.sender?.name || 'Member'}
                      </span>
                      <span className="font-mono">
                        {m.createTime ? formatDateTimeReadable(m.createTime) : ''}
                      </span>
                    </div>
                    <p className="text-slate-700 whitespace-pre-wrap break-words">
                      {m.text || '(Attachment / Card)'}
                    </p>
                  </div>
                ))
              )}
            </div>

            {selectedSpace && (
              <form
                onSubmit={handleRequestSend}
                className="p-5 border-t border-slate-200 bg-slate-50/70 space-y-3"
              >
                {crops.length > 0 && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <label className="text-xs font-medium text-slate-600 shrink-0">
                      Insert crop alert:
                    </label>
                    <select
                      value={selectedCropId}
                      onChange={(e) => handleApplyCropTemplate(e.target.value)}
                      className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">Choose a crop schedule...</option>
                      {crops.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.cropType} ({c.soilType}) · Next {formatDateTimeReadable(c.nextWateringIso)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex gap-2.5">
                  <input
                    type="text"
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    placeholder="Write an irrigation alert or field update for Google Chat..."
                    className="flex-1 px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  <button
                    type="submit"
                    disabled={!draftText.trim()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    Send
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Mandatory User Confirmation Dialog before sending message to Google Chat */}
      {pendingConfirmMessage && selectedSpace && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">Confirm Google Chat Message</h3>
            <p className="text-xs text-slate-600">
              Are you sure you want to post this message to{' '}
              <span className="font-semibold text-slate-900">
                {selectedSpace.displayName || selectedSpace.name}
              </span>
              ?
            </p>
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-800">
              {pendingConfirmMessage}
            </div>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPendingConfirmMessage(null)}
                disabled={sendingMessage}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSend}
                disabled={sendingMessage}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer disabled:opacity-60"
              >
                {sendingMessage ? 'Sending...' : 'Confirm & Send Message'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
