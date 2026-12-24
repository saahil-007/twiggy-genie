import { useState } from 'react';
import { Crosshair, MapPin, Search } from 'lucide-react';
import { api, ApiError } from '../api.ts';
import type { City } from '../types.ts';

export interface VerifiedAddressValue {
  addressText: string;
  lat: number | null;
  lng: number | null;
  city?: City | null;
}

interface AddressResult {
  displayName: string;
  lat: number;
  lng: number;
  city: City | null;
  distanceFromCityCenterKm: number | null;
}

interface AddressPickerProps {
  id: string;
  label?: string;
  city: City;
  value: VerifiedAddressValue;
  onChange: (next: VerifiedAddressValue) => void;
  onCityDetected?: (city: City) => void;
  required?: boolean;
}

export function AddressPicker({
  id,
  label = 'Delivery address',
  city,
  value,
  onChange,
  onCityDetected,
  required = true,
}: AddressPickerProps) {
  const [results, setResults] = useState<AddressResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [locBusy, setLocBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cityWarning, setCityWarning] = useState<string | null>(null);

  const handleLookup = async () => {
    const q = value.addressText.trim();
    if (q.length < 3) {
      setError('Type at least 3 characters (street, area, or pincode) to verify.');
      return;
    }
    setBusy(true);
    setError(null);
    setCityWarning(null);
    try {
      const res = await api.geocodeAddress(q, city);
      setResults(res.results);
      if (res.results.length === 0) {
        setError(`No matching Indian address found near ${city}. Try adding a landmark or pincode.`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to verify address right now.');
    } finally {
      setBusy(false);
    }
  };

  const applySelection = (item: AddressResult) => {
    const compact = item.displayName.length > 180 ? item.displayName.slice(0, 180) : item.displayName;
    onChange({
      addressText: compact,
      lat: item.lat,
      lng: item.lng,
      city: item.city,
    });
    setResults([]);
    setError(null);
    if (item.city && item.city !== city) {
      setCityWarning(`This pin is in ${item.city}. Switched city to ${item.city} so nearby kitchens match.`);
      onCityDetected?.(item.city);
    } else if (item.distanceFromCityCenterKm !== null && item.distanceFromCityCenterKm > 40) {
      setCityWarning(`This address is ${item.distanceFromCityCenterKm} km from ${city} centre; ETAs may be longer.`);
    } else {
      setCityWarning(null);
    }
  };

  const handleUseLocation = () => {
    if (!navigator.geolocation) {
      setError('Geolocation is not supported by this browser.');
      return;
    }
    setLocBusy(true);
    setError(null);
    setCityWarning(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          const res = await api.reverseGeocode(lat, lng);
          applySelection(res.result);
        } catch (err) {
          setError(err instanceof ApiError ? err.message : 'Could not resolve your GPS location.');
        } finally {
          setLocBusy(false);
        }
      },
      () => {
        setError('Location permission denied. Type your street/area and click Find.');
        setLocBusy(false);
      },
      { enableHighAccuracy: false, timeout: 8000 },
    );
  };

  const verified = value.lat !== null && value.lng !== null;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="block text-xs font-semibold text-[var(--ink)]">
          {label}
        </label>
        <button
          type="button"
          onClick={handleUseLocation}
          disabled={locBusy}
          className="inline-flex items-center gap-1 font-mono-pass text-[11px] font-semibold text-[var(--ink)] underline underline-offset-2 cursor-pointer disabled:opacity-50"
        >
          <Crosshair className="h-3 w-3" aria-hidden="true" />
          <span>{locBusy ? 'Locating…' : 'Use my location'}</span>
        </button>
      </div>

      <div className="mt-1 flex gap-2">
        <input
          id={id}
          type="text"
          required={required}
          minLength={3}
          placeholder={`e.g. Indiranagar 100 Feet Road, ${city}`}
          value={value.addressText}
          onChange={(e) => {
            onChange({ addressText: e.target.value, lat: null, lng: null });
            setCityWarning(null);
          }}
          className="flex-1 min-w-0 min-h-[42px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 text-sm"
        />
        <button
          type="button"
          onClick={() => void handleLookup()}
          disabled={busy}
          className="min-h-[42px] border border-[var(--ink)] bg-[var(--paper)] px-3 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--steel)] cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          <Search className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{busy ? 'Finding…' : 'Find'}</span>
        </button>
      </div>

      {verified ? (
        <p className="mt-1.5 flex items-center gap-1 font-mono-pass text-[11px] text-[var(--leaf)]">
          <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>
            Verified pin: {value.lat?.toFixed(4)}, {value.lng?.toFixed(4)}
          </span>
        </p>
      ) : (
        <p className="mt-1 font-mono-pass text-[11px] text-[var(--ink-muted)]">
          Click Find to verify coordinates for accurate nearby restaurant distances and ETAs (OpenStreetMap).
        </p>
      )}

      {cityWarning && (
        <p className="mt-1.5 border border-[var(--haldi)] bg-[var(--paper)] px-2.5 py-1.5 text-[11px] text-[var(--ink)]">
          {cityWarning}
        </p>
      )}

      {error && (
        <p role="alert" className="mt-1.5 text-[11px] font-semibold text-[var(--chilli)]">
          {error}
        </p>
      )}

      {results.length > 0 && (
        <ul
          aria-label="Verified address suggestions"
          className="mt-2 divide-y divide-[var(--paper-rule)] border border-[var(--ink)] bg-[var(--paper)]"
        >
          {results.map((item, idx) => (
            <li key={`${item.lat}-${item.lng}-${idx}`}>
              <button
                type="button"
                onClick={() => applySelection(item)}
                className="w-full px-3 py-2.5 text-left hover:bg-[var(--steel)] cursor-pointer"
              >
                <p className="text-xs font-medium text-[var(--ink)]">{item.displayName}</p>
                <p className="mt-0.5 font-mono-pass text-[10px] text-[var(--ink-muted)]">
                  {item.lat.toFixed(4)}, {item.lng.toFixed(4)}
                  {item.city ? ` · ${item.city}` : ''}
                  {item.distanceFromCityCenterKm !== null
                    ? ` · ${item.distanceFromCityCenterKm} km from centre`
                    : ''}
                </p>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
