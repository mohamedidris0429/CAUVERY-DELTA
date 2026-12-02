import { getMessaging, getToken, isSupported, onMessage, type MessagePayload } from 'firebase/messaging';
import { app } from './firebase.ts';
import { saveUserFcmToken } from '../services/firestoreMobility.ts';

export interface FcmRegistrationResult {
  configured: boolean;
  registered: boolean;
  token?: string;
  reason?: string;
}

export function isWebPushConfigured(): boolean {
  return Boolean((import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined)?.trim());
}

export async function registerWebPushToken(uid: string): Promise<FcmRegistrationResult> {
  const vapidKey = (import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined)?.trim();
  if (!vapidKey) {
    return {
      configured: false,
      registered: false,
      reason:
        'Web Push is NOT_CONFIGURED (VITE_FIREBASE_VAPID_KEY is unset). In-app notifications remain active.',
    };
  }

  if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator)) {
    return {
      configured: true,
      registered: false,
      reason: 'Browser notifications or service workers are not supported in this environment.',
    };
  }

  const supported = await isSupported().catch(() => false);
  if (!supported) {
    return {
      configured: true,
      registered: false,
      reason: 'Firebase Cloud Messaging is not supported in this browser context.',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      configured: true,
      registered: false,
      reason: 'Browser notification permission was denied or dismissed.',
    };
  }

  try {
    const swRegistration = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
    const messaging = getMessaging(app);
    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swRegistration,
    });
    if (!token) {
      return {
        configured: true,
        registered: false,
        reason: 'FCM did not return a registration token.',
      };
    }
    await saveUserFcmToken(uid, token);
    return {
      configured: true,
      registered: true,
      token,
    };
  } catch (err) {
    return {
      configured: true,
      registered: false,
      reason: err instanceof Error ? err.message : 'Failed to register FCM token.',
    };
  }
}

export async function subscribeForegroundFcm(
  onPayload: (payload: MessagePayload) => void
): Promise<() => void> {
  const vapidKey = (import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined)?.trim();
  if (!vapidKey || typeof window === 'undefined') {
    return () => {};
  }
  const supported = await isSupported().catch(() => false);
  if (!supported) return () => {};
  try {
    const messaging = getMessaging(app);
    return onMessage(messaging, onPayload);
  } catch {
    return () => {};
  }
}
