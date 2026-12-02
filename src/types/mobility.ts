export type ServiceType = 'MENS_RIDES' | 'WOMEN_SAFETY_PLUS';
export type VehicleType = 'GEAR_BIKE' | 'SCOOTY';
export type UserRole = 'CUSTOMER' | 'DRIVER' | 'ADMIN' | 'SAFETY_ADMIN';
export type CauveryDistrict = 'Thanjavur' | 'Tiruvarur' | 'Nagapattinam' | 'Mayiladuthurai';

export type RideStatus =
  | 'REQUESTED'
  | 'SEARCHING_DRIVER'
  | 'DRIVER_ASSIGNED'
  | 'DRIVER_ARRIVING'
  | 'DRIVER_ARRIVED'
  | 'RIDE_STARTED'
  | 'RIDE_COMPLETED'
  | 'CANCELLED_BY_CUSTOMER'
  | 'CANCELLED_BY_DRIVER'
  | 'NO_DRIVER_AVAILABLE';

export type PaymentStatus = 'PAYMENT_PENDING' | 'PAYMENT_COMPLETED' | 'PAYMENT_FAILED';
export type VerificationStatus = 'PENDING' | 'APPROVED' | 'SUSPENDED' | 'REJECTED';
export type GenderDeclared = 'MALE' | 'FEMALE' | 'OTHER';
export type GenderVerified = 'UNVERIFIED' | 'MALE' | 'FEMALE';

export interface LatLngPoint {
  lat: number;
  lng: number;
  label?: string;
  tamilLabel?: string;
  source?: 'GPS' | 'DELTA_DB' | 'GOOGLE_PLACES' | 'MAP_PIN' | 'SAVED_LOCATION';
}

export interface CauveryLocation {
  id: string;
  nameEn: string;
  nameTa: string;
  category: 'TOWN' | 'VILLAGE' | 'STREET' | 'LANDMARK' | 'TRANSIT' | 'HOSPITAL' | 'COLLEGE' | 'TEMPLE';
  district: CauveryDistrict;
  taluk: string;
  block: string;
  panchayatOrWard: string;
  locality: string;
  pinCode: string;
  lat: number;
  lng: number;
  roadClass: 'MAIN_ROAD' | 'VILLAGE_ROAD' | 'INTERNAL_STREET' | 'HIGHWAY_CONNECTOR';
  source: string;
}

export interface SavedLocation {
  id: string;
  userId: string;
  title: 'HOME' | 'WORK' | 'FAVOURITE';
  label: string;
  lat: number;
  lng: number;
  createdAt?: unknown;
}

export interface WalletLedgerEntry {
  id: string;
  userId: string;
  amountInr: number;
  type: 'CREDIT' | 'DEBIT' | 'REFUND' | 'PROMO_BONUS';
  description: string;
  referenceId?: string;
  createdAt?: unknown;
}

export interface Coupon {
  code: string;
  discountPercent: number;
  maxDiscountInr: number;
  minRideFareInr: number;
  active: boolean;
  expiryDate?: string;
}

export interface AppNotification {
  id: string;
  userId: string;
  title: string;
  body: string;
  type: 'RIDE' | 'PAYMENT' | 'SAFETY' | 'PROMO' | 'SYSTEM';
  read: boolean;
  createdAt?: unknown;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  role: UserRole;
  preferredLanguage: 'en' | 'ta';
  preferredDistrict?: CauveryDistrict;
  walletBalanceInr?: number;
  accountStatus: 'ACTIVE' | 'SUSPENDED';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TrustedContact {
  id: string;
  userId: string;
  name: string;
  phone: string;
  relation: string;
  verified: boolean;
  tripSharingEnabled: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DriverProfile {
  uid: string;
  fullName: string;
  vehicleType: VehicleType;
  vehicleModel: string;
  vehiclePlate: string;
  district: CauveryDistrict;
  genderDeclared: GenderDeclared;
  genderVerified: GenderVerified;
  womenSafetyPlusVerified: boolean;
  verificationStatus: VerificationStatus;
  isOnline: boolean;
  totalTrips: number;
  ratingAvg: number;
  ratingCount?: number;
  lastRatedRideId?: string;
  licenseExpiryDate?: string;
  rcExpiryDate?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DriverLiveLocation {
  driverId: string;
  lat: number;
  lng: number;
  accuracyMeters: number;
  vehicleType: VehicleType;
  womenSafetyPlusVerified: boolean;
  isOnline: boolean;
  updatedAt?: unknown;
}

export interface RideRecord {
  id: string;
  customerId: string;
  customerName: string;
  driverId?: string | null;
  driverName?: string | null;
  driverVehiclePlate?: string | null;
  serviceType: ServiceType;
  vehicleType: VehicleType;
  status: RideStatus;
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
  finalFareInr?: number;
  paymentMethod?: 'CASH' | 'UPI' | 'WALLET';
  paymentStatus: PaymentStatus;
  upiOrderId?: string;
  upiPaymentId?: string;
  otpVerified: boolean;
  submittedOtp?: string;
  shareToken?: string;
  rating?: number;
  feedback?: string;
  customerRating?: number;
  customerFeedback?: string;
  offeredDriverId?: string | null;
  offerExpiresAtMs?: number;
  rejectedDriverIds?: string[];
  scheduledTime?: string;
  couponCode?: string;
  discountInr?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlatformConfig {
  id: string;
  commissionPercent: number;
  updatedBy?: string;
  updatedAt?: unknown;
}

export interface FcmTokenRecord {
  userId: string;
  token: string;
  platform: 'web';
  updatedAt?: unknown;
}

export interface FareSetting {
  id: string;
  serviceType: ServiceType;
  vehicleType: VehicleType;
  baseFareInr: number;
  perKmInr: number;
  perMinInr: number;
  minimumFareInr: number;
  cancellationFeeInr: number;
  platformChargeInr: number;
  taxPercent: number;
  updatedAt?: unknown;
}

export interface FareBreakdown {
  baseFareInr: number;
  distanceChargeInr: number;
  timeChargeInr: number;
  platformChargeInr: number;
  taxInr: number;
  discountInr: number;
  totalInr: number;
  minimumApplied: boolean;
}

export interface EmergencyAlert {
  id: string;
  rideId: string;
  customerId: string;
  lat: number;
  lng: number;
  accuracyMeters: number;
  status: 'TRIGGERED' | 'ACKNOWLEDGED' | 'RESOLVED';
  deliveryStatus: string;
  trustedContactsCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SafetyIncident {
  id: string;
  rideId: string;
  reporterUid: string;
  incidentType: 'ROUTE_DEVIATION' | 'SOS_ALERT' | 'SAFETY_COMPLAINT' | 'VERIFICATION_AUDIT' | 'UNEXPECTED_STOP';
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  description: string;
  lat?: number;
  lng?: number;
  status: 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TripShare {
  id: string;
  rideId: string;
  customerId: string;
  customerName: string;
  driverId?: string | null;
  driverName?: string | null;
  vehicleType: VehicleType;
  serviceType: ServiceType;
  pickupLabel: string;
  dropoffLabel: string;
  currentLat?: number;
  currentLng?: number;
  status: string;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SupportTicket {
  id: string;
  userId: string;
  rideId?: string | null;
  category: 'SAFETY' | 'FARE' | 'GPS_MAP' | 'ACCOUNT' | 'LOST_AND_FOUND' | 'GENERAL';
  subject: string;
  message: string;
  adminReply?: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GpsState {
  status: 'IDLE' | 'REQUESTING' | 'ACTIVE' | 'DENIED' | 'UNAVAILABLE' | 'TIMEOUT' | 'WEAK_SIGNAL';
  lat: number | null;
  lng: number | null;
  accuracyMeters: number | null;
  timestamp: number | null;
  errorMessage: string | null;
  nearestPlaceLabel: string | null;
}

export interface RouteComputation {
  distanceMeters: number;
  durationSeconds: number;
  encodedPolyline: string;
  path: Array<{ lat: number; lng: number }>;
  source: 'GOOGLE_ROUTES_API' | 'UNAVAILABLE';
  error?: string;
}
