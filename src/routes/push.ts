import crypto from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { and, eq } from 'drizzle-orm';
import * as webpush from 'web-push';
import { db } from '../db/index.ts';
import { crops, farmers, notifications, pushSubscriptions, serverConfig } from '../db/schema.ts';
import { type AuthRequest, requireAuth } from '../middleware/auth.ts';

export interface AlarmPushPayload {
  title: string;
  body: string;
  cropId?: string;
  alertKind: 'advance' | 'due' | 'test';
  tag: string;
  url?: string;
}

let cachedVapidPublicKey: string | null = null;
let vapidInitPromise: Promise<{ publicKey: string; privateKey: string; subject: string }> | null =
  null;
let schedulerTimer: NodeJS.Timeout | null = null;
let schedulerRunning = false;

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function isValidPushEndpoint(raw: string): boolean {
  if (!raw || raw.length > 2048) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function getOrInitVapidKeys(): Promise<{
  publicKey: string;
  privateKey: string;
  subject: string;
}> {
  if (vapidInitPromise) return vapidInitPromise;

  vapidInitPromise = (async () => {
    const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:alerts@aqua-alert.app';
    const envPub = process.env.VAPID_PUBLIC_KEY?.trim() || '';
    const envPriv = process.env.VAPID_PRIVATE_KEY?.trim() || '';

    let publicKey = envPub;
    let privateKey = envPriv;

    if (!publicKey || !privateKey) {
      const existing = await db.select().from(serverConfig);
      const map = new Map(existing.map((row) => [row.key, row.value]));
      publicKey = map.get('vapid_public_key') || '';
      privateKey = map.get('vapid_private_key') || '';

      if (!publicKey || !privateKey) {
        const generated = webpush.generateVAPIDKeys();
        publicKey = generated.publicKey;
        privateKey = generated.privateKey;
        await db
          .insert(serverConfig)
          .values([
            { key: 'vapid_public_key', value: publicKey, updatedAt: new Date() },
            { key: 'vapid_private_key', value: privateKey, updatedAt: new Date() },
          ])
          .onConflictDoNothing();
      }
    }

    webpush.setVapidDetails(subject, publicKey, privateKey);
    cachedVapidPublicKey = publicKey;
    return { publicKey, privateKey, subject };
  })();

  try {
    return await vapidInitPromise;
  } catch (err) {
    vapidInitPromise = null;
    throw err;
  }
}

export async function dispatchPushToFarmer(
  farmerId: string,
  payload: AlarmPushPayload,
): Promise<{ sent: number; failed: number; removed: number }> {
  await getOrInitVapidKeys();
  const subs = await db
    .select()
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.farmerId, farmerId));

  let sent = 0;
  let failed = 0;
  let removed = 0;
  const serialized = JSON.stringify(payload);

  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: {
            p256dh: sub.p256dh,
            auth: sub.authKey,
          },
        },
        serialized,
        {
          TTL: 3600,
          urgency: 'high',
        },
      );
      sent += 1;
    } catch (err) {
      failed += 1;
      const statusCode =
        typeof err === 'object' && err !== null && 'statusCode' in err
          ? Number((err as { statusCode?: unknown }).statusCode)
          : 0;
      if (statusCode === 404 || statusCode === 410) {
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
        removed += 1;
      }
    }
  }

  return { sent, failed, removed };
}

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

function normalizePhone(phone: string): string {
  const cleaned = phone.trim().replace(/[\s\-()]/g, '');
  if (cleaned.startsWith('+')) return cleaned;
  if (cleaned.length === 10) return `+91${cleaned}`;
  return `+${cleaned}`;
}

async function sendBackgroundTwilioSms(
  toRaw: string,
  body: string,
): Promise<{ ok: boolean; providerRef: string; status: string }> {
  if (!isTwilioConfigured()) {
    return { ok: false, providerRef: '', status: 'skipped_no_twilio' };
  }
  try {
    const sid = process.env.TWILIO_ACCOUNT_SID!.trim();
    const token = process.env.TWILIO_AUTH_TOKEN!.trim();
    const from = process.env.TWILIO_PHONE_NUMBER!.trim();
    const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`;
    const formBody = new URLSearchParams({
      To: normalizePhone(toRaw),
      From: from,
      Body: body,
    });
    const authHeader = Buffer.from(`${sid}:${token}`).toString('base64');
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formBody.toString(),
    });
    const json = (await res.json().catch(() => ({}))) as { sid?: string };
    if (!res.ok) {
      return { ok: false, providerRef: '', status: 'failed' };
    }
    return { ok: true, providerRef: json.sid || `TW-${crypto.randomBytes(4).toString('hex')}`, status: 'sent' };
  } catch {
    return { ok: false, providerRef: '', status: 'failed' };
  }
}

async function runIrrigationSchedulerTick(): Promise<void> {
  if (schedulerRunning) return;
  schedulerRunning = true;

  try {
    const rows = await db
      .select({
        crop: crops,
        farmer: farmers,
      })
      .from(crops)
      .innerJoin(farmers, eq(crops.farmerId, farmers.uid));

    const nowMs = Date.now();

    for (const { crop, farmer } of rows) {
      if (farmer.status !== 'active') continue;
      const targetMs = new Date(crop.nextWateringIso).getTime();
      if (Number.isNaN(targetMs)) continue;

      const remaining = targetMs - nowMs;
      const leadMs = Math.max(5, Math.min(240, farmer.advanceMinutes || 30)) * 60 * 1000;

      // Advance warning before watering time
      if (
        remaining > 0 &&
        remaining <= leadMs &&
        crop.advanceAlertSentForIso !== crop.nextWateringIso
      ) {
        const claimed = await db
          .update(crops)
          .set({
            status: 'approaching',
            advanceAlertSentForIso: crop.nextWateringIso,
            updatedAt: new Date(),
          })
          .where(and(eq(crops.id, crop.id), eq(crops.advanceAlertSentForIso, crop.advanceAlertSentForIso)))
          .returning();

        if (!claimed[0]) continue;

        const msg = `Upcoming Irrigation: ${crop.cropType} (${crop.soilType}) needs watering in about ${farmer.advanceMinutes || 30} minutes.`;

        if (farmer.browserNotificationsEnabled) {
          const pushRes = await dispatchPushToFarmer(farmer.uid, {
            title: `Upcoming Watering: ${crop.cropType}`,
            body: msg,
            cropId: crop.id,
            alertKind: 'advance',
            tag: `aqua-adv-${crop.id}-${targetMs}`,
            url: '/',
          });
          if (pushRes.sent > 0) {
            await db.insert(notifications).values({
              id: makeId('notif'),
              farmerId: farmer.uid,
              cropId: crop.id,
              cropName: crop.cropType,
              farmerName: farmer.farmerName,
              mobileNumber: farmer.mobileNumber,
              channel: 'Push Alarm',
              alertKind: 'advance',
              message: msg,
              deliveryStatus: 'sent',
              providerRef: `PUSH-${pushRes.sent}-DEV`,
              scheduledForIso: new Date().toISOString(),
            });
          }
        }

        if (farmer.smsAlertsEnabled && isTwilioConfigured()) {
          const smsRes = await sendBackgroundTwilioSms(farmer.mobileNumber, msg);
          await db.insert(notifications).values({
            id: makeId('notif'),
            farmerId: farmer.uid,
            cropId: crop.id,
            cropName: crop.cropType,
            farmerName: farmer.farmerName,
            mobileNumber: farmer.mobileNumber,
            channel: 'SMS',
            alertKind: 'advance',
            message: msg,
            deliveryStatus: smsRes.status,
            providerRef: smsRes.providerRef,
            scheduledForIso: new Date().toISOString(),
          });
        }
      }

      // Due alarm at watering time (fires even when website is closed!)
      if (remaining <= 0 && crop.dueAlertSentForIso !== crop.nextWateringIso) {
        const claimed = await db
          .update(crops)
          .set({
            status: 'due',
            dueAlertSentForIso: crop.nextWateringIso,
            updatedAt: new Date(),
          })
          .where(and(eq(crops.id, crop.id), eq(crops.dueAlertSentForIso, crop.dueAlertSentForIso)))
          .returning();

        if (!claimed[0]) continue;

        const msg = `WATER NOW: ${crop.cropType} in ${crop.location} (${crop.soilType}) has reached its scheduled irrigation time.`;

        if (farmer.browserNotificationsEnabled || farmer.alarmEnabled) {
          const pushRes = await dispatchPushToFarmer(farmer.uid, {
            title: `Water ${crop.cropType} Now!`,
            body: msg,
            cropId: crop.id,
            alertKind: 'due',
            tag: `aqua-due-${crop.id}-${targetMs}`,
            url: '/',
          });
          if (pushRes.sent > 0) {
            await db.insert(notifications).values({
              id: makeId('notif'),
              farmerId: farmer.uid,
              cropId: crop.id,
              cropName: crop.cropType,
              farmerName: farmer.farmerName,
              mobileNumber: farmer.mobileNumber,
              channel: 'Push Alarm',
              alertKind: 'due',
              message: msg,
              deliveryStatus: 'sent',
              providerRef: `PUSH-${pushRes.sent}-DEV`,
              scheduledForIso: new Date().toISOString(),
            });
          }
        }

        if (farmer.smsAlertsEnabled && isTwilioConfigured()) {
          const smsRes = await sendBackgroundTwilioSms(farmer.mobileNumber, msg);
          await db.insert(notifications).values({
            id: makeId('notif'),
            farmerId: farmer.uid,
            cropId: crop.id,
            cropName: crop.cropType,
            farmerName: farmer.farmerName,
            mobileNumber: farmer.mobileNumber,
            channel: 'SMS',
            alertKind: 'due',
            message: msg,
            deliveryStatus: smsRes.status,
            providerRef: smsRes.providerRef,
            scheduledForIso: new Date().toISOString(),
          });
        }
      }
    }
  } catch (err) {
    console.error('Background irrigation scheduler error:', err);
  } finally {
    schedulerRunning = false;
  }
}

export function startBackgroundIrrigationScheduler(): void {
  if (schedulerTimer) return;
  void getOrInitVapidKeys().catch((err) => {
    console.error('VAPID initialization warning:', err);
  });
  schedulerTimer = setInterval(() => {
    void runIrrigationSchedulerTick();
  }, 30_000);
  // Kick off shortly after startup
  setTimeout(() => {
    void runIrrigationSchedulerTick();
  }, 5_000);
}

export function createPushRouter(): Router {
  const router = express.Router();

  router.get('/public-key', async (_req: Request, res: Response) => {
    try {
      const key = cachedVapidPublicKey || (await getOrInitVapidKeys()).publicKey;
      res.json({ ok: true, publicKey: key });
    } catch (err) {
      console.error('Failed to provide VAPID public key:', err);
      res.status(500).json({ ok: false, error: 'Push alarm service unavailable.' });
    }
  });

  router.get('/status', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const subs = await db
        .select({ id: pushSubscriptions.id })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.farmerId, req.user!.uid));
      res.json({
        ok: true,
        activeDevices: subs.length,
        backgroundSmsActive: isTwilioConfigured(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to check push status.';
      res.status(500).json({ ok: false, error: msg });
    }
  });

  router.post('/subscribe', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const farmerRows = await db
        .select({ uid: farmers.uid })
        .from(farmers)
        .where(eq(farmers.uid, uid))
        .limit(1);
      if (!farmerRows[0]) {
        res.status(400).json({ ok: false, error: 'Complete farmer registration first.' });
        return;
      }

      const body = req.body as {
        endpoint?: unknown;
        keys?: { p256dh?: unknown; auth?: unknown };
      };
      const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
      const p256dh = typeof body.keys?.p256dh === 'string' ? body.keys.p256dh.trim() : '';
      const authKey = typeof body.keys?.auth === 'string' ? body.keys.auth.trim() : '';

      if (!isValidPushEndpoint(endpoint) || p256dh.length < 16 || authKey.length < 8) {
        res.status(400).json({ ok: false, error: 'Invalid push subscription payload.' });
        return;
      }

      const userAgent = String(req.headers['user-agent'] ?? '').slice(0, 200);

      await db
        .insert(pushSubscriptions)
        .values({
          id: makeId('psub'),
          farmerId: uid,
          endpoint,
          p256dh: p256dh.slice(0, 500),
          authKey: authKey.slice(0, 200),
          userAgent,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: pushSubscriptions.endpoint,
          set: {
            farmerId: uid,
            p256dh: p256dh.slice(0, 500),
            authKey: authKey.slice(0, 200),
            userAgent,
            updatedAt: new Date(),
          },
        });

      const allSubs = await db
        .select({ id: pushSubscriptions.id })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.farmerId, uid));

      res.json({ ok: true, activeDevices: allSubs.length });
    } catch (err) {
      console.error('Push subscribe error:', err);
      res.status(500).json({ ok: false, error: 'Unable to save phone push subscription.' });
    }
  });

  router.delete('/unsubscribe', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const body = req.body as { endpoint?: unknown };
      const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';

      if (endpoint) {
        await db
          .delete(pushSubscriptions)
          .where(and(eq(pushSubscriptions.farmerId, uid), eq(pushSubscriptions.endpoint, endpoint)));
      } else {
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.farmerId, uid));
      }

      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to unsubscribe device.';
      res.status(500).json({ ok: false, error: msg });
    }
  });

  router.post('/test', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const result = await dispatchPushToFarmer(req.user!.uid, {
        title: 'Aqua Alert Closed-App Alarm Test',
        body: 'Background phone alarm is active! You will receive watering alerts even when the website is closed.',
        alertKind: 'test',
        tag: `aqua-test-${Date.now()}`,
        url: '/',
      });

      if (result.sent === 0) {
        res.status(400).json({
          ok: false,
          error: 'No active phone push subscription found. Enable Background Phone Alarm first.',
        });
        return;
      }

      res.json({ ok: true, ...result });
    } catch (err) {
      console.error('Push test error:', err);
      res.status(500).json({ ok: false, error: 'Failed to dispatch test push alarm.' });
    }
  });

  return router;
}
