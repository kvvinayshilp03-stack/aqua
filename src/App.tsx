import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { AdminPortal } from './components/AdminPortal';
import { AlarmPopupModal } from './components/AlarmPopupModal';
import { CropEntryForm } from './components/CropEntryForm';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FarmerDashboard } from './components/FarmerDashboard';
import { FarmerPortal } from './components/FarmerPortal';
import { GoogleChatPanel } from './components/GoogleChatPanel';
import { Header } from './components/Header';
import { HomePage } from './components/HomePage';
import { MessengerWidget } from './components/MessengerWidget';
import { TimingsAlertsPage } from './components/TimingsAlertsPage';
import {
  enableMobileAlarmAccess,
  initMobileAudioUnlock,
  registerAlarmServiceWorker,
  requestBrowserNotificationPermission,
  sendBrowserNotification,
  sendTestBackgroundPush,
  setScreenWakeLock,
  startAlarmLoop,
  stopAlarmLoop,
  subscribeBackgroundPushAlarm,
  unsubscribeBackgroundPushAlarm,
} from './lib/alarmAudio';
import {
  auth,
  authFetch,
  BOOTSTRAPPED_ADMIN_EMAIL,
  clearChatAccessToken,
  createSafeId,
  signOutApp,
} from './lib/firebase';
import { buildWateringSmsMessage, calculateIrrigationPlan } from './lib/irrigation';
import type {
  AppPage,
  CropSchedule,
  CropSoilConfig,
  FarmerProfile,
  NotificationRecord,
  WeatherSummary,
} from './types';

function MainApp() {
  const [currentPage, setCurrentPage] = useState<AppPage>('home');
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [farmer, setFarmer] = useState<FarmerProfile | null>(null);
  const [crops, setCrops] = useState<CropSchedule[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [cropConfigs, setCropConfigs] = useState<CropSoilConfig[]>([]);
  const [editingCrop, setEditingCrop] = useState<CropSchedule | null>(null);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [weather, setWeather] = useState<WeatherSummary | null>(null);
  const [smsGatewayStatus, setSmsGatewayStatus] = useState<{
    configured: boolean;
    provider: string;
  } | null>(null);

  const [activeAlarmCrop, setActiveAlarmCrop] = useState<CropSchedule | null>(null);
  const [alarmPlaying, setAlarmPlaying] = useState(false);
  const [wakeLockEnabled, setWakeLockEnabled] = useState(false);
  const [pushActiveDevices, setPushActiveDevices] = useState(0);
  const [pushBusy, setPushBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const dispatchedRef = useRef<Set<string>>(new Set());
  const handledUrlActionRef = useRef(false);

  useEffect(() => {
    initMobileAudioUnlock();
    void registerAlarmServiceWorker();
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = window.setTimeout(() => setToastMsg(null), 4500);
    return () => window.clearTimeout(t);
  }, [toastMsg]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    fetch('/api/sms/status')
      .then((r) => r.json())
      .then((d: { configured?: boolean; provider?: string }) => {
        if (typeof d.configured === 'boolean' && d.provider) {
          setSmsGatewayStatus({ configured: d.configured, provider: d.provider });
        }
      })
      .catch(() => {});
  }, []);

  const refreshFarmData = useCallback(async () => {
    if (!auth.currentUser) return;
    try {
      const res = await authFetch('/api/sql/bootstrap');
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        farmer?: FarmerProfile | null;
        crops?: CropSchedule[];
        notifications?: NotificationRecord[];
        cropConfigs?: CropSoilConfig[];
      };
      if (data.ok) {
        setFarmer(data.farmer ?? null);
        setCrops(data.crops ?? []);
        setNotifications(data.notifications ?? []);
        setCropConfigs(data.cropConfigs ?? []);
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  const loadCropConfigs = useCallback(async () => {
    if (!auth.currentUser) return;
    try {
      const res = await authFetch('/api/sql/crop-rules');
      if (!res.ok) return;
      const data = (await res.json()) as { ok?: boolean; cropConfigs?: CropSoilConfig[] };
      if (data.ok && data.cropConfigs) {
        setCropConfigs(data.cropConfigs);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        clearChatAccessToken();
        setFarmer(null);
        setCrops([]);
        setNotifications([]);
        setCropConfigs([]);
        setIsAdmin(false);
        stopAlarmLoop();
        setAlarmPlaying(false);
        setActiveAlarmCrop(null);
        return;
      }

      setIsAdmin(nextUser.email === BOOTSTRAPPED_ADMIN_EMAIL && nextUser.emailVerified);
      await refreshFarmData();
    });
    return unsub;
  }, [refreshFarmData]);

  useEffect(() => {
    const loc = farmer?.village?.trim();
    if (!loc) return;
    fetch(`/api/weather?location=${encodeURIComponent(loc)}`)
      .then((r) => r.json())
      .then((d: { ok?: boolean; weather?: WeatherSummary }) => {
        if (d.ok && d.weather) setWeather(d.weather);
      })
      .catch(() => {});
  }, [farmer?.village]);

  const dispatchSmsAndLog = useCallback(
    async (params: {
      crop: CropSchedule;
      alertKind: 'advance' | 'due' | 'manual_test';
      message: string;
      channel: 'SMS' | 'Browser' | 'Alarm' | 'Google Chat';
    }) => {
      if (!farmer) return;
      let deliveryStatus: NotificationRecord['deliveryStatus'] = 'delivered_sandbox';
      let providerRef = `LOCAL-${createSafeId('ref').slice(-6)}`;

      if (params.channel === 'SMS') {
        try {
          const res = await fetch('/api/sms/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              to: farmer.mobileNumber,
              message: params.message,
              cropName: params.crop.cropType,
              farmerName: farmer.farmerName,
              alertKind: params.alertKind,
            }),
          });
          const data = (await res.json()) as {
            ok?: boolean;
            deliveryStatus?: NotificationRecord['deliveryStatus'];
            providerRef?: string;
          };
          if (data.deliveryStatus) deliveryStatus = data.deliveryStatus;
          if (data.providerRef) providerRef = data.providerRef;
        } catch {
          deliveryStatus = 'failed';
        }
      }

      try {
        await authFetch('/api/sql/notifications', {
          method: 'POST',
          body: JSON.stringify({
            cropId: params.crop.id,
            cropName: params.crop.cropType,
            channel: params.channel,
            alertKind: params.alertKind,
            message: params.message.slice(0, 500),
            deliveryStatus,
            providerRef: providerRef.slice(0, 120),
            scheduledForIso: new Date().toISOString(),
          }),
        });
        await refreshFarmData();
      } catch {
        // non-blocking log error
      }
    },
    [farmer, refreshFarmData],
  );

  // Automatic Reminder & Alarm Scheduler Loop
  useEffect(() => {
    if (!farmer || crops.length === 0) return;

    const checkSchedules = async () => {
      const currentMs = Date.now();
      const leadMs = (farmer.advanceMinutes || 30) * 60 * 1000;

      for (const crop of crops) {
        const targetMs = new Date(crop.nextWateringIso).getTime();
        if (Number.isNaN(targetMs)) continue;
        const remaining = targetMs - currentMs;

        const advKey = `adv:${crop.id}:${crop.nextWateringIso}`;
        if (
          remaining > 0 &&
          remaining <= leadMs &&
          crop.advanceAlertSentForIso !== crop.nextWateringIso &&
          !dispatchedRef.current.has(advKey)
        ) {
          dispatchedRef.current.add(advKey);
          const msg = buildWateringSmsMessage(crop.cropType, 'advance', farmer.advanceMinutes);

          try {
            await authFetch(`/api/sql/crops/${crop.id}`, {
              method: 'PATCH',
              body: JSON.stringify({
                status: 'approaching',
                advanceAlertSentForIso: crop.nextWateringIso,
              }),
            });
          } catch {
            // ignore
          }

          if (farmer.smsAlertsEnabled) {
            await dispatchSmsAndLog({ crop, alertKind: 'advance', message: msg, channel: 'SMS' });
          }
          if (farmer.browserNotificationsEnabled) {
            void sendBrowserNotification(`Upcoming Irrigation: ${crop.cropType}`, msg, {
              cropId: crop.id,
              requireInteraction: false,
            });
          }
          showToast(`Advance watering alert sent for ${crop.cropType}`);
        }

        const dueKey = `due:${crop.id}:${crop.nextWateringIso}`;
        if (
          remaining <= 0 &&
          crop.dueAlertSentForIso !== crop.nextWateringIso &&
          !dispatchedRef.current.has(dueKey)
        ) {
          dispatchedRef.current.add(dueKey);
          const msg = buildWateringSmsMessage(crop.cropType, 'due');

          try {
            await authFetch(`/api/sql/crops/${crop.id}`, {
              method: 'PATCH',
              body: JSON.stringify({
                status: 'due',
                dueAlertSentForIso: crop.nextWateringIso,
              }),
            });
          } catch {
            // ignore
          }

          if (farmer.smsAlertsEnabled) {
            await dispatchSmsAndLog({ crop, alertKind: 'due', message: msg, channel: 'SMS' });
          }
          if (farmer.browserNotificationsEnabled) {
            void sendBrowserNotification(`Water ${crop.cropType} Now`, msg, {
              cropId: crop.id,
              requireInteraction: true,
            });
          }
          if (farmer.alarmEnabled) {
            startAlarmLoop();
            setAlarmPlaying(true);
          }
          setActiveAlarmCrop(crop);
        }
      }
    };

    void checkSchedules();
    const timer = window.setInterval(() => void checkSchedules(), 5000);
    return () => window.clearInterval(timer);
  }, [farmer, crops, dispatchSmsAndLog, showToast]);

  const handleMarkWatered = async (crop: CropSchedule) => {
    stopAlarmLoop();
    setAlarmPlaying(false);
    if (activeAlarmCrop?.id === crop.id) {
      setActiveAlarmCrop(null);
    }

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const lastDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const lastTime = `${pad(now.getHours())}:${pad(now.getMinutes())}`;

    const plan = calculateIrrigationPlan({
      cropType: crop.cropType,
      soilType: crop.soilType,
      lastWateringDate: lastDate,
      lastWateringTime: lastTime,
      plantingDate: crop.plantingDate,
      cropConfigs,
      weather,
    });

    try {
      const res = await authFetch(`/api/sql/crops/${crop.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          lastWateringDate: lastDate,
          lastWateringTime: lastTime,
          lastWateringIso: plan.lastWateringIso,
          nextWateringIso: plan.nextWateringIso,
          intervalHours: plan.intervalHours,
          weatherAdjustmentNote: plan.weatherAdjustmentNote,
          status: 'completed',
          advanceAlertSentForIso: '',
          dueAlertSentForIso: '',
          actionLabel: 'Completed Watering Cycle',
        }),
      });
      if (!res.ok) throw new Error('Failed to mark crop watered.');
      await refreshFarmData();
      showToast(
        `${crop.cropType} marked watered. Next watering scheduled in ${plan.intervalHours} hours.`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update watering status.');
    }
  };

  const handleSnoozeAlarm = async (crop: CropSchedule, minutes: number) => {
    stopAlarmLoop();
    setAlarmPlaying(false);
    setActiveAlarmCrop(null);

    const snoozedIso = new Date(Date.now() + minutes * 60 * 1000).toISOString();
    try {
      await authFetch(`/api/sql/crops/${crop.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          nextWateringIso: snoozedIso,
          status: 'snoozed',
          advanceAlertSentForIso: '',
          dueAlertSentForIso: '',
        }),
      });
      await refreshFarmData();
      showToast(`Snoozed ${crop.cropType} reminder for ${minutes} minutes.`);
    } catch {
      showToast('Unable to snooze reminder.');
    }
  };

  const handleDeleteCrop = async (crop: CropSchedule) => {
    try {
      const res = await authFetch(`/api/sql/crops/${crop.id}`, { method: 'DELETE' });
      if (res.ok) {
        await refreshFarmData();
        showToast(`Removed ${crop.cropType} schedule.`);
      }
    } catch {
      showToast('Unable to remove crop schedule.');
    }
  };

  const handleTogglePreference = async (
    field: 'alarmEnabled' | 'browserNotificationsEnabled' | 'smsAlertsEnabled',
    value: boolean,
  ) => {
    if (!farmer) return;
    if (field === 'browserNotificationsEnabled' && value) {
      await requestBrowserNotificationPermission();
    }
    if (field === 'alarmEnabled' && !value) {
      stopAlarmLoop();
      setAlarmPlaying(false);
    }
    try {
      await authFetch('/api/sql/farmers/preferences', {
        method: 'PATCH',
        body: JSON.stringify({ [field]: value }),
      });
      await refreshFarmData();
    } catch {
      showToast('Unable to update preference.');
    }
  };

  const handleUpdateAdvanceMinutes = async (minutes: number) => {
    if (!farmer) return;
    try {
      await authFetch('/api/sql/farmers/preferences', {
        method: 'PATCH',
        body: JSON.stringify({ advanceMinutes: minutes }),
      });
      await refreshFarmData();
      showToast(`Advance reminder set to ${minutes} minutes before watering.`);
    } catch {
      showToast('Unable to update advance reminder timing.');
    }
  };

  const handleTriggerTestAlert = async (targetCrop?: CropSchedule) => {
    if (!farmer) return;
    const sampleCrop: CropSchedule = targetCrop ?? {
      id: createSafeId('sample'),
      farmerId: farmer.uid,
      farmerName: farmer.farmerName,
      mobileNumber: farmer.mobileNumber,
      cropType: 'Tomato',
      soilType: 'Loamy Soil',
      lastWateringDate: new Date().toISOString().slice(0, 10),
      lastWateringTime: '06:00',
      lastWateringIso: new Date().toISOString(),
      plantingDate: new Date().toISOString().slice(0, 10),
      landArea: 2,
      landUnit: 'Acres',
      location: farmer.village,
      growthStage: 'Vegetative',
      intervalHours: 48,
      nextWateringIso: new Date().toISOString(),
      weatherAdjustmentNote: 'Test alert',
      status: 'due',
      advanceAlertSentForIso: '',
      dueAlertSentForIso: '',
    };

    const msg = buildWateringSmsMessage(sampleCrop.cropType, 'due');
    await dispatchSmsAndLog({
      crop: sampleCrop,
      alertKind: 'manual_test',
      message: msg,
      channel: 'SMS',
    });

    if (farmer.browserNotificationsEnabled) {
      await requestBrowserNotificationPermission();
      void sendBrowserNotification(`AQUA ALERT: ${sampleCrop.cropType}`, msg, {
        cropId: sampleCrop.id,
        requireInteraction: true,
      });
    }

    if (farmer.alarmEnabled) {
      startAlarmLoop();
      setAlarmPlaying(true);
    }

    setActiveAlarmCrop(sampleCrop);
    showToast(`Test SMS and irrigation alarm triggered for ${sampleCrop.cropType}.`);
  };

  const handleToggleWakeLock = async (enabled: boolean) => {
    const active = await setScreenWakeLock(enabled);
    setWakeLockEnabled(active);
    if (enabled && !active) {
      showToast('Screen Wake Lock is unavailable in this browser or battery mode.');
    } else if (active) {
      showToast('Screen will stay awake while monitoring irrigation timers.');
    } else {
      showToast('Screen Wake Lock released.');
    }
  };

  const handleEnableMobileAlarmAccess = async () => {
    const result = await enableMobileAlarmAccess();
    if (result.notificationPermission === 'granted' && farmer && !farmer.browserNotificationsEnabled) {
      await handleTogglePreference('browserNotificationsEnabled', true);
    }
    if (result.notificationPermission === 'granted') {
      showToast(
        `Mobile alarm access enabled (Sound: ${result.audioState}, Vibration: ${
          result.vibrationTriggered ? 'Active' : 'Standard'
        }).`,
      );
    } else if (result.notificationPermission === 'denied') {
      showToast(
        'Mobile alarm audio unlocked, but notifications are blocked in browser site settings.',
      );
    } else {
      showToast('Mobile alarm audio unlocked for this device.');
    }
  };

  const handleSendManualSms = async (crop: CropSchedule) => {
    const msg = buildWateringSmsMessage(crop.cropType, 'due');
    await dispatchSmsAndLog({
      crop,
      alertKind: 'manual_test',
      message: msg,
      channel: 'SMS',
    });
    showToast(`SMS reminder sent to ${crop.mobileNumber} for ${crop.cropType}.`);
  };

  const handleLogChatNotification = async (params: {
    cropId: string;
    cropName: string;
    message: string;
    providerRef: string;
  }) => {
    if (!farmer) return;
    try {
      await authFetch('/api/sql/notifications', {
        method: 'POST',
        body: JSON.stringify({
          cropId: params.cropId,
          cropName: params.cropName,
          channel: 'Google Chat',
          alertKind: 'manual_test',
          message: params.message,
          deliveryStatus: 'sent',
          providerRef: params.providerRef,
          scheduledForIso: new Date().toISOString(),
        }),
      });
      await refreshFarmData();
    } catch {
      // non-blocking
    }
  };

  const cropsRef = useRef(crops);
  const markWateredRef = useRef(handleMarkWatered);
  const snoozeRef = useRef(handleSnoozeAlarm);
  cropsRef.current = crops;
  markWateredRef.current = handleMarkWatered;
  snoozeRef.current = handleSnoozeAlarm;

  const refreshPushStatus = useCallback(async () => {
    if (!auth.currentUser) {
      setPushActiveDevices(0);
      return;
    }
    try {
      const res = await authFetch('/api/push/status');
      if (!res.ok) return;
      const data = (await res.json()) as { ok?: boolean; activeDevices?: number };
      if (data.ok && typeof data.activeDevices === 'number') {
        setPushActiveDevices(data.activeDevices);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    if (farmer) {
      void refreshPushStatus();
    } else {
      setPushActiveDevices(0);
    }
  }, [farmer, refreshPushStatus]);

  const handleEnableBackgroundPush = async () => {
    setPushBusy(true);
    try {
      const result = await subscribeBackgroundPushAlarm(authFetch);
      if (!result.ok) {
        showToast(result.error || 'Unable to enable closed-app phone alarms.');
        return;
      }
      setPushActiveDevices(result.activeDevices ?? 1);
      showToast('Closed-app phone alarm enabled! Alerts will arrive even when this site is closed.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisableBackgroundPush = async () => {
    setPushBusy(true);
    try {
      await unsubscribeBackgroundPushAlarm(authFetch);
      setPushActiveDevices(0);
      showToast('Closed-app phone alarm disabled for this device.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestBackgroundPush = async () => {
    setPushBusy(true);
    try {
      const result = await sendTestBackgroundPush(authFetch);
      if (!result.ok) {
        showToast(result.error || 'Failed to send test closed-app alarm.');
        return;
      }
      showToast(`Test closed-app alarm sent to ${result.sent ?? 1} device(s).`);
    } finally {
      setPushBusy(false);
    }
  };

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; action?: string; cropId?: string } | null;
      if (!data || data.type !== 'AQUA_NOTIFICATION_ACTION' || !data.cropId) return;
      const targetCrop = cropsRef.current.find((c) => c.id === data.cropId);
      if (!targetCrop) return;
      if (data.action === 'mark-watered') {
        void markWateredRef.current(targetCrop);
      } else if (data.action === 'snooze-15') {
        void snoozeRef.current(targetCrop, 15);
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, []);

  // Handle lock-screen notification action clicks when app was previously closed
  useEffect(() => {
    if (handledUrlActionRef.current || crops.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const action = params.get('alarmAction');
    const cropId = params.get('cropId');
    if (!action || !cropId) return;

    const targetCrop = crops.find((c) => c.id === cropId);
    if (!targetCrop) return;
    handledUrlActionRef.current = true;
    window.history.replaceState({}, '', window.location.pathname);

    if (action === 'mark-watered') {
      void markWateredRef.current(targetCrop);
    } else if (action === 'snooze-15') {
      void snoozeRef.current(targetCrop, 15);
    }
  }, [crops]);

  const handleNavigate = (page: AppPage) => {
    if (page !== 'crop-entry') {
      setEditingCrop(null);
    }
    if ((page === 'dashboard' || page === 'crop-entry') && user && !farmer) {
      setCurrentPage('farmer-register');
      return;
    }
    if ((page === 'dashboard' || page === 'crop-entry') && !user) {
      setCurrentPage('farmer-login');
      return;
    }
    setCurrentPage(page);
  };

  const handleSignOut = async () => {
    stopAlarmLoop();
    setAlarmPlaying(false);
    setActiveAlarmCrop(null);
    await signOutApp();
    setCurrentPage('home');
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Loading Aqua Alert...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header
        currentPage={currentPage}
        onNavigate={handleNavigate}
        farmer={farmer}
        isAdmin={isAdmin}
        isSignedIn={Boolean(user)}
        onSignOut={handleSignOut}
      />

      <main className="flex-1">
        {currentPage === 'home' && (
          <HomePage
            onNavigate={handleNavigate}
            isSignedIn={Boolean(user)}
            isAdmin={isAdmin}
          />
        )}

        {(currentPage === 'farmer-login' || currentPage === 'farmer-register') && (
          <FarmerPortal
            mode={currentPage === 'farmer-register' ? 'register' : 'login'}
            existingFarmer={farmer}
            isSignedIn={Boolean(user)}
            onSwitchMode={(page) => setCurrentPage(page)}
            onCompleted={async () => {
              await refreshFarmData();
              setCurrentPage('dashboard');
            }}
            smsGatewayStatus={smsGatewayStatus}
          />
        )}

        {currentPage === 'dashboard' && farmer && (
          <FarmerDashboard
            farmer={farmer}
            crops={crops}
            notifications={notifications}
            nowMs={nowMs}
            weather={weather}
            smsGatewayStatus={smsGatewayStatus}
            onNavigate={handleNavigate}
            onMarkWatered={handleMarkWatered}
            onTogglePreference={handleTogglePreference}
            onUpdateAdvanceMinutes={handleUpdateAdvanceMinutes}
            onRequestBrowserPerm={async () => {
              const res = await requestBrowserNotificationPermission();
              showToast(
                res === 'granted'
                  ? 'Browser notifications enabled.'
                  : 'Notification permission was not granted by browser.',
              );
            }}
            onTriggerTestAlert={handleTriggerTestAlert}
            wakeLockEnabled={wakeLockEnabled}
            onToggleWakeLock={handleToggleWakeLock}
            onEnableMobileAlarmAccess={handleEnableMobileAlarmAccess}
            pushActiveDevices={pushActiveDevices}
            pushBusy={pushBusy}
            onEnableBackgroundPush={handleEnableBackgroundPush}
            onDisableBackgroundPush={handleDisableBackgroundPush}
            onTestBackgroundPush={handleTestBackgroundPush}
          />
        )}

        {currentPage === 'crop-entry' && farmer && (
          <CropEntryForm
            farmer={farmer}
            cropConfigs={cropConfigs}
            editingCrop={editingCrop}
            onCancelEdit={() => {
              setEditingCrop(null);
              setCurrentPage('timings-alerts');
            }}
            onSaved={async () => {
              setEditingCrop(null);
              await refreshFarmData();
              showToast('Irrigation schedule saved and countdown started.');
              setCurrentPage('timings-alerts');
            }}
          />
        )}

        {currentPage === 'timings-alerts' && (
          <TimingsAlertsPage
            crops={crops}
            nowMs={nowMs}
            isSignedIn={Boolean(user && farmer)}
            onNavigate={handleNavigate}
            onMarkWatered={handleMarkWatered}
            onEditCrop={(crop) => {
              setEditingCrop(crop);
              setCurrentPage('crop-entry');
            }}
            onDeleteCrop={handleDeleteCrop}
            onSendManualSms={handleSendManualSms}
          />
        )}

        {currentPage === 'google-chat' && (
          <GoogleChatPanel
            farmer={farmer}
            crops={crops}
            onLogChatNotification={handleLogChatNotification}
          />
        )}

        {(currentPage === 'admin-login' || currentPage === 'admin-portal') && (
          <AdminPortal
            isSignedIn={Boolean(user)}
            isAdmin={isAdmin}
            userEmail={user?.email ?? ''}
            nowMs={nowMs}
            cropConfigs={cropConfigs}
            onRefreshConfigs={loadCropConfigs}
          />
        )}
      </main>

      <AlarmPopupModal
        crop={activeAlarmCrop}
        alarmPlaying={alarmPlaying}
        onStopAlarm={() => {
          stopAlarmLoop();
          setAlarmPlaying(false);
          setActiveAlarmCrop(null);
        }}
        onSnooze={handleSnoozeAlarm}
        onMarkWatered={handleMarkWatered}
      />

      <MessengerWidget farmerName={farmer?.farmerName} />

      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-5 left-5 z-50 max-w-sm bg-slate-900 text-white text-xs font-medium px-4 py-3 rounded-lg shadow-lg border border-slate-700"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}
