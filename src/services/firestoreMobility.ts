import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, db, googleAuthProvider, handleFirestoreError, OperationType } from '../lib/firebase.ts';
import { DEFAULT_FARE_SETTINGS, getFareConfigKey } from '../lib/fareEngine.ts';
import type {
  CauveryDistrict,
  DriverLiveLocation,
  DriverProfile,
  EmergencyAlert,
  FareSetting,
  GenderDeclared,
  GenderVerified,
  PaymentStatus,
  RideRecord,
  RideStatus,
  SafetyIncident,
  ServiceType,
  SupportTicket,
  TripShare,
  TrustedContact,
  UserProfile,
  UserRole,
  VehicleType,
  VerificationStatus,
} from '../types/mobility.ts';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'nh3881760@gmail.com';

export async function signInWithGoogle(): Promise<User> {
  const res = await signInWithPopup(auth, googleAuthProvider);
  return res.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export async function checkIsAdmin(user: User | null): Promise<boolean> {
  if (!user) return false;
  if (user.email === BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified) {
    return true;
  }
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function ensureUserProfile(
  user: User,
  preferredLanguage: 'en' | 'ta' = 'en'
): Promise<UserProfile> {
  const userRef = doc(db, 'users', user.uid);
  const path = `users/${user.uid}`;
  try {
    const isAdminUser = await checkIsAdmin(user);
    const snap = await getDoc(userRef);
    const displayName = (user.displayName || user.email?.split('@')[0] || 'Delta Rider').slice(0, 80);

    if (!snap.exists()) {
      const role: UserRole = isAdminUser ? 'ADMIN' : 'CUSTOMER';
      const newProfile = {
        uid: user.uid,
        displayName,
        role,
        preferredLanguage,
        accountStatus: 'ACTIVE' as const,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(userRef, newProfile);

      if (user.email) {
        await setDoc(doc(db, 'users', user.uid, 'private', 'contact'), {
          uid: user.uid,
          email: user.email.slice(0, 160),
          updatedAt: serverTimestamp(),
        });
      }

      return {
        uid: user.uid,
        displayName,
        role,
        preferredLanguage,
        accountStatus: 'ACTIVE',
      };
    }

    const existing = snap.data() as UserProfile;
    if (user.email) {
      await setDoc(
        doc(db, 'users', user.uid, 'private', 'contact'),
        {
          uid: user.uid,
          email: user.email.slice(0, 160),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
    return existing;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateUserPreferences(
  uid: string,
  updates: {
    displayName?: string;
    role?: 'CUSTOMER' | 'DRIVER';
    preferredLanguage?: 'en' | 'ta';
    preferredDistrict?: CauveryDistrict;
  }
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) payload.displayName = updates.displayName.slice(0, 80);
    if (updates.role !== undefined) payload.role = updates.role;
    if (updates.preferredLanguage !== undefined) payload.preferredLanguage = updates.preferredLanguage;
    if (updates.preferredDistrict !== undefined) payload.preferredDistrict = updates.preferredDistrict;
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updatePrivatePhone(uid: string, email: string, phone: string): Promise<void> {
  const path = `users/${uid}/private/contact`;
  try {
    await setDoc(doc(db, 'users', uid, 'private', 'contact'), {
      uid,
      email: email.slice(0, 160),
      phone: phone.slice(0, 20),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// --- TRUSTED CONTACTS ---

export function subscribeTrustedContacts(
  uid: string,
  onData: (contacts: TrustedContact[]) => void
): Unsubscribe {
  const path = `users/${uid}/trustedContacts`;
  const q = query(collection(db, 'users', uid, 'trustedContacts'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TrustedContact, 'id'>) })));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function addTrustedContact(
  uid: string,
  input: { name: string; phone: string; relation: string; tripSharingEnabled: boolean }
): Promise<void> {
  const path = `users/${uid}/trustedContacts`;
  try {
    await addDoc(collection(db, 'users', uid, 'trustedContacts'), {
      userId: uid,
      name: input.name.trim().slice(0, 80),
      phone: input.phone.trim().slice(0, 20),
      relation: input.relation.trim().slice(0, 40),
      verified: true,
      tripSharingEnabled: input.tripSharingEnabled,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteTrustedContact(uid: string, contactId: string): Promise<void> {
  const path = `users/${uid}/trustedContacts/${contactId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'trustedContacts', contactId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- FARE SETTINGS ---

export function subscribeFareSettings(onData: (settings: FareSetting[]) => void): Unsubscribe {
  const path = 'fareSettings';
  return onSnapshot(
    collection(db, 'fareSettings'),
    (snap) => {
      if (snap.empty) {
        onData(DEFAULT_FARE_SETTINGS);
        return;
      }
      const mapById: Record<string, FareSetting> = {};
      for (const def of DEFAULT_FARE_SETTINGS) {
        mapById[def.id] = def;
      }
      for (const d of snap.docs) {
        mapById[d.id] = { id: d.id, ...(d.data() as Omit<FareSetting, 'id'>) };
      }
      onData(Object.values(mapById));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function upsertFareSetting(setting: FareSetting): Promise<void> {
  const id = getFareConfigKey(setting.serviceType, setting.vehicleType);
  const path = `fareSettings/${id}`;
  try {
    await setDoc(doc(db, 'fareSettings', id), {
      serviceType: setting.serviceType,
      vehicleType: setting.vehicleType,
      baseFareInr: Number(setting.baseFareInr),
      perKmInr: Number(setting.perKmInr),
      perMinInr: Number(setting.perMinInr),
      minimumFareInr: Number(setting.minimumFareInr),
      cancellationFeeInr: Number(setting.cancellationFeeInr),
      platformChargeInr: Number(setting.platformChargeInr),
      taxPercent: Number(setting.taxPercent),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// --- DRIVERS (CAPTAINS) ---

export function subscribeMyDriverProfile(
  uid: string,
  onData: (driver: DriverProfile | null) => void
): Unsubscribe {
  const path = `drivers/${uid}`;
  return onSnapshot(
    doc(db, 'drivers', uid),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(snap.data() as DriverProfile);
    },
    (err) => handleFirestoreError(err, OperationType.GET, path)
  );
}

export function subscribeApprovedDrivers(onData: (drivers: DriverProfile[]) => void): Unsubscribe {
  const path = 'drivers';
  const q = query(collection(db, 'drivers'), where('verificationStatus', '==', 'APPROVED'));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as DriverProfile));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeAllDriversAdmin(onData: (drivers: DriverProfile[]) => void): Unsubscribe {
  const path = 'drivers';
  const q = query(collection(db, 'drivers'), orderBy('updatedAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as DriverProfile));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeOnlineDriverLocations(
  onData: (locations: DriverLiveLocation[]) => void
): Unsubscribe {
  const path = 'driverLocations';
  const q = query(collection(db, 'driverLocations'), where('isOnline', '==', true));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as DriverLiveLocation));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function registerOrUpdateDriver(
  uid: string,
  input: {
    fullName: string;
    vehicleType: VehicleType;
    vehicleModel: string;
    vehiclePlate: string;
    district: CauveryDistrict;
    genderDeclared: GenderDeclared;
    licenseRef: string;
    rcRef: string;
    womenConsentRef?: string;
  }
): Promise<void> {
  const path = `drivers/${uid}`;
  try {
    const driverRef = doc(db, 'drivers', uid);
    const existing = await getDoc(driverRef);
    const batch = writeBatch(db);

    if (!existing.exists()) {
      batch.set(driverRef, {
        uid,
        fullName: input.fullName.trim().slice(0, 80),
        vehicleType: input.vehicleType,
        vehicleModel: input.vehicleModel.trim().slice(0, 60),
        vehiclePlate: input.vehiclePlate.trim().toUpperCase().slice(0, 20),
        district: input.district,
        genderDeclared: input.genderDeclared,
        genderVerified: 'UNVERIFIED',
        womenSafetyPlusVerified: false,
        verificationStatus: 'PENDING',
        isOnline: false,
        totalTrips: 0,
        ratingAvg: 5,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(driverRef, {
        fullName: input.fullName.trim().slice(0, 80),
        vehicleModel: input.vehicleModel.trim().slice(0, 60),
        vehiclePlate: input.vehiclePlate.trim().toUpperCase().slice(0, 20),
        district: input.district,
        isOnline: false,
        updatedAt: serverTimestamp(),
      });
    }

    if (input.licenseRef.trim().length >= 4) {
      const licRef = doc(collection(db, 'drivers', uid, 'sensitiveDocs'));
      batch.set(licRef, {
        driverId: uid,
        docType: 'DRIVING_LICENSE',
        docReference: input.licenseRef.trim().slice(0, 120),
        consentConfirmed: true,
        reviewStatus: 'PENDING',
        submittedAt: serverTimestamp(),
      });
    }

    if (input.rcRef.trim().length >= 4) {
      const rcDocRef = doc(collection(db, 'drivers', uid, 'sensitiveDocs'));
      batch.set(rcDocRef, {
        driverId: uid,
        docType: 'VEHICLE_RC',
        docReference: input.rcRef.trim().slice(0, 120),
        consentConfirmed: true,
        reviewStatus: 'PENDING',
        submittedAt: serverTimestamp(),
      });
    }

    if (input.genderDeclared === 'FEMALE' && input.womenConsentRef && input.womenConsentRef.trim().length >= 4) {
      const wsDocRef = doc(collection(db, 'drivers', uid, 'sensitiveDocs'));
      batch.set(wsDocRef, {
        driverId: uid,
        docType: 'WOMEN_SAFETY_CONSENT_ID',
        docReference: input.womenConsentRef.trim().slice(0, 120),
        consentConfirmed: true,
        reviewStatus: 'PENDING',
        submittedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function toggleDriverOnlineStatus(
  driver: DriverProfile,
  nextOnline: boolean,
  gpsCoords?: { lat: number; lng: number; accuracyMeters: number }
): Promise<void> {
  const path = `drivers/${driver.uid}`;
  try {
    await updateDoc(doc(db, 'drivers', driver.uid), {
      isOnline: nextOnline,
      updatedAt: serverTimestamp(),
    });

    if (gpsCoords && driver.verificationStatus === 'APPROVED') {
      await setDoc(doc(db, 'driverLocations', driver.uid), {
        driverId: driver.uid,
        lat: gpsCoords.lat,
        lng: gpsCoords.lng,
        accuracyMeters: Math.max(0, Math.min(50000, Math.round(gpsCoords.accuracyMeters))),
        vehicleType: driver.vehicleType,
        womenSafetyPlusVerified: driver.womenSafetyPlusVerified,
        isOnline: nextOnline,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function broadcastDriverLocation(
  driver: DriverProfile,
  lat: number,
  lng: number,
  accuracyMeters: number
): Promise<void> {
  if (driver.verificationStatus !== 'APPROVED') return;
  const path = `driverLocations/${driver.uid}`;
  try {
    await setDoc(doc(db, 'driverLocations', driver.uid), {
      driverId: driver.uid,
      lat,
      lng,
      accuracyMeters: Math.max(0, Math.min(50000, Math.round(accuracyMeters))),
      vehicleType: driver.vehicleType,
      womenSafetyPlusVerified: driver.womenSafetyPlusVerified,
      isOnline: driver.isOnline,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function adminVerifyDriver(
  driverUid: string,
  updates: {
    verificationStatus: VerificationStatus;
    genderVerified: GenderVerified;
    womenSafetyPlusVerified: boolean;
  }
): Promise<void> {
  const path = `drivers/${driverUid}`;
  try {
    const safeWomenVerified =
      updates.womenSafetyPlusVerified &&
      updates.genderVerified === 'FEMALE' &&
      updates.verificationStatus === 'APPROVED';

    await updateDoc(doc(db, 'drivers', driverUid), {
      verificationStatus: updates.verificationStatus,
      genderVerified: updates.genderVerified,
      womenSafetyPlusVerified: safeWomenVerified,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- RIDES & ATOMIC TRANSACTIONS ---

export function generateFourDigitOtp(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return String(num);
}

export async function createRideBooking(input: {
  customerId: string;
  customerName: string;
  serviceType: ServiceType;
  vehicleType: VehicleType;
  pickupLabel: string;
  pickupLat: number;
  pickupLng: number;
  dropoffLabel: string;
  dropoffLat: number;
  dropoffLng: number;
  routeDistanceMeters: number;
  routeDurationSeconds: number;
  encodedPolyline?: string;
  estimatedFareInr: number;
}): Promise<{ rideId: string; otp: string }> {
  const rideRef = doc(collection(db, 'rides'));
  const rideId = rideRef.id;
  const secretRef = doc(db, 'rides', rideId, 'private', 'secret');
  const otp = generateFourDigitOtp();
  const path = `rides/${rideId}`;

  try {
    const batch = writeBatch(db);
    batch.set(secretRef, {
      customerId: input.customerId,
      otp,
      createdAt: serverTimestamp(),
    });

    const ridePayload: Record<string, unknown> = {
      customerId: input.customerId,
      customerName: input.customerName.trim().slice(0, 80) || 'Delta Rider',
      driverId: null,
      driverName: null,
      driverVehiclePlate: null,
      serviceType: input.serviceType,
      vehicleType: input.vehicleType,
      status: 'SEARCHING_DRIVER',
      pickupLabel: input.pickupLabel.trim().slice(0, 200),
      pickupLat: input.pickupLat,
      pickupLng: input.pickupLng,
      dropoffLabel: input.dropoffLabel.trim().slice(0, 200),
      dropoffLat: input.dropoffLat,
      dropoffLng: input.dropoffLng,
      routeDistanceMeters: Math.max(1, Math.round(input.routeDistanceMeters)),
      routeDurationSeconds: Math.max(1, Math.round(input.routeDurationSeconds)),
      estimatedFareInr: Math.max(0, Math.round(input.estimatedFareInr)),
      paymentStatus: 'PAYMENT_PENDING',
      otpVerified: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (input.encodedPolyline && input.encodedPolyline.length <= 7900) {
      ridePayload.encodedPolyline = input.encodedPolyline;
    }

    batch.set(rideRef, ridePayload);
    await batch.commit();

    // Immutable audit event after ride exists
    await addDoc(collection(db, 'rides', rideId, 'events'), {
      rideId,
      actorUid: input.customerId,
      fromStatus: 'REQUESTED',
      toStatus: 'SEARCHING_DRIVER',
      note: `${input.serviceType} · ${input.vehicleType}`,
      createdAt: serverTimestamp(),
    });

    return { rideId, otp };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function getRideOtpForCustomer(rideId: string): Promise<string | null> {
  const path = `rides/${rideId}/private/secret`;
  try {
    const snap = await getDoc(doc(db, 'rides', rideId, 'private', 'secret'));
    if (!snap.exists()) return null;
    const data = snap.data() as { otp?: string };
    return data.otp ?? null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export function subscribeCustomerRides(
  customerId: string,
  onData: (rides: RideRecord[]) => void
): Unsubscribe {
  const path = 'rides';
  const q = query(
    collection(db, 'rides'),
    where('customerId', '==', customerId),
    orderBy('createdAt', 'desc'),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RideRecord, 'id'>) })));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeSearchingRidesForDriver(
  driver: DriverProfile,
  onData: (rides: RideRecord[]) => void
): Unsubscribe {
  const path = 'rides';
  const q = query(
    collection(db, 'rides'),
    where('status', '==', 'SEARCHING_DRIVER'),
    orderBy('createdAt', 'desc'),
    limit(25)
  );
  return onSnapshot(
    q,
    (snap) => {
      const all = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RideRecord, 'id'>) }));
      // Strictly enforce vehicle match & Women Safety Plus verified female-only filter in UI too
      const eligible = all.filter((r) => {
        if (r.vehicleType !== driver.vehicleType) return false;
        if (r.serviceType === 'WOMEN_SAFETY_PLUS') {
          return driver.womenSafetyPlusVerified && driver.genderVerified === 'FEMALE';
        }
        return true;
      });
      onData(eligible);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeDriverAssignedRides(
  driverId: string,
  onData: (rides: RideRecord[]) => void
): Unsubscribe {
  const path = 'rides';
  const q = query(
    collection(db, 'rides'),
    where('driverId', '==', driverId),
    orderBy('createdAt', 'desc'),
    limit(25)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RideRecord, 'id'>) })));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeAllRidesAdmin(onData: (rides: RideRecord[]) => void): Unsubscribe {
  const path = 'rides';
  const q = query(collection(db, 'rides'), orderBy('createdAt', 'desc'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RideRecord, 'id'>) })));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function acceptRideAtomically(rideId: string, driver: DriverProfile): Promise<void> {
  if (driver.verificationStatus !== 'APPROVED') {
    throw new Error('Your Captain verification must be APPROVED before accepting rides.');
  }
  const path = `rides/${rideId}`;
  const rideRef = doc(db, 'rides', rideId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(rideRef);
      if (!snap.exists()) throw new Error('Ride no longer exists.');
      const ride = snap.data() as Omit<RideRecord, 'id'>;
      if (ride.status !== 'SEARCHING_DRIVER' || ride.driverId) {
        throw new Error('Another Captain has already accepted this ride.');
      }
      if (ride.vehicleType !== driver.vehicleType) {
        throw new Error(`Vehicle mismatch: Ride requires ${ride.vehicleType}.`);
      }
      if (
        ride.serviceType === 'WOMEN_SAFETY_PLUS' &&
        (!driver.womenSafetyPlusVerified || driver.genderVerified !== 'FEMALE')
      ) {
        throw new Error('WOMEN_SAFETY_PLUS rides are restricted strictly to verified women drivers.');
      }

      tx.update(rideRef, {
        driverId: driver.uid,
        driverName: driver.fullName.slice(0, 80),
        driverVehiclePlate: driver.vehiclePlate.slice(0, 20),
        status: 'DRIVER_ASSIGNED',
        updatedAt: serverTimestamp(),
      });
    });

    await addDoc(collection(db, 'rides', rideId, 'events'), {
      rideId,
      actorUid: driver.uid,
      fromStatus: 'SEARCHING_DRIVER',
      toStatus: 'DRIVER_ASSIGNED',
      note: `Accepted by ${driver.fullName} (${driver.vehiclePlate})`,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function transitionDriverRideStatus(
  ride: RideRecord,
  actorUid: string,
  nextStatus: 'DRIVER_ARRIVING' | 'DRIVER_ARRIVED' | 'RIDE_STARTED' | 'RIDE_COMPLETED' | 'CANCELLED_BY_DRIVER',
  options?: { submittedOtp?: string; finalFareInr?: number }
): Promise<void> {
  const path = `rides/${ride.id}`;
  const rideRef = doc(db, 'rides', ride.id);
  try {
    const payload: Record<string, unknown> = {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    };

    if (nextStatus === 'RIDE_STARTED') {
      if (!options?.submittedOtp || !/^\d{4}$/.test(options.submittedOtp)) {
        throw new Error('Enter the 4-digit customer OTP to start the ride.');
      }
      payload.otpVerified = true;
      payload.submittedOtp = options.submittedOtp;
    }

    if (nextStatus === 'RIDE_COMPLETED') {
      payload.finalFareInr = Math.max(0, Math.round(options?.finalFareInr ?? ride.estimatedFareInr));
      payload.paymentStatus = 'PAYMENT_COMPLETED' as PaymentStatus;
    }

    await updateDoc(rideRef, payload);

    await addDoc(collection(db, 'rides', ride.id, 'events'), {
      rideId: ride.id,
      actorUid,
      fromStatus: ride.status,
      toStatus: nextStatus,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function cancelRideByCustomer(ride: RideRecord, customerId: string): Promise<void> {
  const path = `rides/${ride.id}`;
  try {
    await updateDoc(doc(db, 'rides', ride.id), {
      status: 'CANCELLED_BY_CUSTOMER' as RideStatus,
      updatedAt: serverTimestamp(),
    });
    await addDoc(collection(db, 'rides', ride.id, 'events'), {
      rideId: ride.id,
      actorUid: customerId,
      fromStatus: ride.status,
      toStatus: 'CANCELLED_BY_CUSTOMER',
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function submitCustomerRideFeedback(
  rideId: string,
  rating: number,
  feedback: string,
  paymentStatus: PaymentStatus = 'PAYMENT_COMPLETED'
): Promise<void> {
  const path = `rides/${rideId}`;
  try {
    await updateDoc(doc(db, 'rides', rideId), {
      rating: Math.max(1, Math.min(5, Math.round(rating))),
      feedback: feedback.trim().slice(0, 400),
      paymentStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- LIVE TRIP SHARING ---

export async function createOrGetTripShare(ride: RideRecord, customerId: string): Promise<string> {
  const sharesCol = collection(db, 'tripShares');
  const existingQ = query(
    sharesCol,
    where('customerId', '==', customerId),
    where('rideId', '==', ride.id),
    limit(1)
  );
  try {
    const existingSnap = await getDocs(existingQ);
    if (!existingSnap.empty) {
      const shareDoc = existingSnap.docs[0];
      await updateDoc(doc(db, 'tripShares', shareDoc.id), {
        active: true,
        status: ride.status,
        currentLat: ride.pickupLat,
        currentLng: ride.pickupLng,
        updatedAt: serverTimestamp(),
      });
      return shareDoc.id;
    }

    const shareRef = doc(sharesCol);
    await setDoc(shareRef, {
      rideId: ride.id,
      customerId,
      customerName: ride.customerName.slice(0, 80),
      driverId: ride.driverId ?? null,
      driverName: ride.driverName ?? null,
      vehicleType: ride.vehicleType,
      serviceType: ride.serviceType,
      pickupLabel: ride.pickupLabel.slice(0, 200),
      dropoffLabel: ride.dropoffLabel.slice(0, 200),
      currentLat: ride.pickupLat,
      currentLng: ride.pickupLng,
      status: ride.status,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'rides', ride.id), {
      shareToken: shareRef.id,
      updatedAt: serverTimestamp(),
    });

    return shareRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'tripShares');
  }
}

export function subscribeTripSharePublic(
  shareId: string,
  onData: (share: TripShare | null) => void
): Unsubscribe {
  const path = `tripShares/${shareId}`;
  return onSnapshot(
    doc(db, 'tripShares', shareId),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData({ id: snap.id, ...(snap.data() as Omit<TripShare, 'id'>) });
    },
    (err) => handleFirestoreError(err, OperationType.GET, path)
  );
}

// --- EMERGENCY SOS & SAFETY INCIDENTS ---

export async function triggerEmergencySos(input: {
  rideId: string;
  customerId: string;
  lat: number;
  lng: number;
  accuracyMeters: number;
  trustedContactsCount: number;
}): Promise<string> {
  const path = 'emergencyAlerts';
  try {
    const alertRef = await addDoc(collection(db, 'emergencyAlerts'), {
      rideId: input.rideId,
      customerId: input.customerId,
      lat: input.lat,
      lng: input.lng,
      accuracyMeters: Math.max(0, Math.round(input.accuracyMeters)),
      status: 'TRIGGERED',
      deliveryStatus: `Logged for Safety Ops & ${input.trustedContactsCount} trusted contact(s)`,
      trustedContactsCount: Math.max(0, input.trustedContactsCount),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await addDoc(collection(db, 'safetyIncidents'), {
      rideId: input.rideId,
      reporterUid: input.customerId,
      incidentType: 'SOS_ALERT',
      severity: 'CRITICAL',
      description: `Emergency SOS triggered at (${input.lat.toFixed(5)}, ${input.lng.toFixed(5)}) ±${Math.round(input.accuracyMeters)}m`,
      lat: input.lat,
      lng: input.lng,
      status: 'OPEN',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return alertRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function reportSafetyIncident(input: {
  rideId: string;
  reporterUid: string;
  incidentType: 'ROUTE_DEVIATION' | 'SAFETY_COMPLAINT' | 'VERIFICATION_AUDIT';
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  description: string;
  lat?: number;
  lng?: number;
}): Promise<void> {
  const path = 'safetyIncidents';
  try {
    const payload: Record<string, unknown> = {
      rideId: input.rideId,
      reporterUid: input.reporterUid,
      incidentType: input.incidentType,
      severity: input.severity,
      description: input.description.trim().slice(0, 500),
      status: 'OPEN',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (typeof input.lat === 'number') payload.lat = input.lat;
    if (typeof input.lng === 'number') payload.lng = input.lng;
    await addDoc(collection(db, 'safetyIncidents'), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function subscribeCustomerEmergencyAlerts(
  customerId: string,
  onData: (alerts: EmergencyAlert[]) => void
): Unsubscribe {
  const path = 'emergencyAlerts';
  const q = query(
    collection(db, 'emergencyAlerts'),
    where('customerId', '==', customerId),
    orderBy('createdAt', 'desc'),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EmergencyAlert, 'id'>) }))),
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeAllEmergencyAlertsAdmin(
  onData: (alerts: EmergencyAlert[]) => void
): Unsubscribe {
  const path = 'emergencyAlerts';
  const q = query(collection(db, 'emergencyAlerts'), orderBy('createdAt', 'desc'), limit(40));
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EmergencyAlert, 'id'>) }))),
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function adminUpdateEmergencyAlertStatus(
  alert: EmergencyAlert,
  status: 'ACKNOWLEDGED' | 'RESOLVED'
): Promise<void> {
  const path = `emergencyAlerts/${alert.id}`;
  try {
    await updateDoc(doc(db, 'emergencyAlerts', alert.id), {
      status,
      deliveryStatus: `Safety Admin marked ${status}`,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function subscribeMySafetyIncidents(
  uid: string,
  onData: (items: SafetyIncident[]) => void
): Unsubscribe {
  const path = 'safetyIncidents';
  const q = query(
    collection(db, 'safetyIncidents'),
    where('reporterUid', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SafetyIncident, 'id'>) }))),
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeAllSafetyIncidentsAdmin(
  onData: (items: SafetyIncident[]) => void
): Unsubscribe {
  const path = 'safetyIncidents';
  const q = query(collection(db, 'safetyIncidents'), orderBy('createdAt', 'desc'), limit(40));
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SafetyIncident, 'id'>) }))),
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function adminUpdateIncidentStatus(
  incidentId: string,
  status: 'UNDER_REVIEW' | 'RESOLVED'
): Promise<void> {
  const path = `safetyIncidents/${incidentId}`;
  try {
    await updateDoc(doc(db, 'safetyIncidents', incidentId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- SUPPORT TICKETS ---

export async function createSupportTicket(input: {
  userId: string;
  rideId?: string;
  category: 'SAFETY' | 'FARE' | 'GPS_MAP' | 'ACCOUNT' | 'GENERAL';
  subject: string;
  message: string;
}): Promise<void> {
  const path = 'supportTickets';
  try {
    const payload: Record<string, unknown> = {
      userId: input.userId,
      category: input.category,
      subject: input.subject.trim().slice(0, 120),
      message: input.message.trim().slice(0, 800),
      status: 'OPEN',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.rideId && input.rideId.trim().length > 0) {
      payload.rideId = input.rideId.trim();
    }
    await addDoc(collection(db, 'supportTickets'), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function subscribeMySupportTickets(
  uid: string,
  onData: (tickets: SupportTicket[]) => void
): Unsubscribe {
  const path = 'supportTickets';
  const q = query(
    collection(db, 'supportTickets'),
    where('userId', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupportTicket, 'id'>) }))),
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}
