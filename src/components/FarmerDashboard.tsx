import { useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Calendar,
  CalendarPlus,
  CheckCircle2,
  CloudSun,
  Droplets,
  MessageSquare,
  Plus,
  Send,
  Smartphone,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  downloadAllCropsCalendarAlarmsIcs,
  downloadCalendarAlarmIcs,
  getMobileAlarmCapabilities,
  type MobileAlarmCapabilities,
} from '../lib/alarmAudio';
import {
  buildWeeklySchedule,
  formatCountdown,
  formatDateTimeReadable,
  formatTimeOnly,
  getCropAlertStatus,
} from '../lib/irrigation';
import type {
  AppPage,
  CropSchedule,
  FarmerProfile,
  NotificationRecord,
  WeatherSummary,
} from '../types';

interface FarmerDashboardProps {
  farmer: FarmerProfile;
  crops: CropSchedule[];
  notifications: NotificationRecord[];
  nowMs: number;
  weather: WeatherSummary | null;
  smsGatewayStatus: { configured: boolean; provider: string } | null;
  onNavigate: (page: AppPage) => void;
  onMarkWatered: (crop: CropSchedule) => void;
  onTogglePreference: (
    field: 'alarmEnabled' | 'browserNotificationsEnabled' | 'smsAlertsEnabled',
    value: boolean,
  ) => void;
  onUpdateAdvanceMinutes: (minutes: number) => void;
  onRequestBrowserPerm: () => Promise<void>;
  onTriggerTestAlert: (crop?: CropSchedule) => Promise<void>;
  wakeLockEnabled: boolean;
  onToggleWakeLock: (enabled: boolean) => Promise<void>;
  onEnableMobileAlarmAccess: () => Promise<void>;
  pushActiveDevices: number;
  pushBusy: boolean;
  onEnableBackgroundPush: () => Promise<void>;
  onDisableBackgroundPush: () => Promise<void>;
  onTestBackgroundPush: () => Promise<void>;
}

export function FarmerDashboard({
  farmer,
  crops,
  notifications,
  nowMs,
  weather,
  smsGatewayStatus,
  onNavigate,
  onMarkWatered,
  onTogglePreference,
  onUpdateAdvanceMinutes,
  onRequestBrowserPerm,
  onTriggerTestAlert,
  wakeLockEnabled,
  onToggleWakeLock,
  onEnableMobileAlarmAccess,
  pushActiveDevices,
  pushBusy,
  onEnableBackgroundPush,
  onDisableBackgroundPush,
  onTestBackgroundPush,
}: FarmerDashboardProps) {
  const [testingAlert, setTestingAlert] = useState(false);
  const [activatingMobile, setActivatingMobile] = useState(false);
  const [capabilities, setCapabilities] = useState<MobileAlarmCapabilities | null>(null);

  useEffect(() => {
    void getMobileAlarmCapabilities().then(setCapabilities);
  }, [farmer.alarmEnabled, farmer.browserNotificationsEnabled, wakeLockEnabled]);

  const handleEnableMobile = async () => {
    setActivatingMobile(true);
    try {
      await onEnableMobileAlarmAccess();
      const caps = await getMobileAlarmCapabilities();
      setCapabilities(caps);
    } finally {
      setActivatingMobile(false);
    }
  };

  const sortedCrops = useMemo(() => {
    return [...crops].sort(
      (a, b) => new Date(a.nextWateringIso).getTime() - new Date(b.nextWateringIso).getTime(),
    );
  }, [crops]);

  const upcomingCrop = sortedCrops[0] ?? null;

  const latestWateredCrop = useMemo(() => {
    if (crops.length === 0) return null;
    return [...crops].sort(
      (a, b) => new Date(b.lastWateringIso).getTime() - new Date(a.lastWateringIso).getTime(),
    )[0];
  }, [crops]);

  const weeklyBuckets = useMemo(() => buildWeeklySchedule(crops, new Date(nowMs)), [crops, nowMs]);
  const todaysEvents = weeklyBuckets[0]?.events ?? [];

  const maxDailyCount = useMemo(
    () => Math.max(1, ...weeklyBuckets.map((b) => b.events.length)),
    [weeklyBuckets],
  );

  const handleTest = async () => {
    setTestingAlert(true);
    try {
      await onTriggerTestAlert(upcomingCrop ?? undefined);
    } finally {
      setTestingAlert(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 space-y-8">
      {/* Top Contextual Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <p className="text-xs font-medium text-slate-500 mb-1">
            {farmer.village} · Mobile {farmer.mobileNumber}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Welcome, {farmer.farmerName}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleTest}
            disabled={testingAlert}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            {testingAlert ? 'Dispatching...' : 'Test SMS & Alarm'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('crop-entry')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Crop Schedule
          </button>
        </div>
      </div>

      {/* Primary KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500 mb-1.5">Total Crops Registered</div>
          <div className="font-mono tabular-nums text-2xl font-bold text-slate-900">
            {crops.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">Active field schedules</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500 mb-1.5">Upcoming Irrigation</div>
          <div className="text-xl font-bold text-emerald-800 truncate">
            {upcomingCrop ? upcomingCrop.cropType : 'No crops yet'}
          </div>
          <div className="text-xs text-slate-500 mt-1 truncate">
            {upcomingCrop ? `${upcomingCrop.soilType} · ${upcomingCrop.location}` : 'Add a crop'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500 mb-1.5">Last Watering Time</div>
          <div className="font-mono tabular-nums text-base font-bold text-slate-900">
            {latestWateredCrop ? formatDateTimeReadable(latestWateredCrop.lastWateringIso) : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1 truncate">
            {latestWateredCrop ? latestWateredCrop.cropType : 'Awaiting first entry'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500 mb-1.5">Next Watering Time</div>
          <div className="font-mono tabular-nums text-base font-bold text-sky-800">
            {upcomingCrop ? formatDateTimeReadable(upcomingCrop.nextWateringIso) : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {upcomingCrop ? `Every ${upcomingCrop.intervalHours}h cycle` : 'Not scheduled'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500 mb-1.5">Remaining Time Countdown</div>
          {upcomingCrop ? (
            (() => {
              const info = getCropAlertStatus(upcomingCrop.nextWateringIso, nowMs);
              const colorClass =
                info.status === 'due'
                  ? 'text-red-700'
                  : info.status === 'approaching'
                    ? 'text-amber-700'
                    : 'text-emerald-700';
              return (
                <>
                  <div className={`font-mono tabular-nums text-lg font-bold ${colorClass}`}>
                    {formatCountdown(info.msRemaining)}
                  </div>
                  <div className="text-xs text-slate-600 mt-1">{info.label}</div>
                </>
              );
            })()
          ) : (
            <div className="font-mono tabular-nums text-lg font-bold text-slate-400">—</div>
          )}
        </div>
      </div>

      {/* Main Content Grid: Today's Schedule + Weekly Schedule + Preferences */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 8 Cols: Today & Weekly Schedule */}
        <div className="lg:col-span-8 space-y-6">
          {/* Today's Irrigation Schedule */}
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between gap-4 mb-5">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Today&apos;s Irrigation Schedule</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Crops scheduled for watering today or currently due
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('timings-alerts')}
                className="text-xs font-semibold text-sky-700 hover:text-sky-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                View All Timings
              </button>
            </div>

            {crops.length === 0 ? (
              <div className="py-10 text-center border border-dashed border-slate-200 rounded-lg">
                <Droplets className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-medium text-slate-700">No crops registered yet</p>
                <p className="text-xs text-slate-500 mt-1 mb-4">
                  Enter your first crop and soil details to start automatic reminders.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('crop-entry')}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                >
                  Add First Crop
                </button>
              </div>
            ) : todaysEvents.length === 0 ? (
              <div className="py-6 px-4 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-600">
                All crops are hydrated for today. Check the 7-day weekly forecast below for
                upcoming cycles.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {sortedCrops.slice(0, 5).map((crop) => {
                  const statusInfo = getCropAlertStatus(crop.nextWateringIso, nowMs);
                  return (
                    <div
                      key={crop.id}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-slate-900">{crop.cropType}</span>
                          <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                          <span className="text-xs text-slate-600">{crop.soilType}</span>
                          <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                          <span className="text-xs text-slate-600">
                            {crop.landArea} {crop.landUnit}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                          Next: {formatDateTimeReadable(crop.nextWateringIso)} ·{' '}
                          {formatCountdown(statusInfo.msRemaining)}
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span
                          className={`text-xs font-semibold ${
                            statusInfo.status === 'due'
                              ? 'text-red-700'
                              : statusInfo.status === 'approaching'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {statusInfo.label}
                        </span>
                        <button
                          type="button"
                          onClick={() => onMarkWatered(crop)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Mark Watered
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Weekly Irrigation Schedule + Chart */}
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between gap-4 mb-5">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Weekly Irrigation Schedule</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  7-day projected irrigation events based on crop-soil cycles
                </p>
              </div>
              <Calendar className="w-5 h-5 text-sky-700" />
            </div>

            {/* Clean SVG/CSS Bar Distribution */}
            <div className="grid grid-cols-7 gap-2 mb-6 pt-2">
              {weeklyBuckets.map((day) => {
                const heightPct = Math.round((day.events.length / maxDailyCount) * 100);
                return (
                  <div key={day.dateKey} className="flex flex-col items-center">
                    <div className="w-full h-24 bg-slate-50 border border-slate-100 rounded-lg flex items-end justify-center p-1.5">
                      <div
                        className={`w-full rounded transition-all ${
                          day.events.length > 0 ? 'bg-sky-600' : 'bg-slate-200'
                        }`}
                        style={{ height: `${day.events.length > 0 ? Math.max(18, heightPct) : 6}%` }}
                        title={`${day.dayLabel}: ${day.events.length} watering event(s)`}
                      />
                    </div>
                    <div className="font-mono tabular-nums text-xs font-bold text-slate-800 mt-2">
                      {day.events.length}
                    </div>
                    <div className="text-[11px] text-slate-500 text-center truncate w-full">
                      {day.dayLabel.split(',')[0]}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Detailed 7-Day Event Breakdown */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-slate-100">
              {weeklyBuckets.map((day) => (
                <div key={day.dateKey} className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-800 mb-1.5">
                    <span>{day.dayLabel}</span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {day.events.length} scheduled
                    </span>
                  </div>
                  {day.events.length === 0 ? (
                    <p className="text-xs text-slate-400">No irrigation required</p>
                  ) : (
                    <ul className="space-y-1">
                      {day.events.slice(0, 3).map((ev, idx) => (
                        <li
                          key={`${ev.cropId}-${idx}`}
                          className="text-xs text-slate-600 flex items-center justify-between"
                        >
                          <span className="truncate">{ev.cropType}</span>
                          <span className="font-mono tabular-nums text-slate-800 ml-2">
                            {ev.timeLabel}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right 4 Cols: Weather, Alert Controls, Notification History */}
        <div className="lg:col-span-4 space-y-6">
          {/* Weather Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <CloudSun className="w-4 h-4 text-sky-700" />
                <span>Local Field Weather</span>
              </div>
              <span className="text-xs text-slate-500">
                {weather?.source === 'open-meteo' ? 'Live Forecast' : 'Baseline'}
              </span>
            </div>
            {weather ? (
              <div className="space-y-2">
                <div className="flex items-baseline justify-between">
                  <span className="font-mono tabular-nums text-2xl font-bold text-slate-900">
                    {Math.round(weather.temperatureC)}°C
                  </span>
                  <span className="text-xs font-medium text-slate-600">
                    {weather.conditionLabel} · {Math.round(weather.humidityPct)}% RH
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{weather.advisory}</p>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Loading weather data for {farmer.village}...</p>
            )}
          </div>

          {/* Alarm, Browser & SMS Controls */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">Reminder &amp; Alarm Controls</h2>

            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div className="flex items-center gap-2.5">
                {farmer.alarmEnabled ? (
                  <Volume2 className="w-4 h-4 text-emerald-700" />
                ) : (
                  <VolumeX className="w-4 h-4 text-slate-400" />
                )}
                <div>
                  <div className="text-sm font-medium text-slate-800">Alarm Sound</div>
                  <div className="text-xs text-slate-500">Play audio chime at watering time</div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={farmer.alarmEnabled}
                onChange={(e) => onTogglePreference('alarmEnabled', e.target.checked)}
                className="w-4 h-4 accent-emerald-700"
              />
            </label>

            <div className="pt-3 border-t border-slate-100 space-y-2">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <BellRing className="w-4 h-4 text-sky-700" />
                  <div>
                    <div className="text-sm font-medium text-slate-800">Browser Notifications</div>
                    <div className="text-xs text-slate-500">Device alert popup with crop info</div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={farmer.browserNotificationsEnabled}
                  onChange={(e) =>
                    onTogglePreference('browserNotificationsEnabled', e.target.checked)
                  }
                  className="w-4 h-4 accent-emerald-700"
                />
              </label>
              {typeof window !== 'undefined' &&
                'Notification' in window &&
                Notification.permission !== 'granted' && (
                  <button
                    type="button"
                    onClick={onRequestBrowserPerm}
                    className="w-full py-1.5 px-3 text-xs font-semibold text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg cursor-pointer"
                  >
                    Allow Device Notifications
                  </button>
                )}
            </div>

            <div className="pt-3 border-t border-slate-100">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <MessageSquare className="w-4 h-4 text-emerald-700" />
                  <div>
                    <div className="text-sm font-medium text-slate-800">Automatic SMS Alerts</div>
                    <div className="text-xs text-slate-500">
                      {smsGatewayStatus?.provider ?? 'SMS Gateway'}
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={farmer.smsAlertsEnabled}
                  onChange={(e) => onTogglePreference('smsAlertsEnabled', e.target.checked)}
                  className="w-4 h-4 accent-emerald-700"
                />
              </label>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-700">Advance Alert Lead</span>
              <select
                value={farmer.advanceMinutes}
                onChange={(e) => onUpdateAdvanceMinutes(Number(e.target.value))}
                className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
              >
                <option value={15}>15 min</option>
                <option value={30}>30 min</option>
                <option value={60}>60 min</option>
                <option value={120}>120 min</option>
              </select>
            </div>

            {/* Mobile Alarm System Access */}
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Smartphone className="w-4 h-4 text-emerald-700" />
                <span>Mobile Alarm System Access</span>
              </div>

              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-slate-800">Keep Screen Awake</div>
                  <div className="text-[11px] text-slate-500">
                    {capabilities?.wakeLockSupported === false
                      ? 'Not supported in this browser'
                      : 'Prevents phone sleep from muting alarms'}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={wakeLockEnabled}
                  disabled={capabilities?.wakeLockSupported === false}
                  onChange={(e) => void onToggleWakeLock(e.target.checked)}
                  className="w-4 h-4 accent-emerald-700 disabled:opacity-50"
                />
              </label>

              {capabilities && (
                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  <div className="px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200 flex items-center justify-between">
                    <span className="text-slate-600">Sound</span>
                    <span
                      className={`font-semibold ${
                        capabilities.audioState === 'running' ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {capabilities.audioState === 'running' ? 'Unlocked' : 'Tap Enable'}
                    </span>
                  </div>
                  <div className="px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200 flex items-center justify-between">
                    <span className="text-slate-600">Alerts</span>
                    <span
                      className={`font-semibold ${
                        capabilities.notifications === 'granted'
                          ? 'text-emerald-700'
                          : capabilities.notifications === 'denied'
                            ? 'text-red-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {capabilities.notifications === 'granted'
                        ? 'Allowed'
                        : capabilities.notifications === 'denied'
                          ? 'Blocked'
                          : 'Needs Access'}
                    </span>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleEnableMobile()}
                disabled={activatingMobile}
                className="w-full py-2 px-3 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {activatingMobile
                  ? 'Requesting Mobile Access...'
                  : 'Allow Mobile Alarm, Sound & Vibration'}
              </button>

              {/* Closed-App Background Push Alarm */}
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900">Closed-App Phone Alarm</span>
                  <span
                    className={`text-[11px] font-semibold font-mono tabular-nums ${
                      pushActiveDevices > 0 ? 'text-emerald-700' : 'text-slate-500'
                    }`}
                  >
                    {pushActiveDevices > 0 ? `${pushActiveDevices} Device(s)` : 'Off'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Rings &amp; vibrates your phone from our server scheduler even when this website
                  is completely closed.
                </p>

                {pushActiveDevices > 0 ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={() => void onTestBackgroundPush()}
                      className="flex-1 py-1.5 px-2.5 text-[11px] font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-md cursor-pointer"
                    >
                      {pushBusy ? 'Sending...' : 'Test Closed-App Alarm'}
                    </button>
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={() => void onDisableBackgroundPush()}
                      className="py-1.5 px-2.5 text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer"
                    >
                      Disable
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={pushBusy}
                    onClick={() => void onEnableBackgroundPush()}
                    className="w-full py-2 px-3 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-md cursor-pointer"
                  >
                    {pushBusy ? 'Connecting Phone...' : 'Enable Alarm When Website Is Closed'}
                  </button>
                )}

                <p className="text-[10px] text-slate-500">
                  iPhone/iPad: tap <strong>Share → Add to Home Screen</strong> first so iOS allows
                  background alarms.
                </p>
              </div>

              {upcomingCrop && (
                <button
                  type="button"
                  onClick={() => downloadCalendarAlarmIcs(upcomingCrop, farmer.advanceMinutes)}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg transition-colors cursor-pointer"
                >
                  <CalendarPlus className="w-3.5 h-3.5" />
                  Set Native Phone Alarm ({upcomingCrop.cropType})
                </button>
              )}

              {crops.length > 0 && (
                <button
                  type="button"
                  onClick={() => downloadAllCropsCalendarAlarmsIcs(crops, farmer.advanceMinutes)}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors cursor-pointer"
                >
                  <CalendarPlus className="w-3.5 h-3.5 text-emerald-700" />
                  Export All Repeating Phone Alarms (.ics)
                </button>
              )}
            </div>
          </div>

          {/* Notification History */}
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="text-base font-bold text-slate-900 mb-4">Notification History</h2>
            {notifications.length === 0 ? (
              <p className="text-xs text-slate-500">
                No SMS or alarm notifications sent yet. Click &ldquo;Test SMS &amp; Alarm&rdquo;
                above to verify delivery.
              </p>
            ) : (
              <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
                {notifications.slice(0, 12).map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between font-semibold text-slate-800">
                      <span>
                        {item.channel} · {item.cropName}
                      </span>
                      <span className="font-mono text-[11px] text-emerald-700">
                        {item.deliveryStatus}
                      </span>
                    </div>
                    <p className="text-slate-600 leading-relaxed">{item.message}</p>
                    <div className="text-[11px] font-mono text-slate-400">
                      {formatTimeOnly(item.scheduledForIso)} · Ref {item.providerRef || 'Local'}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
