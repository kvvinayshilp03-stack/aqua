import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, CloudRain, Droplets, MapPin, Sprout } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import {
  calculateIrrigationPlan,
  DEFAULT_CROP_RULES,
  formatDateTimeReadable,
  SOIL_MULTIPLIERS,
  SOIL_TYPES,
} from '../lib/irrigation';
import type {
  CropSchedule,
  CropSoilConfig,
  FarmerProfile,
  LandUnit,
  SoilType,
  WeatherSummary,
} from '../types';

interface CropEntryFormProps {
  farmer: FarmerProfile;
  cropConfigs: CropSoilConfig[];
  editingCrop: CropSchedule | null;
  onCancelEdit: () => void;
  onSaved: () => Promise<void>;
}

const CROP_PRESETS = DEFAULT_CROP_RULES.map((r) => r.cropType);

export function CropEntryForm({
  farmer,
  cropConfigs,
  editingCrop,
  onCancelEdit,
  onSaved,
}: CropEntryFormProps) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const nowTimeStr = new Date().toTimeString().slice(0, 5);

  const [farmerName, setFarmerName] = useState(editingCrop?.farmerName ?? farmer.farmerName);
  const [cropType, setCropType] = useState(editingCrop?.cropType ?? 'Tomato');
  const [customCrop, setCustomCrop] = useState('');
  const [soilType, setSoilType] = useState<SoilType>(editingCrop?.soilType ?? 'Loamy Soil');
  const [lastWateringDate, setLastWateringDate] = useState(
    editingCrop?.lastWateringDate ?? todayStr,
  );
  const [lastWateringTime, setLastWateringTime] = useState(
    editingCrop?.lastWateringTime ?? nowTimeStr,
  );
  const [plantingDate, setPlantingDate] = useState(editingCrop?.plantingDate ?? todayStr);
  const [landArea, setLandArea] = useState(String(editingCrop?.landArea ?? 2));
  const [landUnit, setLandUnit] = useState<LandUnit>(editingCrop?.landUnit ?? 'Acres');
  const [location, setLocation] = useState(editingCrop?.location ?? farmer.village);
  const [customIntervalOverride, setCustomIntervalOverride] = useState<string>(
    editingCrop ? String(editingCrop.intervalHours) : '',
  );
  const [weather, setWeather] = useState<WeatherSummary | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const effectiveCropType =
    cropType === '__custom__' ? customCrop.trim() || 'Custom Crop' : cropType;

  useEffect(() => {
    const loc = location.trim();
    if (loc.length < 2) return;
    const timer = window.setTimeout(async () => {
      setWeatherLoading(true);
      try {
        const res = await fetch(`/api/weather?location=${encodeURIComponent(loc)}`);
        const json = (await res.json()) as { ok?: boolean; weather?: WeatherSummary };
        if (json.ok && json.weather) {
          setWeather(json.weather);
        }
      } catch {
        // Silent fallback
      } finally {
        setWeatherLoading(false);
      }
    }, 450);
    return () => window.clearTimeout(timer);
  }, [location]);

  const previewPlan = useMemo(() => {
    const base = calculateIrrigationPlan({
      cropType: effectiveCropType,
      soilType,
      lastWateringDate,
      lastWateringTime,
      plantingDate,
      cropConfigs,
      weather,
    });
    const overrideNum = Number(customIntervalOverride);
    if (
      customIntervalOverride.trim() &&
      Number.isFinite(overrideNum) &&
      overrideNum >= 1 &&
      overrideNum <= 720
    ) {
      const nextDate = new Date(new Date(base.lastWateringIso).getTime() + overrideNum * 3600000);
      return {
        ...base,
        intervalHours: overrideNum,
        nextWateringIso: nextDate.toISOString(),
      };
    }
    return base;
  }, [
    effectiveCropType,
    soilType,
    lastWateringDate,
    lastWateringTime,
    plantingDate,
    cropConfigs,
    weather,
    customIntervalOverride,
  ]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanFarmerName = farmerName.trim();
    const cleanLocation = location.trim();
    const areaNum = Number(landArea);

    if (cleanFarmerName.length < 2) {
      setErrorMsg('Farmer name must be at least 2 characters.');
      return;
    }
    if (effectiveCropType.length < 2 || effectiveCropType.length > 60) {
      setErrorMsg('Please provide a valid crop type.');
      return;
    }
    if (!Number.isFinite(areaNum) || areaNum <= 0 || areaNum > 100000) {
      setErrorMsg('Land area must be a positive number.');
      return;
    }
    if (cleanLocation.length < 2) {
      setErrorMsg('Location / village is required.');
      return;
    }

    setBusy(true);
    try {
      const nowMs = Date.now();
      const targetMs = new Date(previewPlan.nextWateringIso).getTime();
      const computedStatus =
        targetMs <= nowMs ? 'due' : targetMs - nowMs <= 2 * 3600000 ? 'approaching' : 'completed';

      const payload = {
        farmerName: cleanFarmerName,
        mobileNumber: farmer.mobileNumber,
        cropType: effectiveCropType,
        soilType,
        lastWateringDate,
        lastWateringTime,
        lastWateringIso: previewPlan.lastWateringIso,
        plantingDate,
        landArea: areaNum,
        landUnit,
        location: cleanLocation,
        growthStage: previewPlan.growthStage,
        intervalHours: previewPlan.intervalHours,
        nextWateringIso: previewPlan.nextWateringIso,
        weatherAdjustmentNote: previewPlan.weatherAdjustmentNote,
        status: computedStatus,
        advanceAlertSentForIso: '',
        dueAlertSentForIso: '',
        actionLabel: editingCrop ? 'Updated Crop Schedule' : 'Added Crop Schedule',
      };

      const res = editingCrop
        ? await authFetch(`/api/sql/crops/${editingCrop.id}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          })
        : await authFetch('/api/sql/crops', {
            method: 'POST',
            body: JSON.stringify(payload),
          });

      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to save crop schedule.');
      }

      await onSaved();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save crop schedule.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-6 py-10">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
        <div>
          <p className="text-xs font-semibold text-emerald-700 mb-1">
            Smart Irrigation Schedule Calculator
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            {editingCrop ? `Edit ${editingCrop.cropType} Schedule` : 'Crop Details Entry'}
          </h1>
        </div>
        {editingCrop && (
          <button
            type="button"
            onClick={onCancelEdit}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors self-start cursor-pointer"
          >
            Cancel Edit
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5"
        >
          {errorMsg && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Farmer Name
              </label>
              <input
                type="text"
                required
                value={farmerName}
                onChange={(e) => setFarmerName(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Location / Village
              </label>
              <div className="relative">
                <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="w-full pl-9 pr-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Crop Type</label>
              <select
                value={CROP_PRESETS.includes(cropType) ? cropType : '__custom__'}
                onChange={(e) => setCropType(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {CROP_PRESETS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
                <option value="__custom__">Other Crop (Custom)</option>
              </select>
              {(!CROP_PRESETS.includes(cropType) || cropType === '__custom__') && (
                <input
                  type="text"
                  value={cropType === '__custom__' ? customCrop : cropType}
                  onChange={(e) => {
                    setCropType('__custom__');
                    setCustomCrop(e.target.value);
                  }}
                  placeholder="Enter crop name"
                  className="mt-2 w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Soil Type</label>
              <select
                value={soilType}
                onChange={(e) => setSoilType(e.target.value as SoilType)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {SOIL_TYPES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <p className="text-xs text-slate-500 mt-1">
                {SOIL_MULTIPLIERS[soilType].retentionLabel}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Last Watering Date
              </label>
              <input
                type="date"
                required
                value={lastWateringDate}
                onChange={(e) => setLastWateringDate(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Last Watering Time
              </label>
              <input
                type="time"
                required
                value={lastWateringTime}
                onChange={(e) => setLastWateringTime(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Crop Planting Date
              </label>
              <input
                type="date"
                required
                value={plantingDate}
                onChange={(e) => setPlantingDate(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Land Area</label>
              <input
                type="number"
                step="0.1"
                min="0.1"
                required
                value={landArea}
                onChange={(e) => setLandArea(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Unit</label>
              <select
                value={landUnit}
                onChange={(e) => setLandUnit(e.target.value as LandUnit)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                <option value="Acres">Acres</option>
                <option value="Hectares">Hectares</option>
                <option value="Bigha">Bigha</option>
                <option value="Sq. Meters">Sq. Meters</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Custom Watering Interval Override (Hours, Optional)
            </label>
            <input
              type="number"
              min="1"
              max="720"
              value={customIntervalOverride}
              onChange={(e) => setCustomIntervalOverride(e.target.value)}
              placeholder={`Auto-calculated: ${previewPlan.intervalHours} hours`}
              className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <p className="text-xs text-slate-500 mt-1">
              Leave blank to use Aqua Alert&apos;s smart crop + soil + weather calculation.
            </p>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full py-3 px-6 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
          >
            {busy
              ? 'Saving Irrigation Schedule...'
              : editingCrop
                ? 'Update Irrigation Schedule'
                : 'Submit & Calculate Schedule'}
          </button>
        </form>

        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Droplets className="w-4 h-4 text-sky-700" />
                <span>Recommended Irrigation Plan</span>
              </div>
              <span className="text-xs font-mono text-slate-500">Live Calculation</span>
            </div>

            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-xs text-slate-500 mb-1">Next Watering Date &amp; Time</div>
              <div className="font-mono tabular-nums text-xl font-bold text-emerald-800">
                {formatDateTimeReadable(previewPlan.nextWateringIso)}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1">
                  <Sprout className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Growth Stage</span>
                </div>
                <div className="text-sm font-bold text-slate-900">{previewPlan.growthStage}</div>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1">
                  <Calendar className="w-3.5 h-3.5 text-sky-700" />
                  <span>Cycle Interval</span>
                </div>
                <div className="font-mono tabular-nums text-sm font-bold text-slate-900">
                  Every {previewPlan.intervalHours} hrs
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100">
              <div className="flex items-center justify-between mb-1.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <CloudRain className="w-4 h-4 text-sky-700" />
                  <span>Weather Condition Analysis</span>
                </div>
                {weatherLoading && (
                  <span className="text-xs text-slate-400">Checking forecast...</span>
                )}
              </div>
              {weather ? (
                <div className="text-xs text-slate-600 space-y-1">
                  <div className="font-medium text-slate-800">
                    {weather.locationName} · {Math.round(weather.temperatureC)}°C ·{' '}
                    {Math.round(weather.humidityPct)}% Humidity · {weather.conditionLabel}
                  </div>
                  <p>{weather.advisory}</p>
                </div>
              ) : (
                <p className="text-xs text-slate-500">{previewPlan.weatherAdjustmentNote}</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
