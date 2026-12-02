import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bike,
  CheckCircle2,
  Compass,
  Navigation,
  PhoneCall,
  Share2,
  Shield,
  Star,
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
import { useDeviceGps } from '../lib/useDeviceGps.ts';
import {
  cancelRideByCustomer,
  createOrGetTripShare,
  createRideBooking,
  createSupportTicket,
  getRideOtpForCustomer,
  reportSafetyIncident,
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
  ServiceType,
  SupportTicket,
  TrustedContact,
  VehicleType,
} from '../types/mobility.ts';
import { DeltaMapPanel } from './DeltaMapPanel.tsx';
import { DeltaPlaceInput } from './DeltaPlaceInput.tsx';

interface CustomerPortalProps {
  uid: string | null;
  displayName: string;
  language: 'en' | 'ta';
  fareSettings: FareSetting[];
  onlineDrivers: DriverLiveLocation[];
  myRides: RideRecord[];
  trustedContacts: TrustedContact[];
  myTickets: SupportTicket[];
  onRequireSignIn: () => void;
}

export function CustomerPortal({
  uid,
  displayName,
  language,
  fareSettings,
  onlineDrivers,
  myRides,
  trustedContacts,
  myTickets,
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
  const [ratingVal, setRatingVal] = useState<number>(5);
  const [feedbackText, setFeedbackText] = useState('');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [ticketCategory, setTicketCategory] = useState<'SAFETY' | 'FARE' | 'GPS_MAP' | 'GENERAL'>('GENERAL');
  const [showSupportForm, setShowSupportForm] = useState(false);

  const { gps, withinDelta, requestFix } = useDeviceGps();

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

  // Active non-terminal ride
  const activeRide = useMemo(() => {
    const terminal = new Set([
      'RIDE_COMPLETED',
      'CANCELLED_BY_CUSTOMER',
      'CANCELLED_BY_DRIVER',
      'NO_DRIVER_AVAILABLE',
    ]);
    return myRides.find((r) => !terminal.has(r.status)) ?? null;
  }, [myRides]);

  const unratedCompletedRide = useMemo(() => {
    return myRides.find((r) => r.status === 'RIDE_COMPLETED' && !r.rating) ?? null;
  }, [myRides]);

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

  // Set pickup from real GPS fix when user clicks "Use My GPS"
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
    return calculateFareBreakdown(route.distanceMeters, route.durationSeconds, activeFareConfig);
  }, [route, activeFareConfig]);

  // Route Deviation Monitor during RIDE_STARTED when real GPS + route path are present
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

  const handleBookRide = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    if (!uid) {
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
      });
      setActiveOtp(res.otp);
      setStatusMessage(
        serviceType === 'WOMEN_SAFETY_PLUS'
          ? 'Women Safety Plus ride requested. Searching verified women Captains only.'
          : 'Ride requested. Searching nearby verified two-wheeler Captains.'
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to create ride booking.');
    } finally {
      setBookingBusy(false);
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
    if (!activeRide || !uid) return;
    setErrorMessage(null);
    const lat = gps.lat ?? activeRide.pickupLat;
    const lng = gps.lng ?? activeRide.pickupLng;
    const acc = gps.accuracyMeters ?? 100;
    try {
      await triggerEmergencySos({
        rideId: activeRide.id,
        customerId: uid,
        lat,
        lng,
        accuracyMeters: acc,
        trustedContactsCount: trustedContacts.length,
      });
      setStatusMessage(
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

      {/* Main Split Workspace: Booking / Active Trip Controls (Left) + Live Map (Right) */}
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
                  <span className="text-xs text-slate-500 block">Est. Fare</span>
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
                <p className="text-xs text-slate-600">
                  Broadcasting to online verified {activeRide.vehicleType === 'SCOOTY' ? 'Scooty' : 'Gear Bike'} Captains in the Cauvery Delta...
                </p>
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

              {/* Route Deviation Warning */}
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
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-sm font-bold text-slate-900 tabular-nums">
                    <span>Total Estimated Fare</span>
                    <span>₹{fareBreakdown.totalInr}</span>
                  </div>
                </div>
              )}

              {/* Honest Live Availability Readout */}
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
                    : isWomenPlus
                      ? 'Book Women Safety Plus Ride'
                      : `Book ${vehicleType === 'SCOOTY' ? 'Scooty' : 'Gear Bike'} Ride`}
              </button>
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
                    'PAYMENT_COMPLETED'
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
            onlineDrivers={matchingOnlineDrivers}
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
                {showSupportForm ? 'Hide Support Form' : 'Raise Support Ticket'}
              </button>
            </div>

            {showSupportForm && (
              <form onSubmit={(e) => void handleCreateSupportTicket(e)} className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={ticketCategory}
                    onChange={(e) => setTicketCategory(e.target.value as 'SAFETY' | 'FARE' | 'GPS_MAP' | 'GENERAL')}
                    className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  >
                    <option value="GENERAL">General</option>
                    <option value="SAFETY">Women Safety</option>
                    <option value="FARE">Fare Inquiry</option>
                    <option value="GPS_MAP">GPS / Street Missing</option>
                  </select>
                  <input
                    type="text"
                    value={ticketSubject}
                    onChange={(e) => setTicketSubject(e.target.value)}
                    placeholder="Subject"
                    className="sm:col-span-2 text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  />
                </div>
                <textarea
                  rows={2}
                  value={ticketMessage}
                  onChange={(e) => setTicketMessage(e.target.value)}
                  placeholder="Describe your issue or missing village street..."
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
              <div className="pt-2 border-t border-slate-100 space-y-1.5">
                <p className="text-xs font-bold text-slate-700">Open Support Tickets ({myTickets.length})</p>
                {myTickets.slice(0, 3).map((t) => (
                  <p key={t.id} className="text-xs text-slate-600">
                    [{t.category}] {t.subject} — <span className="font-semibold">{t.status}</span>
                  </p>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
