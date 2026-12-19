import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Edit3,
  Plus,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import {
  downloadAllCropsCalendarAlarmsIcs,
  downloadCalendarAlarmIcs,
} from '../lib/alarmAudio';
import {
  formatCountdown,
  formatDateTimeReadable,
  getCropAlertStatus,
} from '../lib/irrigation';
import type { AlertStatusKind, AppPage, CropSchedule } from '../types';

interface TimingsAlertsPageProps {
  crops: CropSchedule[];
  nowMs: number;
  isSignedIn: boolean;
  onNavigate: (page: AppPage) => void;
  onMarkWatered: (crop: CropSchedule) => void;
  onEditCrop: (crop: CropSchedule) => void;
  onDeleteCrop: (crop: CropSchedule) => void;
  onSendManualSms: (crop: CropSchedule) => Promise<void>;
}

export function TimingsAlertsPage({
  crops,
  nowMs,
  isSignedIn,
  onNavigate,
  onMarkWatered,
  onEditCrop,
  onDeleteCrop,
  onSendManualSms,
}: TimingsAlertsPageProps) {
  const [filter, setFilter] = useState<'all' | AlertStatusKind>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [sendingId, setSendingId] = useState<string | null>(null);

  const enrichedCrops = useMemo(() => {
    return crops
      .map((crop) => {
        const alertInfo = getCropAlertStatus(crop.nextWateringIso, nowMs);
        return { crop, alertInfo };
      })
      .filter(({ crop, alertInfo }) => {
        if (filter !== 'all' && alertInfo.status !== filter) return false;
        if (searchTerm.trim()) {
          const q = searchTerm.trim().toLowerCase();
          return (
            crop.cropType.toLowerCase().includes(q) ||
            crop.soilType.toLowerCase().includes(q) ||
            crop.location.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => a.alertInfo.msRemaining - b.alertInfo.msRemaining);
  }, [crops, nowMs, filter, searchTerm]);

  const handleSms = async (crop: CropSchedule) => {
    setSendingId(crop.id);
    try {
      await onSendManualSms(crop);
    } finally {
      setSendingId(null);
    }
  };

  if (!isSignedIn) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-16 text-center">
        <h1 className="text-2xl font-bold text-slate-900 mb-3">Irrigation Timings &amp; Alerts</h1>
        <p className="text-sm text-slate-600 mb-6">
          Sign in to your Farmer account to monitor live countdown timers, upcoming watering
          windows, and alert statuses for your registered crops.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('farmer-login')}
          className="px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
        >
          Go to Farmer Login
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-sky-700 mb-1">
            Live Schedule &amp; Countdown Monitor
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Irrigation Timings &amp; Alerts
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start">
          {crops.length > 0 && (
            <button
              type="button"
              onClick={() => downloadAllCropsCalendarAlarmsIcs(crops)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg transition-colors cursor-pointer"
            >
              <CalendarPlus className="w-4 h-4" />
              Export All Phone Alarms (.ics)
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('crop-entry')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Crop
          </button>
        </div>
      </div>

      {/* Status Legend + Filter Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {(
            [
              { id: 'all', label: 'All Crops' },
              { id: 'due', label: 'Required Now' },
              { id: 'approaching', label: 'Approaching' },
              { id: 'completed', label: 'Completed' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === tab.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Watering Completed
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-amber-700">
              <Clock className="w-3.5 h-3.5" />
              Watering Time Approaching
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-red-700">
              <AlertTriangle className="w-3.5 h-3.5" />
              Watering Required Now
            </span>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter crop or soil..."
              className="pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 w-full sm:w-52"
            />
          </div>
        </div>
      </div>

      {/* Main Timings Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3.5 px-5">Crop Name</th>
                <th className="py-3.5 px-5">Soil Type</th>
                <th className="py-3.5 px-5">Next Watering</th>
                <th className="py-3.5 px-5">Live Countdown</th>
                <th className="py-3.5 px-5">Alert Status</th>
                <th className="py-3.5 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {enrichedCrops.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-6 text-center text-slate-500">
                    {crops.length === 0
                      ? 'No crops registered yet. Add a crop to view live watering timings.'
                      : 'No crops match your active filter.'}
                  </td>
                </tr>
              ) : (
                enrichedCrops.map(({ crop, alertInfo }) => (
                  <tr key={crop.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3.5 px-5">
                      <div className="font-semibold text-slate-900">{crop.cropType}</div>
                      <div className="text-xs text-slate-500">
                        {crop.location} · {crop.landArea} {crop.landUnit}
                      </div>
                    </td>
                    <td className="py-3.5 px-5 text-slate-700">{crop.soilType}</td>
                    <td className="py-3.5 px-5 font-mono tabular-nums text-slate-900">
                      {formatDateTimeReadable(crop.nextWateringIso)}
                    </td>
                    <td className="py-3.5 px-5 font-mono tabular-nums font-semibold">
                      <span
                        className={
                          alertInfo.status === 'due'
                            ? 'text-red-700'
                            : alertInfo.status === 'approaching'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                        }
                      >
                        {formatCountdown(alertInfo.msRemaining)}
                      </span>
                    </td>
                    <td className="py-3.5 px-5">
                      {alertInfo.status === 'due' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          Watering Required Now
                        </span>
                      ) : alertInfo.status === 'approaching' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                          <Clock className="w-4 h-4 shrink-0" />
                          Watering Time Approaching
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          Watering Completed
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-5">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => onMarkWatered(crop)}
                          className="px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                          title="Update last watering time to now"
                        >
                          Mark Watered
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadCalendarAlarmIcs(crop)}
                          className="p-1.5 text-emerald-700 hover:bg-emerald-50 border border-slate-200 rounded-md cursor-pointer"
                          title="Add Native Phone Alarm (.ics)"
                          aria-label={`Set phone alarm for ${crop.cropType}`}
                        >
                          <CalendarPlus className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSms(crop)}
                          disabled={sendingId === crop.id}
                          className="p-1.5 text-sky-700 hover:bg-sky-50 border border-slate-200 rounded-md cursor-pointer"
                          title="Send SMS Alert Now"
                          aria-label={`Send SMS alert for ${crop.cropType}`}
                        >
                          <Send className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditCrop(crop)}
                          className="p-1.5 text-slate-600 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                          title="Edit Schedule"
                          aria-label={`Edit ${crop.cropType}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteCrop(crop)}
                          className="p-1.5 text-red-600 hover:bg-red-50 border border-slate-200 rounded-md cursor-pointer"
                          title="Delete Crop"
                          aria-label={`Delete ${crop.cropType}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
