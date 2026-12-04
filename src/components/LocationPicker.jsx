import { useEffect, useRef, useState } from 'react';
import { PRESETS } from '../lib/locations.js';
import { searchPlaces } from '../api/geocoding.js';

// Preset dropdown + free-text place search (Open-Meteo geocoding).
//
// A search ends in one of three visibly different states, never conflated:
//   results — a clickable list
//   empty   — the geocoder answered and found nothing ("No places match …")
//   error   — the geocoder could not be reached or returned an error. This used
//             to be swallowed into an empty list, so an outage looked exactly
//             like a typo.
export default function LocationPicker({ location, onChange }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(null);
  // The query the current results / empty / error state belongs to.
  const [settledQuery, setSettledQuery] = useState('');
  const boxRef = useRef(null);

  // Debounced search. `cancelled` drops a slow response that lands after the
  // user has already typed something else.
  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      setError(null);
      setSettledQuery('');
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      setSearching(true);
      setOpen(true);
      try {
        const r = await searchPlaces(query);
        if (cancelled) return;
        setResults(r);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        setResults([]);
        setError(err?.message || 'search failed');
      } finally {
        if (!cancelled) {
          setSettledQuery(query.trim());
          setSearching(false);
        }
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query]);

  // Close on outside click.
  useEffect(() => {
    const h = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  const presetMatch = PRESETS.find((p) => p.name === location.name);

  return (
    <>
      <select
        aria-label="Location preset"
        value={presetMatch ? location.name : ''}
        onChange={(e) => {
          const p = PRESETS.find((x) => x.name === e.target.value);
          if (p) onChange(p);
        }}
      >
        {!presetMatch && <option value="">{location.name} (custom)</option>}
        {PRESETS.map((p) => (
          <option key={p.name} value={p.name}>
            {p.name}
          </option>
        ))}
      </select>

      <div className="search-wrap" ref={boxRef}>
        <input
          type="text"
          aria-label="Search any place"
          placeholder="Search any place…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => settledQuery && setOpen(true)}
        />
        {open && (searching || settledQuery) && (
          <div className="search-results" aria-busy={searching}>
            {searching && <div className="search-status">Searching…</div>}
            {!searching && error && (
              <div className="search-status search-error" role="alert">
                ⚠ Place search failed — the geocoding service didn’t answer ({error}). Try again, or pick a preset.
              </div>
            )}
            {!searching && !error && results.length === 0 && (
              <div className="search-status">No places match “{settledQuery}”.</div>
            )}
            {!searching &&
              results.map((r) => (
                <button
                  type="button"
                  className="search-result"
                  key={`${r.lat},${r.lon}`}
                  onClick={() => {
                    onChange({ name: r.label, lat: r.lat, lon: r.lon });
                    setQuery('');
                    setResults([]);
                    setSettledQuery('');
                    setOpen(false);
                  }}
                >
                  {r.label}
                </button>
              ))}
          </div>
        )}
      </div>
    </>
  );
}
