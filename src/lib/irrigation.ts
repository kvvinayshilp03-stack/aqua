import type {
  AlertStatusKind,
  CropSchedule,
  CropSoilConfig,
  GrowthStage,
  SoilType,
  WeatherSummary,
} from '../types';

export interface DefaultCropRule {
  cropType: string;
  baseIntervalHours: number;
  waterRequirementLitersPerSqm: number;
  notes: string;
}

export const DEFAULT_CROP_RULES: DefaultCropRule[] = [
  {
    cropType: 'Rice',
    baseIntervalHours: 24,
    waterRequirementLitersPerSqm: 12,
    notes: 'High moisture requirement; maintain shallow standing water during vegetative growth.',
  },
  {
    cropType: 'Tomato',
    baseIntervalHours: 48,
    waterRequirementLitersPerSqm: 5.5,
    notes: 'Consistent root-zone moisture prevents blossom-end rot and fruit cracking.',
  },
  {
    cropType: 'Wheat',
    baseIntervalHours: 96,
    waterRequirementLitersPerSqm: 4.5,
    notes: 'Deep root watering at crown root initiation, tillering, and grain filling.',
  },
  {
    cropType: 'Maize',
    baseIntervalHours: 72,
    waterRequirementLitersPerSqm: 6,
    notes: 'Sensitive to moisture stress during tasseling and silking stages.',
  },
  {
    cropType: 'Sugarcane',
    baseIntervalHours: 84,
    waterRequirementLitersPerSqm: 8.5,
    notes: 'Heavy water demand during formative and grand growth phases.',
  },
  {
    cropType: 'Cotton',
    baseIntervalHours: 108,
    waterRequirementLitersPerSqm: 5,
    notes: 'Moderate intervals; critical irrigation at square formation and boll development.',
  },
  {
    cropType: 'Potato',
    baseIntervalHours: 60,
    waterRequirementLitersPerSqm: 5.5,
    notes: 'Keep upper soil evenly moist during tuber initiation and bulking.',
  },
  {
    cropType: 'Onion',
    baseIntervalHours: 54,
    waterRequirementLitersPerSqm: 4.5,
    notes: 'Shallow roots require frequent, light irrigation cycles.',
  },
  {
    cropType: 'Chilli',
    baseIntervalHours: 60,
    waterRequirementLitersPerSqm: 4.8,
    notes: 'Avoid waterlogging; steady moisture boosts flowering and pod set.',
  },
  {
    cropType: 'Soybean',
    baseIntervalHours: 96,
    waterRequirementLitersPerSqm: 4.2,
    notes: 'Critical watering at pod initiation and seed-filling stages.',
  },
];

export const SOIL_TYPES: SoilType[] = [
  'Sandy Soil',
  'Loamy Soil',
  'Red Soil',
  'Black Soil',
  'Clay Soil',
];

export const SOIL_MULTIPLIERS: Record<SoilType, { factor: number; retentionLabel: string }> = {
  'Sandy Soil': { factor: 0.7, retentionLabel: 'Fast draining · Frequent cycles' },
  'Red Soil': { factor: 0.85, retentionLabel: 'Moderate-low retention' },
  'Loamy Soil': { factor: 1.0, retentionLabel: 'Balanced moisture retention' },
  'Black Soil': { factor: 1.2, retentionLabel: 'High clay-humus moisture retention' },
  'Clay Soil': { factor: 1.3, retentionLabel: 'Slow draining · Longer intervals' },
};

export const GROWTH_STAGE_MULTIPLIERS: Record<GrowthStage, number> = {
  Seedling: 0.85,
  Vegetative: 1.0,
  Flowering: 0.82,
  Maturity: 1.25,
};

export function inferGrowthStage(plantingDate: string, now: Date = new Date()): GrowthStage {
  const parsed = new Date(`${plantingDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return 'Vegetative';
  const days = Math.max(0, Math.floor((now.getTime() - parsed.getTime()) / (1000 * 60 * 60 * 24)));
  if (days <= 20) return 'Seedling';
  if (days <= 55) return 'Vegetative';
  if (days <= 90) return 'Flowering';
  return 'Maturity';
}

export function combineDateAndTimeIso(dateStr: string, timeStr: string): string {
  const cleanDate = dateStr.trim();
  const cleanTime = timeStr.trim();
  const candidate = new Date(`${cleanDate}T${cleanTime}:00`);
  if (Number.isNaN(candidate.getTime())) {
    return new Date().toISOString();
  }
  return candidate.toISOString();
}

export function calculateIrrigationPlan(params: {
  cropType: string;
  soilType: SoilType;
  lastWateringDate: string;
  lastWateringTime: string;
  plantingDate: string;
  cropConfigs?: CropSoilConfig[];
  weather?: WeatherSummary | null;
}): {
  growthStage: GrowthStage;
  intervalHours: number;
  lastWateringIso: string;
  nextWateringIso: string;
  weatherAdjustmentNote: string;
} {
  const { cropType, soilType, lastWateringDate, lastWateringTime, plantingDate, cropConfigs, weather } = params;

  const customRule = cropConfigs?.find(
    (c) => c.cropType.toLowerCase() === cropType.trim().toLowerCase(),
  );
  const defaultRule = DEFAULT_CROP_RULES.find(
    (c) => c.cropType.toLowerCase() === cropType.trim().toLowerCase(),
  );

  const baseHours = customRule?.baseIntervalHours ?? defaultRule?.baseIntervalHours ?? 60;
  const soilFactor = SOIL_MULTIPLIERS[soilType]?.factor ?? 1.0;
  const growthStage = inferGrowthStage(plantingDate);
  const stageFactor = GROWTH_STAGE_MULTIPLIERS[growthStage];
  const weatherFactor = weather?.multiplier ?? 1.0;

  const rawHours = baseHours * soilFactor * stageFactor * weatherFactor;
  const intervalHours = Math.max(6, Math.min(360, Math.round(rawHours)));

  const lastWateringIso = combineDateAndTimeIso(lastWateringDate, lastWateringTime);
  const nextDate = new Date(new Date(lastWateringIso).getTime() + intervalHours * 60 * 60 * 1000);

  const weatherAdjustmentNote = weather
    ? `${weather.conditionLabel} (${Math.round(weather.temperatureC)}°C) · ${weather.advisory}`
    : `${growthStage} stage · ${SOIL_MULTIPLIERS[soilType].retentionLabel}`;

  return {
    growthStage,
    intervalHours,
    lastWateringIso,
    nextWateringIso: nextDate.toISOString(),
    weatherAdjustmentNote: weatherAdjustmentNote.slice(0, 200),
  };
}

export function getCropAlertStatus(
  nextWateringIso: string,
  nowMs: number = Date.now(),
  approachingWindowHours: number = 2,
): {
  status: AlertStatusKind;
  msRemaining: number;
  label: string;
} {
  const targetMs = new Date(nextWateringIso).getTime();
  if (Number.isNaN(targetMs)) {
    return { status: 'completed', msRemaining: 0, label: 'Watering Completed' };
  }
  const msRemaining = targetMs - nowMs;

  if (msRemaining <= 0) {
    return { status: 'due', msRemaining, label: 'Watering Required Now' };
  }
  if (msRemaining <= approachingWindowHours * 60 * 60 * 1000) {
    return { status: 'approaching', msRemaining, label: 'Watering Time Approaching' };
  }
  return { status: 'completed', msRemaining, label: 'Watering Completed' };
}

export function formatCountdown(msRemaining: number): string {
  const absMs = Math.abs(msRemaining);
  const totalSeconds = Math.floor(absMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  const core = days > 0 ? `${days}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s` : `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
  return msRemaining <= 0 ? `Overdue ${core}` : core;
}

export function formatDateTimeReadable(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatTimeOnly(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function buildWateringSmsMessage(cropType: string, kind: 'advance' | 'due', leadMinutes?: number): string {
  if (kind === 'advance') {
    return `AQUA ALERT: Advance reminder — your ${cropType} crop irrigation is scheduled in ${leadMinutes ?? 30} minutes. Prepare your water supply.`;
  }
  return `AQUA ALERT: Your ${cropType} crop needs watering. Your scheduled irrigation time has arrived. Please water your crops.`;
}

export interface WeeklyDayBucket {
  dayLabel: string;
  dateKey: string;
  events: Array<{ cropId: string; cropType: string; soilType: SoilType; timeLabel: string; iso: string }>;
}

export function buildWeeklySchedule(crops: CropSchedule[], now: Date = new Date()): WeeklyDayBucket[] {
  const buckets: WeeklyDayBucket[] = [];
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  for (let offset = 0; offset < 7; offset++) {
    const dayDate = new Date(startOfToday.getTime() + offset * 86400000);
    const dateKey = dayDate.toISOString().slice(0, 10);
    const dayLabel =
      offset === 0
        ? 'Today'
        : offset === 1
          ? 'Tomorrow'
          : dayDate.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    buckets.push({ dayLabel, dateKey, events: [] });
  }

  const endMs = startOfToday.getTime() + 7 * 86400000;

  for (const crop of crops) {
    const intervalMs = Math.max(6, crop.intervalHours) * 3600000;
    let cursorMs = new Date(crop.nextWateringIso).getTime();
    if (Number.isNaN(cursorMs)) continue;

    while (cursorMs < startOfToday.getTime()) {
      cursorMs += intervalMs;
    }

    let safety = 0;
    while (cursorMs < endMs && safety < 24) {
      safety += 1;
      const d = new Date(cursorMs);
      const localDateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const bucket = buckets.find((b) => b.dateKey === localDateKey);
      if (bucket) {
        bucket.events.push({
          cropId: crop.id,
          cropType: crop.cropType,
          soilType: crop.soilType,
          timeLabel: d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
          iso: d.toISOString(),
        });
      }
      cursorMs += intervalMs;
    }
  }

  return buckets;
}
