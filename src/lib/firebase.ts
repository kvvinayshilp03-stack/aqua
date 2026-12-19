import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  type ConfirmationResult,
  getAuth,
  GoogleAuthProvider,
  RecaptchaVerifier,
  setPersistence,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'kvvinayshilp03@gmail.com';
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;

export const SCOPES = [
  'https://www.googleapis.com/auth/chat.spaces.readonly',
  'https://www.googleapis.com/auth/chat.spaces.create',
  'https://www.googleapis.com/auth/chat.spaces',
  'https://www.googleapis.com/auth/chat.messages.readonly',
  'https://www.googleapis.com/auth/chat.messages.create',
  'https://www.googleapis.com/auth/chat.messages',
  'https://www.googleapis.com/auth/chat.memberships.readonly',
];

export interface CountryCodeOption {
  code: string;
  label: string;
}

export const COUNTRY_CODES: CountryCodeOption[] = [
  { code: '+91', label: 'India (+91)' },
  { code: '+1', label: 'USA / Canada (+1)' },
  { code: '+44', label: 'United Kingdom (+44)' },
  { code: '+61', label: 'Australia (+61)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+65', label: 'Singapore (+65)' },
  { code: '+60', label: 'Malaysia (+60)' },
  { code: '+94', label: 'Sri Lanka (+94)' },
  { code: '+977', label: 'Nepal (+977)' },
  { code: '+880', label: 'Bangladesh (+880)' },
  { code: '+49', label: 'Germany (+49)' },
  { code: '+33', label: 'France (+33)' },
  { code: '+81', label: 'Japan (+81)' },
];

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
auth.useDeviceLanguage();
void setPersistence(auth, browserLocalPersistence).catch(() => {});

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const googleChatProvider = new GoogleAuthProvider();
googleChatProvider.setCustomParameters({ prompt: 'consent select_account' });
for (const scope of SCOPES) {
  googleChatProvider.addScope(scope);
}

// Access token cached strictly in memory (never localStorage or sessionStorage)
let cachedChatAccessToken: string | null = null;

export function getChatAccessToken(): string | null {
  return cachedChatAccessToken;
}

export function clearChatAccessToken(): void {
  cachedChatAccessToken = null;
}

export async function signInWithGoogleForApp(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    cachedChatAccessToken = credential.accessToken;
  }
  return result.user;
}

export async function connectGoogleChat(): Promise<{ user: User; accessToken: string }> {
  const result = await signInWithPopup(auth, googleChatProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Could not obtain Google Chat access token. Please allow pop-ups and try again.');
  }
  cachedChatAccessToken = credential.accessToken;
  return { user: result.user, accessToken: credential.accessToken };
}

export function formatE164Phone(
  countryCode: string,
  rawLocal: string,
): { valid: boolean; e164: string; error?: string } {
  const cleanCode = countryCode.startsWith('+') ? countryCode : `+${countryCode}`;
  const trimmed = rawLocal.trim();

  // If user pasted full E.164 with '+' directly, validate that full number
  if (trimmed.startsWith('+')) {
    const digitsOnly = trimmed.replace(/[^\d]/g, '');
    if (digitsOnly.length < 8 || digitsOnly.length > 15) {
      return {
        valid: false,
        e164: '',
        error: 'Please enter a valid mobile number with country code.',
      };
    }
    return { valid: true, e164: `+${digitsOnly}` };
  }

  let digits = trimmed.replace(/\D/g, '');
  const codeDigits = cleanCode.replace(/\D/g, '');

  // Strip accidental duplicated country code or leading trunk zero
  if (digits.startsWith(codeDigits) && digits.length > codeDigits.length + 6) {
    digits = digits.slice(codeDigits.length);
  }
  if (digits.startsWith('0') && digits.length >= 10) {
    digits = digits.replace(/^0+/, '');
  }

  if (cleanCode === '+91') {
    if (!/^[6-9]\d{9}$/.test(digits)) {
      return {
        valid: false,
        e164: '',
        error: 'Please enter a valid 10-digit Indian mobile number.',
      };
    }
    return { valid: true, e164: `+91${digits}` };
  }

  if (digits.length < 6 || digits.length > 14) {
    return {
      valid: false,
      e164: '',
      error: 'Please enter a valid mobile number (6 to 14 digits).',
    };
  }

  const combined = `+${codeDigits}${digits}`;
  if (!/^\+[1-9]\d{7,14}$/.test(combined)) {
    return {
      valid: false,
      e164: '',
      error: 'Invalid phone number format.',
    };
  }
  return { valid: true, e164: combined };
}

export function maskPhoneNumber(e164: string): string {
  if (e164.length <= 6) return e164;
  return `${e164.slice(0, 4)}••••${e164.slice(-4)}`;
}

let activeRecaptchaVerifier: RecaptchaVerifier | null = null;

export function clearRecaptchaVerifier(containerId = 'firebase-recaptcha-container'): void {
  if (activeRecaptchaVerifier) {
    try {
      activeRecaptchaVerifier.clear();
    } catch {
      // ignore cleanup errors if DOM element was unmounted
    }
    activeRecaptchaVerifier = null;
  }
  if (typeof document !== 'undefined') {
    const el = document.getElementById(containerId);
    if (el) {
      el.innerHTML = '';
    }
  }
}

export class PhoneAuthError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = 'PhoneAuthError';
    this.code = code;
  }
}

function mapFirebasePhoneError(err: unknown): PhoneAuthError {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';

  const suffix = code ? ` (${code})` : '';

  switch (code) {
    case 'auth/operation-not-allowed':
      return new PhoneAuthError(
        `Phone sign-in is disabled in Firebase Console for project "${FIREBASE_PROJECT_ID}". Open Authentication → Sign-in method → Phone, enable it, and save.${suffix}`,
        code,
      );
    case 'auth/billing-not-enabled':
      return new PhoneAuthError(
        `Firebase requires the Blaze (pay-as-you-go) billing plan on project "${FIREBASE_PROJECT_ID}" to send real SMS OTPs. Enable billing in Firebase Console → Usage and billing.${suffix}`,
        code,
      );
    case 'auth/region-not-allowed':
    case 'auth/sms-region-blocked':
      return new PhoneAuthError(
        `SMS delivery to this country code is blocked by your Firebase SMS region policy. Allow India (+91) under Authentication → Settings → SMS region policy.${suffix}`,
        code,
      );
    case 'auth/invalid-phone-number':
      return new PhoneAuthError(
        `Invalid mobile number format. Check the country code and mobile digits.${suffix}`,
        code,
      );
    case 'auth/missing-phone-number':
      return new PhoneAuthError(`Please enter your mobile number.${suffix}`, code);
    case 'auth/too-many-requests':
      return new PhoneAuthError(
        `Too many OTP requests right now. Please wait a few minutes before retrying.${suffix}`,
        code,
      );
    case 'auth/quota-exceeded':
      return new PhoneAuthError(
        `SMS OTP quota exceeded on Firebase. Check Firebase Authentication SMS quota/billing.${suffix}`,
        code,
      );
    case 'auth/unauthorized-domain':
      return new PhoneAuthError(
        `This website domain is not listed in Firebase Console → Authentication → Settings → Authorized domains.${suffix}`,
        code,
      );
    case 'auth/captcha-check-failed':
    case 'auth/invalid-app-credential':
    case 'auth/missing-app-credential':
    case 'auth/app-not-authorized':
      return new PhoneAuthError(
        `reCAPTCHA verification failed. Try switching to the visible "I'm not a robot" checkbox below or open the app in a standalone browser tab.${suffix}`,
        code,
      );
    case 'auth/invalid-verification-code':
      return new PhoneAuthError(
        `Incorrect OTP entered. Please check your SMS inbox and try again.${suffix}`,
        code,
      );
    case 'auth/code-expired':
    case 'auth/session-expired':
      return new PhoneAuthError(
        `OTP has expired. Please request a new OTP.${suffix}`,
        code,
      );
    case 'auth/network-request-failed':
      return new PhoneAuthError(
        `Network error while contacting Firebase. Check your internet connection and retry.${suffix}`,
        code,
      );
    default:
      return new PhoneAuthError(
        `${err instanceof Error ? err.message : 'Phone authentication failed. Please try again.'}${suffix}`,
        code || 'auth/unknown',
      );
  }
}

export async function sendPhoneOtp(
  phoneE164: string,
  containerId = 'firebase-recaptcha-container',
  size: 'invisible' | 'normal' = 'invisible',
): Promise<ConfirmationResult> {
  clearRecaptchaVerifier(containerId);

  const host =
    typeof document !== 'undefined' ? document.getElementById(containerId) : null;
  if (!host) {
    throw new PhoneAuthError(
      'reCAPTCHA container is not ready. Please try again.',
      'auth/container-missing',
    );
  }

  // Always mount RecaptchaVerifier on a fresh child node to avoid duplicate-render errors
  const freshNode = document.createElement('div');
  freshNode.id = `recaptcha-widget-${Date.now()}`;
  host.appendChild(freshNode);

  try {
    activeRecaptchaVerifier = new RecaptchaVerifier(auth, freshNode, {
      size,
      callback: () => {},
      'expired-callback': () => {
        clearRecaptchaVerifier(containerId);
      },
    });
    await activeRecaptchaVerifier.render();
    return await signInWithPhoneNumber(auth, phoneE164, activeRecaptchaVerifier);
  } catch (err) {
    clearRecaptchaVerifier(containerId);
    throw mapFirebasePhoneError(err);
  }
}

export async function verifyPhoneOtp(
  confirmationResult: ConfirmationResult,
  otpCode: string,
): Promise<User> {
  const cleanOtp = otpCode.replace(/\D/g, '');
  if (!/^\d{6}$/.test(cleanOtp)) {
    throw new PhoneAuthError(
      'Please enter the 6-digit OTP sent to your mobile.',
      'auth/invalid-verification-code',
    );
  }
  try {
    const credential = await confirmationResult.confirm(cleanOtp);
    clearRecaptchaVerifier();
    return credential.user;
  } catch (err) {
    throw mapFirebasePhoneError(err);
  }
}

export type { ConfirmationResult };

export async function signOutApp(): Promise<void> {
  clearChatAccessToken();
  clearRecaptchaVerifier();
  await signOut(auth);
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('User must be signed in.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}

export function createSafeId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'id';
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${cleanPrefix}_${rand}`;
}
