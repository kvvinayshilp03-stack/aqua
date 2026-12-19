import { BellRing, CalendarPlus, CheckCircle2, Clock, VolumeX } from 'lucide-react';
import { downloadCalendarAlarmIcs } from '../lib/alarmAudio';
import { formatDateTimeReadable } from '../lib/irrigation';
import type { CropSchedule } from '../types';

interface AlarmPopupModalProps {
  crop: CropSchedule | null;
  alarmPlaying: boolean;
  onStopAlarm: () => void;
  onSnooze: (crop: CropSchedule, minutes: number) => void;
  onMarkWatered: (crop: CropSchedule) => void;
}

export function AlarmPopupModal({
  crop,
  alarmPlaying,
  onStopAlarm,
  onSnooze,
  onMarkWatered,
}: AlarmPopupModalProps) {
  if (!crop) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="alarm-modal-title"
    >
      <div className="max-w-md w-full bg-white border border-red-200 rounded-xl shadow-2xl overflow-hidden">
        <div className="bg-red-700 px-6 py-4 text-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <BellRing className="w-5 h-5 shrink-0" />
            <h2 id="alarm-modal-title" className="text-base font-bold">
              Watering Required Now
            </h2>
          </div>
          <span className="text-xs font-mono uppercase tracking-wide text-red-100">
            {alarmPlaying ? 'Alarm Active' : 'Reminder'}
          </span>
        </div>

        <div className="p-6 space-y-5">
          <div>
            <p className="text-xs text-slate-500 mb-1">
              {crop.soilType} · {crop.location}
            </p>
            <h3 className="text-2xl font-bold text-slate-900">
              {crop.cropType} Crop Needs Watering
            </h3>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              Scheduled irrigation time arrived at{' '}
              <span className="font-mono font-semibold text-slate-900">
                {formatDateTimeReadable(crop.nextWateringIso)}
              </span>
              . An automatic SMS alert has been dispatched to{' '}
              <span className="font-mono text-slate-800">{crop.mobileNumber}</span>.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={() => onMarkWatered(crop)}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              Mark Watered
            </button>
            <button
              type="button"
              onClick={() => onSnooze(crop, 15)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-lg transition-colors cursor-pointer"
            >
              <Clock className="w-4 h-4" />
              Snooze 15m
            </button>
            <button
              type="button"
              onClick={onStopAlarm}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              <VolumeX className="w-4 h-4" />
              Stop Alarm
            </button>
          </div>

          <button
            type="button"
            onClick={() => downloadCalendarAlarmIcs(crop)}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg transition-colors cursor-pointer"
          >
            <CalendarPlus className="w-4 h-4" />
            Save Native Phone Calendar Alarm (.ics)
          </button>
        </div>
      </div>
    </div>
  );
}
