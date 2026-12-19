import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  adminDeleteFarmer,
  adminSetFarmerStatus,
  createActivityLog,
  createCropSchedule,
  createNotificationRecord,
  deleteCropOwned,
  getAdminOverview,
  getAllCropConfigs,
  getCropsForFarmer,
  getFarmerByUid,
  getNotificationsForFarmer,
  updateCropScheduleOwned,
  updateFarmerPreferences,
  upsertCropConfig,
  upsertFarmerProfile,
} from './src/db/irrigationRepo.ts';
import { type AuthRequest, requireAdmin, requireAuth } from './src/middleware/auth.ts';
import { createMessengerRouter, type RawBodyRequest } from './src/routes/messenger.ts';
import { createPushRouter, startBackgroundIrrigationScheduler } from './src/routes/push.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.set('trust proxy', 1);
app.use(
  express.json({
    limit: '256kb',
    verify: (req, _res, buf) => {
      (req as RawBodyRequest).rawBody = buf;
    },
  }),
);
app.use('/api/messenger', createMessengerRouter());
app.use('/api/push', createPushRouter());

function isTwilioConfigured(): boolean {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim() || '';
  const token = process.env.TWILIO_AUTH_TOKEN?.trim() || '';
  const from = process.env.TWILIO_PHONE_NUMBER?.trim() || '';
  return (
    sid.length > 8 &&
    token.length > 8 &&
    from.length >= 7 &&
    !sid.startsWith('MY_') &&
    !token.startsWith('MY_')
  );
}

function isValidPhone(phone: string): boolean {
  return /^[+]?[0-9\s\-()]{7,20}$/.test(phone.trim());
}

function normalizePhone(phone: string): string {
  const cleaned = phone.trim().replace(/[\s\-()]/g, '');
  if (cleaned.startsWith('+')) return cleaned;
  if (cleaned.length === 10) return `+1${cleaned}`;
  return `+${cleaned}`;
}

function createId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    service: 'aqua-alert-server',
    smsProvider: isTwilioConfigured() ? 'twilio' : 'sandbox',
  });
});

app.get('/api/sms/status', (_req: Request, res: Response) => {
  const configured = isTwilioConfigured();
  res.json({
    configured,
    provider: configured ? 'Twilio REST API' : 'Aqua Alert SMS Gateway (Sandbox)',
  });
});

app.post('/api/sms/send', async (req: Request, res: Response) => {
  try {
    const body = req.body as Record<string, unknown>;
    const toRaw = typeof body.to === 'string' ? body.to.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const cropName = typeof body.cropName === 'string' ? body.cropName.trim().slice(0, 80) : 'Crop';
    const alertKind = typeof body.alertKind === 'string' ? body.alertKind.trim().slice(0, 30) : 'due';

    if (!toRaw || !isValidPhone(toRaw)) {
      res.status(400).json({ ok: false, error: 'Valid mobile number is required.' });
      return;
    }

    if (!message || message.length > 500) {
      res.status(400).json({ ok: false, error: 'SMS message must be between 1 and 500 characters.' });
      return;
    }

    const to = normalizePhone(toRaw);

    if (isTwilioConfigured()) {
      const sid = process.env.TWILIO_ACCOUNT_SID!.trim();
      const token = process.env.TWILIO_AUTH_TOKEN!.trim();
      const from = process.env.TWILIO_PHONE_NUMBER!.trim();
      const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`;

      const formBody = new URLSearchParams({
        To: to,
        From: from,
        Body: message,
      });

      const authHeader = Buffer.from(`${sid}:${token}`).toString('base64');
      const twilioRes = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody.toString(),
      });

      const twilioJson = (await twilioRes.json().catch(() => ({}))) as Record<string, unknown>;

      if (!twilioRes.ok) {
        const errMsg =
          typeof twilioJson.message === 'string'
            ? twilioJson.message
            : 'Twilio SMS gateway rejected the message.';
        res.status(502).json({
          ok: false,
          mode: 'twilio_live',
          deliveryStatus: 'failed',
          error: errMsg,
        });
        return;
      }

      const providerRef =
        typeof twilioJson.sid === 'string'
          ? twilioJson.sid
          : `TW-${crypto.randomUUID().slice(0, 10)}`;
      res.json({
        ok: true,
        mode: 'twilio_live',
        deliveryStatus: 'sent',
        providerRef,
        to,
        cropName,
        alertKind,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const providerRef = `GW-${crypto.randomUUID().slice(0, 10).toUpperCase()}`;
    res.json({
      ok: true,
      mode: 'gateway_sandbox',
      deliveryStatus: 'delivered_sandbox',
      providerRef,
      to,
      cropName,
      alertKind,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('SMS dispatch error:', err);
    res.status(500).json({ ok: false, error: 'Failed to process SMS dispatch.' });
  }
});

// Cloud SQL PostgreSQL Routes (Verified via Firebase ID Token)
app.get('/api/sql/bootstrap', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const uid = req.user!.uid;
    const [farmer, cropsList, notificationsList, cropConfigs] = await Promise.all([
      getFarmerByUid(uid),
      getCropsForFarmer(uid),
      getNotificationsForFarmer(uid),
      getAllCropConfigs(),
    ]);
    res.json({
      ok: true,
      farmer,
      crops: cropsList,
      notifications: notificationsList,
      cropConfigs,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to load farm workspace.';
    res.status(500).json({ ok: false, error: msg });
  }
});

app.post('/api/sql/farmers', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email ?? '';
    const body = req.body as Record<string, unknown>;
    const farmerName = typeof body.farmerName === 'string' ? body.farmerName.trim() : '';
    const mobileNumber = typeof body.mobileNumber === 'string' ? body.mobileNumber.trim() : '';
    const village = typeof body.village === 'string' ? body.village.trim() : '';

    if (farmerName.length < 2 || farmerName.length > 100) {
      res.status(400).json({ ok: false, error: 'Farmer name must be 2 to 100 characters.' });
      return;
    }
    if (!isValidPhone(mobileNumber)) {
      res.status(400).json({ ok: false, error: 'Valid mobile number is required.' });
      return;
    }
    if (village.length < 2 || village.length > 120) {
      res.status(400).json({ ok: false, error: 'Village / location is required.' });
      return;
    }

    const existing = await getFarmerByUid(uid);
    const saved = await upsertFarmerProfile({
      uid,
      farmerName,
      mobileNumber,
      village,
      email,
    });

    await createActivityLog({
      id: createId('log'),
      actorId: uid,
      actorName: farmerName,
      actorRole: 'farmer',
      action: existing ? 'Updated Farmer Profile' : 'Registered Farmer Account',
      target: `${village} · ${mobileNumber}`,
    });

    res.json({ ok: true, farmer: saved });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to save farmer profile.';
    res.status(500).json({ ok: false, error: msg });
  }
});

app.patch('/api/sql/farmers/preferences', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const uid = req.user!.uid;
    const body = req.body as Record<string, unknown>;
    const patch: Partial<{
      alarmEnabled: boolean;
      browserNotificationsEnabled: boolean;
      smsAlertsEnabled: boolean;
      advanceMinutes: number;
    }> = {};

    if (typeof body.alarmEnabled === 'boolean') patch.alarmEnabled = body.alarmEnabled;
    if (typeof body.browserNotificationsEnabled === 'boolean') {
      patch.browserNotificationsEnabled = body.browserNotificationsEnabled;
    }
    if (typeof body.smsAlertsEnabled === 'boolean') {
      patch.smsAlertsEnabled = body.smsAlertsEnabled;
    }
    if (typeof body.advanceMinutes === 'number' && body.advanceMinutes >= 5 && body.advanceMinutes <= 240) {
      patch.advanceMinutes = Math.round(body.advanceMinutes);
    }

    const updated = await updateFarmerPreferences(uid, patch);
    res.json({ ok: true, farmer: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to update preferences.';
    res.status(500).json({ ok: false, error: msg });
  }
});

app.post('/api/sql/crops', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const uid = req.user!.uid;
    const farmer = await getFarmerByUid(uid);
    if (!farmer) {
      res.status(400).json({ ok: false, error: 'Complete farmer registration first.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const id = createId('crop');
    const cropType = typeof body.cropType === 'string' ? body.cropType.trim().slice(0, 60) : '';
    const soilType = typeof body.soilType === 'string' ? body.soilType.trim() : '';
    const farmerName =
      typeof body.farmerName === 'string' && body.farmerName.trim().length >= 2
        ? body.farmerName.trim().slice(0, 100)
        : farmer.farmerName;
    const location =
      typeof body.location === 'string' && body.location.trim().length >= 2
        ? body.location.trim().slice(0, 120)
        : farmer.village;
    const landArea = Number(body.landArea);

    if (cropType.length < 2 || !Number.isFinite(landArea) || landArea <= 0) {
      res.status(400).json({ ok: false, error: 'Valid crop type and land area are required.' });
      return;
    }

    const created = await createCropSchedule({
      id,
      farmerId: uid,
      farmerName,
      mobileNumber: farmer.mobileNumber,
      cropType,
      soilType,
      lastWateringDate: String(body.lastWateringDate ?? ''),
      lastWateringTime: String(body.lastWateringTime ?? ''),
      lastWateringIso: String(body.lastWateringIso ?? new Date().toISOString()),
      plantingDate: String(body.plantingDate ?? ''),
      landArea,
      landUnit: String(body.landUnit ?? 'Acres'),
      location,
      growthStage: String(body.growthStage ?? 'Vegetative'),
      intervalHours: Number(body.intervalHours) || 48,
      nextWateringIso: String(body.nextWateringIso ?? new Date().toISOString()),
      weatherAdjustmentNote: String(body.weatherAdjustmentNote ?? '').slice(0, 200),
      status: String(body.status ?? 'completed'),
    });

    await createActivityLog({
      id: createId('log'),
      actorId: uid,
      actorName: farmerName,
      actorRole: 'farmer',
      action: 'Added Crop Schedule',
      target: `${cropType} (${soilType}) · ${location}`,
    });

    res.json({ ok: true, crop: created });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to save crop schedule.';
    res.status(500).json({ ok: false, error: msg });
  }
});

app.patch('/api/sql/crops/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const uid = req.user!.uid;
    const cropId = String(req.params.id ?? '');
    const body = req.body as Record<string, unknown>;

    const patch: Record<string, unknown> = {};
    const stringFields = [
      'farmerName',
      'mobileNumber',
      'cropType',
      'soilType',
      'lastWateringDate',
      'lastWateringTime',
      'lastWateringIso',
      'plantingDate',
      'landUnit',
      'location',
      'growthStage',
      'nextWateringIso',
      'weatherAdjustmentNote',
      'status',
      'advanceAlertSentForIso',
      'dueAlertSentForIso',
    ];
    for (const key of stringFields) {
      if (typeof body[key] === 'string') {
        patch[key] = body[key];
      }
    }
    if (typeof body.landArea === 'number' && Number.isFinite(body.landArea)) {
      patch.landArea = body.landArea;
    }
    if (typeof body.intervalHours === 'number' && Number.isFinite(body.intervalHours)) {
      patch.intervalHours = body.intervalHours;
    }

    const updated = await updateCropScheduleOwned(cropId, uid, patch);
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Crop schedule not found.' });
      return;
    }

    if (body.actionLabel && typeof body.actionLabel === 'string') {
      await createActivityLog({
        id: createId('log'),
        actorId: uid,
        actorName: updated.farmerName,
        actorRole: 'farmer',
        action: body.actionLabel.slice(0, 120),
        target: `${updated.cropType} · ${updated.location}`,
      });
    }

    res.json({ ok: true, crop: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to update crop schedule.';
    res.status(500).json({ ok: false, error: msg });
  }
});

app.delete('/api/sql/crops/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const uid = req.user!.uid;
    const cropId = String(req.params.id ?? '');
    const deleted = await deleteCropOwned(cropId, uid);
    if (!deleted) {
      res.status(404).json({ ok: false, error: 'Crop schedule not found.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to delete crop schedule.';
    res.status(500).json({ ok: false, error: msg });
  }
});

app.post('/api/sql/notifications', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const uid = req.user!.uid;
    const farmer = await getFarmerByUid(uid);
    if (!farmer) {
      res.status(400).json({ ok: false, error: 'Farmer profile required.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const record = await createNotificationRecord({
      id: createId('notif'),
      farmerId: uid,
      cropId: String(body.cropId ?? 'general').slice(0, 128),
      cropName: String(body.cropName ?? 'Crop').slice(0, 80),
      farmerName: farmer.farmerName,
      mobileNumber: farmer.mobileNumber,
      channel: String(body.channel ?? 'SMS').slice(0, 30),
      alertKind: String(body.alertKind ?? 'due').slice(0, 30),
      message: String(body.message ?? '').slice(0, 500),
      deliveryStatus: String(body.deliveryStatus ?? 'sent').slice(0, 40),
      providerRef: String(body.providerRef ?? '').slice(0, 120),
      scheduledForIso: String(body.scheduledForIso ?? new Date().toISOString()).slice(0, 40),
    });

    res.json({ ok: true, notification: record });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to log notification.';
    res.status(500).json({ ok: false, error: msg });
  }
});

app.get('/api/sql/crop-rules', requireAuth, async (_req: AuthRequest, res: Response) => {
  try {
    const configs = await getAllCropConfigs();
    res.json({ ok: true, cropConfigs: configs });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to load crop rules.';
    res.status(500).json({ ok: false, error: msg });
  }
});

app.get(
  '/api/sql/admin/overview',
  requireAuth,
  requireAdmin,
  async (_req: AuthRequest, res: Response) => {
    try {
      const overview = await getAdminOverview();
      const cropConfigs = await getAllCropConfigs();
      res.json({ ok: true, ...overview, cropConfigs });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load admin overview.';
      res.status(500).json({ ok: false, error: msg });
    }
  },
);

app.patch(
  '/api/sql/admin/farmers/:uid',
  requireAuth,
  requireAdmin,
  async (req: AuthRequest, res: Response) => {
    try {
      const targetUid = String(req.params.uid ?? '');
      const status = (req.body as { status?: string }).status === 'suspended' ? 'suspended' : 'active';
      const updated = await adminSetFarmerStatus(targetUid, status);
      if (!updated) {
        res.status(404).json({ ok: false, error: 'Farmer not found.' });
        return;
      }

      await createActivityLog({
        id: createId('log'),
        actorId: req.user!.uid,
        actorName: req.user!.name || req.user!.email || 'Administrator',
        actorRole: 'admin',
        action: `${status === 'suspended' ? 'Suspended' : 'Activated'} Farmer Account`,
        target: `${updated.farmerName} (${updated.mobileNumber})`,
      });

      res.json({ ok: true, farmer: updated });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update farmer status.';
      res.status(500).json({ ok: false, error: msg });
    }
  },
);

app.delete(
  '/api/sql/admin/farmers/:uid',
  requireAuth,
  requireAdmin,
  async (req: AuthRequest, res: Response) => {
    try {
      const targetUid = String(req.params.uid ?? '');
      const deleted = await adminDeleteFarmer(targetUid);
      if (!deleted) {
        res.status(404).json({ ok: false, error: 'Farmer not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to delete farmer.';
      res.status(500).json({ ok: false, error: msg });
    }
  },
);

app.post(
  '/api/sql/admin/crop-rules',
  requireAuth,
  requireAdmin,
  async (req: AuthRequest, res: Response) => {
    try {
      const body = req.body as {
        rules?: Array<{
          cropType: string;
          baseIntervalHours: number;
          waterRequirementLitersPerSqm: number;
          notes: string;
        }>;
      };
      const items = Array.isArray(body.rules) ? body.rules : [];
      if (items.length === 0) {
        res.status(400).json({ ok: false, error: 'Provide at least one crop rule.' });
        return;
      }

      const saved = [];
      for (const item of items) {
        const cleanCrop = String(item.cropType ?? '').trim();
        const hours = Number(item.baseIntervalHours);
        const liters = Number(item.waterRequirementLitersPerSqm);
        if (cleanCrop.length < 2 || !Number.isFinite(hours) || !Number.isFinite(liters)) continue;
        const id = cleanCrop.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const row = await upsertCropConfig({
          id,
          cropType: cleanCrop,
          baseIntervalHours: hours,
          waterRequirementLitersPerSqm: liters,
          notes: String(item.notes ?? '').slice(0, 300),
          updatedBy: req.user!.uid,
        });
        saved.push(row);
      }

      await createActivityLog({
        id: createId('log'),
        actorId: req.user!.uid,
        actorName: req.user!.name || req.user!.email || 'Administrator',
        actorRole: 'admin',
        action: 'Updated Crop Watering Rules',
        target: `${saved.length} rule(s) updated`,
      });

      res.json({ ok: true, rules: saved });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save crop rules.';
      res.status(500).json({ ok: false, error: msg });
    }
  },
);

interface WeatherApiResponse {
  locationName: string;
  temperatureC: number;
  humidityPct: number;
  precipitationMm: number;
  windKmh: number;
  conditionLabel: string;
  multiplier: number;
  advisory: string;
  source: 'open-meteo' | 'seasonal-baseline';
}

function describeWeatherCode(code: number): string {
  if (code === 0) return 'Clear Sky';
  if (code >= 1 && code <= 3) return 'Partly Cloudy';
  if (code >= 45 && code <= 48) return 'Morning Fog';
  if (code >= 51 && code <= 67) return 'Rain / Drizzle';
  if (code >= 71 && code <= 77) return 'Cool Frost / Snow';
  if (code >= 80 && code <= 82) return 'Rain Showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Fair Field Conditions';
}

function computeWeatherMultiplier(
  tempC: number,
  humidityPct: number,
  rainMm: number,
): { multiplier: number; advisory: string } {
  if (rainMm >= 5) {
    return {
      multiplier: 1.45,
      advisory: `Significant rainfall (${rainMm.toFixed(1)} mm) extends irrigation interval by 45%.`,
    };
  }
  if (rainMm >= 1.5) {
    return {
      multiplier: 1.2,
      advisory: `Light rainfall (${rainMm.toFixed(1)} mm) extends irrigation interval by 20%.`,
    };
  }
  if (tempC >= 35 || humidityPct <= 30) {
    return {
      multiplier: 0.82,
      advisory: `High heat/evaporation (${Math.round(tempC)}°C, ${Math.round(humidityPct)}% RH) shortens interval by 18%.`,
    };
  }
  if (tempC >= 29) {
    return {
      multiplier: 0.9,
      advisory: `Warm field temperatures (${Math.round(tempC)}°C) shorten interval by 10%.`,
    };
  }
  if (tempC <= 14 || humidityPct >= 82) {
    return {
      multiplier: 1.15,
      advisory: `Cool, humid air (${Math.round(tempC)}°C, ${Math.round(humidityPct)}% RH) retains soil moisture 15% longer.`,
    };
  }
  return {
    multiplier: 1.0,
    advisory: `Mild weather (${Math.round(tempC)}°C, ${Math.round(humidityPct)}% RH); standard irrigation schedule applied.`,
  };
}

app.get('/api/weather', async (req: Request, res: Response) => {
  const rawLocation = typeof req.query.location === 'string' ? req.query.location.trim() : '';
  const queryLocation = rawLocation.slice(0, 100);

  if (!queryLocation || queryLocation.length < 2) {
    res.status(400).json({ ok: false, error: 'Location query is required.' });
    return;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);

    const geoUrl = new URL('https://geocoding-api.open-meteo.com/v1/search');
    geoUrl.searchParams.set('name', queryLocation.split(',')[0].trim());
    geoUrl.searchParams.set('count', '1');
    geoUrl.searchParams.set('language', 'en');
    geoUrl.searchParams.set('format', 'json');

    const geoRes = await fetch(geoUrl.toString(), { signal: controller.signal });
    const geoJson = (await geoRes.json()) as {
      results?: Array<{ name: string; country?: string; latitude: number; longitude: number }>;
    };
    const place = geoJson.results?.[0];

    if (!place) {
      clearTimeout(timeout);
      const fallback: WeatherApiResponse = {
        locationName: queryLocation,
        temperatureC: 26,
        humidityPct: 58,
        precipitationMm: 0,
        windKmh: 9,
        conditionLabel: 'Regional Baseline',
        multiplier: 1.0,
        advisory: 'Standard agronomic schedule applied for local soil moisture baseline.',
        source: 'seasonal-baseline',
      };
      res.json({ ok: true, weather: fallback });
      return;
    }

    const forecastUrl = new URL('https://api.open-meteo.com/v1/forecast');
    forecastUrl.searchParams.set('latitude', String(place.latitude));
    forecastUrl.searchParams.set('longitude', String(place.longitude));
    forecastUrl.searchParams.set(
      'current',
      'temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,weather_code',
    );
    forecastUrl.searchParams.set('timezone', 'auto');

    const weatherRes = await fetch(forecastUrl.toString(), { signal: controller.signal });
    clearTimeout(timeout);
    const weatherJson = (await weatherRes.json()) as {
      current?: {
        temperature_2m?: number;
        relative_humidity_2m?: number;
        precipitation?: number;
        wind_speed_10m?: number;
        weather_code?: number;
      };
    };

    const current = weatherJson.current;
    if (!current || typeof current.temperature_2m !== 'number') {
      throw new Error('Weather data unavailable');
    }

    const tempC = current.temperature_2m;
    const humidityPct =
      typeof current.relative_humidity_2m === 'number' ? current.relative_humidity_2m : 55;
    const precipitationMm =
      typeof current.precipitation === 'number' ? current.precipitation : 0;
    const windKmh = typeof current.wind_speed_10m === 'number' ? current.wind_speed_10m : 8;
    const code = typeof current.weather_code === 'number' ? current.weather_code : 1;

    const { multiplier, advisory } = computeWeatherMultiplier(tempC, humidityPct, precipitationMm);
    const response: WeatherApiResponse = {
      locationName: place.country ? `${place.name}, ${place.country}` : place.name,
      temperatureC: tempC,
      humidityPct,
      precipitationMm,
      windKmh,
      conditionLabel: describeWeatherCode(code),
      multiplier,
      advisory,
      source: 'open-meteo',
    };

    res.json({ ok: true, weather: response });
  } catch {
    const fallback: WeatherApiResponse = {
      locationName: queryLocation,
      temperatureC: 26,
      humidityPct: 58,
      precipitationMm: 0,
      windKmh: 9,
      conditionLabel: 'Regional Baseline',
      multiplier: 1.0,
      advisory: 'Standard agronomic schedule applied (weather service unreachable).',
      source: 'seasonal-baseline',
    };
    res.json({ ok: true, weather: fallback });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Aqua Alert server listening on http://localhost:${PORT}`);
    startBackgroundIrrigationScheduler();
  });
}

startServer();
