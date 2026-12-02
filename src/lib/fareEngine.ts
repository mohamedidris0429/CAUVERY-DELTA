import { haversineMeters } from '../data/cauveryDeltaLocations.ts';
import type { FareBreakdown, FareSetting, ServiceType, VehicleType } from '../types/mobility.ts';

export const DEFAULT_FARE_SETTINGS: FareSetting[] = [
  {
    id: 'MENS_RIDES_GEAR_BIKE',
    serviceType: 'MENS_RIDES',
    vehicleType: 'GEAR_BIKE',
    baseFareInr: 22,
    perKmInr: 7.5,
    perMinInr: 1.0,
    minimumFareInr: 30,
    cancellationFeeInr: 15,
    platformChargeInr: 4,
    taxPercent: 5,
  },
  {
    id: 'MENS_RIDES_SCOOTY',
    serviceType: 'MENS_RIDES',
    vehicleType: 'SCOOTY',
    baseFareInr: 20,
    perKmInr: 7.0,
    perMinInr: 1.0,
    minimumFareInr: 28,
    cancellationFeeInr: 15,
    platformChargeInr: 4,
    taxPercent: 5,
  },
  {
    id: 'WOMEN_SAFETY_PLUS_GEAR_BIKE',
    serviceType: 'WOMEN_SAFETY_PLUS',
    vehicleType: 'GEAR_BIKE',
    baseFareInr: 25,
    perKmInr: 8.0,
    perMinInr: 1.2,
    minimumFareInr: 35,
    cancellationFeeInr: 15,
    platformChargeInr: 5,
    taxPercent: 5,
  },
  {
    id: 'WOMEN_SAFETY_PLUS_SCOOTY',
    serviceType: 'WOMEN_SAFETY_PLUS',
    vehicleType: 'SCOOTY',
    baseFareInr: 24,
    perKmInr: 7.5,
    perMinInr: 1.1,
    minimumFareInr: 32,
    cancellationFeeInr: 15,
    platformChargeInr: 5,
    taxPercent: 5,
  },
];

export function getFareConfigKey(serviceType: ServiceType, vehicleType: VehicleType): string {
  return `${serviceType}_${vehicleType}`;
}

export function calculateFareBreakdown(
  distanceMeters: number,
  durationSeconds: number,
  config: FareSetting
): FareBreakdown {
  const km = Math.max(0, distanceMeters) / 1000;
  const mins = Math.max(0, durationSeconds) / 60;

  const baseFareInr = config.baseFareInr;
  const distanceChargeInr = Math.round(km * config.perKmInr * 100) / 100;
  const timeChargeInr = Math.round(mins * config.perMinInr * 100) / 100;
  const platformChargeInr = config.platformChargeInr;

  const rawSubtotal = baseFareInr + distanceChargeInr + timeChargeInr + platformChargeInr;
  const minimumApplied = rawSubtotal < config.minimumFareInr;
  const subtotal = Math.max(rawSubtotal, config.minimumFareInr);
  const taxInr = Math.round((subtotal * config.taxPercent) / 100 * 100) / 100;
  const totalInr = Math.round(subtotal + taxInr);

  return {
    baseFareInr,
    distanceChargeInr,
    timeChargeInr,
    platformChargeInr,
    taxInr,
    discountInr: 0,
    totalInr,
    minimumApplied,
  };
}

/**
 * Checks whether a live GPS coordinate deviates significantly from the planned road polyline,
 * compensating for GPS accuracy radius to prevent false alarms on low-accuracy fixes.
 */
export function evaluateRouteDeviation(
  currentLat: number,
  currentLng: number,
  accuracyMeters: number,
  routePath: Array<{ lat: number; lng: number }>,
  thresholdMeters = 450
): {
  deviated: boolean;
  minDistanceMeters: number;
  effectiveThresholdMeters: number;
} {
  if (!routePath || routePath.length === 0) {
    return { deviated: false, minDistanceMeters: 0, effectiveThresholdMeters: thresholdMeters };
  }
  let minDistance = Infinity;
  for (const pt of routePath) {
    const d = haversineMeters(currentLat, currentLng, pt.lat, pt.lng);
    if (d < minDistance) minDistance = d;
  }
  // Ignore GPS jitter when accuracy is poor by adding bounded accuracy margin
  const accuracyMargin = Math.min(Math.max(0, accuracyMeters), 300);
  const effectiveThresholdMeters = thresholdMeters + accuracyMargin;
  return {
    deviated: minDistance > effectiveThresholdMeters,
    minDistanceMeters: Math.round(minDistance),
    effectiveThresholdMeters: Math.round(effectiveThresholdMeters),
  };
}
