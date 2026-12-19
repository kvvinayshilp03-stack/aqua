import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  MapPin,
  MessageSquare,
  Phone,
  RefreshCw,
  ShieldCheck,
  User,
  Volume2,
} from 'lucide-react';
import {
  auth,
  authFetch,
  clearRecaptchaVerifier,
  type ConfirmationResult,
  COUNTRY_CODES,
  FIREBASE_PROJECT_ID,
  formatE164Phone,
  maskPhoneNumber,
  PhoneAuthError,
  sendPhoneOtp,
  signInWithGoogleForApp,
  verifyPhoneOtp,
} from '../lib/firebase';
import type { AppPage, FarmerProfile } from '../types';

interface FarmerPortalProps {
  mode: 'login' | 'register';
  existingFarmer: FarmerProfile | null;
  isSignedIn: boolean;
  onSwitchMode: (page: AppPage) => void;
  onCompleted: () => Promise<void>;
  smsGatewayStatus: { configured: boolean; provider: string } | null;
}

const RESEND_COOLDOWN_SECONDS = 60;

export function FarmerPortal({
  mode,
  existingFarmer,
  isSignedIn,
  onSwitchMode,
  onCompleted,
  smsGatewayStatus,
}: FarmerPortalProps) {
  const [countryCode, setCountryCode] = useState('+91');
  const [farmerName, setFarmerName] = useState(existingFarmer?.farmerName ?? '');
  const [mobileNumber, setMobileNumber] = useState(existingFarmer?.mobileNumber ?? '');
  const [village, setVillage] = useState(existingFarmer?.village ?? '');
  const [loginMobile, setLoginMobile] = useState(existingFarmer?.mobileNumber ?? '');

  const [otpCode, setOtpCode] = useState('');
  const [otpConfirmation, setOtpConfirmation] = useState<ConfirmationResult | null>(null);
  const [otpSentToE164, setOtpSentToE164] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [useVisibleCaptcha, setUseVisibleCaptcha] = useState(false);

  // Pre-fill verified phone number if user just completed OTP sign-in and needs registration
  useEffect(() => {
    const verifiedPhone = auth.currentUser?.phoneNumber;
    if (verifiedPhone && !mobileNumber) {
      setMobileNumber(verifiedPhone);
    }
    if (verifiedPhone && !loginMobile) {
      setLoginMobile(verifiedPhone);
    }
  }, [isSignedIn, mobileNumber, loginMobile]);

  // Countdown timer for OTP resend button
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  // Clean up reCAPTCHA widget on unmount
  useEffect(() => {
    return () => {
      clearRecaptchaVerifier();
    };
  }, []);

  const resetOtpFlow = () => {
    clearRecaptchaVerifier();
    setOtpConfirmation(null);
    setOtpSentToE164('');
    setOtpCode('');
    setResendCooldown(0);
  };

  const handleTabSwitch = (nextPage: AppPage) => {
    setErrorMsg('');
    setErrorCode('');
    setInfoMsg('');
    resetOtpFlow();
    onSwitchMode(nextPage);
  };

  const routeAfterFirebaseAuth = async (fallbackE164?: string) => {
    const res = await authFetch('/api/sql/bootstrap');
    const json = (await res.json()) as {
      ok?: boolean;
      farmer?: FarmerProfile | null;
      error?: string;
    };
    if (!res.ok || !json.ok) {
      throw new Error(json.error || 'Unable to verify farmer account.');
    }

    if (json.farmer) {
      await onCompleted();
    } else {
      const phoneToUse = auth.currentUser?.phoneNumber || fallbackE164 || '';
      if (phoneToUse) {
        setMobileNumber(phoneToUse);
      }
      resetOtpFlow();
      setInfoMsg(
        'Mobile number verified via OTP! Enter your Farmer Name and Village to complete registration.',
      );
      onSwitchMode('farmer-register');
    }
  };

  const saveFarmerProfileToDb = async (cleanName: string, cleanPhone: string, cleanVillage: string) => {
    const res = await authFetch('/api/sql/farmers', {
      method: 'POST',
      body: JSON.stringify({
        farmerName: cleanName,
        mobileNumber: cleanPhone,
        village: cleanVillage,
      }),
    });
    const json = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !json.ok) {
      throw new Error(json.error || 'Failed to save farmer registration.');
    }
    await onCompleted();
  };

  const handleSendLoginOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || resendCooldown > 0) return;

    setErrorMsg('');
    setErrorCode('');
    setInfoMsg('');

    const formatted = formatE164Phone(countryCode, loginMobile);
    if (!formatted.valid) {
      setErrorMsg(formatted.error || 'Please enter a valid mobile number.');
      return;
    }

    setBusy(true);
    try {
      const confirmation = await sendPhoneOtp(
        formatted.e164,
        'firebase-recaptcha-container',
        useVisibleCaptcha ? 'normal' : 'invisible',
      );
      setOtpConfirmation(confirmation);
      setOtpSentToE164(formatted.e164);
      setOtpCode('');
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setInfoMsg(
        `OTP sent via SMS to ${maskPhoneNumber(formatted.e164)}. Enter the 6-digit code from your mobile inbox.`,
      );
    } catch (err) {
      const code = err instanceof PhoneAuthError ? err.code : '';
      setErrorCode(code);
      if (
        code === 'auth/captcha-check-failed' ||
        code === 'auth/invalid-app-credential' ||
        code === 'auth/missing-app-credential'
      ) {
        setUseVisibleCaptcha(true);
      }
      setErrorMsg(err instanceof Error ? err.message : 'Failed to send SMS OTP.');
    } finally {
      setBusy(false);
    }
  };

  const handleResendOtp = async () => {
    if (busy || resendCooldown > 0 || !otpSentToE164) return;
    setErrorMsg('');
    setErrorCode('');
    setInfoMsg('');
    setBusy(true);
    try {
      const confirmation = await sendPhoneOtp(
        otpSentToE164,
        'firebase-recaptcha-container',
        useVisibleCaptcha ? 'normal' : 'invisible',
      );
      setOtpConfirmation(confirmation);
      setOtpCode('');
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setInfoMsg(`A new OTP has been sent to ${maskPhoneNumber(otpSentToE164)}.`);
    } catch (err) {
      setErrorCode(err instanceof PhoneAuthError ? err.code : '');
      setErrorMsg(err instanceof Error ? err.message : 'Unable to resend OTP.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyLoginOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpConfirmation || busy) return;

    setErrorMsg('');
    setInfoMsg('');
    setBusy(true);
    try {
      await verifyPhoneOtp(otpConfirmation, otpCode);
      setInfoMsg('Mobile OTP verified! Loading your farm workspace...');
      await routeAfterFirebaseAuth(otpSentToE164);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Incorrect OTP. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (busy) return;
    setErrorMsg('');
    setInfoMsg('');
    setBusy(true);
    try {
      if (!auth.currentUser) {
        await signInWithGoogleForApp();
      }
      if (!auth.currentUser) {
        setErrorMsg('Google sign-in was cancelled.');
        return;
      }

      if (mode === 'register') {
        const cleanName = farmerName.trim();
        const formatted = formatE164Phone(countryCode, mobileNumber);
        const cleanVillage = village.trim();
        if (cleanName.length >= 2 && formatted.valid && cleanVillage.length >= 2) {
          await saveFarmerProfileToDb(cleanName, formatted.e164, cleanVillage);
          return;
        }
      }

      await routeAfterFirebaseAuth();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to sign in with Google.');
    } finally {
      setBusy(false);
    }
  };

  const handleContinueSignedIn = async () => {
    if (busy) return;
    setErrorMsg('');
    setBusy(true);
    try {
      await routeAfterFirebaseAuth();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to open dashboard.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;

    setErrorMsg('');
    setInfoMsg('');

    const cleanName = farmerName.trim();
    const cleanVillage = village.trim();
    const verifiedPhone = auth.currentUser?.phoneNumber ?? '';

    if (cleanName.length < 2 || cleanName.length > 100) {
      setErrorMsg('Please enter your full farmer name (2 to 100 characters).');
      return;
    }

    const formatted = verifiedPhone
      ? { valid: true, e164: verifiedPhone }
      : formatE164Phone(countryCode, mobileNumber);

    if (!formatted.valid) {
      setErrorMsg(formatted.error || 'Please enter a valid mobile number.');
      return;
    }

    if (cleanVillage.length < 2 || cleanVillage.length > 120) {
      setErrorMsg('Please enter your village or farm location.');
      return;
    }

    // If user is already authenticated (via OTP or Google), save profile immediately
    if (auth.currentUser) {
      setBusy(true);
      try {
        await saveFarmerProfileToDb(cleanName, formatted.e164, cleanVillage);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to complete registration.');
      } finally {
        setBusy(false);
      }
      return;
    }

    // Otherwise send a real Firebase SMS OTP to verify this registration mobile number
    if (!otpConfirmation) {
      if (resendCooldown > 0) return;
      setErrorCode('');
      setBusy(true);
      try {
        const confirmation = await sendPhoneOtp(
          formatted.e164,
          'firebase-recaptcha-container',
          useVisibleCaptcha ? 'normal' : 'invisible',
        );
        setOtpConfirmation(confirmation);
        setOtpSentToE164(formatted.e164);
        setOtpCode('');
        setResendCooldown(RESEND_COOLDOWN_SECONDS);
        setInfoMsg(
          `OTP sent via SMS to ${maskPhoneNumber(formatted.e164)}. Enter the 6-digit code below to complete registration.`,
        );
      } catch (err) {
        const code = err instanceof PhoneAuthError ? err.code : '';
        setErrorCode(code);
        if (
          code === 'auth/captcha-check-failed' ||
          code === 'auth/invalid-app-credential' ||
          code === 'auth/missing-app-credential'
        ) {
          setUseVisibleCaptcha(true);
        }
        setErrorMsg(err instanceof Error ? err.message : 'Unable to send SMS OTP.');
      } finally {
        setBusy(false);
      }
      return;
    }

    // Verify OTP and save farmer registration
    setBusy(true);
    try {
      const user = await verifyPhoneOtp(otpConfirmation, otpCode);
      await saveFarmerProfileToDb(cleanName, user.phoneNumber || otpSentToE164, cleanVillage);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const sessionPhone = auth.currentUser?.phoneNumber || existingFarmer?.mobileNumber || '';
  const sessionEmail = auth.currentUser?.email || '';

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-slate-50 py-12 px-6">
      <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-5 space-y-6">
          <div>
            <p className="text-xs font-semibold text-emerald-700 mb-2">
              Farmer Portal · Save Water, Grow Better!
            </p>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance] mb-3">
              {mode === 'register'
                ? 'Register your farm for automated irrigation alerts'
                : 'Sign in with your mobile number via SMS OTP'}
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Verify your personal mobile number using Firebase Phone Authentication to receive
              automatic SMS reminders, browser notifications, Google Chat updates, and audible
              watering alarms.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <MessageSquare className="w-5 h-5 text-sky-700 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold text-slate-900">Real SMS OTP &amp; Alerts</div>
                <div className="text-xs text-slate-600 mt-0.5">
                  {smsGatewayStatus
                    ? `${smsGatewayStatus.provider} active for watering reminders, with Firebase Phone OTP login.`
                    : 'Firebase SMS OTP verification and automatic irrigation alert pipeline ready.'}
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3 pt-3 border-t border-slate-100">
              <Volume2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  Browser &amp; Alarm Notifications
                </div>
                <div className="text-xs text-slate-600 mt-0.5">
                  Live countdown timers trigger device alerts and chimes when watering time arrives.
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3 pt-3 border-t border-slate-100">
              <ShieldCheck className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold text-slate-900">Verified Farm Storage</div>
                <div className="text-xs text-slate-600 mt-0.5">
                  Your crop schedules and mobile preferences are securely saved in Cloud SQL.
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          <div className="flex items-center gap-2 p-1 bg-slate-100 rounded-lg mb-6 w-fit">
            <button
              type="button"
              onClick={() => handleTabSwitch('farmer-login')}
              className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'login'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Farmer Login
            </button>
            <button
              type="button"
              onClick={() => handleTabSwitch('farmer-register')}
              className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'register'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Farmer Registration
            </button>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800 space-y-2"
            >
              <p>{errorMsg}</p>
              {errorCode === 'auth/operation-not-allowed' && (
                <a
                  href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block text-xs font-semibold text-red-900 underline"
                >
                  Open Firebase Console → Enable Phone Sign-in Provider
                </a>
              )}
              {(errorCode === 'auth/billing-not-enabled' || errorCode === 'auth/quota-exceeded') && (
                <a
                  href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/usage`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block text-xs font-semibold text-red-900 underline"
                >
                  Open Firebase Console → Usage &amp; Billing
                </a>
              )}
              {(errorCode === 'auth/region-not-allowed' || errorCode === 'auth/sms-region-blocked') && (
                <a
                  href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/settings`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block text-xs font-semibold text-red-900 underline"
                >
                  Open Firebase Console → SMS Region Policy
                </a>
              )}
            </div>
          )}

          {infoMsg && (
            <div
              role="status"
              className="mb-5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900"
            >
              {infoMsg}
            </div>
          )}

          {/* Dedicated container for Firebase reCAPTCHA (invisible or visible fallback) */}
          <div
            id="firebase-recaptcha-container"
            className={useVisibleCaptcha ? 'mb-4 flex justify-center min-h-[78px]' : ''}
          />

          {!isSignedIn && !otpConfirmation && (
            <label className="mb-4 flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={useVisibleCaptcha}
                onChange={(e) => {
                  clearRecaptchaVerifier();
                  setUseVisibleCaptcha(e.target.checked);
                }}
                className="accent-emerald-700"
              />
              Use visible reCAPTCHA checkbox (recommended on mobile browsers if SMS fails)
            </label>
          )}

          {mode === 'register' ? (
            <form onSubmit={handleRegisterSubmit} className="space-y-5">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Farmer Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    disabled={Boolean(otpConfirmation)}
                    value={farmerName}
                    onChange={(e) => setFarmerName(e.target.value)}
                    placeholder="e.g., Ramesh Kumar"
                    className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 disabled:bg-slate-50"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-sm font-medium text-slate-700">
                    Mobile Number (OTP Verified &amp; SMS Alerts)
                  </label>
                  {auth.currentUser?.phoneNumber && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      OTP Verified
                    </span>
                  )}
                </div>

                {auth.currentUser?.phoneNumber ? (
                  <div className="relative">
                    <Phone className="w-4 h-4 text-emerald-700 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      readOnly
                      value={auth.currentUser.phoneNumber}
                      className="w-full pl-10 pr-4 py-2.5 text-sm font-mono bg-emerald-50/50 border border-emerald-200 rounded-lg text-slate-900"
                    />
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <select
                      aria-label="Country Code"
                      value={countryCode}
                      disabled={Boolean(otpConfirmation)}
                      onChange={(e) => setCountryCode(e.target.value)}
                      className="px-2.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600 disabled:bg-slate-50 shrink-0"
                    >
                      {COUNTRY_CODES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <div className="relative flex-1 min-w-0">
                      <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="tel"
                        required
                        disabled={Boolean(otpConfirmation)}
                        value={mobileNumber}
                        onChange={(e) => setMobileNumber(e.target.value)}
                        placeholder={countryCode === '+91' ? '98765 43210' : 'Mobile number'}
                        className="w-full pl-10 pr-4 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 disabled:bg-slate-50"
                      />
                    </div>
                  </div>
                )}
                <p className="text-xs text-slate-500 mt-1">
                  Enter your personal mobile number to receive a real Firebase SMS OTP.
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Village / Location
                </label>
                <div className="relative">
                  <MapPin className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    disabled={Boolean(otpConfirmation)}
                    value={village}
                    onChange={(e) => setVillage(e.target.value)}
                    placeholder="e.g., Nashik, Maharashtra"
                    className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 disabled:bg-slate-50"
                  />
                </div>
              </div>

              {otpConfirmation && !auth.currentUser && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="reg-otp-input"
                      className="text-sm font-semibold text-slate-900"
                    >
                      Enter 6-Digit SMS OTP
                    </label>
                    <button
                      type="button"
                      onClick={resetOtpFlow}
                      className="text-xs font-semibold text-sky-700 hover:underline cursor-pointer"
                    >
                      Change Details
                    </button>
                  </div>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="reg-otp-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="123456"
                      className="w-full pl-10 pr-4 py-2.5 text-base font-mono tracking-[0.25em] border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500 font-mono tabular-nums">
                      Sent to {maskPhoneNumber(otpSentToE164)}
                    </span>
                    <button
                      type="button"
                      disabled={busy || resendCooldown > 0}
                      onClick={() => void handleResendOtp()}
                      className="inline-flex items-center gap-1 font-semibold text-emerald-700 disabled:text-slate-400 hover:underline cursor-pointer disabled:cursor-not-allowed font-mono tabular-nums"
                    >
                      <RefreshCw className="w-3 h-3" />
                      {resendCooldown > 0 ? `Resend OTP in ${resendCooldown}s` : 'Resend OTP'}
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-3 px-5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {busy
                  ? 'Processing...'
                  : auth.currentUser
                    ? 'Save Registration & Open Dashboard'
                    : otpConfirmation
                      ? 'Verify OTP & Complete Registration'
                      : 'Send OTP'}
              </button>

              {!isSignedIn && !otpConfirmation && (
                <>
                  <div className="relative flex items-center py-1">
                    <div className="flex-grow border-t border-slate-200" />
                    <span className="shrink mx-3 text-xs text-slate-400 uppercase">or</span>
                    <div className="flex-grow border-t border-slate-200" />
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleGoogleSignIn()}
                    className="w-full py-2.5 px-4 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors cursor-pointer"
                  >
                    Register with Google Account
                  </button>
                </>
              )}
            </form>
          ) : isSignedIn ? (
            <div className="space-y-5">
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-bold text-emerald-900">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  Authenticated Session Active
                </div>
                <p className="text-xs text-emerald-800">
                  {sessionPhone
                    ? `Signed in with verified mobile: ${sessionPhone}`
                    : `Signed in as ${sessionEmail}`}
                </p>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleContinueSignedIn()}
                className="w-full py-3 px-5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {busy ? 'Loading Dashboard...' : 'Continue to Farmer Dashboard'}
              </button>
            </div>
          ) : !otpConfirmation ? (
            <form onSubmit={handleSendLoginOtp} className="space-y-5">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Mobile Number
                </label>
                <div className="flex gap-2">
                  <select
                    aria-label="Country Code"
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    className="px-2.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600 shrink-0"
                  >
                    {COUNTRY_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <div className="relative flex-1 min-w-0">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      required
                      value={loginMobile}
                      onChange={(e) => setLoginMobile(e.target.value)}
                      placeholder={countryCode === '+91' ? '98765 43210' : 'Enter mobile number'}
                      className="w-full pl-10 pr-4 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                    />
                  </div>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Enter your personal mobile number. Firebase will send a real SMS verification
                  code.
                </p>
              </div>

              <button
                type="submit"
                disabled={busy || resendCooldown > 0}
                className="w-full py-3 px-5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {busy
                  ? 'Sending SMS OTP...'
                  : resendCooldown > 0
                    ? `Wait ${resendCooldown}s before requesting again`
                    : 'Send OTP'}
              </button>

              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-slate-200" />
                <span className="shrink mx-3 text-xs text-slate-400 uppercase">or</span>
                <div className="flex-grow border-t border-slate-200" />
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGoogleSignIn()}
                className="w-full py-2.5 px-4 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors cursor-pointer"
              >
                Sign in with Google
              </button>

              <p className="text-xs text-slate-500 text-center">
                New to Aqua Alert?{' '}
                <button
                  type="button"
                  onClick={() => handleTabSwitch('farmer-register')}
                  className="font-semibold text-emerald-700 hover:underline cursor-pointer"
                >
                  Register as a Farmer
                </button>
              </p>
            </form>
          ) : (
            <form onSubmit={handleVerifyLoginOtp} className="space-y-5">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div className="text-xs text-slate-600">
                  Verifying mobile:{' '}
                  <span className="font-mono font-semibold text-slate-900">{otpSentToE164}</span>
                </div>
                <button
                  type="button"
                  onClick={resetOtpFlow}
                  className="text-xs font-semibold text-sky-700 hover:underline cursor-pointer"
                >
                  Change Number
                </button>
              </div>

              <div>
                <label htmlFor="login-otp-input" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Enter 6-Digit SMS OTP
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="login-otp-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                    autoFocus
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    className="w-full pl-10 pr-4 py-2.5 text-base font-mono tracking-[0.25em] border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy || otpCode.length !== 6}
                className="w-full py-3 px-5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {busy ? 'Verifying OTP...' : 'Verify OTP & Sign In'}
              </button>

              <div className="flex items-center justify-between text-xs pt-1">
                <span className="text-slate-500">Didn&apos;t receive the SMS?</span>
                <button
                  type="button"
                  disabled={busy || resendCooldown > 0}
                  onClick={() => void handleResendOtp()}
                  className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 disabled:text-slate-400 hover:underline cursor-pointer disabled:cursor-not-allowed font-mono tabular-nums"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {resendCooldown > 0 ? `Resend OTP in ${resendCooldown}s` : 'Resend OTP'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
