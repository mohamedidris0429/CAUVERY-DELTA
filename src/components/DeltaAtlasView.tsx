import { useMemo, useState } from 'react';
import { Globe, MapPin, Search } from 'lucide-react';
import {
  CAUVERY_DISTRICTS_META,
  getCauveryCoverageReport,
  searchCauveryLocations,
} from '../data/cauveryDeltaLocations.ts';
import { apiUrl } from '../lib/api.ts';
import type { CauveryDistrict, CauveryLocation } from '../types/mobility.ts';
import { DeltaMapPanel } from './DeltaMapPanel.tsx';

interface DeltaAtlasViewProps {
  language: 'en' | 'ta';
}

export function DeltaAtlasView({ language }: DeltaAtlasViewProps) {
  const [district, setDistrict] = useState<CauveryDistrict | 'ALL'>('ALL');
  const [queryText, setQueryText] = useState('');
  const [selectedLoc, setSelectedLoc] = useState<CauveryLocation | null>(null);

  // Live Gemini Search Grounding (Transit/Festival/Weather corridor advisories)
  const [advisoryQuery, setAdvisoryQuery] = useState(
    'Current road conditions, bus stand traffic, and weather advisories across Thanjavur and Kumbakonam'
  );
  const [advisoryBusy, setAdvisoryBusy] = useState(false);
  const [advisoryResult, setAdvisoryResult] = useState<{
    text: string;
    sources: Array<{ title: string; uri: string }>;
  } | null>(null);
  const [advisoryError, setAdvisoryError] = useState<string | null>(null);

  const matches = useMemo(
    () => searchCauveryLocations(queryText, district),
    [queryText, district]
  );
  const coverage = useMemo(() => getCauveryCoverageReport(), []);

  const handleRunAdvisory = async () => {
    setAdvisoryBusy(true);
    setAdvisoryError(null);
    try {
      const resp = await fetch(apiUrl('/api/ai/search-grounding'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: advisoryQuery,
          district: district === 'ALL' ? 'Thanjavur, Tiruvarur, Nagapattinam, Mayiladuthurai' : district,
        }),
      });
      const data = (await resp.json()) as {
        text?: string;
        sources?: Array<{ title: string; uri: string }>;
        error?: string;
      };
      if (!resp.ok) {
        setAdvisoryError(data.error || 'Advisory lookup failed.');
        return;
      }
      setAdvisoryResult({
        text: data.text ?? '',
        sources: data.sources ?? [],
      });
    } catch (err) {
      setAdvisoryError(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setAdvisoryBusy(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header & District Tabs */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              {language === 'ta'
                ? 'காவிரி டெல்டா ஊர்கள் மற்றும் சாலை அட்டவணை'
                : 'Core Cauvery Delta Street & Village Atlas'}
            </h1>
            <p className="text-xs text-slate-600">
              Thanjavur · Tiruvarur · Nagapattinam · Mayiladuthurai — {coverage.totalIndexedNodes} verified core nodes across {coverage.totalTaluks} taluks, powered live by Google Maps Platform.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setDistrict('ALL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                district === 'ALL' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              All 4 Districts
            </button>
            {CAUVERY_DISTRICTS_META.map((d) => (
              <button
                key={d.nameEn}
                type="button"
                onClick={() => setDistrict(d.nameEn)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  district === d.nameEn ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {language === 'ta' ? d.nameTa : d.nameEn}
              </button>
            ))}
          </div>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search Tamil or English street, taluk, village, PIN code (e.g. 613001, கும்பகோணம், Velankanni)..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Directory Results */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-[500px] overflow-y-auto">
          {matches.length === 0 ? (
            <p className="p-5 text-xs text-slate-500">No indexed locations matched your filter.</p>
          ) : (
            matches.map((loc) => (
              <button
                key={loc.id}
                type="button"
                onClick={() => setSelectedLoc(loc)}
                className={`w-full text-left p-3.5 hover:bg-slate-50 flex items-start justify-between gap-3 cursor-pointer ${
                  selectedLoc?.id === loc.id ? 'bg-teal-50/60' : ''
                }`}
              >
                <div className="space-y-0.5 min-w-0">
                  <p className="text-sm font-bold text-slate-900">
                    {language === 'ta' ? loc.nameTa : loc.nameEn}
                  </p>
                  <p className="text-xs text-slate-600">
                    {language === 'ta' ? loc.nameEn : loc.nameTa}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {loc.taluk} Taluk · {loc.panchayatOrWard} · {loc.district} · PIN {loc.pinCode}
                  </p>
                </div>
                <MapPin className="w-4 h-4 text-teal-700 shrink-0 mt-1" />
              </button>
            ))
          )}
        </div>

        {/* Map + Grounded Regional Commuter Advisory */}
        <div className="lg:col-span-7 space-y-5">
          <DeltaMapPanel
            pickup={
              selectedLoc
                ? {
                    lat: selectedLoc.lat,
                    lng: selectedLoc.lng,
                    label: selectedLoc.nameEn,
                    tamilLabel: selectedLoc.nameTa,
                    source: 'DELTA_DB',
                  }
                : null
            }
            dropoff={null}
            serviceType="MENS_RIDES"
            focusCenter={selectedLoc ? { lat: selectedLoc.lat, lng: selectedLoc.lng } : null}
            heightClass="h-[340px]"
          />

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Globe className="w-4 h-4 text-teal-700" />
              Live Delta Commuter &amp; Weather Advisory (Search Grounded)
            </h2>
            <div className="flex gap-2">
              <input
                type="text"
                value={advisoryQuery}
                onChange={(e) => setAdvisoryQuery(e.target.value)}
                className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                disabled={advisoryBusy}
                onClick={() => void handleRunAdvisory()}
                className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {advisoryBusy ? 'Checking...' : 'Check Live'}
              </button>
            </div>
            {advisoryError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
                {advisoryError}
              </p>
            )}
            {advisoryResult && (
              <div className="space-y-2 text-xs">
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 whitespace-pre-wrap text-slate-800 max-h-52 overflow-y-auto leading-relaxed">
                  {advisoryResult.text}
                </div>
                {advisoryResult.sources.length > 0 && (
                  <div className="flex flex-wrap gap-3">
                    {advisoryResult.sources.slice(0, 5).map((s, i) => (
                      <a
                        key={i}
                        href={s.uri}
                        target="_blank"
                        rel="noreferrer"
                        className="text-teal-700 underline hover:text-teal-900"
                      >
                        {s.title}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
