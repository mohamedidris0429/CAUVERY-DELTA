import { useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  CAUVERY_DELTA_CENTER,
  findNearestDeltaLocation,
} from '../data/cauveryDeltaLocations.ts';
import type {
  DriverLiveLocation,
  LatLngPoint,
  RouteComputation,
  ServiceType,
} from '../types/mobility.ts';

interface RouteOverlayProps {
  pickup: LatLngPoint | null;
  dropoff: LatLngPoint | null;
  serviceType: ServiceType;
  onRouteComputed?: (route: RouteComputation | null) => void;
}

function encodeSimplePath(path: Array<{ lat: number; lng: number }>): string {
  if (path.length === 0) return '';
  const step = Math.max(1, Math.ceil(path.length / 80));
  const sampled: string[] = [];
  for (let i = 0; i < path.length; i += step) {
    sampled.push(`${path[i].lat.toFixed(5)},${path[i].lng.toFixed(5)}`);
  }
  const last = path[path.length - 1];
  const lastStr = `${last.lat.toFixed(5)},${last.lng.toFixed(5)}`;
  if (sampled[sampled.length - 1] !== lastStr) {
    sampled.push(lastStr);
  }
  return sampled.join(';').slice(0, 7800);
}

interface SdkPolyline {
  setMap: (map: unknown) => void;
  setOptions: (options: { strokeColor?: string; strokeOpacity?: number; strokeWeight?: number }) => void;
}

interface SdkLatLng {
  lat: (() => number) | number;
  lng: (() => number) | number;
}

function RouteOverlay({
  pickup,
  dropoff,
  serviceType,
  onRouteComputed,
}: RouteOverlayProps) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<SdkPolyline[]>([]);

  useEffect(() => {
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    if (!pickup || !dropoff) {
      onRouteComputed?.(null);
      return;
    }
    if (!routesLib || !map) return;

    let cancelled = false;

    async function computeRoadRoute() {
      const routeColor = serviceType === 'WOMEN_SAFETY_PLUS' ? '#9D174D' : '#0F766E';
      const baseRequest = {
        origin: { lat: pickup!.lat, lng: pickup!.lng },
        destination: { lat: dropoff!.lat, lng: dropoff!.lng },
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
      };

      const runWithMode = async (travelMode: 'TWO_WHEELER' | 'DRIVING') => {
        return (routesLib!.Route as unknown as {
          computeRoutes: (req: Record<string, unknown>) => Promise<{
            routes: Array<{
              distanceMeters?: number;
              durationMillis?: number;
              viewport?: Parameters<typeof map.fitBounds>[0];
              path?: SdkLatLng[];
              createPolylines: () => SdkPolyline[];
            }>;
          }>;
        }).computeRoutes({
          ...baseRequest,
          travelMode,
        });
      };

      try {
        let result;
        try {
          result = await runWithMode('TWO_WHEELER');
          if (!result.routes || result.routes.length === 0) {
            result = await runWithMode('DRIVING');
          }
        } catch {
          result = await runWithMode('DRIVING');
        }

        if (cancelled) return;

        if (!result.routes || result.routes.length === 0) {
          onRouteComputed?.({
            distanceMeters: 0,
            durationSeconds: 0,
            encodedPolyline: '',
            path: [],
            source: 'UNAVAILABLE',
            error: 'No drivable two-wheeler road route found between these coordinates.',
          });
          return;
        }

        const primaryRoute = result.routes[0];
        const created = primaryRoute.createPolylines();
        created.forEach((poly) => {
          poly.setOptions({
            strokeColor: routeColor,
            strokeOpacity: 0.92,
            strokeWeight: 5,
          });
          poly.setMap(map);
        });
        polylinesRef.current = created;

        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport);
        }

        const rawPath = (primaryRoute.path || []).map((pt) => ({
          lat: typeof pt.lat === 'function' ? pt.lat() : Number(pt.lat),
          lng: typeof pt.lng === 'function' ? pt.lng() : Number(pt.lng),
        }));

        const distanceMeters = Math.round(primaryRoute.distanceMeters ?? 0);
        const durationSeconds = Math.round((primaryRoute.durationMillis ?? 0) / 1000);

        onRouteComputed?.({
          distanceMeters,
          durationSeconds,
          encodedPolyline: encodeSimplePath(rawPath),
          path: rawPath,
          source: 'GOOGLE_ROUTES_API',
        });
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (/429|Quota|OVER_QUERY_LIMIT|RESOURCE_EXHAUSTED/i.test(msg)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded', { detail: msg }));
        }
        onRouteComputed?.({
          distanceMeters: 0,
          durationSeconds: 0,
          encodedPolyline: '',
          path: [],
          source: 'UNAVAILABLE',
          error: `Google Routes API error: ${msg}`,
        });
      }
    }

    void computeRoadRoute();

    return () => {
      cancelled = true;
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, [routesLib, map, pickup?.lat, pickup?.lng, dropoff?.lat, dropoff?.lng, serviceType]);

  return null;
}

interface DeltaMapPanelProps {
  pickup: LatLngPoint | null;
  dropoff: LatLngPoint | null;
  gpsPoint?: { lat: number; lng: number } | null;
  onlineDrivers?: DriverLiveLocation[];
  serviceType: ServiceType;
  pinMode?: 'none' | 'pickup' | 'dropoff';
  onMapPinSelected?: (mode: 'pickup' | 'dropoff', point: LatLngPoint) => void;
  onRouteComputed?: (route: RouteComputation | null) => void;
  heightClass?: string;
  focusCenter?: { lat: number; lng: number } | null;
}

export function DeltaMapPanel({
  pickup,
  dropoff,
  gpsPoint,
  onlineDrivers = [],
  serviceType,
  pinMode = 'none',
  onMapPinSelected,
  onRouteComputed,
  heightClass = 'h-[420px]',
  focusCenter,
}: DeltaMapPanelProps) {
  const [selectedDriver, setSelectedDriver] = useState<DriverLiveLocation | null>(null);
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
  const map = useMap();

  useEffect(() => {
    if (map && focusCenter) {
      map.panTo(focusCenter);
      if ((map.getZoom() ?? 10) < 13) {
        map.setZoom(13);
      }
    }
  }, [map, focusCenter?.lat, focusCenter?.lng]);

  if (!apiKey) {
    return (
      <div
        className={`${heightClass} w-full rounded-xl border border-slate-200 bg-slate-100 flex items-center justify-center p-6 text-center`}
      >
        <div className="max-w-md space-y-2">
          <p className="text-sm font-semibold text-slate-900">
            Google Maps API key unavailable
          </p>
          <p className="text-xs text-slate-600">
            Configure VITE_GOOGLE_MAPS_API_KEY in environment secrets to render the interactive Cauvery Delta map and compute road-network routes.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`${heightClass} w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-100 relative`}>
      <GoogleMap
        mapId="DEMO_MAP_ID"
        defaultCenter={CAUVERY_DELTA_CENTER}
        defaultZoom={11}
        gestureHandling="greedy"
        streetViewControl={false}
        mapTypeControl={false}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        onClick={(e) => {
          if (pinMode === 'none' || !onMapPinSelected || !e.detail.latLng) return;
          const lat = e.detail.latLng.lat;
          const lng = e.detail.latLng.lng;
          const nearest = findNearestDeltaLocation(lat, lng);
          onMapPinSelected(pinMode, {
            lat,
            lng,
            label: `Near ${nearest.location.nameEn} (${nearest.location.district})`,
            tamilLabel: `${nearest.location.nameTa} அருகில்`,
            source: 'MAP_PIN',
          });
        }}
      >
        <RouteOverlay
          pickup={pickup}
          dropoff={dropoff}
          serviceType={serviceType}
          onRouteComputed={onRouteComputed}
        />

        {gpsPoint && (
          <AdvancedMarker position={gpsPoint} title="Your Device GPS Fix">
            <Pin background="#0284C7" borderColor="#0369A1" glyphColor="#FFFFFF" />
          </AdvancedMarker>
        )}

        {pickup && (
          <AdvancedMarker position={{ lat: pickup.lat, lng: pickup.lng }} title={pickup.label || 'Pickup'}>
            <Pin background="#0F766E" borderColor="#115E59" glyphColor="#FFFFFF" />
          </AdvancedMarker>
        )}

        {dropoff && (
          <AdvancedMarker position={{ lat: dropoff.lat, lng: dropoff.lng }} title={dropoff.label || 'Dropoff'}>
            <Pin
              background={serviceType === 'WOMEN_SAFETY_PLUS' ? '#9D174D' : '#1E293B'}
              borderColor="#0F172A"
              glyphColor="#FFFFFF"
            />
          </AdvancedMarker>
        )}

        {onlineDrivers.map((drv) => (
          <AdvancedMarker
            key={drv.driverId}
            position={{ lat: drv.lat, lng: drv.lng }}
            onClick={() => setSelectedDriver(drv)}
            title={`${drv.vehicleType} Captain`}
          >
            <div
              className={`px-2 py-1 rounded-md text-[11px] font-bold shadow border ${
                drv.womenSafetyPlusVerified
                  ? 'bg-rose-800 text-white border-rose-950'
                  : 'bg-slate-900 text-white border-slate-700'
              }`}
            >
              {drv.vehicleType === 'SCOOTY' ? 'Scooty' : 'Bike'}
            </div>
          </AdvancedMarker>
        ))}
      </GoogleMap>

      {pinMode !== 'none' && (
        <div className="absolute top-3 left-3 bg-slate-900/90 text-white text-xs font-semibold px-3 py-1.5 rounded-lg pointer-events-none">
          Click anywhere on the map to set {pinMode === 'pickup' ? 'Pickup' : 'Dropoff'} pin
        </div>
      )}

      {selectedDriver && (
        <div className="absolute bottom-3 left-3 right-3 sm:right-auto sm:w-80 bg-white border border-slate-200 rounded-lg p-3 shadow-md flex items-center justify-between gap-3">
          <div className="text-xs space-y-0.5">
            <p className="font-bold text-slate-900">
              Verified Two-Wheeler Captain · {selectedDriver.vehicleType === 'SCOOTY' ? 'Scooty' : 'Gear Bike'}
            </p>
            <p className="text-slate-600 font-mono tabular-nums">
              {selectedDriver.lat.toFixed(5)}, {selectedDriver.lng.toFixed(5)} (±{selectedDriver.accuracyMeters}m)
            </p>
            {selectedDriver.womenSafetyPlusVerified && (
              <p className="text-rose-800 font-semibold">Women Safety Plus Verified</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSelectedDriver(null)}
            className="text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            Close
          </button>
        </div>
      )}
    </div>
  );
}
