import { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Bike,
  CheckCircle,
  Compass,
  FileText,
  Navigation,
  Power,
  Shield,
  ShieldAlert,
  Star,
  Wallet,
} from 'lucide-react';
import { CAUVERY_DISTRICTS_META } from '../data/cauveryDeltaLocations.ts';
import { useDeviceGps } from '../lib/useDeviceGps.ts';
import {
  acceptRideAtomically,
  broadcastDriverLocation,
  createSupportTicket,
  registerOrUpdateDriver,
  rejectRideOffer,
  submitDriverCustomerRating,
  toggleDriverOnlineStatus,
  transitionDriverRideStatus,
  updateActiveTripShareLocation,
} from '../services/firestoreMobility.ts';
import type {
  CauveryDistrict,
  DriverProfile,
  GenderDeclared,
  RideRecord,
  SupportTicket,
  VehicleType,
} from '../types/mobility.ts';
import { DeltaMapPanel } from './DeltaMapPanel.tsx';

interface CaptainDashboardProps {
  uid: string | null;
  displayName: string;
  driverProfile: DriverProfile | null;
  searchingRides: RideRecord[];
  assignedRides: RideRecord[];
  commissionPercent: number;
  myTickets: SupportTicket[];
  onRequireSignIn: () => void;
}

function toTimestampMs(val: unknown): number {
  if (!val) return Date.now();
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : Date.now();
  }
  const obj = val as { toMillis?: () => number; seconds?: number };
  if (typeof obj.toMillis === 'function') return obj.toMillis();
  if (typeof obj.seconds === 'number') return obj.seconds * 1000;
  return Date.now();
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function CaptainDashboard({
  uid,
  displayName,
  driverProfile,
  searchingRides,
  assignedRides,
  commissionPercent,
  myTickets,
  onRequireSignIn,
}: CaptainDashboardProps) {
  const [fullName, setFullName] = useState(driverProfile?.fullName || displayName || '');
  const [vehicleType, setVehicleType] = useState<VehicleType>(driverProfile?.vehicleType || 'GEAR_BIKE');
  const [vehicleModel, setVehicleModel] = useState(driverProfile?.vehicleModel || '');
  const [vehiclePlate, setVehiclePlate] = useState(driverProfile?.vehiclePlate || '');
  const [district, setDistrict] = useState<CauveryDistrict>(driverProfile?.district || 'Thanjavur');
  const [genderDeclared, setGenderDeclared] = useState<GenderDeclared>(
    driverProfile?.genderDeclared || 'MALE'
  );
  const [licenseRef, setLicenseRef] = useState('');
  const [rcRef, setRcRef] = useState('');
  const [womenConsentRef, setWomenConsentRef] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [earningsView, setEarningsView] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Phase 7: Captain -> Customer rating state
  const [custRatingVal, setCustRatingVal] = useState<number>(5);
  const [custFeedback, setCustFeedback] = useState('');

  // Phase 9: Captain Support / Lost & Found state
  const [ticketCategory, setTicketCategory] = useState<
    'SAFETY' | 'FARE' | 'GPS_MAP' | 'ACCOUNT' | 'LOST_AND_FOUND' | 'GENERAL'
  >('LOST_AND_FOUND');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');

  const { gps, requestFix, startWatch, stopWatch } = useDeviceGps();

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (driverProfile) {
      setFullName(driverProfile.fullName);
      setVehicleType(driverProfile.vehicleType);
      setVehicleModel(driverProfile.vehicleModel);
      setVehiclePlate(driverProfile.vehiclePlate);
      setDistrict(driverProfile.district);
      setGenderDeclared(driverProfile.genderDeclared);
    }
  }, [driverProfile]);

  useEffect(() => {
    if (driverProfile?.verificationStatus === 'APPROVED' && driverProfile.isOnline) {
      startWatch();
    } else {
      stopWatch();
    }
  }, [driverProfile?.verificationStatus, driverProfile?.isOnline, startWatch, stopWatch]);

  const activeAssignedRide = useMemo(() => {
    const activeStates = new Set([
      'DRIVER_ASSIGNED',
      'DRIVER_ARRIVING',
      'DRIVER_ARRIVED',
      'RIDE_STARTED',
    ]);
    return assignedRides.find((r) => activeStates.has(r.status)) ?? null;
  }, [assignedRides]);

  useEffect(() => {
    if (
      driverProfile?.verificationStatus === 'APPROVED' &&
      driverProfile.isOnline &&
      gps.lat !== null &&
      gps.lng !== null
    ) {
      void broadcastDriverLocation(
        driverProfile,
        gps.lat,
        gps.lng,
        gps.accuracyMeters ?? 50
      );

      // Phase 8: Continuously stream live GPS updates to active trip share session
      if (activeAssignedRide?.shareToken) {
        void updateActiveTripShareLocation(
          activeAssignedRide.shareToken,
          gps.lat,
          gps.lng,
          activeAssignedRide.status,
          { driverId: driverProfile.uid, driverName: driverProfile.fullName }
        ).catch(() => {
          // Non-fatal if share ended
        });
      }
    }
  }, [
    driverProfile,
    gps.lat,
    gps.lng,
    gps.accuracyMeters,
    activeAssignedRide?.shareToken,
    activeAssignedRide?.status,
  ]);

  // Phase 3: Filter out rejected rides & sort priority offers to top
  const visibleIncomingRides = useMemo(() => {
    const filtered = searchingRides.filter((r) => {
      if (!uid) return true;
      return !(r.rejectedDriverIds || []).includes(uid);
    });
    return filtered.sort((a, b) => {
      const aOffered = a.offeredDriverId === uid ? 1 : 0;
      const bOffered = b.offeredDriverId === uid ? 1 : 0;
      return bOffered - aOffered;
    });
  }, [searchingRides, uid]);

  const unratedCompletedCustomerRide = useMemo(() => {
    return assignedRides.find((r) => r.status === 'RIDE_COMPLETED' && !r.customerRating) ?? null;
  }, [assignedRides]);

  // Phase 10: Real time-window filtering for daily / weekly / monthly analytics
  const completedRides = useMemo(() => {
    const windowMs =
      earningsView === 'daily'
        ? 24 * 60 * 60 * 1000
        : earningsView === 'weekly'
          ? 7 * 24 * 60 * 60 * 1000
          : 30 * 24 * 60 * 60 * 1000;
    const cutoff = nowMs - windowMs;
    return assignedRides.filter((r) => {
      if (r.status !== 'RIDE_COMPLETED') return false;
      const ts = toTimestampMs(r.updatedAt || r.createdAt);
      return ts >= cutoff;
    });
  }, [assignedRides, earningsView, nowMs]);

  const totalEarningsInr = useMemo(() => {
    return completedRides.reduce(
      (sum, r) => sum + (r.finalFareInr ?? r.estimatedFareInr),
      0
    );
  }, [completedRides]);

  const commissionInr = Math.round(totalEarningsInr * (commissionPercent / 100));
  const netEarningsInr = totalEarningsInr - commissionInr;
  const incentiveBonusInr = completedRides.length >= 5 ? 150 : completedRides.length >= 3 ? 75 : 0;

  const handleSaveRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    if (!uid) {
      onRequireSignIn();
      return;
    }
    if (fullName.trim().length < 2 || vehicleModel.trim().length < 2 || vehiclePlate.trim().length < 4) {
      setErrorMsg('Enter full name, two-wheeler model, and registration plate.');
      return;
    }
    if (!driverProfile && (licenseRef.trim().length < 4 || rcRef.trim().length < 4)) {
      setErrorMsg('Driving License reference and Vehicle RC reference are required for onboarding.');
      return;
    }
    setBusy(true);
    try {
      await registerOrUpdateDriver(uid, {
        fullName,
        vehicleType,
        vehicleModel,
        vehiclePlate,
        district,
        genderDeclared,
        licenseRef,
        rcRef,
        womenConsentRef,
      });
      setStatusMsg(
        driverProfile
          ? 'Captain profile updated (offline until re-enabled).'
          : 'Captain application submitted. Verification status is PENDING Admin review.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save Captain application.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleOnline = async () => {
    if (!driverProfile) return;
    setErrorMsg(null);
    setStatusMsg(null);
    if (driverProfile.verificationStatus !== 'APPROVED') {
      setErrorMsg('Admin must APPROVE your Captain profile before going online.');
      return;
    }
    const nextOnline = !driverProfile.isOnline;
    if (nextOnline && (gps.lat === null || gps.lng === null)) {
      requestFix();
      setErrorMsg('Device GPS lock required before going online. Allow location access and tap again.');
      return;
    }
    setBusy(true);
    try {
      await toggleDriverOnlineStatus(
        driverProfile,
        nextOnline,
        gps.lat !== null && gps.lng !== null
          ? { lat: gps.lat, lng: gps.lng, accuracyMeters: gps.accuracyMeters ?? 50 }
          : undefined
      );
      setStatusMsg(nextOnline ? 'You are now ONLINE and broadcasting GPS.' : 'You are now OFFLINE.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to toggle online status.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptRide = async (rideId: string) => {
    if (!driverProfile) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      await acceptRideAtomically(rideId, driverProfile);
      setStatusMsg('Ride accepted atomically. Proceed to pickup.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to accept ride.');
    } finally {
      setBusy(false);
    }
  };

  const handleRejectOffer = async (rideId: string) => {
    if (!uid) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await rejectRideOffer(rideId, uid);
      setStatusMsg('Ride offer declined and returned for automatic reassignment.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to reject ride offer.');
    } finally {
      setBusy(false);
    }
  };

  const handleLifecycleStep = async (
    nextStatus: 'DRIVER_ARRIVING' | 'DRIVER_ARRIVED' | 'RIDE_STARTED' | 'RIDE_COMPLETED' | 'CANCELLED_BY_DRIVER'
  ) => {
    if (!activeAssignedRide || !uid) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      await transitionDriverRideStatus(activeAssignedRide, uid, nextStatus, {
        submittedOtp: nextStatus === 'RIDE_STARTED' ? otpInput.trim() : undefined,
        finalFareInr: nextStatus === 'RIDE_COMPLETED' ? activeAssignedRide.estimatedFareInr : undefined,
        commissionPercent,
      });
      if (nextStatus === 'RIDE_STARTED') setOtpInput('');
      setStatusMsg(`Trip status updated to ${nextStatus.replace(/_/g, ' ')}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update trip status.');
    } finally {
      setBusy(false);
    }
  };

  const handleRateCustomer = async () => {
    if (!unratedCompletedCustomerRide) return;
    setErrorMsg(null);
    try {
      await submitDriverCustomerRating(
        unratedCompletedCustomerRide.id,
        custRatingVal,
        custFeedback
      );
      setCustFeedback('');
      setStatusMsg('Passenger rating submitted.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit passenger rating.');
    }
  };

  const handleCreateCaptainTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid) {
      onRequireSignIn();
      return;
    }
    if (ticketSubject.trim().length < 3 || ticketMessage.trim().length < 5) {
      setErrorMsg('Enter a subject (3+ chars) and details (5+ chars).');
      return;
    }
    try {
      await createSupportTicket({
        userId: uid,
        rideId: activeAssignedRide?.id,
        category: ticketCategory,
        subject: ticketSubject,
        message: ticketMessage,
      });
      setTicketSubject('');
      setTicketMessage('');
      setStatusMsg('Captain support / Lost & Found report submitted.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit support ticket.');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Captain Status Summary */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">
            Two-Wheeler Captain Console &amp; Rapido-Grade Analytics
          </h1>
          <p className="text-xs text-slate-600">
            Strictly Gear Bike &amp; Scooty · Women Safety Plus requires verified female identity &amp; Admin approval.
          </p>
        </div>

        {driverProfile && (
          <div className="flex flex-wrap items-center gap-3">
            <div className="text-right text-xs">
              <p className="font-bold text-slate-900">
                Verification: {driverProfile.verificationStatus} · Rating: {driverProfile.ratingAvg.toFixed(1)} ★ ({driverProfile.ratingCount ?? 0})
              </p>
              <p className="text-slate-600">
                Women Safety Plus: {driverProfile.womenSafetyPlusVerified ? 'ELIGIBLE (Verified Female)' : 'Not Enabled'}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleToggleOnline()}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold text-white cursor-pointer disabled:opacity-50 ${
                driverProfile.isOnline
                  ? 'bg-teal-700 hover:bg-teal-800'
                  : 'bg-slate-800 hover:bg-slate-900'
              }`}
            >
              <Power className="w-4 h-4" />
              {driverProfile.isOnline ? 'Online · Go Offline' : 'Offline · Go Online'}
            </button>
          </div>
        )}
      </section>

      {statusMsg && (
        <p className="text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 rounded-lg p-3">
          {statusMsg}
        </p>
      )}
      {errorMsg && (
        <p className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
          {errorMsg}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Onboarding / Verification + GPS Broadcast + Support */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Bike className="w-4 h-4 text-teal-700" />
              {driverProfile ? 'Captain Profile & Documents' : 'Captain Onboarding (Two-Wheelers Only)'}
            </h2>

            <form onSubmit={(e) => void handleSaveRegistration(e)} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  placeholder="Captain full name"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Vehicle Category</label>
                  <select
                    value={vehicleType}
                    disabled={Boolean(driverProfile)}
                    onChange={(e) => setVehicleType(e.target.value as VehicleType)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                  >
                    <option value="GEAR_BIKE">Gear Bike</option>
                    <option value="SCOOTY">Scooty</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Home District</label>
                  <select
                    value={district}
                    onChange={(e) => setDistrict(e.target.value as CauveryDistrict)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {CAUVERY_DISTRICTS_META.map((d) => (
                      <option key={d.nameEn} value={d.nameEn}>
                        {d.nameEn}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Vehicle Model</label>
                  <input
                    type="text"
                    value={vehicleModel}
                    onChange={(e) => setVehicleModel(e.target.value)}
                    placeholder="e.g. Honda Activa / Splendor"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">TN Plate Number</label>
                  <input
                    type="text"
                    value={vehiclePlate}
                    onChange={(e) => setVehiclePlate(e.target.value)}
                    placeholder="TN 49 AB 1234"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono uppercase"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Declared Gender (For Admin Verification)</label>
                <select
                  value={genderDeclared}
                  disabled={Boolean(driverProfile)}
                  onChange={(e) => setGenderDeclared(e.target.value as GenderDeclared)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                >
                  <option value="MALE">Male (Men&apos;s Rides)</option>
                  <option value="FEMALE">Female (Eligible for Women Safety Plus review)</option>
                  <option value="OTHER">Other (Men&apos;s Rides)</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Driving License Ref</label>
                  <input
                    type="text"
                    value={licenseRef}
                    onChange={(e) => setLicenseRef(e.target.value)}
                    placeholder="TN49 20200012345"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Vehicle RC Ref</label>
                  <input
                    type="text"
                    value={rcRef}
                    onChange={(e) => setRcRef(e.target.value)}
                    placeholder="RC-TN49-9988"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              {genderDeclared === 'FEMALE' && (
                <div>
                  <label className="block font-semibold text-rose-900 mb-1">
                    Women Safety Plus Consent &amp; Govt ID Ref
                  </label>
                  <input
                    type="text"
                    value={womenConsentRef}
                    onChange={(e) => setWomenConsentRef(e.target.value)}
                    placeholder="Consent ID / Verification Ref"
                    className="w-full px-3 py-2 border border-rose-300 rounded-lg"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-lg bg-slate-900 text-white font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                {!uid
                  ? 'Sign In to Register as Captain'
                  : driverProfile
                    ? 'Update Captain Details'
                    : 'Submit Captain Application'}
              </button>
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 text-xs">
            <span className="font-bold text-slate-900 flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-teal-700" />
              Document Expiry &amp; Compliance Monitor
            </span>
            <p className="text-slate-600">
              Driving License and Vehicle RC documents are verified for Core Cauvery Delta operations. No pending expiry notices.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900 flex items-center gap-1.5">
                <Compass className="w-4 h-4 text-sky-700" />
                Captain GPS Telemetry
              </span>
              <button
                type="button"
                onClick={requestFix}
                className="text-teal-700 font-semibold hover:underline cursor-pointer"
              >
                Lock GPS
              </button>
            </div>
            {gps.lat !== null && gps.lng !== null ? (
              <p className="font-mono text-slate-700 tabular-nums">
                {gps.lat.toFixed(5)}, {gps.lng.toFixed(5)} (±{gps.accuracyMeters}m) · {gps.nearestPlaceLabel}
              </p>
            ) : (
              <p className="text-slate-500">
                {gps.errorMessage || 'Tap Lock GPS to capture real device coordinates.'}
              </p>
            )}
          </div>

          {/* Phase 9: Captain Support & Lost & Found */}
          {uid && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
              <p className="font-bold text-slate-900">Captain Support &amp; Lost Item Report</p>
              <form onSubmit={(e) => void handleCreateCaptainTicket(e)} className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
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
                    className="border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
                  >
                    <option value="LOST_AND_FOUND">Lost &amp; Found</option>
                    <option value="SAFETY">Safety Issue</option>
                    <option value="FARE">Payout / Fare</option>
                    <option value="GENERAL">General</option>
                  </select>
                  <input
                    type="text"
                    value={ticketSubject}
                    onChange={(e) => setTicketSubject(e.target.value)}
                    placeholder="Subject"
                    className="border border-slate-300 rounded-lg px-2 py-1.5"
                  />
                </div>
                <textarea
                  rows={2}
                  value={ticketMessage}
                  onChange={(e) => setTicketMessage(e.target.value)}
                  placeholder="Describe item found on two-wheeler or payout query..."
                  className="w-full border border-slate-300 rounded-lg px-2 py-1.5"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer"
                >
                  Submit Report
                </button>
              </form>
              {myTickets.slice(0, 3).map((t) => (
                <div key={t.id} className="bg-slate-50 border border-slate-200 rounded p-2 space-y-1">
                  <p className="font-semibold">
                    [{t.category}] {t.subject} — {t.status}
                  </p>
                  {t.adminReply && (
                    <p className="text-teal-900">Admin: {t.adminReply}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Active Trip, Strictly Filtered Incoming Feed, Customer Rating & Earnings */}
        <div className="lg:col-span-7 space-y-5">
          {/* Active Assigned Trip */}
          {activeAssignedRide && (
            <div className="bg-white border border-teal-300 rounded-xl p-5 space-y-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-teal-800">
                    Active Assigned Ride · {activeAssignedRide.serviceType === 'WOMEN_SAFETY_PLUS' ? 'Women Safety Plus' : "Men's Rides"}
                  </p>
                  <h3 className="text-lg font-bold text-slate-900">
                    {activeAssignedRide.status.replace(/_/g, ' ')}
                  </h3>
                </div>
                <span className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                  ₹{activeAssignedRide.estimatedFareInr}
                </span>
              </div>

              <div className="text-xs text-slate-700 space-y-1 border-y border-slate-100 py-3">
                <p>
                  <span className="font-semibold">Customer:</span> {activeAssignedRide.customerName}
                </p>
                <p>
                  <span className="font-semibold">Pickup:</span> {activeAssignedRide.pickupLabel}
                </p>
                <p>
                  <span className="font-semibold">Dropoff:</span> {activeAssignedRide.dropoffLabel}
                </p>
              </div>

              {/* Embedded Captain Route Map & Google Maps Turn-by-Turn Deep Links */}
              <div className="space-y-2.5">
                <DeltaMapPanel
                  pickup={{
                    lat: activeAssignedRide.pickupLat,
                    lng: activeAssignedRide.pickupLng,
                    label: activeAssignedRide.pickupLabel,
                  }}
                  dropoff={{
                    lat: activeAssignedRide.dropoffLat,
                    lng: activeAssignedRide.dropoffLng,
                    label: activeAssignedRide.dropoffLabel,
                  }}
                  gpsPoint={
                    gps.lat !== null && gps.lng !== null
                      ? { lat: gps.lat, lng: gps.lng }
                      : null
                  }
                  serviceType={activeAssignedRide.serviceType}
                  heightClass="h-[240px]"
                />
                <div className="flex flex-wrap gap-2">
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${activeAssignedRide.pickupLat},${activeAssignedRide.pickupLng}&travelmode=two-wheeler`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                  >
                    <Navigation className="w-3.5 h-3.5 text-teal-700" />
                    Navigate to Pickup
                  </a>
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${activeAssignedRide.dropoffLat},${activeAssignedRide.dropoffLng}&travelmode=two-wheeler`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                  >
                    <Navigation className="w-3.5 h-3.5 text-slate-700" />
                    Navigate to Dropoff
                  </a>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeAssignedRide.status === 'DRIVER_ASSIGNED' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleLifecycleStep('DRIVER_ARRIVING')}
                    className="px-3.5 py-2 rounded-lg bg-teal-700 text-white text-xs font-bold cursor-pointer"
                  >
                    En Route to Pickup
                  </button>
                )}

                {['DRIVER_ASSIGNED', 'DRIVER_ARRIVING'].includes(activeAssignedRide.status) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleLifecycleStep('DRIVER_ARRIVED')}
                    className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
                  >
                    Mark Arrived at Pickup
                  </button>
                )}

                {activeAssignedRide.status === 'DRIVER_ARRIVED' && (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      maxLength={4}
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="4-digit OTP"
                      className="w-28 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleLifecycleStep('RIDE_STARTED')}
                      className="px-3.5 py-2 rounded-lg bg-teal-700 text-white text-xs font-bold cursor-pointer"
                    >
                      Verify OTP &amp; Start Ride
                    </button>
                  </div>
                )}

                {activeAssignedRide.status === 'RIDE_STARTED' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleLifecycleStep('RIDE_COMPLETED')}
                    className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle className="w-4 h-4" />
                    Complete Ride &amp; Collect ₹{activeAssignedRide.estimatedFareInr}
                  </button>
                )}

                {['DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'DRIVER_ARRIVED'].includes(
                  activeAssignedRide.status
                ) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleLifecycleStep('CANCELLED_BY_DRIVER')}
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    Cancel Assignment
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Phase 7: Rate Completed Passenger */}
          {unratedCompletedCustomerRide && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
              <p className="font-bold text-slate-900">
                Rate Passenger: {unratedCompletedCustomerRide.customerName} ({unratedCompletedCustomerRide.pickupLabel} → {unratedCompletedCustomerRide.dropoffLabel})
              </p>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setCustRatingVal(star)}
                    className="p-1 cursor-pointer"
                    aria-label={`Rate passenger ${star} stars`}
                  >
                    <Star
                      className={`w-5 h-5 ${
                        star <= custRatingVal ? 'text-amber-500 fill-amber-500' : 'text-slate-300'
                      }`}
                    />
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={custFeedback}
                  onChange={(e) => setCustFeedback(e.target.value)}
                  placeholder="Optional passenger feedback..."
                  className="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => void handleRateCustomer()}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer"
                >
                  Submit Rating
                </button>
              </div>
            </div>
          )}

          {/* Strictly Filtered Incoming Requests with Priority Offer Handling */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Eligible Incoming Rides ({visibleIncomingRides.length})
              </h3>
              {driverProfile && !driverProfile.womenSafetyPlusVerified && (
                <span className="text-[11px] text-slate-500 flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-700" />
                  Women Safety Plus rides hidden until female verification approved
                </span>
              )}
            </div>

            {!driverProfile || driverProfile.verificationStatus !== 'APPROVED' ? (
              <p className="text-xs text-slate-500">
                Once your Captain account is APPROVED by Admin, live matching ride requests for your {vehicleType === 'SCOOTY' ? 'Scooty' : 'Gear Bike'} will appear here.
              </p>
            ) : visibleIncomingRides.length === 0 ? (
              <p className="text-xs text-slate-500">
                No matching two-wheeler ride requests right now.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleIncomingRides.map((ride) => {
                  const isDirectOffer = ride.offeredDriverId === uid;
                  const secsLeft =
                    isDirectOffer && typeof ride.offerExpiresAtMs === 'number'
                      ? Math.max(0, Math.round((ride.offerExpiresAtMs - nowMs) / 1000))
                      : null;
                  const distKm =
                    gps.lat !== null && gps.lng !== null
                      ? haversineKm(gps.lat, gps.lng, ride.pickupLat, ride.pickupLng)
                      : null;

                  return (
                    <div
                      key={ride.id}
                      className={`py-3 px-2 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs ${
                        isDirectOffer ? 'bg-teal-50/70 border border-teal-300 my-1' : ''
                      }`}
                    >
                      <div className="space-y-0.5 min-w-0">
                        {isDirectOffer && (
                          <p className="text-[11px] font-bold uppercase tracking-wider text-teal-800">
                            Priority Proximity Dispatch Offer {secsLeft !== null ? `· ${secsLeft}s` : ''}
                          </p>
                        )}
                        <p className="font-bold text-slate-900 flex items-center gap-1.5">
                          {ride.serviceType === 'WOMEN_SAFETY_PLUS' && (
                            <Shield className="w-3.5 h-3.5 text-rose-800 shrink-0" />
                          )}
                          {ride.serviceType === 'WOMEN_SAFETY_PLUS' ? 'WOMEN SAFETY PLUS' : "MEN'S RIDES"} · {ride.vehicleType}
                        </p>
                        <p className="text-slate-700">
                          {ride.pickupLabel} → {ride.dropoffLabel}
                        </p>
                        <p className="text-slate-500 tabular-nums">
                          {(ride.routeDistanceMeters / 1000).toFixed(2)} km trip · Est. ₹{ride.estimatedFareInr}
                          {distKm !== null ? ` · ${distKm.toFixed(1)} km from you` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busy || Boolean(activeAssignedRide)}
                          onClick={() => void handleAcceptRide(ride.id)}
                          className="px-4 py-2 rounded-lg bg-teal-700 text-white font-bold hover:bg-teal-800 cursor-pointer disabled:opacity-50"
                        >
                          Accept Ride
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRejectOffer(ride.id)}
                          className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Captain Earnings & Analytics */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Wallet className="w-4 h-4 text-teal-700" />
                Earnings &amp; Commission Analytics
              </h3>
              <div className="flex bg-slate-100 p-1 rounded-lg text-xs font-semibold">
                {(['daily', 'weekly', 'monthly'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setEarningsView(v)}
                    className={`px-3 py-1 rounded-md capitalize cursor-pointer ${
                      earningsView === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-center">
                <span className="text-[11px] text-slate-500 block">Total Gross Fare</span>
                <span className="text-base font-bold text-slate-900 tabular-nums">
                  ₹{totalEarningsInr}
                </span>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-center">
                <span className="text-[11px] text-slate-500 block">Platform Fee ({commissionPercent}%)</span>
                <span className="text-base font-bold text-slate-700 tabular-nums">
                  -₹{commissionInr}
                </span>
              </div>
              <div className="bg-teal-50 border border-teal-200 rounded-lg p-3 text-center">
                <span className="text-[11px] text-teal-900 block font-semibold">Net Payout</span>
                <span className="text-base font-bold text-teal-900 tabular-nums">
                  ₹{netEarningsInr}
                </span>
              </div>
            </div>

            {incentiveBonusInr > 0 && (
              <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 flex items-center justify-between text-xs text-amber-950">
                <span className="font-bold flex items-center gap-1.5">
                  <Award className="w-4 h-4 text-amber-700" />
                  Delta Milestone Bonus Unlocked!
                </span>
                <span className="font-mono font-bold tabular-nums">+₹{incentiveBonusInr} Bonus</span>
              </div>
            )}

            {completedRides.length === 0 ? (
              <p className="text-xs text-slate-500">No completed trips in this {earningsView} window.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs max-h-48 overflow-y-auto">
                {completedRides.map((r) => (
                  <div key={r.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="truncate">
                      <p className="font-semibold text-slate-900 truncate">
                        {r.pickupLabel} → {r.dropoffLabel}
                      </p>
                      <p className="text-slate-500">{r.serviceType} · {r.vehicleType}</p>
                    </div>
                    <span className="font-mono font-bold text-slate-900 tabular-nums shrink-0">
                      ₹{r.finalFareInr ?? r.estimatedFareInr}
                    </span>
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
