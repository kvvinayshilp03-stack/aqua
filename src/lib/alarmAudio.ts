import type { CropSchedule } from '../types';

let activeIntervalId: number | null = null;
let sharedAudioCtx: AudioContext | null = null;
let activeWakeLock: WakeLockSentinel | null = null;
let keepWakeLockWanted = false;
let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;
let gestureListenerAttached = false;

export interface MobileAlarmCapabilities {
  notifications: NotificationPermission | 'unsupported';
  vibrationSupported: boolean;
  wakeLockSupported: boolean;
  audioState: AudioContextState | 'unsupported';
  serviceWorkerSupported: boolean;
  serviceWorkerReady: boolean;
  wakeLockActive: boolean;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export async function unlockMobileAudio(): Promise<AudioContextState | 'unsupported'> {
  const ctx = getAudioContext();
  if (!ctx) return 'unsupported';
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      // ignore resume block outside gesture
    }
  }
  // Play silent/micro-pulse to guarantee iOS Safari unlocks hardware audio output
  try {
    const buffer = ctx.createBuffer(1, 1, 22050);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    // ignore
  }
  return ctx.state;
}

export function initMobileAudioUnlock(): void {
  if (typeof window === 'undefined' || gestureListenerAttached) return;
  gestureListenerAttached = true;

  const unlockOnce = () => {
    void unlockMobileAudio();
    window.removeEventListener('pointerdown', unlockOnce);
    window.removeEventListener('touchstart', unlockOnce);
    window.removeEventListener('keydown', unlockOnce);
  };

  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('touchstart', unlockOnce, { passive: true });
  window.addEventListener('keydown', unlockOnce, { passive: true });
}

export async function registerAlarmServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .catch(() => null);
  }
  return await swRegistrationPromise;
}

export function triggerMobileVibration(pattern: number | number[] = [400, 180, 400, 180, 600]): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return false;
  }
  try {
    return navigator.vibrate(pattern);
  } catch {
    return false;
  }
}

export function stopMobileVibration(): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(0);
    } catch {
      // ignore
    }
  }
}

export function playIrrigationChimeOnce(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const tones = [783.99, 987.77, 1174.66, 1567.98];

  tones.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now + idx * 0.14);

    gain.gain.setValueAtTime(0.001, now + idx * 0.14);
    gain.gain.exponentialRampToValueAtTime(0.28, now + idx * 0.14 + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.34);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now + idx * 0.14);
    osc.stop(now + idx * 0.14 + 0.36);
  });
}

export function startAlarmLoop(): void {
  if (activeIntervalId !== null) return;
  playIrrigationChimeOnce();
  triggerMobileVibration([450, 180, 450, 180, 600]);
  activeIntervalId = window.setInterval(() => {
    playIrrigationChimeOnce();
    triggerMobileVibration([450, 180, 450]);
  }, 2400);
}

export function stopAlarmLoop(): void {
  if (activeIntervalId !== null) {
    window.clearInterval(activeIntervalId);
    activeIntervalId = null;
  }
  stopMobileVibration();
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  await registerAlarmServiceWorker();
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  return await Notification.requestPermission();
}

export async function enableMobileAlarmAccess(): Promise<{
  notificationPermission: NotificationPermission | 'unsupported';
  audioState: AudioContextState | 'unsupported';
  vibrationTriggered: boolean;
  serviceWorkerReady: boolean;
}> {
  const audioState = await unlockMobileAudio();
  playIrrigationChimeOnce();
  const vibrationTriggered = triggerMobileVibration([140, 70, 140]);
  const swReg = await registerAlarmServiceWorker();
  const notificationPermission = await requestBrowserNotificationPermission();

  return {
    notificationPermission,
    audioState,
    vibrationTriggered,
    serviceWorkerReady: Boolean(swReg),
  };
}

export async function sendBrowserNotification(
  title: string,
  body: string,
  options?: { cropId?: string; requireInteraction?: boolean },
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }

  const tag = `aqua-alert-${options?.cropId || title}`;
  try {
    if ('serviceWorker' in navigator) {
      const reg = (await registerAlarmServiceWorker()) ?? (await navigator.serviceWorker.ready.catch(() => null));
      if (reg && typeof reg.showNotification === 'function') {
        const notifOptions = {
          body,
          tag,
          icon: '/icon.svg',
          badge: '/icon.svg',
          vibrate: [400, 180, 400, 180, 600],
          renotify: true,
          requireInteraction: options?.requireInteraction ?? true,
          data: { cropId: options?.cropId || '' },
          actions: options?.cropId
            ? [
                { action: 'mark-watered', title: 'Mark Watered' },
                { action: 'snooze-15', title: 'Snooze 15m' },
              ]
            : undefined,
        } as NotificationOptions;
        await reg.showNotification(title, notifOptions);
        return true;
      }
    }
  } catch {
    // Fall back to direct Notification constructor on desktop browsers
  }

  try {
    new Notification(title, {
      body,
      tag,
      icon: '/icon.svg',
      requireInteraction: options?.requireInteraction ?? false,
    });
    return true;
  } catch {
    return false;
  }
}

export async function setScreenWakeLock(enabled: boolean): Promise<boolean> {
  keepWakeLockWanted = enabled;
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) {
    return false;
  }

  if (!enabled) {
    if (activeWakeLock) {
      try {
        await activeWakeLock.release();
      } catch {
        // ignore
      }
      activeWakeLock = null;
    }
    return false;
  }

  try {
    activeWakeLock = await navigator.wakeLock.request('screen');
    activeWakeLock.addEventListener('release', () => {
      activeWakeLock = null;
    });
    return true;
  } catch {
    return false;
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && keepWakeLockWanted && !activeWakeLock) {
      void setScreenWakeLock(true);
    }
  });
}

export async function getMobileAlarmCapabilities(): Promise<MobileAlarmCapabilities> {
  const notifications: NotificationPermission | 'unsupported' =
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported';
  const vibrationSupported =
    typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  const wakeLockSupported =
    typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  const serviceWorkerSupported =
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

  let serviceWorkerReady = false;
  if (serviceWorkerSupported) {
    try {
      const reg = await navigator.serviceWorker.getRegistration('/');
      serviceWorkerReady = Boolean(reg?.active || reg?.installing || reg?.waiting);
    } catch {
      serviceWorkerReady = false;
    }
  }

  const audioState: AudioContextState | 'unsupported' = sharedAudioCtx
    ? sharedAudioCtx.state
    : typeof window !== 'undefined' &&
        (window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
      ? 'suspended'
      : 'unsupported';

  return {
    notifications,
    vibrationSupported,
    wakeLockSupported,
    audioState,
    serviceWorkerSupported,
    serviceWorkerReady,
    wakeLockActive: Boolean(activeWakeLock && !activeWakeLock.released),
  };
}

function formatIcsUtc(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

export function downloadCalendarAlarmIcs(crop: CropSchedule, advanceMinutes = 30): void {
  const target = new Date(crop.nextWateringIso);
  if (Number.isNaN(target.getTime())) return;

  const start = target;
  const end = new Date(target.getTime() + 15 * 60 * 1000);
  const now = new Date();
  const safeCrop = crop.cropType.replace(/[\r\n,;]/g, ' ');
  const safeLoc = crop.location.replace(/[\r\n,;]/g, ' ');
  const lead = Math.max(5, Math.min(240, Math.round(advanceMinutes || 30)));

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Aqua Alert//Smart Irrigation Alarm//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:aqua-alert-${crop.id}-${target.getTime()}@aqua-alert`,
    `DTSTAMP:${formatIcsUtc(now)}`,
    `DTSTART:${formatIcsUtc(start)}`,
    `DTEND:${formatIcsUtc(end)}`,
    `SUMMARY:Water ${safeCrop} (${crop.soilType})`,
    `DESCRIPTION:Aqua Alert irrigation alarm for ${safeCrop} in ${safeLoc}. Cycle: ${crop.intervalHours}h.`,
    `LOCATION:${safeLoc}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:Water ${safeCrop} now`,
    'TRIGGER:PT0M',
    'END:VALARM',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:Upcoming irrigation for ${safeCrop} in ${lead} minutes`,
    `TRIGGER:-PT${lead}M`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `aqua-alert-${crop.cropType.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-alarm.ics`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadAllCropsCalendarAlarmsIcs(
  crops: CropSchedule[],
  advanceMinutes = 30,
): void {
  const valid = crops.filter((c) => !Number.isNaN(new Date(c.nextWateringIso).getTime()));
  if (valid.length === 0) return;

  const now = new Date();
  const lead = Math.max(5, Math.min(240, Math.round(advanceMinutes || 30)));
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Aqua Alert//Smart Irrigation Alarm//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Aqua Alert Irrigation Alarms',
  ];

  for (const crop of valid) {
    const start = new Date(crop.nextWateringIso);
    const end = new Date(start.getTime() + 15 * 60 * 1000);
    const safeCrop = crop.cropType.replace(/[\r\n,;]/g, ' ');
    const safeLoc = crop.location.replace(/[\r\n,;]/g, ' ');
    const intervalHrs = Math.max(1, Math.round(crop.intervalHours || 24));

    lines.push(
      'BEGIN:VEVENT',
      `UID:aqua-alert-${crop.id}-${start.getTime()}@aqua-alert`,
      `DTSTAMP:${formatIcsUtc(now)}`,
      `DTSTART:${formatIcsUtc(start)}`,
      `DTEND:${formatIcsUtc(end)}`,
      `RRULE:FREQ=HOURLY;INTERVAL=${intervalHrs};COUNT=14`,
      `SUMMARY:Water ${safeCrop} (${crop.soilType})`,
      `DESCRIPTION:Aqua Alert irrigation alarm for ${safeCrop} in ${safeLoc}. Repeats every ${intervalHrs}h.`,
      `LOCATION:${safeLoc}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:Water ${safeCrop} now`,
      'TRIGGER:PT0M',
      'END:VALARM',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:Upcoming irrigation for ${safeCrop} in ${lead} minutes`,
      `TRIGGER:-PT${lead}M`,
      'END:VALARM',
      'END:VEVENT',
    );
  }

  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'aqua-alert-all-crop-alarms.ics';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isBackgroundPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function getLocalPushSubscription(): Promise<PushSubscription | null> {
  if (!isBackgroundPushSupported()) return null;
  try {
    const reg =
      (await registerAlarmServiceWorker()) ??
      (await navigator.serviceWorker.ready.catch(() => null));
    if (!reg || !reg.pushManager) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeBackgroundPushAlarm(
  authFetchFn: (input: string, init?: RequestInit) => Promise<Response>,
): Promise<{ ok: boolean; activeDevices?: number; error?: string }> {
  if (!isBackgroundPushSupported()) {
    return {
      ok: false,
      error:
        'Background Push Alarms are not supported in this browser. On iPhone/iPad, tap Share → Add to Home Screen first, or use the Native Phone Calendar Alarm (.ics) button below.',
    };
  }

  const perm = await requestBrowserNotificationPermission();
  if (perm !== 'granted') {
    return {
      ok: false,
      error: 'Notification permission is required so your phone can ring when the site is closed.',
    };
  }

  try {
    const reg = (await registerAlarmServiceWorker()) ?? (await navigator.serviceWorker.ready);
    if (!reg) {
      return { ok: false, error: 'Could not register alarm service worker.' };
    }

    const keyRes = await fetch('/api/push/public-key');
    const keyJson = (await keyRes.json()) as { ok?: boolean; publicKey?: string; error?: string };
    if (!keyRes.ok || !keyJson.ok || !keyJson.publicKey) {
      return { ok: false, error: keyJson.error || 'Could not load server push key.' };
    }

    let subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyJson.publicKey),
      });
    }

    const jsonSub = subscription.toJSON();
    const saveRes = await authFetchFn('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({
        endpoint: subscription.endpoint,
        keys: {
          p256dh: jsonSub.keys?.p256dh ?? '',
          auth: jsonSub.keys?.auth ?? '',
        },
      }),
    });
    const saveJson = (await saveRes.json()) as {
      ok?: boolean;
      activeDevices?: number;
      error?: string;
    };
    if (!saveRes.ok || !saveJson.ok) {
      return { ok: false, error: saveJson.error || 'Failed to save push subscription.' };
    }

    await unlockMobileAudio();
    triggerMobileVibration([180, 90, 180]);
    return { ok: true, activeDevices: saveJson.activeDevices ?? 1 };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to enable background phone alarms.',
    };
  }
}

export async function unsubscribeBackgroundPushAlarm(
  authFetchFn: (input: string, init?: RequestInit) => Promise<Response>,
): Promise<boolean> {
  try {
    const sub = await getLocalPushSubscription();
    const endpoint = sub?.endpoint ?? '';
    if (sub) {
      await sub.unsubscribe();
    }
    await authFetchFn('/api/push/unsubscribe', {
      method: 'DELETE',
      body: JSON.stringify({ endpoint }),
    });
    return true;
  } catch {
    return false;
  }
}

export async function sendTestBackgroundPush(
  authFetchFn: (input: string, init?: RequestInit) => Promise<Response>,
): Promise<{ ok: boolean; sent?: number; error?: string }> {
  try {
    const res = await authFetchFn('/api/push/test', { method: 'POST' });
    const data = (await res.json()) as { ok?: boolean; sent?: number; error?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Unable to send test background push alarm.' };
    }
    return { ok: true, sent: data.sent ?? 1 };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error sending test push alarm.',
    };
  }
}

