import { useState } from 'react';
import {
  AlertOctagon,
  MapPin,
  PhoneCall,
  Plus,
  Search,
  Shield,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { apiUrl } from '../lib/api.ts';
import { useDeviceGps } from '../lib/useDeviceGps.ts';
import {
  addTrustedContact,
  deleteTrustedContact,
} from '../services/firestoreMobility.ts';
import type {
  EmergencyAlert,
  SafetyIncident,
  TrustedContact,
} from '../types/mobility.ts';

interface WomenSafetyHubProps {
  uid: string | null;
  language: 'en' | 'ta';
  trustedContacts: TrustedContact[];
  emergencyAlerts: EmergencyAlert[];
  safetyIncidents: SafetyIncident[];
  onRequireSignIn: () => void;
}

export function WomenSafetyHub({
  uid,
  language,
  trustedContacts,
  emergencyAlerts,
  safetyIncidents,
  onRequireSignIn,
}: WomenSafetyHubProps) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [relation, setRelation] = useState('Family');
  const [tripSharingEnabled, setTripSharingEnabled] = useState(true);
  const [contactBusy, setContactBusy] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);

  // Gemini Maps Grounding safe stops lookup
  const [safeQuery, setSafeQuery] = useState('Nearest 24x7 police stations and government hospitals in Thanjavur');
  const [safeBusy, setSafeBusy] = useState(false);
  const [safeResult, setSafeResult] = useState<{
    text: string;
    places: Array<{ title: string; uri: string }>;
  } | null>(null);
  const [safeError, setSafeError] = useState<string | null>(null);

  const { gps, requestFix } = useDeviceGps();

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactError(null);
    if (!uid) {
      onRequireSignIn();
      return;
    }
    if (name.trim().length < 2 || phone.trim().length < 6) {
      setContactError('Enter valid contact name and phone number.');
      return;
    }
    setContactBusy(true);
    try {
      await addTrustedContact(uid, {
        name,
        phone,
        relation,
        tripSharingEnabled,
      });
      setName('');
      setPhone('');
    } catch (err) {
      setContactError(err instanceof Error ? err.message : 'Unable to save contact.');
    } finally {
      setContactBusy(false);
    }
  };

  const handleFindSafeStops = async () => {
    setSafeBusy(true);
    setSafeError(null);
    try {
      const resp = await fetch(apiUrl('/api/ai/maps-grounding'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: safeQuery,
          lat: gps.lat ?? 10.7867,
          lng: gps.lng ?? 79.1378,
          language,
        }),
      });
      const data = (await resp.json()) as {
        text?: string;
        places?: Array<{ title: string; uri: string }>;
        error?: string;
      };
      if (!resp.ok) {
        setSafeError(data.error || 'Safe stop lookup failed.');
        return;
      }
      setSafeResult({
        text: data.text ?? '',
        places: data.places ?? [],
      });
    } catch (err) {
      setSafeError(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setSafeBusy(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Women Safety Plus Policy Banner */}
      <section className="bg-rose-50/80 border border-rose-200 rounded-xl p-5 space-y-2">
        <div className="flex items-center gap-2 text-rose-950 font-bold text-base">
          <Shield className="w-5 h-5 text-rose-800" />
          Women’s Rides – Women Safety Plus Protocol
        </div>
        <p className="text-sm text-rose-950/90 leading-relaxed max-w-4xl">
          Women Safety Plus rides are strictly restricted at the database and transaction layer to Captains who have completed government ID verification, gender verification, and explicit Women Safety Plus consent. Gender is never inferred from names, profile photos, or AI.
        </p>
        <div className="flex flex-wrap gap-4 pt-1 text-xs font-semibold text-rose-900">
          <span>Emergency Police: 112 / 100</span>
          <span>Women Helpline (Tamil Nadu): 181</span>
          <span>Ambulance: 108</span>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Trusted Contacts CRUD */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-rose-800" />
              Trusted Emergency Contacts ({trustedContacts.length})
            </h2>
          </div>

          <form onSubmit={(e) => void handleAddContact(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Contact Name (e.g. Amma)"
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
            />
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Phone (+91...)"
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              value={relation}
              onChange={(e) => setRelation(e.target.value)}
              placeholder="Relation (Mother, Sister...)"
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
            />
            <label className="flex items-center gap-2 text-xs text-slate-700 px-1">
              <input
                type="checkbox"
                checked={tripSharingEnabled}
                onChange={(e) => setTripSharingEnabled(e.target.checked)}
              />
              Auto-include in Trip Shares
            </label>
            <button
              type="submit"
              disabled={contactBusy}
              className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-rose-800 text-white text-xs font-bold hover:bg-rose-900 cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              {uid ? 'Add Trusted Contact' : 'Sign In to Add Trusted Contact'}
            </button>
          </form>

          {contactError && <p className="text-xs text-red-700 font-medium">{contactError}</p>}

          {trustedContacts.length === 0 ? (
            <p className="text-xs text-slate-500">
              No trusted contacts saved yet. Add family or emergency contacts before evening travel.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {trustedContacts.map((c) => (
                <div key={c.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-bold text-slate-900">
                      {c.name} · <span className="font-normal text-slate-600">{c.relation}</span>
                    </p>
                    <p className="font-mono text-slate-700 tabular-nums">{c.phone}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => uid && void deleteTrustedContact(uid, c.id)}
                    className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                    aria-label="Remove contact"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Safe Stops Grounded Lookup (Police / Hospitals / Bus Hubs) */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-teal-700" />
              Verified Safe Stops &amp; Emergency Hubs (Maps Grounded)
            </h2>
            <button
              type="button"
              onClick={requestFix}
              className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
            >
              {gps.lat ? 'GPS Locked' : 'Use GPS'}
            </button>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={safeQuery}
              onChange={(e) => setSafeQuery(e.target.value)}
              placeholder="Search police stations, hospitals, well-lit bus stands..."
              className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <button
              type="button"
              disabled={safeBusy}
              onClick={() => void handleFindSafeStops()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              <Search className="w-3.5 h-3.5" />
              {safeBusy ? 'Searching...' : 'Search'}
            </button>
          </div>

          {safeError && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
              {safeError}
            </p>
          )}

          {safeResult && (
            <div className="space-y-3 text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 whitespace-pre-wrap text-slate-800 leading-relaxed max-h-56 overflow-y-auto">
                {safeResult.text}
              </div>
              {safeResult.places.length > 0 && (
                <div className="space-y-1">
                  <p className="font-bold text-slate-700">Google Maps Links:</p>
                  <ul className="space-y-1">
                    {safeResult.places.map((p, i) => (
                      <li key={i}>
                        <a
                          href={p.uri}
                          target="_blank"
                          rel="noreferrer"
                          className="text-teal-700 underline hover:text-teal-900 font-medium"
                        >
                          {p.title}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* SOS Alerts & Safety Incidents History */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <PhoneCall className="w-4 h-4 text-red-600" />
            Your Emergency SOS Logs ({emergencyAlerts.length})
          </h3>
          {emergencyAlerts.length === 0 ? (
            <p className="text-xs text-slate-500">No SOS alerts triggered.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {emergencyAlerts.map((a) => (
                <div key={a.id} className="py-2 space-y-0.5">
                  <p className="font-bold text-slate-900">
                    {a.status} · Ride {a.rideId.slice(0, 8)}
                  </p>
                  <p className="font-mono text-slate-600 tabular-nums">
                    {a.lat.toFixed(5)}, {a.lng.toFixed(5)} (±{a.accuracyMeters}m)
                  </p>
                  <p className="text-slate-600">{a.deliveryStatus}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <AlertOctagon className="w-4 h-4 text-amber-700" />
            Reported Safety Incidents ({safetyIncidents.length})
          </h3>
          {safetyIncidents.length === 0 ? (
            <p className="text-xs text-slate-500">No safety incidents reported.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {safetyIncidents.map((inc) => (
                <div key={inc.id} className="py-2 space-y-0.5">
                  <p className="font-bold text-slate-900">
                    [{inc.severity}] {inc.incidentType} · {inc.status}
                  </p>
                  <p className="text-slate-600">{inc.description}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
