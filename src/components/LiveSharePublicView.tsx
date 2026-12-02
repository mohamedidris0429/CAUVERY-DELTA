import { useEffect, useState } from 'react';
import { Shield } from 'lucide-react';
import { subscribeTripSharePublic } from '../services/firestoreMobility.ts';
import type { TripShare } from '../types/mobility.ts';
import { DeltaMapPanel } from './DeltaMapPanel.tsx';

export function LiveSharePublicView({
  shareId,
  homeHref = '/',
}: {
  shareId: string;
  homeHref?: string;
}) {
  const [share, setShare] = useState<TripShare | null | undefined>(undefined);

  useEffect(() => {
    const unsub = subscribeTripSharePublic(shareId, setShare);
    return () => unsub();
  }, [shareId]);

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <Shield className="w-5 h-5 text-rose-800" />
            <h1 className="text-base font-bold text-slate-900">
              Cauvery Delta Mobility · Live Trip Share
            </h1>
          </div>
          <a href={homeHref} className="text-xs font-semibold text-teal-700 underline">
            Open App
          </a>
        </div>

        {share === undefined ? (
          <p className="text-sm text-slate-600">Loading shared trip telemetry...</p>
        ) : share === null ? (
          <p className="text-sm text-slate-600">
            This live trip share session was not found or has ended.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-4">
              <div>
                <p className="text-slate-500">Passenger</p>
                <p className="font-bold text-slate-900">{share.customerName}</p>
              </div>
              <div>
                <p className="text-slate-500">Service &amp; Vehicle</p>
                <p className="font-bold text-slate-900">
                  {share.serviceType === 'WOMEN_SAFETY_PLUS' ? 'Women Safety Plus' : "Men's Rides"} ·{' '}
                  {share.vehicleType}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Pickup</p>
                <p className="font-semibold text-slate-800">{share.pickupLabel}</p>
              </div>
              <div>
                <p className="text-slate-500">Dropoff</p>
                <p className="font-semibold text-slate-800">{share.dropoffLabel}</p>
              </div>
              <div>
                <p className="text-slate-500">Assigned Captain</p>
                <p className="font-semibold text-slate-800">{share.driverName || 'Searching...'}</p>
              </div>
              <div>
                <p className="text-slate-500">Status</p>
                <p className="font-bold text-teal-800">{share.status.replace(/_/g, ' ')}</p>
              </div>
            </div>

            {typeof share.currentLat === 'number' && typeof share.currentLng === 'number' && (
              <DeltaMapPanel
                pickup={{
                  lat: share.currentLat,
                  lng: share.currentLng,
                  label: share.pickupLabel,
                }}
                dropoff={null}
                serviceType={share.serviceType}
                focusCenter={{ lat: share.currentLat, lng: share.currentLng }}
                heightClass="h-[340px]"
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
