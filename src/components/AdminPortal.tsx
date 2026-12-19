import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Database,
  Lock,
  MessageCircle,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Sprout,
  Trash2,
  Users,
} from 'lucide-react';
import { AdminMessengerInbox } from './AdminMessengerInbox';
import {
  authFetch,
  BOOTSTRAPPED_ADMIN_EMAIL,
  signInWithGoogleForApp,
} from '../lib/firebase';
import {
  DEFAULT_CROP_RULES,
  formatCountdown,
  formatDateTimeReadable,
  getCropAlertStatus,
} from '../lib/irrigation';
import type {
  ActivityLog,
  CropSchedule,
  CropSoilConfig,
  FarmerProfile,
  NotificationRecord,
} from '../types';

interface AdminPortalProps {
  isSignedIn: boolean;
  isAdmin: boolean;
  userEmail: string;
  nowMs: number;
  cropConfigs: CropSoilConfig[];
  onRefreshConfigs: () => Promise<void>;
}

type AdminTab = 'farmers' | 'crops' | 'alerts' | 'sms' | 'messenger' | 'rules' | 'activity';

export function AdminPortal({
  isSignedIn,
  isAdmin,
  userEmail,
  nowMs,
  cropConfigs,
  onRefreshConfigs,
}: AdminPortalProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('farmers');
  const [messengerUnread, setMessengerUnread] = useState(0);
  const [farmers, setFarmers] = useState<FarmerProfile[]>([]);
  const [crops, setCrops] = useState<CropSchedule[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [ruleCropType, setRuleCropType] = useState('');
  const [ruleIntervalHours, setRuleIntervalHours] = useState('48');
  const [ruleLiters, setRuleLiters] = useState('5');
  const [ruleNotes, setRuleNotes] = useState('');
  const [savingRule, setSavingRule] = useState(false);

  const loadAdminData = async () => {
    if (!isSignedIn || !isAdmin) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await authFetch('/api/sql/admin/overview');
      const data = (await res.json()) as {
        ok?: boolean;
        farmers?: FarmerProfile[];
        crops?: CropSchedule[];
        notifications?: NotificationRecord[];
        activityLogs?: ActivityLog[];
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Unable to load admin records.');
      }
      setFarmers(data.farmers ?? []);
      setCrops(data.crops ?? []);
      setNotifications(data.notifications ?? []);
      setActivityLogs(data.activityLogs ?? []);

      const msgRes = await authFetch('/api/messenger/admin/conversations').catch(() => null);
      if (msgRes && msgRes.ok) {
        const msgData = (await msgRes.json()) as {
          ok?: boolean;
          conversations?: Array<{ unreadCount?: number }>;
        };
        if (msgData.ok && Array.isArray(msgData.conversations)) {
          setMessengerUnread(
            msgData.conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
          );
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load admin records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isSignedIn && isAdmin) {
      void loadAdminData();
    }
  }, [isSignedIn, isAdmin]);

  const handleAdminSignIn = async () => {
    setAuthBusy(true);
    setErrorMsg('');
    try {
      await signInWithGoogleForApp();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Admin sign-in cancelled.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleToggleFarmerStatus = async (farmer: FarmerProfile) => {
    const nextStatus = farmer.status === 'active' ? 'suspended' : 'active';
    try {
      const res = await authFetch(`/api/sql/admin/farmers/${farmer.uid}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) throw new Error('Unable to update farmer status.');
      setFarmers((prev) =>
        prev.map((f) => (f.uid === farmer.uid ? { ...f, status: nextStatus } : f)),
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update farmer status.');
    }
  };

  const handleDeleteFarmer = async (farmer: FarmerProfile) => {
    try {
      const res = await authFetch(`/api/sql/admin/farmers/${farmer.uid}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Unable to delete farmer.');
      setFarmers((prev) => prev.filter((f) => f.uid !== farmer.uid));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete farmer.');
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCrop = ruleCropType.trim();
    const hours = Number(ruleIntervalHours);
    const liters = Number(ruleLiters);
    if (
      cleanCrop.length < 2 ||
      !Number.isFinite(hours) ||
      hours < 4 ||
      !Number.isFinite(liters) ||
      liters < 1
    ) {
      setErrorMsg('Enter valid crop name, interval hours (>=4), and water liters/sqm (>=1).');
      return;
    }

    setSavingRule(true);
    setErrorMsg('');
    try {
      const res = await authFetch('/api/sql/admin/crop-rules', {
        method: 'POST',
        body: JSON.stringify({
          rules: [
            {
              cropType: cleanCrop,
              baseIntervalHours: hours,
              waterRequirementLitersPerSqm: liters,
              notes: ruleNotes.trim().slice(0, 300) || 'Admin agronomic watering profile.',
            },
          ],
        }),
      });
      if (!res.ok) throw new Error('Unable to save crop rule.');

      setRuleCropType('');
      setRuleNotes('');
      await onRefreshConfigs();
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save crop rule.');
    } finally {
      setSavingRule(false);
    }
  };

  const handleSeedDefaultRules = async () => {
    setSavingRule(true);
    setErrorMsg('');
    try {
      const res = await authFetch('/api/sql/admin/crop-rules', {
        method: 'POST',
        body: JSON.stringify({ rules: DEFAULT_CROP_RULES }),
      });
      if (!res.ok) throw new Error('Unable to seed crop presets.');
      await onRefreshConfigs();
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to seed crop presets.');
    } finally {
      setSavingRule(false);
    }
  };

  const upcomingAlerts = useMemo(() => {
    return crops
      .map((c) => ({ crop: c, status: getCropAlertStatus(c.nextWateringIso, nowMs) }))
      .filter((item) => item.status.status === 'due' || item.status.status === 'approaching')
      .sort((a, b) => a.status.msRemaining - b.status.msRemaining);
  }, [crops, nowMs]);

  if (!isSignedIn || !isAdmin) {
    return (
      <div className="min-h-[calc(100vh-4rem)] bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">Admin Portal Login</h1>
              <p className="text-xs text-slate-500">Restricted Agricultural Operations Console</p>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {errorMsg}
            </div>
          )}

          {isSignedIn && !isAdmin ? (
            <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
              <p className="font-semibold">Administrator Access Required</p>
              <p>
                Signed in as <span className="font-mono">{userEmail}</span>. Only the workspace
                administrator (<span className="font-mono">{BOOTSTRAPPED_ADMIN_EMAIL}</span>) can
                access the Admin Portal.
              </p>
            </div>
          ) : (
            <p className="text-sm text-slate-600 leading-relaxed">
              Sign in with your verified administrator Google account to manage registered farmers,
              monitor irrigation alerts, configure crop/soil intervals, and audit SMS logs.
            </p>
          )}

          <button
            type="button"
            onClick={handleAdminSignIn}
            disabled={authBusy}
            className="w-full py-3 px-5 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
          >
            {authBusy ? 'Verifying...' : 'Sign In as Administrator'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs font-semibold text-sky-700 mb-1">
            Administrator Console · {userEmail}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Aqua Alert Admin Portal
          </h1>
        </div>
        <button
          type="button"
          onClick={loadAdminData}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors self-start cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh Data
        </button>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500 mb-1">Registered Farmers</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-slate-900">
            {farmers.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500 mb-1">Monitored Crop Plots</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-emerald-700">
            {crops.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500 mb-1">Urgent / Approaching Alerts</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-red-700">
            {upcomingAlerts.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500 mb-1">SMS &amp; Alert Logs</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-sky-700">
            {notifications.length}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {(
          [
            { id: 'farmers', label: 'Farmers', icon: Users },
            { id: 'crops', label: 'Crop Schedules', icon: Sprout },
            { id: 'alerts', label: 'Upcoming Alerts', icon: Bell },
            { id: 'sms', label: 'SMS History', icon: MessageSquare },
            { id: 'messenger', label: 'Messenger Inbox', icon: MessageCircle },
            { id: 'rules', label: 'Crop & Soil Rules', icon: Database },
            { id: 'activity', label: 'System Activity', icon: Activity },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
              {tab.id === 'messenger' && messengerUnread > 0 && (
                <span className="ml-0.5 px-1.5 py-0.2 rounded bg-[#0084FF] text-white text-[10px] font-mono tabular-nums">
                  {messengerUnread}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activeTab === 'farmers' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3.5 px-5">Farmer Name</th>
                  <th className="py-3.5 px-5">Mobile Number</th>
                  <th className="py-3.5 px-5">Village / Location</th>
                  <th className="py-3.5 px-5">Alerts</th>
                  <th className="py-3.5 px-5">Account Status</th>
                  <th className="py-3.5 px-5 text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {farmers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 px-6 text-center text-slate-500">
                      No registered farmers found yet.
                    </td>
                  </tr>
                ) : (
                  farmers.map((f) => (
                    <tr key={f.uid} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-5">
                        <div className="font-semibold text-slate-900">{f.farmerName}</div>
                        <div className="text-xs text-slate-500">
                          {f.email || 'Phone OTP Verified'}
                        </div>
                      </td>
                      <td className="py-3.5 px-5 font-mono text-slate-700">{f.mobileNumber}</td>
                      <td className="py-3.5 px-5 text-slate-700">{f.village}</td>
                      <td className="py-3.5 px-5 text-xs text-slate-600">
                        {f.smsAlertsEnabled ? 'SMS On' : 'SMS Off'} ·{' '}
                        {f.alarmEnabled ? 'Alarm On' : 'Alarm Off'}
                      </td>
                      <td className="py-3.5 px-5">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold ${
                            f.status === 'active' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          {f.status === 'active' ? 'Active' : 'Suspended'}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-right space-x-2">
                        <button
                          type="button"
                          onClick={() => handleToggleFarmerStatus(f)}
                          className="px-2.5 py-1 text-xs font-semibold border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
                        >
                          {f.status === 'active' ? 'Suspend' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteFarmer(f)}
                          className="p-1.5 text-red-600 hover:bg-red-50 border border-slate-200 rounded-md cursor-pointer inline-flex align-middle"
                          title="Delete Farmer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'crops' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3.5 px-5">Farmer</th>
                  <th className="py-3.5 px-5">Crop &amp; Soil</th>
                  <th className="py-3.5 px-5">Area &amp; Stage</th>
                  <th className="py-3.5 px-5">Next Watering</th>
                  <th className="py-3.5 px-5">Countdown</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {crops.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 px-6 text-center text-slate-500">
                      No crop schedules recorded yet.
                    </td>
                  </tr>
                ) : (
                  crops.map((c) => {
                    const st = getCropAlertStatus(c.nextWateringIso, nowMs);
                    return (
                      <tr key={c.id}>
                        <td className="py-3.5 px-5">
                          <div className="font-semibold text-slate-900">{c.farmerName}</div>
                          <div className="text-xs text-slate-500">{c.location}</div>
                        </td>
                        <td className="py-3.5 px-5">
                          <div className="font-medium text-slate-900">{c.cropType}</div>
                          <div className="text-xs text-slate-500">{c.soilType}</div>
                        </td>
                        <td className="py-3.5 px-5 text-xs text-slate-600">
                          {c.landArea} {c.landUnit} · {c.growthStage}
                        </td>
                        <td className="py-3.5 px-5 font-mono tabular-nums text-slate-900">
                          {formatDateTimeReadable(c.nextWateringIso)}
                        </td>
                        <td className="py-3.5 px-5 font-mono tabular-nums font-semibold">
                          <span
                            className={
                              st.status === 'due'
                                ? 'text-red-700'
                                : st.status === 'approaching'
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                            }
                          >
                            {formatCountdown(st.msRemaining)}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'alerts' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-bold text-slate-900">
            Upcoming &amp; Overdue Irrigation Alerts
          </h2>
          {upcomingAlerts.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
              <CheckCircle2 className="w-7 h-7 text-emerald-600" />
              All monitored crops are currently within safe hydration windows.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {upcomingAlerts.map(({ crop, status }) => (
                <div
                  key={crop.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <AlertTriangle
                        className={`w-4 h-4 ${
                          status.status === 'due' ? 'text-red-600' : 'text-amber-600'
                        }`}
                      />
                      <span className="font-bold text-slate-900">
                        {crop.cropType} ({crop.farmerName})
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {crop.soilType} · Mobile {crop.mobileNumber} · {crop.location}
                    </div>
                  </div>
                  <div className="font-mono tabular-nums text-xs font-bold text-right">
                    <div className={status.status === 'due' ? 'text-red-700' : 'text-amber-700'}>
                      {status.label}
                    </div>
                    <div className="text-slate-600">{formatCountdown(status.msRemaining)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'sms' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3.5 px-5">Farmer &amp; Mobile</th>
                  <th className="py-3.5 px-5">Crop &amp; Channel</th>
                  <th className="py-3.5 px-5">Message</th>
                  <th className="py-3.5 px-5">Status &amp; Reference</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {notifications.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 px-6 text-center text-slate-500">
                      No notifications dispatched yet.
                    </td>
                  </tr>
                ) : (
                  notifications.map((n) => (
                    <tr key={n.id}>
                      <td className="py-3.5 px-5">
                        <div className="font-semibold text-slate-900">{n.farmerName}</div>
                        <div className="text-xs font-mono text-slate-500">{n.mobileNumber}</div>
                      </td>
                      <td className="py-3.5 px-5">
                        <div className="font-medium text-slate-900">{n.cropName}</div>
                        <div className="text-xs text-slate-500">
                          {n.channel} · {n.alertKind}
                        </div>
                      </td>
                      <td className="py-3.5 px-5 text-xs text-slate-700 max-w-md">{n.message}</td>
                      <td className="py-3.5 px-5 text-xs font-mono">
                        <div className="font-semibold text-emerald-700">{n.deliveryStatus}</div>
                        <div className="text-slate-400">{n.providerRef || 'Local'}</div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'messenger' && (
        <AdminMessengerInbox onUnreadTotalChange={setMessengerUnread} />
      )}

      {activeTab === 'rules' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveRule}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <h2 className="text-base font-bold text-slate-900">
              Add / Update Crop Watering Rule
            </h2>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Crop Type</label>
              <input
                type="text"
                required
                value={ruleCropType}
                onChange={(e) => setRuleCropType(e.target.value)}
                placeholder="e.g., Tomato"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Base Interval (Hours)
                </label>
                <input
                  type="number"
                  required
                  min="4"
                  max="720"
                  value={ruleIntervalHours}
                  onChange={(e) => setRuleIntervalHours(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Water (L / sq.m)
                </label>
                <input
                  type="number"
                  step="0.1"
                  required
                  min="1"
                  max="500"
                  value={ruleLiters}
                  onChange={(e) => setRuleLiters(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Agronomic Notes
              </label>
              <textarea
                rows={2}
                value={ruleNotes}
                onChange={(e) => setRuleNotes(e.target.value)}
                placeholder="Watering guidance..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={savingRule}
                className="flex-1 py-2.5 px-4 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
              >
                {savingRule ? 'Saving...' : 'Save Crop Rule'}
              </button>
              <button
                type="button"
                onClick={handleSeedDefaultRules}
                disabled={savingRule}
                className="py-2.5 px-3 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Seed Presets
              </button>
            </div>
          </form>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Crop</th>
                  <th className="py-3 px-4">Base Interval</th>
                  <th className="py-3 px-4">Water Demand</th>
                  <th className="py-3 px-4">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {(cropConfigs.length > 0 ? cropConfigs : DEFAULT_CROP_RULES).map((r) => (
                  <tr key={r.cropType}>
                    <td className="py-3 px-4 font-semibold text-slate-900">{r.cropType}</td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-700">
                      {r.baseIntervalHours} hrs
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-700">
                      {r.waterRequirementLitersPerSqm} L/m²
                    </td>
                    <td className="py-3 px-4 text-slate-600">{r.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'activity' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h2 className="text-base font-bold text-slate-900 mb-4">System Activity Log</h2>
          {activityLogs.length === 0 ? (
            <p className="text-sm text-slate-500">No system activity recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {activityLogs.map((log) => (
                <div key={log.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                  <div>
                    <span className="font-semibold text-slate-900">{log.actorName}</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="text-slate-700">{log.action}</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="text-slate-600">{log.target}</span>
                  </div>
                  <span className="font-mono uppercase text-[11px] text-slate-500 shrink-0">
                    {log.actorRole}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
