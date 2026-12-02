import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Bike,
  Bookmark,
  CalendarClock,
  CheckCircle2,
  Compass,
  CreditCard,
  Navigation,
  PhoneCall,
  Share2,
  Shield,
  Star,
  Tag,
  Trash2,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  CAUVERY_DISTRICTS_META,
  findNearestDeltaLocation,
} from '../data/cauveryDeltaLocations.ts';
import {
  calculateFareBreakdown,
  DEFAULT_FARE_SETTINGS,
  evaluateRouteDeviation,
  getFareConfigKey,
} from '../lib/fareEngine.ts';
import { apiUrl } from '../lib/api.ts';
import { useDeviceGps } from '../lib/useDeviceGps.ts';
import {
  activateScheduledRide,
  assignRideOfferToDriver,
  attachRideUpiOrder,
  cancelRideByCustomer,
  createOrGetTripShare,
  createRideBooking,
  createSupportTicket,
  deleteSavedLocation,
  getRideOtpForCustomer,
  markNoDriverAvailable,
  reportSafetyIncident,
  saveUserLocation,
  sendAppNotification,
  submitCustomerRideFeedback,
  triggerEmergencySos,
} from '../services/firestoreMobility.ts';
import type {
  CauveryDistrict,
  DriverLiveLocation,
  FareSetting,
  LatLngPoint,
  RideRecord,
  RouteComputation,
  SavedLocation,
  ServiceType,
  SupportTicket,
  TrustedContact,
  UserProfile,
  VehicleType,
  WalletLedgerEntry,
} from '../types/mobility.ts';
import { DeltaMapPanel } from './DeltaMapPanel.tsx';
import { DeltaPlaceInput } from './DeltaPlaceInput.tsx';

interface CustomerPortalProps {
  uid: string | null;
  user: User | null;
  userProfile: UserProfile | null;
  displayName: string;
  language: 'en' | 'ta';
  fareSettings: FareSetting[];
  onlineDrivers: DriverLiveLocation[];
  myRides: RideRecord[];
  savedLocations: SavedLocation[];
  walletLedger: WalletLedgerEntry[];
  trustedContacts: TrustedContact[];
  myTickets: SupportTicket[];
  fcmToken?: string | null;
  onRequireSignIn: () => void;
}

export function CustomerPortal({
  uid,
  user,
  userProfile,
  displayName,
  language,
  fareSettings,
  onlineDrivers,
  myRides,
  savedLocations,
  walletLedger,
  trustedContacts,
  myTickets,
  fcmToken,
  onRequireSignIn,
}: CustomerPortalProps) {
  const [serviceType, setServiceType] = useState<ServiceType>('MENS_RIDES');
  const [vehicleType, setVehicleType] = useState<VehicleType>('GEAR_BIKE');
  const [districtFilter, setDistrictFilter] = useState<CauveryDistrict | 'ALL'>('ALL');
  const [pickup, setPickup] = useState<LatLngPoint | null>(null);
  const [dropoff, setDropoff] = useState<LatLngPoint | null>(null);
  const [pinMode, setPinMode] = useState<'none' | 'pickup' | 'dropoff'>('none');
  const [route, setRoute] = useState<RouteComputation | null>(null);
  const [bookingBusy, setBookingBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeOtp, setActiveOtp] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [sosFallbackLinks, setSosFallbackLinks] = useState<{
    smsHref?: string;
    waHref?: string;
  } | null>(null);

  // Phase 1: Saved Locations UI
  const [saveTitle, setSaveTitle] = useState<'HOME' | 'WORK' | 'FAVOURITE'>('HOME');

  // Phase 2: Scheduled Ride UI
  const [bookingMode, setBookingMode] = useState<'NOW' | 'SCHEDULED'>('NOW');
  const [scheduledAtInput, setScheduledAtInput] = useState(() => {
    const dt = new Date(Date.now() + 30 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
  });
  const reminderSentLocalRef = useRef<Set<string>>(new Set());

  // Phase 3: Automatic Proximity Matching
  const [matchTelemetry, setMatchTelemetry] = useState<string | null>(null);

  // Phase 4 & 5: Payment, Coupons & Wallet
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'UPI' | 'WALLET'>('CASH');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discountInr: number } | null>(null);
  const [gatewayConfig, setGatewayConfig] = useState<{
    status?: string;
    gatewayReady: boolean;
    provider: string;
    requiredEnvVars: string[];
  } | null>(null);
  const [showWalletPanel, setShowWalletPanel] = useState(false);
  const [walletTopUpAmount, setWalletTopUpAmount] = useState(200);

  // Phase 7 & 9: Ratings & Support (including Lost & Found)
  const [ratingVal, setRatingVal] = useState<number>(5);
  const [feedbackText, setFeedbackText] = useState('');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [ticketCategory, setTicketCategory] = useState<
    'SAFETY' | 'FARE' | 'GPS_MAP' | 'ACCOUNT' | 'LOST_AND_FOUND' | 'GENERAL'
  >('GENERAL');
  const [showSupportForm, setShowSupportForm] = useState(false);

  const { gps, withinDelta, requestFix } = useDeviceGps();

  // Check real payment gateway readiness
  useEffect(() => {
    fetch(apiUrl('/api/payment/config'))
      .then((r) => r.json())
      .then((d) => setGatewayConfig(d))
      .catch(() => setGatewayConfig(null));
  }, []);

  // Filter live online two-wheeler captains strictly by service + vehicle
  const matchingOnlineDrivers = useMemo(() => {
    return onlineDrivers.filter((d) => {
      if (!d.isOnline) return false;
      if (d.vehicleType !== vehicleType) return false;
      if (serviceType === 'WOMEN_SAFETY_PLUS') {
        return d.womenSafetyPlusVerified === true;
      }
      return true;
    });
  }, [onlineDrivers, serviceType, vehicleType]);

  // Scheduled upcoming rides (REQUESTED with scheduledTime)
  const scheduledRides = useMemo(() => {
    return myRides.filter((r) => r.status === 'REQUESTED' && Boolean(r.scheduledTime));
  }, [myRides]);

  // Active non-terminal, non-future-scheduled ride
  const activeRide = useMemo(() => {
    const terminal = new Set([
      'RIDE_COMPLETED',
      'CANCELLED_BY_CUSTOMER',
      'CANCELLED_BY_DRIVER',
      'NO_DRIVER_AVAILABLE',
    ]);
    return (
      myRides.find(
        (r) => !terminal.has(r.status) && !(r.status === 'REQUESTED' && Boolean(r.scheduledTime))
      ) ?? null
    );
  }, [myRides]);

  const unratedCompletedRide = useMemo(() => {
    return myRides.find((r) => r.status === 'RIDE_COMPLETED' && !r.rating) ?? null;
  }, [myRides]);

  const removeServerScheduledJob = async (rideId: string) => {
    if (!user) return;
    try {
      const token = await user.getIdToken();
      await fetch(apiUrl(`/api/rides/schedule/${encodeURIComponent(rideId)}`), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // Non-blocking server registry cleanup
    }
  };

  // Phase 2: Client-side synced scheduler for open sessions (fires reminder at T-15m & activates at T-0)
  useEffect(() => {
    if (!uid || scheduledRides.length === 0) return;
    const evaluate = () => {
      const now = Date.now();
      for (const sr of scheduledRides) {
        if (!sr.scheduledTime) continue;
        const targetMs = Date.parse(sr.scheduledTime);
        if (!Number.isFinite(targetMs)) continue;
        if (
          now >= targetMs - 15 * 60 * 1000 &&
          now < targetMs &&
          !reminderSentLocalRef.current.has(sr.id)
        ) {
          reminderSentLocalRef.current.add(sr.id);
          void sendAppNotification(
            uid,
            'Scheduled Ride Reminder',
            `Your ${sr.vehicleType} pickup at ${sr.pickupLabel} starts within 15 minutes.`,
            'RIDE',
            sr.id
          );
        }
        if (now >= targetMs) {
          void activateScheduledRide(sr.id, uid);
          void removeServerScheduledJob(sr.id);
        }
      }
    };
    evaluate();
    const timer = setInterval(evaluate, 15000);
    return () => clearInterval(timer);
  }, [uid, scheduledRides]);

  // Phase 3: Automatic Proximity-Based Captain Matching with timeout & reassignment
  useEffect(() => {
    if (!uid || !activeRide || activeRide.status !== 'SEARCHING_DRIVER') {
      setMatchTelemetry(null);
      return;
    }

    let cancelled = false;
    const runMatchStep = async () => {
      try {
        const resp = await fetch(apiUrl('/api/dispatch/rank-captains'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pickupLat: activeRide.pickupLat,
            pickupLng: activeRide.pickupLng,
            serviceType: activeRide.serviceType,
            vehicleType: activeRide.vehicleType,
            rejectedDriverIds: activeRide.rejectedDriverIds || [],
            candidates: onlineDrivers,
          }),
        });
        if (!resp.ok || cancelled) return;
        const data = (await resp.json()) as {
          rankedCaptains: Array<{ driverId: string; distanceMeters: number; etaMinutes: number }>;
        };
        const ranked = data.rankedCaptains || [];
        if (ranked.length === 0) {
          setMatchTelemetry(
            'Waiting for nearby eligible two-wheeler Captains (or previously offered Captains declined).'
          );
          return;
        }

        const now = Date.now();
        const currentOfferActive =
          Boolean(activeRide.offeredDriverId) &&
          !(activeRide.rejectedDriverIds || []).includes(activeRide.offeredDriverId || '') &&
          typeof activeRide.offerExpiresAtMs === 'number' &&
          activeRide.offerExpiresAtMs > now &&
          ranked.some((c) => c.driverId === activeRide.offeredDriverId);

        if (currentOfferActive) {
          const offeredMeta = ranked.find((c) => c.driverId === activeRide.offeredDriverId);
          const secsLeft = Math.max(1, Math.round(((activeRide.offerExpiresAtMs ?? now) - now) / 1000));
          setMatchTelemetry(
            `Offering ride to nearest Captain (${((offeredMeta?.distanceMeters ?? 0) / 1000).toFixed(2)} km away, ~${offeredMeta?.etaMinutes ?? 2} min ETA) · ${secsLeft}s before auto-reassignment.`
          );
          return;
        }

        const nextCandidate = ranked[0];
        await assignRideOfferToDriver(activeRide.id, nextCandidate.driverId, Date.now() + 30000);
        if (!cancelled) {
          setMatchTelemetry(
            `Assigned direct proximity offer to Captain ${(nextCandidate.distanceMeters / 1000).toFixed(2)} km away (~${nextCandidate.etaMinutes} min ETA).`
          );
        }
      } catch {
        // Retry on next tick
      }
    };

    void runMatchStep();
    const timer = setInterval(() => void runMatchStep(), 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    uid,
    activeRide?.id,
    activeRide?.status,
    activeRide?.offeredDriverId,
    activeRide?.offerExpiresAtMs,
    activeRide?.rejectedDriverIds,
    onlineDrivers,
  ]);

  // Fetch customer's private OTP whenever an active ride exists
  useEffect(() => {
    if (!activeRide || !uid) {
      setActiveOtp(null);
      return;
    }
    let cancelled = false;
    void getRideOtpForCustomer(activeRide.id)
      .then((otp) => {
        if (!cancelled) setActiveOtp(otp);
      })
      .catch(() => {
        if (!cancelled) setActiveOtp(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRide?.id, uid]);

  const handleUseMyGps = () => {
    requestFix();
  };

  useEffect(() => {
    if (
      (gps.status === 'ACTIVE' || gps.status === 'WEAK_SIGNAL') &&
      gps.lat !== null &&
      gps.lng !== null &&
      !pickup
    ) {
      const nearest = findNearestDeltaLocation(gps.lat, gps.lng);
      setPickup({
        lat: gps.lat,
        lng: gps.lng,
        label: `GPS Fix near ${nearest.location.nameEn} (${nearest.location.district})`,
        tamilLabel: `GPS இருப்பிடம்: ${nearest.location.nameTa} அருகில்`,
        source: 'GPS',
      });
    }
  }, [gps.status, gps.lat, gps.lng]);

  const activeFareConfig = useMemo(() => {
    const key = getFareConfigKey(serviceType, vehicleType);
    return (
      fareSettings.find((s) => s.id === key) ??
      DEFAULT_FARE_SETTINGS.find((s) => s.id === key) ??
      DEFAULT_FARE_SETTINGS[0]
    );
  }, [fareSettings, serviceType, vehicleType]);

  const fareBreakdown = useMemo(() => {
    if (!route || route.source !== 'GOOGLE_ROUTES_API' || route.distanceMeters <= 0) {
      return null;
    }
    const base = calculateFareBreakdown(route.distanceMeters, route.durationSeconds, activeFareConfig);
    if (appliedCoupon && appliedCoupon.discountInr > 0) {
      return {
        ...base,
        discountInr: appliedCoupon.discountInr,
        totalInr: Math.max(activeFareConfig.minimumFareInr, base.totalInr - appliedCoupon.discountInr),
      };
    }
    return base;
  }, [route, activeFareConfig, appliedCoupon]);

  const deviationStatus = useMemo(() => {
    if (
      !activeRide ||
      activeRide.status !== 'RIDE_STARTED' ||
      gps.lat === null ||
      gps.lng === null ||
      !route ||
      route.path.length === 0
    ) {
      return null;
    }
    return evaluateRouteDeviation(
      gps.lat,
      gps.lng,
      gps.accuracyMeters ?? 50,
      route.path
    );
  }, [activeRide, gps.lat, gps.lng, gps.accuracyMeters, route]);

  // Live assigned Captain marker merged into map drivers during active ride
  const mapDriversToDisplay = useMemo(() => {
    if (activeRide?.driverId) {
      const assignedLoc = onlineDrivers.find((d) => d.driverId === activeRide.driverId);
      return assignedLoc ? [assignedLoc] : matchingOnlineDrivers;
    }
    return matchingOnlineDrivers;
  }, [activeRide?.driverId, onlineDrivers, matchingOnlineDrivers]);

  const eligibleRemainingForActiveRide = useMemo(() => {
    if (!activeRide) return 0;
    const rejected = new Set(activeRide.rejectedDriverIds || []);
    return onlineDrivers.filter((d) => {
      if (!d.isOnline || rejected.has(d.driverId)) return false;
      if (d.vehicleType !== activeRide.vehicleType) return false;
      if (activeRide.serviceType === 'WOMEN_SAFETY_PLUS' && !d.womenSafetyPlusVerified) return false;
      return true;
    }).length;
  }, [activeRide, onlineDrivers]);

  const handleSaveLocation = async (target: 'pickup' | 'dropoff') => {
    setErrorMessage(null);
    if (!uid) {
      onRequireSignIn();
      return;
    }
    const point = target === 'pickup' ? pickup : dropoff;
    if (!point) {
      setErrorMessage(`Select a ${target} location first before saving.`);
      return;
    }
    try {
      await saveUserLocation(uid, {
        title: saveTitle,
        label: point.label || `${point.lat.toFixed(4)}, ${point.lng.toFixed(4)}`,
        lat: point.lat,
        lng: point.lng,
      });
      setStatusMessage(`Saved ${saveTitle} location: ${point.label || 'Pinned coordinate'}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save location.');
    }
  };

  const handleApplyCoupon = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    const clean = couponInput.trim().toUpperCase();
    if (!clean) return;
    try {
      const resp = await fetch(apiUrl('/api/payment/verify-coupon'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: clean,
          serviceType,
          fareInr: fareBreakdown?.totalInr ?? 100,
        }),
      });
      const data = (await resp.json()) as {
        valid?: boolean;
        code?: string;
        discountInr?: number;
        message?: string;
        error?: string;
      };
      if (!resp.ok || !data.valid) {
        setAppliedCoupon(null);
        setErrorMessage(data.error || 'Coupon not valid for this ride.');
        return;
      }
      setAppliedCoupon({ code: data.code || clean, discountInr: data.discountInr || 0 });
      setStatusMessage(data.message || 'Promo coupon applied.');
    } catch {
      setErrorMessage('Unable to validate promo coupon right now.');
    }
  };

  const handleBookRide = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    if (!uid || !user) {
      onRequireSignIn();
      return;
    }
    if (!pickup || !dropoff) {
      setErrorMessage('Select both Pickup and Dropoff points in the Cauvery Delta.');
      return;
    }
    if (!route || route.source !== 'GOOGLE_ROUTES_API' || route.distanceMeters <= 0 || !fareBreakdown) {
      setErrorMessage('Wait for Google Routes API to compute the real road route before booking.');
      return;
    }

    let scheduledIso: string | undefined;
    if (bookingMode === 'SCHEDULED') {
      const ms = Date.parse(scheduledAtInput);
      if (!Number.isFinite(ms) || ms <= Date.now() + 60 * 1000) {
        setErrorMessage('Scheduled pickup time must be at least 2 minutes in the future.');
        return;
      }
      scheduledIso = new Date(ms).toISOString();
    }

    if (paymentMethod === 'UPI' && !gatewayConfig?.gatewayReady) {
      setErrorMessage(
        'UPI (Razorpay) is NOT_CONFIGURED on this deployment (missing Razorpay credentials/webhook secret). Please select Cash to complete your booking.'
      );
      return;
    }

    if (paymentMethod === 'WALLET') {
      setErrorMessage(
        'Wallet settlement requires Razorpay credentials and GCP IAM roles/datastore.user (FIREBASE_ADMIN_IAM_ENABLED=true). Select Cash to book now.'
      );
      return;
    }

    setBookingBusy(true);
    try {
      const res = await createRideBooking({
        customerId: uid,
        customerName: displayName,
        serviceType,
        vehicleType,
        pickupLabel: pickup.label || `${pickup.lat.toFixed(4)}, ${pickup.lng.toFixed(4)}`,
        pickupLat: pickup.lat,
        pickupLng: pickup.lng,
        dropoffLabel: dropoff.label || `${dropoff.lat.toFixed(4)}, ${dropoff.lng.toFixed(4)}`,
        dropoffLat: dropoff.lat,
        dropoffLng: dropoff.lng,
        routeDistanceMeters: route.distanceMeters,
        routeDurationSeconds: route.durationSeconds,
        encodedPolyline: route.encodedPolyline,
        estimatedFareInr: fareBreakdown.totalInr,
        paymentMethod,
        scheduledTime: scheduledIso,
        couponCode: appliedCoupon?.code,
        discountInr: appliedCoupon?.discountInr,
      });
      setActiveOtp(res.otp);

      if (scheduledIso) {
        const token = await user.getIdToken();
        const schedRes = await fetch(apiUrl('/api/rides/schedule'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            rideId: res.rideId,
            scheduledTime: scheduledIso,
            serviceType,
            vehicleType,
            pickupLabel: pickup.label,
            dropoffLabel: dropoff.label,
            fcmToken: fcmToken ?? undefined,
          }),
        });
        const schedData = (await schedRes.json()) as { note?: string };
        setStatusMessage(
          `Ride scheduled for ${new Date(scheduledIso).toLocaleString()}. ${schedData.note || ''}`
        );
      } else {
        setStatusMessage(
          serviceType === 'WOMEN_SAFETY_PLUS'
            ? 'Women Safety Plus ride requested. Auto-matching verified women Captains.'
            : 'Ride requested. Auto-matching nearest verified two-wheeler Captain.'
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to create ride booking.');
    } finally {
      setBookingBusy(false);
    }
  };

  const handleInitiateUpiOrder = async (amountInr: number, receipt: string, rideId?: string) => {
    setErrorMessage(null);
    setStatusMessage(null);
    if (!user) {
      onRequireSignIn();
      return;
    }
    try {
      const token = await user.getIdToken();
      const resp = await fetch(apiUrl('/api/payment/upi/create-order'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ amountInr, receipt }),
      });
      const data = (await resp.json()) as {
        gatewayConfigured?: boolean;
        orderId?: string;
        keyId?: string;
        error?: string;
      };
      if (!resp.ok || !data.orderId) {
        setErrorMessage(
          data.error ||
            'UPI payment order requires RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET & RAZORPAY_WEBHOOK_SECRET.'
        );
        return;
      }
      if (rideId) {
        await attachRideUpiOrder(rideId, data.orderId);
      }
      setStatusMessage(
        `Razorpay Order ${data.orderId} created (₹${amountInr}). Complete checkout via Razorpay SDK with webhook signature verification.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to reach UPI payment endpoint.');
    }
  };

  const handleShareTrip = async () => {
    if (!activeRide || !uid) return;
    setErrorMessage(null);
    try {
      const shareId = await createOrGetTripShare(activeRide, uid);
      const url = `${window.location.origin}/?share=${shareId}`;
      setShareUrl(url);
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
      }
      setStatusMessage('Live trip sharing link created and copied to clipboard.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to create trip share link.');
    }
  };

  const handleTriggerSos = async () => {
    if (!activeRide || !uid || !user) return;
    setErrorMessage(null);
    const lat = gps.lat ?? activeRide.pickupLat;
    const lng = gps.lng ?? activeRide.pickupLng;
    const acc = gps.accuracyMeters ?? 100;
    try {
      const shareId = await createOrGetTripShare(activeRide, uid);
      const liveShareUrl = `${window.location.origin}/?share=${shareId}`;
      setShareUrl(liveShareUrl);

      await triggerEmergencySos({
        rideId: activeRide.id,
        customerId: uid,
        lat,
        lng,
        accuracyMeters: acc,
        trustedContactsCount: trustedContacts.length,
      });

      const token = await user.getIdToken();
      const sosRes = await fetch(apiUrl('/api/safety/dispatch-sos'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          rideId: activeRide.id,
          lat,
          lng,
          shareUrl: liveShareUrl,
          contacts: trustedContacts.map((c) => ({ name: c.name, phone: c.phone })),
        }),
      });
      const sosData = (await sosRes.json()) as {
        smsDispatched?: boolean;
        gatewayConfigured?: boolean;
        message?: string;
      };

      const alertBody = `EMERGENCY SOS (Cauvery Delta Mobility): Ride ${activeRide.id}. Live link: ${liveShareUrl} (GPS ${lat.toFixed(5)}, ${lng.toFixed(5)})`;
      const primaryPhone = trustedContacts[0]?.phone?.replace(/\s+/g, '') || '';
      setSosFallbackLinks({
        smsHref: `sms:${primaryPhone}?body=${encodeURIComponent(alertBody)}`,
        waHref: `https://wa.me/${primaryPhone.replace(/^\+/, '')}?text=${encodeURIComponent(alertBody)}`,
      });

      setStatusMessage(
        sosData.smsDispatched
          ? `SOS logged & SMS dispatched to ${trustedContacts.length} trusted contact(s).`
          : sosData.message ||
              `SOS Alert logged with Safety Ops (${lat.toFixed(4)}, ${lng.toFixed(4)}). Dial 112 immediately in physical danger.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to submit SOS alert.');
    }
  };

  const handleReportDeviation = async () => {
    if (!activeRide || !uid || !deviationStatus) return;
    try {
      await reportSafetyIncident({
        rideId: activeRide.id,
        reporterUid: uid,
        incidentType: 'ROUTE_DEVIATION',
        severity: 'HIGH',
        description: `Route deviation ${deviationStatus.minDistanceMeters}m from planned road path (threshold ${deviationStatus.effectiveThresholdMeters}m).`,
        lat: gps.lat ?? undefined,
        lng: gps.lng ?? undefined,
      });
      setStatusMessage('Route deviation logged to Women Safety & Ops queue.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to report route deviation.');
    }
  };

  const handleCreateSupportTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid) {
      onRequireSignIn();
      return;
    }
    if (ticketSubject.trim().length < 3 || ticketMessage.trim().length < 5) {
      setErrorMessage('Enter a subject (3+ chars) and description (5+ chars).');
      return;
    }
    try {
      await createSupportTicket({
        userId: uid,
        rideId: activeRide?.id,
        category: ticketCategory,
        subject: ticketSubject,
        message: ticketMessage,
      });
      setTicketSubject('');
      setTicketMessage('');
      setShowSupportForm(false);
      setStatusMessage('Support ticket submitted.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to submit ticket.');
    }
  };

  const isWomenPlus = serviceType === 'WOMEN_SAFETY_PLUS';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Service Category Header — Strictly ONLY TWO services */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => setServiceType('MENS_RIDES')}
          className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
            serviceType === 'MENS_RIDES'
              ? 'bg-teal-50/70 border-teal-700 ring-1 ring-teal-700'
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-bold text-slate-900 uppercase tracking-wide">
              {language === 'ta' ? 'ஆண்கள் பயணம் · MEN’S RIDES' : 'MEN’S RIDES'}
            </span>
            <span className="text-xs font-semibold text-teal-800">
              {serviceType === 'MENS_RIDES' ? 'Selected' : 'Select'}
            </span>
          </div>
          <p className="text-xs text-slate-600 mt-1">
            Fast verified two-wheeler point-to-point rides across Thanjavur, Tiruvarur, Nagapattinam &amp; Mayiladuthurai.
          </p>
        </button>

        <button
          type="button"
          onClick={() => setServiceType('WOMEN_SAFETY_PLUS')}
          className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
            serviceType === 'WOMEN_SAFETY_PLUS'
              ? 'bg-rose-50/80 border-rose-800 ring-1 ring-rose-800'
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-rose-950 uppercase tracking-wide">
              <Shield className="w-4 h-4 text-rose-800" />
              {language === 'ta'
                ? 'பெண்கள் பாதுகாப்பு பிளஸ் · WOMEN SAFETY PLUS'
                : 'WOMEN’S RIDES – WOMEN SAFETY PLUS'}
            </span>
            <span className="text-xs font-semibold text-rose-900">
              {serviceType === 'WOMEN_SAFETY_PLUS' ? 'Selected' : 'Select'}
            </span>
          </div>
          <p className="text-xs text-slate-700 mt-1">
            Matched strictly to government-ID &amp; consent-verified women two-wheeler Captains with SOS &amp; live trip sharing.
          </p>
        </button>
      </section>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 space-y-5">
          {/* Active Ride Card */}
          {activeRide ? (
            <div
              className={`bg-white rounded-xl border p-5 space-y-4 ${
                activeRide.serviceType === 'WOMEN_SAFETY_PLUS'
                  ? 'border-rose-300'
                  : 'border-teal-300'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Active Trip · {activeRide.serviceType === 'WOMEN_SAFETY_PLUS' ? 'Women Safety Plus' : "Men's Rides"} · {activeRide.vehicleType === 'SCOOTY' ? 'Scooty' : 'Gear Bike'}
                  </p>
                  <h2 className="text-lg font-bold text-slate-900 mt-0.5">
                    {activeRide.status.replace(/_/g, ' ')}
                  </h2>
                </div>
                <div className="text-right tabular-nums">
                  <span className="text-xs text-slate-500 block">
                    Est. Fare ({activeRide.paymentMethod || 'CASH'})
                  </span>
                  <span className="text-lg font-bold text-slate-900">
                    ₹{activeRide.estimatedFareInr}
                  </span>
                </div>
              </div>

              <div className="text-xs text-slate-700 space-y-1.5 border-y border-slate-100 py-3">
                <p>
                  <span className="font-semibold text-slate-900">Pickup:</span> {activeRide.pickupLabel}
                </p>
                <p>
                  <span className="font-semibold text-slate-900">Dropoff:</span> {activeRide.dropoffLabel}
                </p>
                <p className="tabular-nums text-slate-600">
                  Road Distance: {(activeRide.routeDistanceMeters / 1000).toFixed(2)} km · Est. {Math.max(1, Math.round(activeRide.routeDurationSeconds / 60))} min
                </p>
              </div>

              {activeRide.driverName ? (
                <div className="bg-slate-50 rounded-lg p-3 text-xs space-y-1">
                  <p className="font-bold text-slate-900">
                    Assigned Captain: {activeRide.driverName}
                  </p>
                  <p className="font-mono text-slate-700">
                    Vehicle Plate: {activeRide.driverVehiclePlate || 'Verified Two-Wheeler'}
                  </p>
                </div>
              ) : (
                <div className="bg-slate-50 rounded-lg p-3 text-xs space-y-2">
                  <p className="text-slate-700 font-medium">
                    {matchTelemetry ||
                      `Broadcasting to online verified ${activeRide.vehicleType === 'SCOOTY' ? 'Scooty' : 'Gear Bike'} Captains in the Cauvery Delta...`}
                  </p>
                  {activeRide.status === 'SEARCHING_DRIVER' && eligibleRemainingForActiveRide === 0 && uid && (
                    <button
                      type="button"
                      onClick={() => void markNoDriverAvailable(activeRide.id, uid)}
                      className="text-xs font-semibold text-amber-800 underline cursor-pointer"
                    >
                      Mark No Captain Available
                    </button>
                  )}
                </div>
              )}

              {activeRide.paymentMethod === 'UPI' && activeRide.paymentStatus !== 'PAYMENT_COMPLETED' && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 inline-flex items-center gap-1.5">
                      <CreditCard className="w-3.5 h-3.5 text-teal-700" />
                      Razorpay UPI Checkout
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {gatewayConfig?.gatewayReady ? 'Gateway Ready' : 'Credentials Pending'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void handleInitiateUpiOrder(
                        activeRide.finalFareInr ?? activeRide.estimatedFareInr,
                        activeRide.id,
                        activeRide.id
                      )
                    }
                    className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold cursor-pointer"
                  >
                    Create UPI Order (₹{activeRide.finalFareInr ?? activeRide.estimatedFareInr})
                  </button>
                </div>
              )}

              {activeOtp && !activeRide.otpVerified && (
                <div className="bg-slate-900 text-white rounded-lg px-4 py-3 flex items-center justify-between">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-slate-300 font-semibold">
                      Ride Start OTP (Share only at pickup)
                    </p>
                    <p className="text-xs text-slate-400">
                      Captain must enter this code before starting trip
                    </p>
                  </div>
                  <span className="text-2xl font-mono font-bold tracking-widest tabular-nums">
                    {activeOtp}
                  </span>
                </div>
              )}

              {deviationStatus?.deviated && (
                <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 text-xs text-amber-950 space-y-2">
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-700" />
                    Route Deviation Detected ({deviationStatus.minDistanceMeters}m off route)
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleReportDeviation()}
                    className="px-3 py-1.5 rounded bg-amber-900 text-white font-semibold cursor-pointer"
                  >
                    Log Route Deviation Incident
                  </button>
                </div>
              )}

              {/* Safety & Trip Controls */}
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleShareTrip()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  Share Live Trip
                </button>

                <button
                  type="button"
                  onClick={() => void handleTriggerSos()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 cursor-pointer"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                  Emergency SOS (112)
                </button>

                {['REQUESTED', 'SEARCHING_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'DRIVER_ARRIVED'].includes(
                  activeRide.status
                ) && (
                  <button
                    type="button"
                    onClick={() => uid && void cancelRideByCustomer(activeRide, uid)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Cancel Ride
                  </button>
                )}
              </div>

              {sosFallbackLinks && (
                <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs space-y-2">
                  <p className="font-bold text-red-900">Instant Emergency Contact Dispatch:</p>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href="tel:112"
                      className="px-2.5 py-1 rounded bg-red-700 text-white font-bold"
                    >
                      Call 112
                    </a>
                    {sosFallbackLinks.smsHref && (
                      <a
                        href={sosFallbackLinks.smsHref}
                        className="px-2.5 py-1 rounded bg-slate-900 text-white font-semibold"
                      >
                        Send SMS
                      </a>
                    )}
                    {sosFallbackLinks.waHref && (
                      <a
                        href={sosFallbackLinks.waHref}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2.5 py-1 rounded bg-teal-700 text-white font-semibold"
                      >
                        Share via WhatsApp
                      </a>
                    )}
                  </div>
                </div>
              )}

              {shareUrl && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-xs">
                  <span className="font-semibold text-slate-700 block mb-1">Live Share Link:</span>
                  <a
                    href={shareUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-teal-700 underline break-all font-mono"
                  >
                    {shareUrl}
                  </a>
                </div>
              )}
            </div>
          ) : (
            /* Booking Form */
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              {/* Vehicle Selection: STRICTLY GEAR_BIKE & SCOOTY ONLY */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                  {language === 'ta' ? 'இருசக்கர வாகனம் தேர்வு' : 'Two-Wheeler Category'}
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setVehicleType('GEAR_BIKE')}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      vehicleType === 'GEAR_BIKE'
                        ? isWomenPlus
                          ? 'border-rose-800 bg-rose-50/70'
                          : 'border-teal-700 bg-teal-50/70'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                      <Bike className="w-4 h-4" />
                      Gear Bike
                    </div>
                    <span className="text-[11px] text-slate-600 block mt-0.5">
                      கியர் பைக் · Highway &amp; town hops
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setVehicleType('SCOOTY')}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      vehicleType === 'SCOOTY'
                        ? isWomenPlus
                          ? 'border-rose-800 bg-rose-50/70'
                          : 'border-teal-700 bg-teal-50/70'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                      <Bike className="w-4 h-4" />
                      Scooty
                    </div>
                    <span className="text-[11px] text-slate-600 block mt-0.5">
                      ஸ்கூட்டி · Easy market &amp; temple access
                    </span>
                  </button>
                </div>
              </div>

              {/* District Filter & Real GPS Button */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <select
                  value={districtFilter}
                  onChange={(e) => setDistrictFilter(e.target.value as CauveryDistrict | 'ALL')}
                  aria-label="Filter Cauvery Delta District"
                  className="text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800"
                >
                  <option value="ALL">All 4 Delta Districts</option>
                  {CAUVERY_DISTRICTS_META.map((d) => (
                    <option key={d.nameEn} value={d.nameEn}>
                      {d.nameEn} ({d.nameTa})
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={handleUseMyGps}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  <Compass className="w-3.5 h-3.5 text-sky-700" />
                  {gps.status === 'REQUESTING' ? 'Locating GPS...' : 'Detect Device GPS'}
                </button>
              </div>

              {/* Honest GPS Telemetry Readout */}
              {gps.status !== 'IDLE' && (
                <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 space-y-0.5">
                  {gps.lat !== null && gps.lng !== null ? (
                    <>
                      <p className="font-mono text-slate-800 tabular-nums">
                        GPS: {gps.lat.toFixed(5)}, {gps.lng.toFixed(5)} · Accuracy ±{gps.accuracyMeters}m
                      </p>
                      <p className="text-slate-600">
                        Nearest node: {gps.nearestPlaceLabel}
                        {withinDelta === false && ' · Outside Core Cauvery Delta bounds'}
                      </p>
                    </>
                  ) : null}
                  {gps.errorMessage && <p className="text-amber-800 font-medium">{gps.errorMessage}</p>}
                </div>
              )}

              {/* Phase 1: Saved Locations Bar (Home, Work, Favourite) */}
              {uid && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-800 inline-flex items-center gap-1.5">
                      <Bookmark className="w-3.5 h-3.5 text-teal-700" />
                      Saved Locations ({savedLocations.length})
                    </span>
                    <div className="flex items-center gap-1">
                      <select
                        value={saveTitle}
                        onChange={(e) => setSaveTitle(e.target.value as 'HOME' | 'WORK' | 'FAVOURITE')}
                        aria-label="Saved location tag"
                        className="px-1.5 py-1 border border-slate-300 rounded bg-white text-[11px]"
                      >
                        <option value="HOME">Home</option>
                        <option value="WORK">Work</option>
                        <option value="FAVOURITE">Favourite</option>
                      </select>
                      {pickup && (
                        <button
                          type="button"
                          onClick={() => void handleSaveLocation('pickup')}
                          className="px-2 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Save Pickup
                        </button>
                      )}
                      {dropoff && (
                        <button
                          type="button"
                          onClick={() => void handleSaveLocation('dropoff')}
                          className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-800 text-[11px] font-semibold cursor-pointer"
                        >
                          Save Drop
                        </button>
                      )}
                    </div>
                  </div>
                  {savedLocations.length > 0 && (
                    <div className="space-y-1.5">
                      {savedLocations.map((loc) => (
                        <div
                          key={loc.id}
                          className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-teal-800 mr-1.5">[{loc.title}]</span>
                            <span className="text-slate-700 truncate">{loc.label}</span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setPickup({
                                  lat: loc.lat,
                                  lng: loc.lng,
                                  label: loc.label,
                                  source: 'SAVED_LOCATION',
                                })
                              }
                              className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 font-semibold text-[11px] cursor-pointer"
                            >
                              Pickup
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDropoff({
                                  lat: loc.lat,
                                  lng: loc.lng,
                                  label: loc.label,
                                  source: 'SAVED_LOCATION',
                                })
                              }
                              className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold text-[11px] cursor-pointer"
                            >
                              Drop
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteSavedLocation(uid, loc.id)}
                              aria-label="Delete saved location"
                              className="text-slate-400 hover:text-red-600 p-0.5 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Pickup & Dropoff Inputs */}
              <DeltaPlaceInput
                label={language === 'ta' ? 'ஏறும் இடம் (Pickup)' : 'Pickup Street / Landmark'}
                placeholder="Search Tamil or English street, village, bus stand..."
                value={pickup}
                onSelect={(pt) => {
                  setPickup(pt);
                  setPinMode('none');
                }}
                districtFilter={districtFilter}
                language={language}
                isPickingOnMap={pinMode === 'pickup'}
                onPickOnMap={() => setPinMode(pinMode === 'pickup' ? 'none' : 'pickup')}
              />

              <DeltaPlaceInput
                label={language === 'ta' ? 'இறங்கும் இடம் (Dropoff)' : 'Dropoff Street / Landmark'}
                placeholder="Search temple, college, hospital, bazaar..."
                value={dropoff}
                onSelect={(pt) => {
                  setDropoff(pt);
                  setPinMode('none');
                }}
                districtFilter={districtFilter}
                language={language}
                isPickingOnMap={pinMode === 'dropoff'}
                onPickOnMap={() => setPinMode(pinMode === 'dropoff' ? 'none' : 'dropoff')}
              />

              {/* Phase 2: Ride Now vs Schedule Ride Selector */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 inline-flex items-center gap-1.5">
                    <CalendarClock className="w-3.5 h-3.5 text-teal-700" />
                    Pickup Timing
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setBookingMode('NOW')}
                      className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                        bookingMode === 'NOW' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-700'
                      }`}
                    >
                      Ride Now
                    </button>
                    <button
                      type="button"
                      onClick={() => setBookingMode('SCHEDULED')}
                      className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                        bookingMode === 'SCHEDULED' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-700'
                      }`}
                    >
                      Schedule Later
                    </button>
                  </div>
                </div>
                {bookingMode === 'SCHEDULED' && (
                  <input
                    type="datetime-local"
                    value={scheduledAtInput}
                    onChange={(e) => setScheduledAtInput(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white text-xs"
                  />
                )}
              </div>

              {/* Phase 4 & 5: Payment Method & Promo Coupon */}
              <div className="space-y-2 text-xs">
                <div className="grid grid-cols-3 gap-2">
                  {(['CASH', 'UPI', 'WALLET'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPaymentMethod(m)}
                      className={`py-2 px-2 rounded-lg border font-semibold cursor-pointer ${
                        paymentMethod === m
                          ? 'border-teal-700 bg-teal-50 text-teal-900'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {m === 'CASH'
                        ? 'Cash (Active)'
                        : m === 'UPI'
                          ? gatewayConfig?.gatewayReady
                            ? 'UPI (Razorpay)'
                            : 'UPI (Not Configured)'
                          : 'Wallet'}
                    </button>
                  ))}
                </div>
                {gatewayConfig && !gatewayConfig.gatewayReady && (
                  <p className="text-[11px] text-slate-500">
                    Cash payments are active. Razorpay UPI &amp; Wallet top-ups are disabled until RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET are configured.
                  </p>
                )}
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Tag className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value)}
                      placeholder="Promo code (DELTA50, SAFETYPLUS, FIRSTRIDE)"
                      className="w-full pl-8 pr-2.5 py-2 border border-slate-300 rounded-lg text-xs uppercase"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleApplyCoupon()}
                    className="px-3 py-2 rounded-lg border border-slate-300 font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    Apply
                  </button>
                </div>
              </div>

              {/* Real Road Route & Fare Breakdown */}
              {route && route.source === 'UNAVAILABLE' && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
                  {route.error || 'Road route unavailable between selected points.'}
                </div>
              )}

              {route && route.source === 'GOOGLE_ROUTES_API' && fareBreakdown && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <span className="font-bold text-slate-900 inline-flex items-center gap-1.5">
                      <Navigation className="w-3.5 h-3.5 text-teal-700" />
                      Road Route Estimate
                    </span>
                    <span className="font-mono font-semibold text-slate-800 tabular-nums">
                      {(route.distanceMeters / 1000).toFixed(2)} km · {Math.max(1, Math.round(route.durationSeconds / 60))} min
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-y-1 text-slate-600 tabular-nums">
                    <span>Base fare</span>
                    <span className="text-right">₹{fareBreakdown.baseFareInr.toFixed(2)}</span>
                    <span>Distance charge</span>
                    <span className="text-right">₹{fareBreakdown.distanceChargeInr.toFixed(2)}</span>
                    <span>Time + platform fee</span>
                    <span className="text-right">
                      ₹{(fareBreakdown.timeChargeInr + fareBreakdown.platformChargeInr).toFixed(2)}
                    </span>
                    <span>Taxes ({activeFareConfig.taxPercent}%)</span>
                    <span className="text-right">₹{fareBreakdown.taxInr.toFixed(2)}</span>
                    {fareBreakdown.discountInr > 0 && (
                      <>
                        <span className="text-teal-800 font-semibold">Promo ({appliedCoupon?.code})</span>
                        <span className="text-right text-teal-800 font-semibold">-₹{fareBreakdown.discountInr.toFixed(2)}</span>
                      </>
                    )}
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-sm font-bold text-slate-900 tabular-nums">
                    <span>Total Estimated Fare</span>
                    <span>₹{fareBreakdown.totalInr}</span>
                  </div>
                </div>
              )}

              <div className="text-xs text-slate-600 flex items-center justify-between border-t border-slate-100 pt-3">
                <span>
                  Online {serviceType === 'WOMEN_SAFETY_PLUS' ? 'verified women ' : ''}
                  {vehicleType === 'SCOOTY' ? 'Scooty' : 'Gear Bike'} Captains:
                </span>
                <span className="font-bold text-slate-900 tabular-nums">
                  {matchingOnlineDrivers.length} online
                </span>
              </div>

              <button
                type="button"
                disabled={bookingBusy}
                onClick={() => void handleBookRide()}
                className={`w-full py-3 rounded-xl text-sm font-bold text-white transition-colors cursor-pointer disabled:opacity-50 ${
                  isWomenPlus
                    ? 'bg-rose-800 hover:bg-rose-900'
                    : 'bg-teal-700 hover:bg-teal-800'
                }`}
              >
                {bookingBusy
                  ? 'Confirming Booking...'
                  : !uid
                    ? 'Sign In with Google to Book Two-Wheeler'
                    : bookingMode === 'SCHEDULED'
                      ? `Schedule ${vehicleType === 'SCOOTY' ? 'Scooty' : 'Gear Bike'} Ride`
                      : isWomenPlus
                        ? 'Book Women Safety Plus Ride'
                        : `Book ${vehicleType === 'SCOOTY' ? 'Scooty' : 'Gear Bike'} Ride`}
              </button>
            </div>
          )}

          {/* Scheduled Rides Queue */}
          {scheduledRides.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5 text-xs">
              <p className="font-bold text-slate-900 flex items-center gap-1.5">
                <CalendarClock className="w-4 h-4 text-teal-700" />
                Upcoming Scheduled Rides ({scheduledRides.length})
              </p>
              {scheduledRides.map((sr) => (
                <div key={sr.id} className="border border-slate-200 rounded-lg p-2.5 space-y-1.5">
                  <p className="font-semibold text-slate-900">
                    {sr.pickupLabel} → {sr.dropoffLabel}
                  </p>
                  <p className="text-slate-600">
                    Pickup: {sr.scheduledTime ? new Date(sr.scheduledTime).toLocaleString() : 'Scheduled'} · ₹{sr.estimatedFareInr}
                  </p>
                  <div className="flex gap-2">
                    {uid && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            void activateScheduledRide(sr.id, uid);
                            void removeServerScheduledJob(sr.id);
                          }}
                          className="px-2.5 py-1 rounded bg-teal-700 text-white font-semibold cursor-pointer"
                        >
                          Dispatch Now
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void cancelRideByCustomer(sr, uid);
                            void removeServerScheduledJob(sr.id);
                          }}
                          className="px-2.5 py-1 rounded border border-slate-300 text-slate-700 font-semibold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Phase 5: Wallet & Payment Gateway Panel */}
          {uid && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 inline-flex items-center gap-1.5">
                  <Wallet className="w-4 h-4 text-teal-700" />
                  Delta Wallet: ₹{userProfile?.walletBalanceInr ?? 0}
                </span>
                <button
                  type="button"
                  onClick={() => setShowWalletPanel(!showWalletPanel)}
                  className="text-teal-700 font-semibold hover:underline cursor-pointer"
                >
                  {showWalletPanel ? 'Hide Ledger' : 'Manage / Top Up'}
                </button>
              </div>
              {showWalletPanel && (
                <div className="space-y-2.5 pt-2 border-t border-slate-100">
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={10}
                      max={20000}
                      value={walletTopUpAmount}
                      onChange={(e) => setWalletTopUpAmount(Number(e.target.value))}
                      className="w-24 px-2 py-1.5 border border-slate-300 rounded font-mono"
                    />
                    <button
                      type="button"
                      disabled={!gatewayConfig?.gatewayReady}
                      onClick={() =>
                        void handleInitiateUpiOrder(walletTopUpAmount, `wallet_${uid.slice(0, 8)}`)
                      }
                      className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {gatewayConfig?.gatewayReady ? 'Top Up via Razorpay UPI' : 'UPI Not Configured'}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Gateway status: {gatewayConfig?.gatewayReady ? 'Razorpay Configured' : 'NOT_CONFIGURED (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET optional)'}. Cash payments remain active.
                  </p>
                  {walletLedger.length > 0 && (
                    <div className="divide-y divide-slate-100 max-h-32 overflow-y-auto">
                      {walletLedger.slice(0, 5).map((entry) => (
                        <div key={entry.id} className="py-1.5 flex justify-between">
                          <span className="text-slate-700 truncate">{entry.description}</span>
                          <span className="font-mono font-bold">
                            {entry.type === 'DEBIT' ? '-' : '+'}₹{entry.amountInr}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Post-Ride Rating & Payment Settlement */}
          {unratedCompletedRide && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <CheckCircle2 className="w-4 h-4 text-teal-700" />
                Rate Completed Ride · ₹{unratedCompletedRide.finalFareInr ?? unratedCompletedRide.estimatedFareInr}
              </div>
              <p className="text-xs text-slate-600">
                {unratedCompletedRide.pickupLabel} → {unratedCompletedRide.dropoffLabel}
              </p>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRatingVal(star)}
                    className="p-1 cursor-pointer"
                    aria-label={`Rate ${star} stars`}
                  >
                    <Star
                      className={`w-5 h-5 ${
                        star <= ratingVal ? 'text-amber-500 fill-amber-500' : 'text-slate-300'
                      }`}
                    />
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                placeholder="Optional feedback on safety or pickup..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                onClick={() =>
                  void submitCustomerRideFeedback(
                    unratedCompletedRide.id,
                    ratingVal,
                    feedbackText,
                    'PAYMENT_COMPLETED',
                    unratedCompletedRide.driverId
                  )
                }
                className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
              >
                Submit Rating &amp; Confirm Payment
              </button>
            </div>
          )}

          {statusMessage && (
            <p className="text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 rounded-lg p-3">
              {statusMessage}
            </p>
          )}
          {errorMessage && (
            <p className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
              {errorMessage}
            </p>
          )}
        </div>

        {/* Right: Interactive Google Map + Ride History & Support */}
        <div className="lg:col-span-7 space-y-5">
          <DeltaMapPanel
            pickup={pickup}
            dropoff={dropoff}
            gpsPoint={gps.lat !== null && gps.lng !== null ? { lat: gps.lat, lng: gps.lng } : null}
            onlineDrivers={mapDriversToDisplay}
            serviceType={serviceType}
            pinMode={pinMode}
            onMapPinSelected={(mode, pt) => {
              if (mode === 'pickup') setPickup(pt);
              else setDropoff(pt);
              setPinMode('none');
            }}
            onRouteComputed={setRoute}
            heightClass="h-[440px]"
          />

          {/* Recent Rides & Support */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Your Recent Rides ({myRides.length})
              </h3>
              <button
                type="button"
                onClick={() => setShowSupportForm(!showSupportForm)}
                className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
              >
                {showSupportForm ? 'Hide Support Form' : 'Raise Support / Lost & Found'}
              </button>
            </div>

            {showSupportForm && (
              <form onSubmit={(e) => void handleCreateSupportTicket(e)} className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={ticketCategory}
                    onChange={(e) =>
                      setTicketCategory(
                        e.target.value as
                          | 'SAFETY'
                          | 'FARE'
                          | 'GPS_MAP'
                          | 'ACCOUNT'
                          | 'LOST_AND_FOUND'
                          | 'GENERAL'
                      )
                    }
                    className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  >
                    <option value="GENERAL">General</option>
                    <option value="LOST_AND_FOUND">Lost &amp; Found</option>
                    <option value="SAFETY">Women Safety</option>
                    <option value="FARE">Fare Inquiry</option>
                    <option value="GPS_MAP">GPS / Street Missing</option>
                    <option value="ACCOUNT">Account</option>
                  </select>
                  <input
                    type="text"
                    value={ticketSubject}
                    onChange={(e) => setTicketSubject(e.target.value)}
                    placeholder="Subject (e.g. Left bag on Scooty)"
                    className="sm:col-span-2 text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  />
                </div>
                <textarea
                  rows={2}
                  value={ticketMessage}
                  onChange={(e) => setTicketMessage(e.target.value)}
                  placeholder="Describe your issue, lost item, or missing village street..."
                  className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                />
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
                >
                  Submit Ticket
                </button>
              </form>
            )}

            {myRides.length === 0 ? (
              <p className="text-xs text-slate-500">
                {uid
                  ? 'No rides booked yet. Select a pickup and dropoff above to calculate your route.'
                  : 'Sign in with Google to view your booking history and receipts.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {myRides.slice(0, 5).map((r) => (
                  <div key={r.id} className="py-2.5 flex items-start justify-between gap-4 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-semibold text-slate-900 truncate">
                        {r.pickupLabel} → {r.dropoffLabel}
                      </p>
                      <p className="text-slate-500">
                        {r.serviceType === 'WOMEN_SAFETY_PLUS' ? 'Women Safety Plus' : "Men's Rides"} · {r.vehicleType} · {r.status.replace(/_/g, ' ')}
                      </p>
                    </div>
                    <span className="font-mono font-bold text-slate-900 shrink-0 tabular-nums">
                      ₹{r.finalFareInr ?? r.estimatedFareInr}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {myTickets.length > 0 && (
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <p className="text-xs font-bold text-slate-700">Support &amp; Lost &amp; Found Tickets ({myTickets.length})</p>
                {myTickets.slice(0, 5).map((t) => (
                  <div key={t.id} className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        [{t.category}] {t.subject}
                      </span>
                      <span className="font-bold text-teal-800">{t.status}</span>
                    </div>
                    <p className="text-slate-600">{t.message}</p>
                    {t.adminReply && (
                      <p className="text-teal-900 bg-teal-50 border border-teal-200 rounded px-2 py-1">
                        <span className="font-bold">Admin Reply:</span> {t.adminReply}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
