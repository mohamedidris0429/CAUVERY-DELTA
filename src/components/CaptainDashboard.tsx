import { useEffect, useMemo, useState } from 'react';
import {
  Bike,
  CheckCircle,
  Compass,
  Power,
  Shield,
  ShieldAlert,
  Wallet,
} from 'lucide-react';
import { CAUVERY_DISTRICTS_META } from '../data/cauveryDeltaLocations.ts';
import { useDeviceGps } from '../lib/useDeviceGps.ts';
import {
  acceptRideAtomically,
  broadcastDriverLocation,
  registerOrUpdateDriver,
  toggleDriverOnlineStatus,
  transitionDriverRideStatus,
} from '../services/firestoreMobility.ts';
import type {
  CauveryDistrict,
  DriverProfile,
  GenderDeclared,
  RideRecord,
  VehicleType,
} from '../types/mobility.ts';

interface CaptainDashboardProps {
  uid: string | null;
  displayName: string;
  driverProfile: DriverProfile | null;
  searchingRides: RideRecord[];
  assignedRides: RideRecord[];
  onRequireSignIn: () => void;
}

export function CaptainDashboard({
  uid,
  displayName,
  driverProfile,
  searchingRides,
  assignedRides,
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

  const { gps, requestFix, startWatch, stopWatch } = useDeviceGps();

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

  // Broadcast real device GPS whenever driver is APPROVED and online
  useEffect(() => {
    if (driverProfile?.verificationStatus === 'APPROVED' && driverProfile.isOnline) {
      startWatch();
    } else {
      stopWatch();
    }
  }, [driverProfile?.verificationStatus, driverProfile?.isOnline, startWatch, stopWatch]);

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
    }
  }, [driverProfile, gps.lat, gps.lng, gps.accuracyMeters]);

  const activeAssignedRide = useMemo(() => {
    const activeStates = new Set([
      'DRIVER_ASSIGNED',
      'DRIVER_ARRIVING',
      'DRIVER_ARRIVED',
      'RIDE_STARTED',
    ]);
    return assignedRides.find((r) => activeStates.has(r.status)) ?? null;
  }, [assignedRides]);

  const completedRides = useMemo(() => {
    return assignedRides.filter((r) => r.status === 'RIDE_COMPLETED');
  }, [assignedRides]);

  const totalEarningsInr = useMemo(() => {
    return completedRides.reduce(
      (sum, r) => sum + (r.finalFareInr ?? r.estimatedFareInr),
      0
    );
  }, [completedRides]);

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
      });
      if (nextStatus === 'RIDE_STARTED') setOtpInput('');
      setStatusMsg(`Trip status updated to ${nextStatus.replace(/_/g, ' ')}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update trip status.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Captain Status Summary */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">
            Two-Wheeler Captain Console
          </h1>
          <p className="text-xs text-slate-600">
            Strictly Gear Bike &amp; Scooty · Women Safety Plus requires verified female identity &amp; Admin approval.
          </p>
        </div>

        {driverProfile && (
          <div className="flex flex-wrap items-center gap-3">
            <div className="text-right text-xs">
              <p className="font-bold text-slate-900">
                Verification: {driverProfile.verificationStatus}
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
        {/* Left: Onboarding / Verification + GPS Broadcast */}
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

          {/* Real Device GPS Card */}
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
        </div>

        {/* Right: Active Trip, Strictly Filtered Incoming Feed, & Earnings */}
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

          {/* Strictly Filtered Incoming Requests */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Eligible Incoming Rides ({searchingRides.length})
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
            ) : searchingRides.length === 0 ? (
              <p className="text-xs text-slate-500">
                No matching two-wheeler ride requests right now.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {searchingRides.map((ride) => (
                  <div key={ride.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="space-y-0.5 min-w-0">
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
                        {(ride.routeDistanceMeters / 1000).toFixed(2)} km · Est. ₹{ride.estimatedFareInr}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy || Boolean(activeAssignedRide)}
                      onClick={() => void handleAcceptRide(ride.id)}
                      className="px-4 py-2 rounded-lg bg-teal-700 text-white font-bold hover:bg-teal-800 cursor-pointer disabled:opacity-50"
                    >
                      Accept Ride
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Captain Earnings & History */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Wallet className="w-4 h-4 text-teal-700" />
                Completed Trips &amp; Earnings
              </h3>
              <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                {completedRides.length} trips · ₹{totalEarningsInr}
              </span>
            </div>
            {completedRides.length === 0 ? (
              <p className="text-xs text-slate-500">No completed trips yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {completedRides.slice(0, 6).map((r) => (
                  <div key={r.id} className="py-2 flex items-center justify-between gap-3">
                    <span className="text-slate-700 truncate">
                      {r.pickupLabel} → {r.dropoffLabel}
                    </span>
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
