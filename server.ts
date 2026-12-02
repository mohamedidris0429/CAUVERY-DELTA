import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  findNearestDeltaLocation,
  getCauveryCoverageReport,
  isWithinCauveryDelta,
  searchCauveryLocations,
} from './src/data/cauveryDeltaLocations.ts';
import {
  calculateFareBreakdown,
  DEFAULT_FARE_SETTINGS,
  getFareConfigKey,
} from './src/lib/fareEngine.ts';
import type { CauveryDistrict, ServiceType, VehicleType } from './src/types/mobility.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const firebaseAppletConfig = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8')
) as { projectId: string; firestoreDatabaseId: string };

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseAppletConfig.projectId });

const isFirebaseAdminIamEnabled =
  String(process.env.FIREBASE_ADMIN_IAM_ENABLED || '').trim().toLowerCase() === 'true';

function getRazorpayConfig() {
  const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  return {
    keyId,
    keySecret,
    webhookSecret,
    configured: Boolean(keyId && keySecret && webhookSecret),
  };
}

function getTwilioConfig() {
  const sid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const token = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const fromNumber = (process.env.TWILIO_FROM_NUMBER || '').trim();
  return {
    sid,
    token,
    fromNumber,
    configured: Boolean(sid && token && fromNumber),
  };
}

function isVapidConfigured(): boolean {
  return Boolean((process.env.VITE_FIREBASE_VAPID_KEY || '').trim());
}

function getAdminFirestoreDb() {
  if (!isFirebaseAdminIamEnabled) return null;
  return getFirestore(adminApp, firebaseAppletConfig.firestoreDatabaseId);
}

async function requireFirebaseAuth(req: Request, res: Response): Promise<DecodedIdToken | null> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({ error: 'Missing Authorization Bearer Firebase ID token.' });
    return null;
  }
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(match[1].trim());
    return decoded;
  } catch {
    res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
    return null;
  }
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// --- Phase 2: Persistent Server-Side Scheduled Rides Registry & Reminder Ticker ---
interface ScheduledRideJob {
  rideId: string;
  customerId: string;
  scheduledTimeIso: string;
  serviceType: ServiceType;
  vehicleType: VehicleType;
  pickupLabel: string;
  dropoffLabel: string;
  fcmToken?: string;
  reminderSent: boolean;
  activated: boolean;
  createdAtIso: string;
  updatedAtIso: string;
}

const CACHE_DIR = path.resolve(__dirname, '.gmp_cache');
const SCHEDULE_FILE = path.join(CACHE_DIR, 'scheduled-rides.json');
const scheduledJobs = new Map<string, ScheduledRideJob>();
const verifiedRazorpayPayments = new Map<string, { orderId: string; uid: string; amountInr?: number; verifiedAtIso: string }>();

function loadScheduledJobs(): void {
  try {
    if (!fs.existsSync(SCHEDULE_FILE)) return;
    const raw = fs.readFileSync(SCHEDULE_FILE, 'utf8');
    const arr = JSON.parse(raw) as ScheduledRideJob[];
    if (Array.isArray(arr)) {
      for (const job of arr) {
        if (job && typeof job.rideId === 'string') {
          scheduledJobs.set(job.rideId, job);
        }
      }
    }
  } catch {
    // Ignore malformed cache on boot
  }
}

function persistScheduledJobs(): void {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(SCHEDULE_FILE, JSON.stringify(Array.from(scheduledJobs.values()), null, 2));
  } catch {
    // Non-fatal persistence warning
  }
}

async function processScheduledJobsTick(): Promise<void> {
  const now = Date.now();
  let dirty = false;
  const adminDb = getAdminFirestoreDb();

  for (const job of scheduledJobs.values()) {
    const targetMs = Date.parse(job.scheduledTimeIso);
    if (!Number.isFinite(targetMs)) continue;

    // 15-minute pickup reminder trigger
    if (!job.reminderSent && now >= targetMs - 15 * 60 * 1000 && now < targetMs + 60 * 60 * 1000) {
      job.reminderSent = true;
      job.updatedAtIso = new Date().toISOString();
      dirty = true;
      if (adminDb) {
        try {
          await adminDb.collection('users').doc(job.customerId).collection('notifications').add({
            userId: job.customerId,
            title: 'Scheduled Ride Reminder',
            body: `Your ${job.vehicleType} pickup at ${job.pickupLabel} is scheduled within 15 minutes.`,
            type: 'RIDE',
            rideId: job.rideId,
            read: false,
            createdAt: FieldValue.serverTimestamp(),
          });
          if (job.fcmToken) {
            await getMessaging(adminApp).send({
              token: job.fcmToken,
              notification: {
                title: 'Cauvery Delta Ride Reminder',
                body: `Pickup at ${job.pickupLabel} starts soon.`,
              },
              data: { rideId: job.rideId },
            });
          }
        } catch {
          // Starter Tier IAM or token expiry
        }
      }
    }

    // T-0 automatic dispatch activation
    if (!job.activated && now >= targetMs) {
      job.activated = true;
      job.updatedAtIso = new Date().toISOString();
      dirty = true;
      if (adminDb) {
        try {
          await adminDb.collection('rides').doc(job.rideId).update({
            status: 'SEARCHING_DRIVER',
            updatedAt: FieldValue.serverTimestamp(),
          });
        } catch {
          // Starter Tier IAM guard
        }
      }
    }
  }

  if (dirty) persistScheduledJobs();
}

function getGenAIClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractInteractionText(interaction: unknown): string {
  const obj = interaction as {
    outputs?: Array<{ type?: string; text?: string }>;
    steps?: Array<{
      type?: string;
      content?: Array<{ type?: string; text?: string }>;
    }>;
  };
  let text = '';
  if (Array.isArray(obj.steps)) {
    for (const step of obj.steps) {
      if (step.type === 'model_output' && Array.isArray(step.content)) {
        for (const item of step.content) {
          if (item.type === 'text' && typeof item.text === 'string') {
            text += item.text;
          }
        }
      }
    }
  }
  if (!text && Array.isArray(obj.outputs)) {
    for (const out of obj.outputs) {
      if (out.type === 'text' && typeof out.text === 'string') {
        text += out.text;
      }
    }
  }
  return text;
}

async function startServer() {
  loadScheduledJobs();
  setInterval(() => {
    void processScheduledJobsTick();
  }, 15000);

  const app = express();

  // Optional CORS allowlist for separate web subdomains and Capacitor WebViews
  const configuredOrigins = new Set(
    (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      const isCapacitorOrLocal =
        origin === 'capacitor://localhost' ||
        origin === 'http://localhost' ||
        origin === 'https://localhost' ||
        origin.startsWith('http://localhost:') ||
        origin.startsWith('http://127.0.0.1:');
      if (isCapacitorOrLocal || configuredOrigins.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  // --- Health & GIS Endpoints ---
  app.get('/api/health', (_req: Request, res: Response) => {
    const razorpay = getRazorpayConfig();
    const twilio = getTwilioConfig();
    const vapidConfigured = isVapidConfigured();
    res.json({
      status: 'ok',
      service: 'cauvery-delta-mobility',
      region: 'Core Cauvery Delta (Thanjavur, Tiruvarur, Nagapattinam, Mayiladuthurai)',
      geminiConfigured: Boolean(getGenAIClient()),
      cashPaymentsEnabled: true,
      razorpayConfigured: razorpay.configured,
      fcmVapidConfigured: vapidConfigured,
      twilioSmsConfigured: twilio.configured,
      firebaseAdminIamEnabled: isFirebaseAdminIamEnabled,
      integrations: {
        cashPayments: { enabled: true, status: 'ACTIVE' },
        razorpayUpi: {
          configured: razorpay.configured,
          status: razorpay.configured ? 'CONFIGURED' : 'NOT_CONFIGURED',
        },
        twilioSms: {
          configured: twilio.configured,
          status: twilio.configured ? 'CONFIGURED' : 'NOT_CONFIGURED',
        },
        fcmWebPush: {
          vapidConfigured,
          serverDispatchEnabled: isFirebaseAdminIamEnabled,
          status: vapidConfigured && isFirebaseAdminIamEnabled ? 'CONFIGURED' : 'NOT_CONFIGURED',
        },
        firebaseAdminIam: {
          enabled: isFirebaseAdminIamEnabled,
          status: isFirebaseAdminIamEnabled ? 'ENABLED' : 'DISABLED',
        },
      },
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/locations/search', (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const districtParam = typeof req.query.district === 'string' ? req.query.district : 'ALL';
    const validDistricts = ['ALL', 'Thanjavur', 'Tiruvarur', 'Nagapattinam', 'Mayiladuthurai'];
    const districtFilter = validDistricts.includes(districtParam)
      ? (districtParam as CauveryDistrict | 'ALL')
      : 'ALL';

    const results = searchCauveryLocations(q, districtFilter).slice(0, 40);
    res.json({
      query: q,
      district: districtFilter,
      count: results.length,
      results,
    });
  });

  app.get('/api/locations/reverse', (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid numeric lat and lng query parameters are required.' });
      return;
    }
    const nearest = findNearestDeltaLocation(lat, lng);
    const withinDelta = isWithinCauveryDelta(lat, lng);
    res.json({
      lat,
      lng,
      withinCoreCauveryDelta: withinDelta,
      nearest: nearest.location,
      distanceMeters: nearest.distanceMeters,
    });
  });

  app.get('/api/locations/coverage', (_req: Request, res: Response) => {
    res.json(getCauveryCoverageReport());
  });

  app.post('/api/fare/estimate', (req: Request, res: Response) => {
    const body = req.body as {
      serviceType?: string;
      vehicleType?: string;
      distanceMeters?: number;
      durationSeconds?: number;
      couponCode?: string;
    };
    const serviceType = body.serviceType as ServiceType;
    const vehicleType = body.vehicleType as VehicleType;
    if (
      (serviceType !== 'MENS_RIDES' && serviceType !== 'WOMEN_SAFETY_PLUS') ||
      (vehicleType !== 'GEAR_BIKE' && vehicleType !== 'SCOOTY')
    ) {
      res.status(400).json({
        error:
          'Strict service & vehicle constraint: serviceType must be MENS_RIDES or WOMEN_SAFETY_PLUS and vehicleType must be GEAR_BIKE or SCOOTY.',
      });
      return;
    }
    const distanceMeters = Number(body.distanceMeters);
    const durationSeconds = Number(body.durationSeconds);
    if (!Number.isFinite(distanceMeters) || distanceMeters <= 0 || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      res.status(400).json({ error: 'Valid positive road distanceMeters and durationSeconds are required.' });
      return;
    }
    const key = getFareConfigKey(serviceType, vehicleType);
    const config = DEFAULT_FARE_SETTINGS.find((s) => s.id === key) ?? DEFAULT_FARE_SETTINGS[0];
    const breakdown = calculateFareBreakdown(distanceMeters, durationSeconds, config);

    let discountInr = 0;
    const code = (body.couponCode || '').trim().toUpperCase();
    if (code === 'DELTA50' && breakdown.totalInr >= 60) {
      discountInr = Math.min(50, Math.round(breakdown.totalInr * 0.5));
    } else if (code === 'SAFETYPLUS' && serviceType === 'WOMEN_SAFETY_PLUS' && breakdown.totalInr >= 80) {
      discountInr = 30;
    } else if (code === 'FIRSTRIDE' && breakdown.totalInr >= 50) {
      discountInr = 40;
    }

    if (discountInr > 0) {
      breakdown.discountInr = discountInr;
      breakdown.totalInr = Math.max(config.minimumFareInr, breakdown.totalInr - discountInr);
    }

    res.json({ config, breakdown, appliedCoupon: discountInr > 0 ? code : null });
  });

  // --- Phase 2: Scheduled Rides Server Registry ---
  app.post('/api/rides/schedule', async (req: Request, res: Response) => {
    const authUser = await requireFirebaseAuth(req, res);
    if (!authUser) return;
    const body = req.body as {
      rideId?: string;
      scheduledTime?: string;
      serviceType?: ServiceType;
      vehicleType?: VehicleType;
      pickupLabel?: string;
      dropoffLabel?: string;
      fcmToken?: string;
    };
    if (
      !body.rideId ||
      !body.scheduledTime ||
      (body.serviceType !== 'MENS_RIDES' && body.serviceType !== 'WOMEN_SAFETY_PLUS') ||
      (body.vehicleType !== 'GEAR_BIKE' && body.vehicleType !== 'SCOOTY')
    ) {
      res.status(400).json({ error: 'Valid rideId, scheduledTime, serviceType, and vehicleType are required.' });
      return;
    }
    const parsedMs = Date.parse(body.scheduledTime);
    if (!Number.isFinite(parsedMs) || parsedMs <= Date.now() + 60 * 1000) {
      res.status(400).json({ error: 'Scheduled pickup time must be at least 2 minutes in the future.' });
      return;
    }
    const job: ScheduledRideJob = {
      rideId: body.rideId.slice(0, 128),
      customerId: authUser.uid,
      scheduledTimeIso: new Date(parsedMs).toISOString(),
      serviceType: body.serviceType,
      vehicleType: body.vehicleType,
      pickupLabel: (body.pickupLabel || 'Cauvery Delta Pickup').slice(0, 200),
      dropoffLabel: (body.dropoffLabel || 'Cauvery Delta Dropoff').slice(0, 200),
      fcmToken: typeof body.fcmToken === 'string' ? body.fcmToken.slice(0, 512) : undefined,
      reminderSent: false,
      activated: false,
      createdAtIso: new Date().toISOString(),
      updatedAtIso: new Date().toISOString(),
    };
    scheduledJobs.set(job.rideId, job);
    persistScheduledJobs();

    res.json({
      scheduled: true,
      job,
      serverBackgroundFirestoreWriteEnabled: isFirebaseAdminIamEnabled,
      note: isFirebaseAdminIamEnabled
        ? 'Server scheduler will automatically write reminders and transition ride status in Firestore.'
        : 'Server scheduler registered the timer & reminder window; closed-browser background Firestore updates require GCP IAM roles/datastore.user (FIREBASE_ADMIN_IAM_ENABLED=true). Open browser tabs also sync automatically.',
    });
  });

  app.get('/api/rides/schedule', async (req: Request, res: Response) => {
    const authUser = await requireFirebaseAuth(req, res);
    if (!authUser) return;
    const now = Date.now();
    const myJobs = Array.from(scheduledJobs.values())
      .filter((j) => j.customerId === authUser.uid)
      .map((j) => {
        const targetMs = Date.parse(j.scheduledTimeIso);
        return {
          ...j,
          reminderDue: Number.isFinite(targetMs) && now >= targetMs - 15 * 60 * 1000,
          dispatchDue: Number.isFinite(targetMs) && now >= targetMs,
        };
      });
    res.json({ jobs: myJobs, serverBackgroundFirestoreWriteEnabled: isFirebaseAdminIamEnabled });
  });

  app.delete('/api/rides/schedule/:rideId', async (req: Request, res: Response) => {
    const authUser = await requireFirebaseAuth(req, res);
    if (!authUser) return;
    const existing = scheduledJobs.get(req.params.rideId);
    if (!existing) {
      res.status(404).json({ error: 'Scheduled job not found.' });
      return;
    }
    if (existing.customerId !== authUser.uid) {
      res.status(403).json({ error: 'Not authorized to cancel this scheduled ride.' });
      return;
    }
    scheduledJobs.delete(req.params.rideId);
    persistScheduledJobs();
    res.json({ deleted: true, rideId: req.params.rideId });
  });

  // --- Phase 3: Proximity-Based Automatic Captain Matching Engine ---
  app.post('/api/dispatch/rank-captains', (req: Request, res: Response) => {
    const body = req.body as {
      pickupLat?: number;
      pickupLng?: number;
      serviceType?: ServiceType;
      vehicleType?: VehicleType;
      rejectedDriverIds?: string[];
      candidates?: Array<{
        driverId: string;
        lat: number;
        lng: number;
        vehicleType: VehicleType;
        womenSafetyPlusVerified: boolean;
        isOnline: boolean;
      }>;
    };

    const pickupLat = Number(body.pickupLat);
    const pickupLng = Number(body.pickupLng);
    if (!Number.isFinite(pickupLat) || !Number.isFinite(pickupLng)) {
      res.status(400).json({ error: 'Valid pickupLat and pickupLng are required.' });
      return;
    }
    if (
      (body.serviceType !== 'MENS_RIDES' && body.serviceType !== 'WOMEN_SAFETY_PLUS') ||
      (body.vehicleType !== 'GEAR_BIKE' && body.vehicleType !== 'SCOOTY')
    ) {
      res.status(400).json({ error: 'Invalid serviceType or vehicleType constraint.' });
      return;
    }

    const withinDelta = isWithinCauveryDelta(pickupLat, pickupLng);
    if (!withinDelta) {
      res.status(400).json({
        error: 'Pickup coordinates are outside Core Cauvery Delta service districts (Thanjavur, Tiruvarur, Nagapattinam, Mayiladuthurai).',
        pickupWithinDelta: false,
      });
      return;
    }

    const rejected = new Set(Array.isArray(body.rejectedDriverIds) ? body.rejectedDriverIds : []);
    const candidates = Array.isArray(body.candidates) ? body.candidates : [];

    const rankedCaptains = candidates
      .filter((c) => {
        if (!c || !c.isOnline) return false;
        if (rejected.has(c.driverId)) return false;
        if (c.vehicleType !== body.vehicleType) return false;
        if (body.serviceType === 'WOMEN_SAFETY_PLUS' && !c.womenSafetyPlusVerified) return false;
        return Number.isFinite(c.lat) && Number.isFinite(c.lng) && isWithinCauveryDelta(c.lat, c.lng);
      })
      .map((c) => {
        const distanceMeters = Math.round(haversineMeters(pickupLat, pickupLng, c.lat, c.lng));
        const etaMinutes = Math.max(1, Math.round(distanceMeters / 450));
        return {
          driverId: c.driverId,
          distanceMeters,
          etaMinutes,
          vehicleType: c.vehicleType,
          womenSafetyPlusVerified: c.womenSafetyPlusVerified,
        };
      })
      .sort((a, b) => a.distanceMeters - b.distanceMeters);

    res.json({
      pickupWithinDelta: true,
      totalCandidatesEvaluated: candidates.length,
      rankedCaptains,
    });
  });

  // --- Phase 4: Real Razorpay UPI Payment Gateway Integration (Optional; Honest 501 NOT_CONFIGURED when unset) ---
  app.get('/api/payment/config', (_req: Request, res: Response) => {
    const rzp = getRazorpayConfig();
    res.json({
      provider: 'RAZORPAY',
      status: rzp.configured ? 'CONFIGURED' : 'NOT_CONFIGURED',
      gatewayReady: rzp.configured,
      cashPaymentEnabled: true,
      keyIdConfigured: Boolean(rzp.keyId),
      keySecretConfigured: Boolean(rzp.keySecret),
      webhookSecretConfigured: Boolean(rzp.webhookSecret),
      publicKeyId: rzp.configured ? rzp.keyId : null,
      requiredEnvVars: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'],
    });
  });

  app.post('/api/payment/upi/create-order', async (req: Request, res: Response) => {
    const rzp = getRazorpayConfig();
    if (!rzp.configured) {
      res.status(501).json({
        status: 'NOT_CONFIGURED',
        code: 'NOT_CONFIGURED',
        gatewayConfigured: false,
        error:
          'UPI payment gateway is NOT_CONFIGURED. Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET to enable UPI orders. Cash payments remain active.',
        requiredEnvVars: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'],
      });
      return;
    }

    const authUser = await requireFirebaseAuth(req, res);
    if (!authUser) return;

    const { amountInr, receipt, notes } = req.body as {
      amountInr?: number;
      receipt?: string;
      notes?: Record<string, string>;
    };
    const amount = Number(amountInr);
    if (!Number.isFinite(amount) || amount < 1 || amount > 50000) {
      res.status(400).json({ error: 'amountInr must be between ₹1 and ₹50,000.' });
      return;
    }

    try {
      const credentials = Buffer.from(`${rzp.keyId}:${rzp.keySecret}`).toString('base64');
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${credentials}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: Math.round(amount * 100),
          currency: 'INR',
          receipt: (receipt || `cdm_${Date.now()}`).slice(0, 40),
          notes: {
            uid: authUser.uid,
            platform: 'cauvery-delta-mobility',
            ...(notes || {}),
          },
        }),
      });
      const rzpData = (await rzpRes.json()) as { id?: string; amount?: number; currency?: string; error?: { description?: string } };
      if (!rzpRes.ok || !rzpData.id) {
        res.status(502).json({
          gatewayConfigured: true,
          error: rzpData.error?.description || 'Razorpay order creation failed.',
        });
        return;
      }

      res.json({
        gatewayConfigured: true,
        provider: 'RAZORPAY',
        keyId: rzp.keyId,
        orderId: rzpData.id,
        amountPaise: rzpData.amount,
        currency: rzpData.currency || 'INR',
      });
    } catch (err) {
      res.status(502).json({
        gatewayConfigured: true,
        error: err instanceof Error ? err.message : 'Unable to reach Razorpay API.',
      });
    }
  });

  app.post('/api/payment/upi/verify-signature', async (req: Request, res: Response) => {
    const rzp = getRazorpayConfig();
    if (!rzp.configured) {
      res.status(501).json({
        status: 'NOT_CONFIGURED',
        code: 'NOT_CONFIGURED',
        verified: false,
        gatewayConfigured: false,
        error:
          'UPI signature verification is NOT_CONFIGURED. Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET.',
        requiredEnvVars: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'],
      });
      return;
    }

    const authUser = await requireFirebaseAuth(req, res);
    if (!authUser) return;

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, amountInr } = req.body as {
      razorpay_order_id?: string;
      razorpay_payment_id?: string;
      razorpay_signature?: string;
      amountInr?: number;
    };

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      res.status(400).json({ verified: false, error: 'Missing razorpay_order_id, razorpay_payment_id, or razorpay_signature.' });
      return;
    }

    const expected = crypto
      .createHmac('sha256', rzp.keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    const expectedBuf = Buffer.from(expected, 'utf8');
    const providedBuf = Buffer.from(razorpay_signature, 'utf8');
    const match =
      expectedBuf.length === providedBuf.length &&
      crypto.timingSafeEqual(expectedBuf, providedBuf);

    if (!match) {
      res.status(400).json({ verified: false, error: 'Invalid payment signature.' });
      return;
    }

    verifiedRazorpayPayments.set(razorpay_payment_id, {
      orderId: razorpay_order_id,
      uid: authUser.uid,
      amountInr: typeof amountInr === 'number' ? amountInr : undefined,
      verifiedAtIso: new Date().toISOString(),
    });

    res.json({
      verified: true,
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
    });
  });

  app.post('/api/payment/upi/webhook', (req: Request, res: Response) => {
    const rzp = getRazorpayConfig();
    if (!rzp.configured) {
      res.status(501).json({
        status: 'NOT_CONFIGURED',
        code: 'NOT_CONFIGURED',
        accepted: false,
        error:
          'Razorpay webhook verification is NOT_CONFIGURED. Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET.',
      });
      return;
    }

    const signature = req.headers['x-razorpay-signature'];
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    if (typeof signature !== 'string' || !rawBody) {
      res.status(400).json({ accepted: false, error: 'Missing webhook signature or payload.' });
      return;
    }

    const expected = crypto
      .createHmac('sha256', rzp.webhookSecret)
      .update(rawBody)
      .digest('hex');

    const expectedBuf = Buffer.from(expected, 'utf8');
    const providedBuf = Buffer.from(signature, 'utf8');
    if (
      expectedBuf.length !== providedBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      res.status(400).json({ accepted: false, error: 'Invalid webhook HMAC signature.' });
      return;
    }

    res.json({ accepted: true, event: (req.body as { event?: string })?.event || 'unknown' });
  });

  app.post('/api/payment/verify-upi', (req: Request, res: Response) => {
    const rzp = getRazorpayConfig();
    if (!rzp.configured) {
      res.status(501).json({
        status: 'NOT_CONFIGURED',
        code: 'NOT_CONFIGURED',
        success: false,
        gatewayConfigured: false,
        error:
          'UPI payment gateway is NOT_CONFIGURED. Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET. Cash payments remain active.',
        requiredEnvVars: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'],
      });
      return;
    }
    const { upiId, amountInr } = req.body as { upiId?: string; amountInr?: number };
    if (!upiId || !upiId.includes('@') || !amountInr || amountInr <= 0) {
      res.status(400).json({ success: false, error: 'Invalid UPI ID or amount.' });
      return;
    }
    res.status(400).json({
      success: false,
      gatewayConfigured: true,
      error: 'Use /api/payment/upi/create-order and /api/payment/upi/verify-signature for signed UPI settlement.',
    });
  });

  // --- Phase 5: Server-Side Wallet Credit & Debit Ledger ---
  app.post('/api/wallet/credit', async (req: Request, res: Response) => {
    const authUser = await requireFirebaseAuth(req, res);
    if (!authUser) return;

    const rzp = getRazorpayConfig();
    if (!rzp.configured) {
      res.status(501).json({
        status: 'NOT_CONFIGURED',
        code: 'NOT_CONFIGURED',
        credited: false,
        gatewayConfigured: false,
        iamConfigured: isFirebaseAdminIamEnabled,
        error:
          'Server wallet top-up is NOT_CONFIGURED (missing Razorpay credentials/webhook secret). Cash payments remain active.',
        requiredEnvVars: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'FIREBASE_ADMIN_IAM_ENABLED'],
      });
      return;
    }

    const { amountInr, razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body as {
      amountInr?: number;
      razorpay_order_id?: string;
      razorpay_payment_id?: string;
      razorpay_signature?: string;
    };

    const amount = Number(amountInr);
    if (!Number.isFinite(amount) || amount < 10 || amount > 20000) {
      res.status(400).json({ credited: false, error: 'Wallet credit amount must be between ₹10 and ₹20,000.' });
      return;
    }

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      res.status(400).json({ credited: false, error: 'Signed Razorpay payment receipt fields are required.' });
      return;
    }

    const expected = crypto
      .createHmac('sha256', rzp.keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');
    const expectedBuf = Buffer.from(expected, 'utf8');
    const providedBuf = Buffer.from(razorpay_signature, 'utf8');
    if (
      expectedBuf.length !== providedBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      res.status(400).json({ credited: false, error: 'Invalid payment signature.' });
      return;
    }

    const adminDb = getAdminFirestoreDb();
    if (!adminDb) {
      res.status(501).json({
        status: 'NOT_CONFIGURED',
        code: 'NOT_CONFIGURED',
        credited: false,
        gatewayConfigured: true,
        iamConfigured: false,
        error:
          'Server-side Firestore wallet balance mutations require GCP IAM roles/datastore.user (FIREBASE_ADMIN_IAM_ENABLED=true), which is unavailable on Starter Tier.',
        requiredEnvVars: ['FIREBASE_ADMIN_IAM_ENABLED'],
      });
      return;
    }

    try {
      const result = await adminDb.runTransaction(async (tx) => {
        const ledgerRef = adminDb.collection('users').doc(authUser.uid).collection('walletLedger').doc(razorpay_payment_id);
        const existingLedger = await tx.get(ledgerRef);
        if (existingLedger.exists) {
          throw new Error('PAYMENT_ALREADY_CREDITED');
        }
        const userRef = adminDb.collection('users').doc(authUser.uid);
        const userSnap = await tx.get(userRef);
        if (!userSnap.exists) {
          throw new Error('USER_NOT_FOUND');
        }
        const currentBal = Number(userSnap.data()?.walletBalanceInr || 0);
        const nextBal = currentBal + Math.round(amount);

        tx.update(userRef, {
          walletBalanceInr: nextBal,
          updatedAt: FieldValue.serverTimestamp(),
        });
        tx.set(ledgerRef, {
          userId: authUser.uid,
          amountInr: Math.round(amount),
          type: 'CREDIT',
          description: 'Verified Razorpay UPI wallet top-up',
          referenceId: razorpay_payment_id,
          createdAt: FieldValue.serverTimestamp(),
        });
        return nextBal;
      });
      res.json({ credited: true, walletBalanceInr: result, referenceId: razorpay_payment_id });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Wallet credit failed.';
      if (msg === 'PAYMENT_ALREADY_CREDITED') {
        res.status(409).json({ credited: false, error: 'This payment reference was already credited.' });
        return;
      }
      res.status(502).json({ credited: false, error: msg });
    }
  });

  app.post('/api/wallet/debit', async (req: Request, res: Response) => {
    const authUser = await requireFirebaseAuth(req, res);
    if (!authUser) return;

    const { rideId, amountInr } = req.body as { rideId?: string; amountInr?: number };
    const amount = Number(amountInr);
    if (!rideId || !Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ debited: false, error: 'Valid rideId and positive amountInr are required.' });
      return;
    }

    const adminDb = getAdminFirestoreDb();
    if (!adminDb) {
      res.status(501).json({
        status: 'NOT_CONFIGURED',
        code: 'NOT_CONFIGURED',
        debited: false,
        iamConfigured: false,
        error:
          'Server-side Wallet debit is NOT_CONFIGURED without GCP IAM roles/datastore.user (FIREBASE_ADMIN_IAM_ENABLED=true). Pay via Cash.',
        requiredEnvVars: ['FIREBASE_ADMIN_IAM_ENABLED'],
      });
      return;
    }

    try {
      const nextBal = await adminDb.runTransaction(async (tx) => {
        const userRef = adminDb.collection('users').doc(authUser.uid);
        const userSnap = await tx.get(userRef);
        if (!userSnap.exists) throw new Error('USER_NOT_FOUND');
        const currentBal = Number(userSnap.data()?.walletBalanceInr || 0);
        if (currentBal < amount) throw new Error('INSUFFICIENT_WALLET_BALANCE');
        const updatedBal = currentBal - Math.round(amount);

        const ledgerRef = adminDb.collection('users').doc(authUser.uid).collection('walletLedger').doc(`ride_${rideId}`);
        const existing = await tx.get(ledgerRef);
        if (existing.exists) throw new Error('RIDE_ALREADY_DEBITED');

        tx.update(userRef, {
          walletBalanceInr: updatedBal,
          updatedAt: FieldValue.serverTimestamp(),
        });
        tx.set(ledgerRef, {
          userId: authUser.uid,
          amountInr: Math.round(amount),
          type: 'DEBIT',
          description: `Ride fare settlement (${rideId})`,
          referenceId: rideId,
          createdAt: FieldValue.serverTimestamp(),
        });
        return updatedBal;
      });
      res.json({ debited: true, walletBalanceInr: nextBal, rideId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Wallet debit failed.';
      res.status(400).json({ debited: false, error: msg });
    }
  });

  // --- Phase 6: Firebase Cloud Messaging (FCM) Endpoints ---
  app.get('/api/notifications/fcm-status', (_req: Request, res: Response) => {
    const vapidConfigured = isVapidConfigured();
    res.json({
      status: vapidConfigured && isFirebaseAdminIamEnabled ? 'CONFIGURED' : 'NOT_CONFIGURED',
      vapidKeyConfigured: vapidConfigured,
      serverFcmIamEnabled: isFirebaseAdminIamEnabled,
      inAppNotificationsActive: true,
      requiredEnvVars: ['VITE_FIREBASE_VAPID_KEY', 'FIREBASE_ADMIN_IAM_ENABLED'],
    });
  });

  app.post('/api/notifications/send', async (req: Request, res: Response) => {
    const authUser = await requireFirebaseAuth(req, res);
    if (!authUser) return;

    const { token, title, body, rideId } = req.body as {
      token?: string;
      title?: string;
      body?: string;
      rideId?: string;
    };
    if (!token || !title || !body) {
      res.status(400).json({ delivered: false, error: 'token, title, and body are required.' });
      return;
    }

    if (!isFirebaseAdminIamEnabled || !isVapidConfigured()) {
      res.status(501).json({
        status: 'NOT_CONFIGURED',
        code: 'NOT_CONFIGURED',
        delivered: false,
        fcmIamConfigured: isFirebaseAdminIamEnabled,
        vapidKeyConfigured: isVapidConfigured(),
        error:
          'Server-side FCM push delivery is NOT_CONFIGURED (requires VITE_FIREBASE_VAPID_KEY and GCP IAM roles/firebasecloudmessaging.admin with FIREBASE_ADMIN_IAM_ENABLED=true). In-app Firestore notifications remain active.',
        requiredEnvVars: ['VITE_FIREBASE_VAPID_KEY', 'FIREBASE_ADMIN_IAM_ENABLED'],
      });
      return;
    }

    try {
      const messageId = await getMessaging(adminApp).send({
        token,
        notification: {
          title: title.slice(0, 100),
          body: body.slice(0, 300),
        },
        data: rideId ? { rideId } : undefined,
      });
      res.json({ delivered: true, messageId, requestedBy: authUser.uid });
    } catch (err) {
      res.status(502).json({
        delivered: false,
        error: err instanceof Error ? err.message : 'FCM push delivery failed.',
      });
    }
  });

  // --- Phase 8: Trusted-Contact Emergency SOS SMS Dispatch (Optional Twilio) ---
  app.post('/api/safety/dispatch-sos', async (req: Request, res: Response) => {
    const authUser = await requireFirebaseAuth(req, res);
    if (!authUser) return;

    const { rideId, lat, lng, shareUrl, contacts } = req.body as {
      rideId?: string;
      lat?: number;
      lng?: number;
      shareUrl?: string;
      contacts?: Array<{ name: string; phone: string }>;
    };

    const twilio = getTwilioConfig();
    const list = Array.isArray(contacts) ? contacts.slice(0, 5) : [];

    if (!twilio.configured) {
      res.status(200).json({
        status: 'NOT_CONFIGURED',
        smsDispatched: false,
        gatewayConfigured: false,
        contactsCount: list.length,
        requiredEnvVars: ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER'],
        message:
          'SOS logged to Firestore Safety Ops queue. Automated Twilio SMS is NOT_CONFIGURED; use the quick SMS, WhatsApp, or 112 actions in the safety bar.',
      });
      return;
    }

    const mapsLink =
      typeof lat === 'number' && typeof lng === 'number'
        ? `https://maps.google.com/?q=${lat.toFixed(5)},${lng.toFixed(5)}`
        : '';
    const smsText = `EMERGENCY SOS from Cauvery Delta Mobility (Ride ${rideId || 'N/A'}). Live location: ${shareUrl || mapsLink}. Dial 112 if unreachable.`;

    const results: Array<{ phone: string; sent: boolean; error?: string }> = [];
    const authHeader = Buffer.from(`${twilio.sid}:${twilio.token}`).toString('base64');

    for (const c of list) {
      if (!c.phone) continue;
      try {
        const params = new URLSearchParams({
          To: c.phone,
          From: twilio.fromNumber,
          Body: smsText.slice(0, 320),
        });
        const twRes = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twilio.sid}/Messages.json`, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authHeader}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: params.toString(),
        });
        if (twRes.ok) {
          results.push({ phone: c.phone, sent: true });
        } else {
          const errJson = (await twRes.json()) as { message?: string };
          results.push({ phone: c.phone, sent: false, error: errJson.message || 'SMS error' });
        }
      } catch (err) {
        results.push({ phone: c.phone, sent: false, error: err instanceof Error ? err.message : 'Network error' });
      }
    }

    res.json({
      status: 'CONFIGURED',
      smsDispatched: results.some((r) => r.sent),
      gatewayConfigured: true,
      contactsCount: list.length,
      results,
      triggeredBy: authUser.uid,
    });
  });

  app.post('/api/payment/verify-coupon', (req: Request, res: Response) => {
    const { code, serviceType, fareInr } = req.body as { code?: string; serviceType?: string; fareInr?: number };
    const clean = (code || '').trim().toUpperCase();
    let discount = 0;
    let message = 'Invalid or expired coupon code.';

    if (clean === 'DELTA50') {
      discount = Math.min(50, Math.round((fareInr || 100) * 0.5));
      message = '50% off (up to ₹50) applied successfully!';
    } else if (clean === 'SAFETYPLUS' && serviceType === 'WOMEN_SAFETY_PLUS') {
      discount = 30;
      message = '₹30 Women Safety Plus discount applied!';
    } else if (clean === 'FIRSTRIDE') {
      discount = 40;
      message = '₹40 First Ride discount applied!';
    } else {
      res.status(400).json({ valid: false, error: message });
      return;
    }

    res.json({ valid: true, code: clean, discountInr: discount, message });
  });

  // --- Gemini AI Endpoints (Server-Side Only) ---

  app.post('/api/ai/maps-grounding', async (req: Request, res: Response) => {
    const ai = getGenAIClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }
    const body = req.body as { query?: string; lat?: number; lng?: number; language?: 'en' | 'ta' };
    const userQuery = typeof body.query === 'string' ? body.query.trim() : '';
    if (!userQuery || userQuery.length > 400) {
      res.status(400).json({ error: 'Provide a valid search prompt (1-400 characters).' });
      return;
    }

    const lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : 10.7867;
    const lng = typeof body.lng === 'number' && Number.isFinite(body.lng) ? body.lng : 79.1378;

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Core Cauvery Delta (Thanjavur, Tiruvarur, Nagapattinam, Mayiladuthurai) two-wheeler mobility context. User query: ${userQuery}`,
        config: {
          tools: [{ googleMaps: {} }],
          toolConfig: {
            retrievalConfig: {
              latLng: {
                latitude: lat,
                longitude: lng,
              },
            },
          },
        },
      });

      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const places = chunks
        .filter((c) => c.maps?.uri)
        .map((c) => ({
          title: c.maps?.title || 'Place on Google Maps',
          uri: c.maps?.uri || '',
          placeId: c.maps?.placeId || null,
        }));

      res.json({
        text: response.text ?? '',
        places,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Maps grounding failed.';
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/ai/search-grounding', async (req: Request, res: Response) => {
    const ai = getGenAIClient();
    if (!ai) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }
    const body = req.body as { query?: string; district?: string };
    const userQuery = typeof body.query === 'string' ? body.query.trim() : '';
    if (!userQuery || userQuery.length > 400) {
      res.status(400).json({ error: 'Provide a valid query (1-400 characters).' });
      return;
    }

    try {
      const district = typeof body.district === 'string' ? body.district : 'Cauvery Delta';
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Region: ${district}, Tamil Nadu (Core Cauvery Delta). Commuter guidance:\n${userQuery}`,
        config: { tools: [{ googleSearch: {} }] },
      });

      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const sources = chunks
        .filter((c) => c.web?.uri)
        .map((c) => ({
          title: c.web?.title || c.web?.uri || 'Source',
          uri: c.web?.uri || '',
        }));

      res.json({ text: response.text ?? '', sources });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Search grounding failed.';
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/ai/ops-thinking', async (req: Request, res: Response) => {
    const ai = getGenAIClient();
    if (!ai) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }
    const body = req.body as { prompt?: string; metricsSummary?: Record<string, unknown> };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';

    try {
      const contextStr = body.metricsSummary ? JSON.stringify(body.metricsSummary) : '{}';
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Operations & safety planning analyst for Cauvery Delta Mobility (GEAR_BIKE & SCOOTY; MENS_RIDES & WOMEN_SAFETY_PLUS across Thanjavur, Tiruvarur, Nagapattinam, Mayiladuthurai).\nMetrics: ${contextStr}\nTask: ${prompt}`,
        config: { thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } },
      });
      res.json({ text: response.text ?? '', model: 'gemini-4-hydrogen' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'High-thinking operations analysis failed.';
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/ai/deep-research', async (req: Request, res: Response) => {
    const ai = getGenAIClient();
    if (!ai) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }
    const body = req.body as { topic?: string };
    const topic = typeof body.topic === 'string' ? body.topic.trim() : '';

    try {
      const interaction = await ai.interactions.create({
        input: `Research two-wheeler rural & temple-town commuter mobility in Core Cauvery Delta: ${topic}`,
        agent: 'deep-research-preview-04-2026',
        background: true,
      });
      res.json({ interactionId: interaction.id, status: interaction.status });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Deep Research requires a billing-enabled Gemini API key.';
      res.status(502).json({ error: msg });
    }
  });

  app.get('/api/ai/deep-research/:id', async (req: Request, res: Response) => {
    const ai = getGenAIClient();
    if (!ai) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }
    try {
      const result = await ai.interactions.get(req.params.id);
      const reportText = result.status === 'completed' ? extractInteractionText(result) : '';
      res.json({
        interactionId: result.id,
        status: result.status,
        reportText,
        error: (result as { error?: unknown }).error ?? null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to poll Deep Research job.';
      res.status(502).json({ error: msg });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    const serveDevPortalHtml =
      (htmlFileName: string) => async (req: Request, res: Response, next: express.NextFunction) => {
        try {
          const rawHtml = fs.readFileSync(path.resolve(__dirname, htmlFileName), 'utf8');
          const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
          res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
        } catch (err) {
          vite.ssrFixStacktrace(err as Error);
          next(err);
        }
      };

    app.use('/rider', express.static(path.resolve(__dirname, 'public')));
    app.use('/captain', express.static(path.resolve(__dirname, 'public')));
    app.use('/admin', express.static(path.resolve(__dirname, 'public')));
    app.get(['/rider', '/rider/*'], serveDevPortalHtml('rider.html'));
    app.get(['/captain', '/captain/*'], serveDevPortalHtml('captain.html'));
    app.get(['/admin', '/admin/*'], serveDevPortalHtml('admin.html'));
    app.use(vite.middlewares);
  } else {
    const mountProdPortal = (mountPath: string, dirName: string) => {
      const portalDir = path.resolve(__dirname, dirName);
      if (!fs.existsSync(portalDir)) return;
      app.use(mountPath, (req: Request, res: Response, next: express.NextFunction) => {
        const pathname = req.originalUrl.split('?')[0];
        if (pathname === mountPath) {
          const qIndex = req.originalUrl.indexOf('?');
          const suffix = qIndex >= 0 ? req.originalUrl.slice(qIndex) : '';
          res.redirect(302, `${mountPath}/${suffix}`);
          return;
        }
        next();
      });
      app.use(mountPath, express.static(portalDir, { index: false, redirect: false }));
      app.get([`${mountPath}/`, `${mountPath}/*`], (_req: Request, res: Response) => {
        res.sendFile(path.join(portalDir, 'index.html'));
      });
    };

    mountProdPortal('/rider', 'dist-rider');
    mountProdPortal('/captain', 'dist-captain');
    mountProdPortal('/admin', 'dist-admin');

    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Cauvery Delta Mobility advanced server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
