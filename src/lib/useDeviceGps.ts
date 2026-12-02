import { useCallback, useEffect, useRef, useState } from 'react';
import {
  findNearestDeltaLocation,
  isWithinCauveryDelta,
} from '../data/cauveryDeltaLocations.ts';
import type { GpsState } from '../types/mobility.ts';

export function useDeviceGps() {
  const [gps, setGps] = useState<GpsState>({
    status: 'IDLE',
    lat: null,
    lng: null,
    accuracyMeters: null,
    timestamp: null,
    errorMessage: null,
    nearestPlaceLabel: null,
  });
  const [withinDelta, setWithinDelta] = useState<boolean | null>(null);
  const watchIdRef = useRef<number | null>(null);

  const handleSuccess = useCallback((pos: GeolocationPosition) => {
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    const accuracyMeters = Math.round(pos.coords.accuracy);
    const nearest = findNearestDeltaLocation(lat, lng);
    const inDelta = isWithinCauveryDelta(lat, lng);
    setWithinDelta(inDelta);

    setGps({
      status: accuracyMeters > 200 ? 'WEAK_SIGNAL' : 'ACTIVE',
      lat,
      lng,
      accuracyMeters,
      timestamp: pos.timestamp,
      errorMessage:
        accuracyMeters > 200
          ? `Weak GPS accuracy (±${accuracyMeters}m). Confirm pickup on map or search your street.`
          : null,
      nearestPlaceLabel: `${nearest.location.nameEn} (${nearest.location.district})`,
    });
  }, []);

  const handleError = useCallback((err: GeolocationPositionError) => {
    let status: GpsState['status'] = 'UNAVAILABLE';
    let message = 'Unable to read device GPS signal. Use bilingual search or pin on the map.';
    if (err.code === err.PERMISSION_DENIED) {
      status = 'DENIED';
      message = 'Location permission denied. Enable browser location or pick your stop manually.';
    } else if (err.code === err.TIMEOUT) {
      status = 'TIMEOUT';
      message = 'GPS lock timed out. Try again outdoors or pick your stop manually.';
    }
    setGps((prev) => ({
      ...prev,
      status,
      errorMessage: message,
    }));
  }, []);

  const requestFix = useCallback(() => {
    if (!('geolocation' in navigator)) {
      setGps((prev) => ({
        ...prev,
        status: 'UNAVAILABLE',
        errorMessage: 'Geolocation API is not available in this browser.',
      }));
      return;
    }
    setGps((prev) => ({ ...prev, status: 'REQUESTING', errorMessage: null }));
    navigator.geolocation.getCurrentPosition(handleSuccess, handleError, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 10000,
    });
  }, [handleSuccess, handleError]);

  const startWatch = useCallback(() => {
    if (!('geolocation' in navigator)) return;
    if (watchIdRef.current !== null) return;
    setGps((prev) => ({ ...prev, status: 'REQUESTING', errorMessage: null }));
    watchIdRef.current = navigator.geolocation.watchPosition(handleSuccess, handleError, {
      enableHighAccuracy: true,
      timeout: 20000,
      maximumAge: 8000,
    });
  }, [handleSuccess, handleError]);

  const stopWatch = useCallback(() => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  return {
    gps,
    withinDelta,
    requestFix,
    startWatch,
    stopWatch,
  };
}
