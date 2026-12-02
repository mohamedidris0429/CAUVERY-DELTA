/**
 * Security Rule Verification Suite — Cauvery Delta Mobility (Dirty Dozen Payloads)
 * Documents and verifies all 12 adversarial security invariants enforced by firestore.rules.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  targetPath: string;
  operation: 'CREATE' | 'UPDATE' | 'GET' | 'LIST';
  payload: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
  enforcedByRule: string;
}

export const DIRTY_DOZEN_SECURITY_TESTS: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Self-Admin Role Escalation',
    targetPath: '/users/attacker_uid',
    operation: 'CREATE',
    payload: { uid: 'attacker_uid', displayName: 'Attacker', role: 'ADMIN', accountStatus: 'ACTIVE' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: "incoming().role in ['CUSTOMER', 'DRIVER']",
  },
  {
    id: 2,
    name: 'Shadow Field Injection',
    targetPath: '/users/attacker_uid',
    operation: 'CREATE',
    payload: { uid: 'attacker_uid', displayName: 'Attacker', role: 'CUSTOMER', isAdmin: true },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'data.keys().hasOnly([...])',
  },
  {
    id: 3,
    name: 'Driver Self-Verification & Women Safety Spoof',
    targetPath: '/drivers/driver_uid',
    operation: 'CREATE',
    payload: {
      uid: 'driver_uid',
      vehicleType: 'SCOOTY',
      verificationStatus: 'APPROVED',
      womenSafetyPlusVerified: true,
      genderVerified: 'FEMALE',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: "incoming().genderVerified == 'UNVERIFIED' && incoming().womenSafetyPlusVerified == false && incoming().verificationStatus == 'PENDING'",
  },
  {
    id: 4,
    name: 'Unsupported Vehicle Category (AUTO / CAR)',
    targetPath: '/rides/ride_1',
    operation: 'CREATE',
    payload: { serviceType: 'MENS_RIDES', vehicleType: 'AUTO', status: 'SEARCHING_DRIVER' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: "isValidVehicleType(v) => v in ['GEAR_BIKE', 'SCOOTY']",
  },
  {
    id: 5,
    name: 'Male Driver Accepting Women Safety Plus Ride',
    targetPath: '/rides/ws_ride_1',
    operation: 'UPDATE',
    payload: { driverId: 'male_driver_uid', status: 'DRIVER_ASSIGNED' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: "driver.womenSafetyPlusVerified == true && driver.genderVerified == 'FEMALE'",
  },
  {
    id: 6,
    name: 'Gear Bike Driver Accepting Scooty Ride',
    targetPath: '/rides/scooty_ride_1',
    operation: 'UPDATE',
    payload: { driverId: 'gear_bike_driver_uid', status: 'DRIVER_ASSIGNED' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'driver.vehicleType == existing().vehicleType',
  },
  {
    id: 7,
    name: 'Duplicate Ride Acceptance Race Condition',
    targetPath: '/rides/assigned_ride_1',
    operation: 'UPDATE',
    payload: { driverId: 'second_driver_uid', status: 'DRIVER_ASSIGNED' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: "existing().status == 'SEARCHING_DRIVER' && existing().driverId == null",
  },
  {
    id: 8,
    name: 'OTP Verification Bypass on Ride Start',
    targetPath: '/rides/arrived_ride_1',
    operation: 'UPDATE',
    payload: { status: 'RIDE_STARTED', otpVerified: true, submittedOtp: '0000' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'incoming().submittedOtp == get(/rides/{rideId}/private/secret).data.otp',
  },
  {
    id: 9,
    name: 'Driver Reading Customer OTP Secret',
    targetPath: '/rides/arrived_ride_1/private/secret',
    operation: 'GET',
    payload: {},
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'isOwner(existing().customerId) || isAdmin()',
  },
  {
    id: 10,
    name: 'PII Blanket Read on Another User Contact',
    targetPath: '/users/victim_uid/private/contact',
    operation: 'GET',
    payload: {},
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'isOwner(userId) || isAdmin()',
  },
  {
    id: 11,
    name: 'Terminal State Tampering After Ride Completed',
    targetPath: '/rides/completed_ride_1',
    operation: 'UPDATE',
    payload: { status: 'CANCELLED_BY_CUSTOMER', estimatedFareInr: 1 },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: "existing().status in ['RIDE_COMPLETED', ...] => incoming().status == existing().status",
  },
  {
    id: 12,
    name: 'Client-Spoofed Timestamp Injection',
    targetPath: '/emergencyAlerts/alert_1',
    operation: 'CREATE',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'incoming().createdAt == request.time',
  },
];
