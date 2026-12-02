import { useCallback, useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { MapPin, Search, X } from 'lucide-react';
import {
  CAUVERY_DELTA_BOUNDS,
  searchCauveryLocations,
} from '../data/cauveryDeltaLocations.ts';
import type { CauveryDistrict, CauveryLocation, LatLngPoint } from '../types/mobility.ts';

interface DeltaPlaceInputProps {
  label: string;
  placeholder: string;
  value: LatLngPoint | null;
  onSelect: (point: LatLngPoint | null) => void;
  districtFilter: CauveryDistrict | 'ALL';
  language: 'en' | 'ta';
  onPickOnMap?: () => void;
  isPickingOnMap?: boolean;
}

interface PlaceResultLike {
  fetchFields: (opts: { fields: string[] }) => Promise<void>;
  displayName?: string | null;
  formattedAddress?: string | null;
  location?: { lat: () => number; lng: () => number } | null;
}

interface AutocompleteSuggestionItem {
  placePrediction?: {
    text: { text: string };
    toPlace: () => PlaceResultLike;
  } | null;
}

export function DeltaPlaceInput({
  label,
  placeholder,
  value,
  onSelect,
  districtFilter,
  language,
  onPickOnMap,
  isPickingOnMap,
}: DeltaPlaceInputProps) {
  const placesLib = useMapsLibrary('places');
  const [queryText, setQueryText] = useState(
    value ? (language === 'ta' && value.tamilLabel ? value.tamilLabel : value.label || '') : ''
  );
  const [open, setOpen] = useState(false);
  const [googleSuggestions, setGoogleSuggestions] = useState<AutocompleteSuggestionItem[]>([]);
  const [loadingPlaces, setLoadingPlaces] = useState(false);
  const sessionTokenRef = useRef<unknown>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!value) {
      setQueryText('');
      return;
    }
    const nextLabel =
      language === 'ta' && value.tamilLabel ? value.tamilLabel : value.label || `${value.lat.toFixed(4)}, ${value.lng.toFixed(4)}`;
    setQueryText(nextLabel);
  }, [value, language]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Local instant bilingual search across Cauvery Delta streets, towns, villages & hubs
  const localMatches: CauveryLocation[] = searchCauveryLocations(
    queryText,
    districtFilter
  ).slice(0, 6);

  // Google Maps Places API (New) AutocompleteSuggestion restricted to Cauvery Delta bounds
  useEffect(() => {
    if (!open || !placesLib) return;
    const trimmed = queryText.trim();
    if (trimmed.length < 2) {
      setGoogleSuggestions([]);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib as unknown as {
          AutocompleteSessionToken: new () => unknown;
          AutocompleteSuggestion: {
            fetchAutocompleteSuggestions: (req: Record<string, unknown>) => Promise<{
              suggestions: AutocompleteSuggestionItem[];
            }>;
          };
        };
        if (!sessionTokenRef.current) {
          sessionTokenRef.current = new AutocompleteSessionToken();
        }
        setLoadingPlaces(true);
        const res = await AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: trimmed,
          sessionToken: sessionTokenRef.current,
          includedRegionCodes: ['in'],
          locationBias: {
            south: CAUVERY_DELTA_BOUNDS.south,
            west: CAUVERY_DELTA_BOUNDS.west,
            north: CAUVERY_DELTA_BOUNDS.north,
            east: CAUVERY_DELTA_BOUNDS.east,
          },
          language,
        });
        if (!cancelled) {
          setGoogleSuggestions(res.suggestions.slice(0, 5));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/429|Quota|OVER_QUERY_LIMIT|RESOURCE_EXHAUSTED/i.test(msg)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded', { detail: msg }));
        }
        if (!cancelled) {
          setGoogleSuggestions([]);
        }
      } finally {
        if (!cancelled) setLoadingPlaces(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, placesLib, queryText, language]);

  const handleSelectLocal = useCallback(
    (loc: CauveryLocation) => {
      const labelText = `${loc.nameEn} (${loc.taluk}, ${loc.district})`;
      onSelect({
        lat: loc.lat,
        lng: loc.lng,
        label: labelText,
        tamilLabel: `${loc.nameTa} (${loc.district})`,
        source: 'DELTA_DB',
      });
      setOpen(false);
    },
    [onSelect]
  );

  const handleSelectGoogle = useCallback(
    async (suggestion: AutocompleteSuggestionItem) => {
      if (!placesLib || !suggestion.placePrediction) return;
      try {
        const place = suggestion.placePrediction.toPlace();
        await place.fetchFields({
          fields: ['displayName', 'formattedAddress', 'location'],
        });
        const loc = place.location;
        if (!loc) return;
        const labelText =
          place.displayName && place.formattedAddress
            ? `${place.displayName} — ${place.formattedAddress}`
            : place.formattedAddress || suggestion.placePrediction.text.text;
        onSelect({
          lat: loc.lat(),
          lng: loc.lng(),
          label: labelText,
          source: 'GOOGLE_PLACES',
        });
        sessionTokenRef.current = null;
        setGoogleSuggestions([]);
        setOpen(false);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/429|Quota|OVER_QUERY_LIMIT|RESOURCE_EXHAUSTED/i.test(msg)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded', { detail: msg }));
        }
      }
    },
    [placesLib, onSelect]
  );

  return (
    <div ref={containerRef} className="relative space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-semibold uppercase tracking-wider text-slate-600">
          {label}
        </label>
        {onPickOnMap && (
          <button
            type="button"
            onClick={onPickOnMap}
            className={`text-xs font-semibold underline-offset-2 cursor-pointer ${
              isPickingOnMap
                ? 'text-teal-700 underline'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            {isPickingOnMap
              ? language === 'ta'
                ? 'வரைபடத்தில் கிளிக் செய்க...'
                : 'Click map to drop pin...'
              : language === 'ta'
                ? 'வரைபடத்தில் தேர்வு செய்'
                : 'Pin on map'}
          </button>
        )}
      </div>

      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
        <input
          type="text"
          value={queryText}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQueryText(e.target.value);
            setOpen(true);
          }}
          placeholder={placeholder}
          className="w-full pl-9 pr-9 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
        />
        {queryText && (
          <button
            type="button"
            onClick={() => {
              setQueryText('');
              onSelect(null);
              setGoogleSuggestions([]);
            }}
            aria-label="Clear location"
            className="absolute right-2.5 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {open && (localMatches.length > 0 || googleSuggestions.length > 0 || loadingPlaces) && (
        <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-72 overflow-y-auto divide-y divide-slate-100">
          {localMatches.length > 0 && (
            <div>
              <div className="px-3 py-1.5 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {language === 'ta' ? 'காவிரி டெல்டா இடங்கள்' : 'Cauvery Delta Directory'}
              </div>
              {localMatches.map((loc) => (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => handleSelectLocal(loc)}
                  className="w-full text-left px-3 py-2.5 hover:bg-slate-50 flex items-start gap-2.5 cursor-pointer"
                >
                  <MapPin className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">
                      {language === 'ta' ? loc.nameTa : loc.nameEn}
                    </div>
                    <div className="text-xs text-slate-500 truncate">
                      {language === 'ta' ? loc.nameEn : loc.nameTa} · {loc.taluk} · {loc.district} · {loc.pinCode}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {(googleSuggestions.length > 0 || loadingPlaces) && (
            <div>
              <div className="px-3 py-1.5 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {loadingPlaces ? 'Searching Google Places...' : 'Google Places (Tamil Nadu)'}
              </div>
              {googleSuggestions.map((s, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => void handleSelectGoogle(s)}
                  className="w-full text-left px-3 py-2.5 hover:bg-slate-50 flex items-start gap-2.5 cursor-pointer"
                >
                  <MapPin className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
                  <span className="text-sm text-slate-800 line-clamp-2">
                    {s.placePrediction?.text.text}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
