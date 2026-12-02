# Security Specification — Cauvery Delta Mobility (Phase 0 TDD)

## 1. Core Data Invariants
1. **Strict Two-Wheeler Restriction**: `vehicleType` across `drivers`, `driverLocations`, `rides`, `fareSettings`, and `tripShares` MUST only ever be `'GEAR_BIKE'` or `'SCOOTY'`. Cars, Autos, Sedans, and SUVs are rejected at schema/rule level.
2. **Strict Men's vs Women Safety Plus Isolation**: `serviceType` MUST only be `'MENS_RIDES'` or `'WOMEN_SAFETY_PLUS'`. When a driver accepts a `'WOMEN_SAFETY_PLUS'` ride, Firestore rules verify `driver.verificationStatus == 'APPROVED' && driver.womenSafetyPlusVerified == true && driver.genderVerified == 'FEMALE' && driver.vehicleType == existing().vehicleType`.
3. **Zero Self-Verified Privilege Escalation**: Users cannot create themselves with `role: 'ADMIN'` or `'SAFETY_ADMIN'`. Drivers cannot create or update themselves with `verificationStatus: 'APPROVED'`, `womenSafetyPlusVerified: true`, or `genderVerified: 'FEMALE'`.
4. **Atomic Ride Locking & Valid Transitions**: Only a ride in `SEARCHING_DRIVER` with `driverId == null` can transition to `DRIVER_ASSIGNED`. State jumps (e.g., `SEARCHING_DRIVER -> RIDE_COMPLETED`) and mutations on terminal rides (`RIDE_COMPLETED`, `CANCELLED_*`, `NO_DRIVER_AVAILABLE`) are denied.
5. **OTP Enforcement**: Transitioning `DRIVER_ARRIVED -> RIDE_STARTED` requires `incoming().otpVerified == true` AND `incoming().submittedOtp == get(/rides/{rideId}/private/secret).data.otp`. Drivers cannot read `/rides/{rideId}/private/secret`.
6. **PII Isolation & Query Enforcement**: User emails/phones live in `/users/{userId}/private/contact` (owner or admin only). Driver sensitive docs live in `/drivers/{driverId}/sensitiveDocs` (owner or admin only). `allow list` rules explicitly restrict queries via `resource.data` without `get()`/`exists()` inside list rules.
7. **Temporal Integrity**: All `createdAt` and `updatedAt` timestamps must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Self-Admin Escalation**: `POST /users/{uid}` with `{ role: "ADMIN" }` by non-admin.
2. **Shadow Field Injection**: `POST /users/{uid}` with `{ ..., isAdmin: true }`.
3. **Driver Self-Verification**: `POST /drivers/{uid}` with `{ verificationStatus: "APPROVED", womenSafetyPlusVerified: true, genderVerified: "FEMALE" }`.
4. **Unsupported Vehicle Type**: `POST /rides/{rideId}` with `{ vehicleType: "AUTO" }` or `"CAR"`.
5. **Male Driver Accepting Women Safety Plus**: `PATCH /rides/{rideId}` (`SEARCHING_DRIVER -> DRIVER_ASSIGNED`) by a driver with `genderVerified: "MALE"` or `womenSafetyPlusVerified: false`.
6. **Vehicle Mismatch Acceptance**: `GEAR_BIKE` driver attempting to accept a `SCOOTY` ride.
7. **Duplicate Ride Acceptance Race**: Second driver attempting `SEARCHING_DRIVER -> DRIVER_ASSIGNED` when `driverId != null`.
8. **OTP Bypass**: Driver attempting `DRIVER_ARRIVED -> RIDE_STARTED` with `submittedOtp: "0000"` or `otpVerified: false`.
9. **Driver Reading OTP Secret**: Driver attempting `GET /rides/{rideId}/private/secret`.
10. **PII Blanket Read**: Authenticated user A attempting `GET /users/{userB}/private/contact` or `LIST /users`.
11. **Terminal State Tampering**: Customer or driver modifying `estimatedFareInr` or `status` after `RIDE_COMPLETED`.
12. **Client-Spoofed Timestamp**: Creating a ride or SOS alert with a backdated client timestamp instead of `request.time`.
