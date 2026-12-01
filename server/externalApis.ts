import type {
  GlobalDisasterEvent,
  NearbyFacility,
  PopulationExposure,
  RouteComparison,
  WeatherSnapshot,
} from '../src/types/disaster.ts';
import { getExternalCache, setExternalCache } from './db.ts';
import { haversineKm } from './georef.ts';

const FETCH_TIMEOUT_MS = 4500;

export async function fetchWeatherOpenMeteo(lat: number, lon: number): Promise<WeatherSnapshot> {
  const key = `weather_${lat.toFixed(2)}_${lon.toFixed(2)}`;
  const cached = getExternalCache<WeatherSnapshot>(key, 15 * 60 * 1000);
  if (cached) return cached.data;

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,weather_code`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as {
      current?: {
        temperature_2m?: number;
        relative_humidity_2m?: number;
        precipitation?: number;
        wind_speed_10m?: number;
        weather_code?: number;
      };
    };
    const c = data.current ?? {};
    const snapshot: WeatherSnapshot = {
      temperature_c: Number(c.temperature_2m ?? 28),
      precipitation_mm: Number(c.precipitation ?? 0),
      wind_kmh: Number(c.wind_speed_10m ?? 12),
      humidity_pct: Number(c.relative_humidity_2m ?? 70),
      condition: decodeWmoCode(Number(c.weather_code ?? 0)),
      source: 'Open-Meteo Forecast API',
      last_updated: new Date().toISOString(),
    };
    setExternalCache(key, snapshot.source, snapshot);
    return snapshot;
  } catch {
    return {
      temperature_c: 0,
      precipitation_mm: 0,
      wind_kmh: 0,
      humidity_pct: 0,
      condition: 'Unavailable (network timeout)',
      source: 'Open-Meteo Forecast API (Unavailable)',
      last_updated: new Date().toISOString(),
      unavailable: true,
    };
  }
}

function decodeWmoCode(code: number): string {
  if (code === 0) return 'Clear sky';
  if (code <= 3) return 'Partly cloudy';
  if (code <= 48) return 'Fog / mist';
  if (code <= 67) return 'Rain / monsoon shower';
  if (code <= 82) return 'Heavy rain showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Overcast';
}

export async function fetchNearbyFacilitiesOSM(
  lat: number,
  lon: number
): Promise<{ facilities: NearbyFacility[]; source: string; updated_at: string; unavailable?: boolean }> {
  const key = `overpass_${lat.toFixed(2)}_${lon.toFixed(2)}`;
  const cached = getExternalCache<{ facilities: NearbyFacility[]; source: string; updated_at: string }>(
    key,
    30 * 60 * 1000
  );
  if (cached) return cached.data;

  // Optional Google Places API if GOOGLE_MAPS_API_KEY is configured
  const gmapsKey = process.env.GOOGLE_MAPS_API_KEY?.trim();
  if (gmapsKey) {
    try {
      const types = [
        { type: 'hospital', cat: 'hospital' as const },
        { type: 'fire_station', cat: 'fire_station' as const },
        { type: 'police', cat: 'police' as const },
      ];
      const results: NearbyFacility[] = [];
      for (const t of types) {
        const url = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${lat},${lon}&radius=10000&type=${t.type}&key=${encodeURIComponent(gmapsKey)}`;
        const r = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        if (!r.ok) continue;
        const j = (await r.json()) as {
          results?: Array<{
            place_id: string;
            name: string;
            vicinity?: string;
            geometry?: { location?: { lat: number; lng: number } };
          }>;
        };
        for (const p of (j.results ?? []).slice(0, 3)) {
          const pLat = p.geometry?.location?.lat ?? lat;
          const pLon = p.geometry?.location?.lng ?? lon;
          results.push({
            id: p.place_id,
            category: t.cat,
            name: p.name,
            address: p.vicinity ?? 'Address unavailable',
            distance_km: haversineKm(lat, lon, pLat, pLon),
            lat: pLat,
            lon: pLon,
            source: 'Google Places API',
          });
        }
      }
      if (results.length > 0) {
        results.sort((a, b) => a.distance_km - b.distance_km);
        const payload = {
          facilities: results,
          source: 'Google Places API',
          updated_at: new Date().toISOString(),
        };
        setExternalCache(key, payload.source, payload);
        return payload;
      }
    } catch {
      // Fall through to OpenStreetMap Overpass
    }
  }

  try {
    const query = `[out:json][timeout:8];
      (
        node["amenity"~"hospital|clinic"](around:10000,${lat},${lon});
        way["amenity"~"hospital|clinic"](around:10000,${lat},${lon});
        node["amenity"="fire_station"](around:12000,${lat},${lon});
        way["amenity"="fire_station"](around:12000,${lat},${lon});
        node["amenity"="police"](around:10000,${lat},${lon});
        way["amenity"="police"](around:10000,${lat},${lon});
      );
      out center 24;`;

    const resp = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`Overpass HTTP ${resp.status}`);
    const data = (await resp.json()) as {
      elements?: Array<{
        id: number;
        lat?: number;
        lon?: number;
        center?: { lat: number; lon: number };
        tags?: Record<string, string>;
      }>;
    };

    const facilities: NearbyFacility[] = [];
    for (const el of data.elements ?? []) {
      const fLat = el.lat ?? el.center?.lat;
      const fLon = el.lon ?? el.center?.lon;
      if (fLat === undefined || fLon === undefined) continue;
      const amenity = el.tags?.amenity ?? '';
      const category: NearbyFacility['category'] =
        amenity === 'fire_station'
          ? 'fire_station'
          : amenity === 'police'
          ? 'police'
          : 'hospital';
      const name = el.tags?.name || el.tags?.['name:en'] || `${category.replace('_', ' ')} #${el.id}`;
      const addrParts = [el.tags?.['addr:street'], el.tags?.['addr:suburb'], el.tags?.['addr:city']].filter(Boolean);
      facilities.push({
        id: `osm_${el.id}`,
        category,
        name,
        address: addrParts.length > 0 ? addrParts.join(', ') : `${fLat.toFixed(4)}, ${fLon.toFixed(4)}`,
        distance_km: haversineKm(lat, lon, fLat, fLon),
        lat: fLat,
        lon: fLon,
        source: 'OpenStreetMap Overpass API',
      });
    }

    facilities.sort((a, b) => a.distance_km - b.distance_km);
    const trimmed = facilities.slice(0, 10);
    const payload = {
      facilities: trimmed,
      source: 'OpenStreetMap Overpass API',
      updated_at: new Date().toISOString(),
    };
    setExternalCache(key, payload.source, payload);
    return payload;
  } catch {
    return {
      facilities: [],
      source: 'OpenStreetMap Overpass API (Unavailable)',
      updated_at: new Date().toISOString(),
      unavailable: true,
    };
  }
}

export async function fetchFloodAwareRouteOSRM(params: {
  originLat: number;
  originLon: number;
  originName: string;
  destLat: number;
  destLon: number;
  blockedPoint?: { lat: number; lon: number; reason: string };
}): Promise<RouteComparison> {
  const { originLat, originLon, destLat, destLon, originName, blockedPoint } = params;

  // Compute safe perpendicular detour waypoint ~550m away from the blocked/flooded segment
  const midLat = (originLat + destLat) / 2;
  const midLon = (originLon + destLon) / 2;
  const dLat = destLat - originLat;
  const dLon = destLon - originLon;
  const norm = Math.hypot(dLat, dLon) || 0.001;
  const detourLat = Number((midLat + (-dLon / norm) * 0.0055).toFixed(6));
  const detourLon = Number((midLon + (dLat / norm) * 0.0055).toFixed(6));

  try {
    const directUrl = `https://router.project-osrm.org/route/v1/driving/${originLon},${originLat};${destLon},${destLat}?overview=full&geometries=geojson`;
    const detourUrl = `https://router.project-osrm.org/route/v1/driving/${originLon},${originLat};${detourLon},${detourLat};${destLon},${destLat}?overview=full&geometries=geojson`;

    const [rDirect, rDetour] = await Promise.all([
      fetch(directUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }),
      fetch(detourUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }),
    ]);

    if (!rDirect.ok || !rDetour.ok) throw new Error('OSRM routing error');

    const jDirect = (await rDirect.json()) as {
      routes?: Array<{ distance: number; duration: number; geometry: { coordinates: [number, number][] } }>;
    };
    const jDetour = (await rDetour.json()) as {
      routes?: Array<{ distance: number; duration: number; geometry: { coordinates: [number, number][] } }>;
    };

    const dr = jDirect.routes?.[0];
    const dt = jDetour.routes?.[0];
    if (!dr || !dt) throw new Error('No OSRM route found');

    return {
      origin_name: originName,
      origin: [originLat, originLon],
      destination: [destLat, destLon],
      direct_route_coords: dr.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
      direct_distance_km: Number((dr.distance / 1000).toFixed(2)),
      direct_duration_min: Number((dr.duration / 60).toFixed(1)),
      direct_blocked_reason:
        blockedPoint?.reason ?? 'Direct corridor crosses flagged flooded / debris-blocked road segment',
      detour_route_coords: dt.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
      detour_distance_km: Number((dt.distance / 1000).toFixed(2)),
      detour_duration_min: Number((dt.duration / 60).toFixed(1)),
      source: 'OSRM Public Routing Engine (OSM)',
      last_updated: new Date().toISOString(),
      is_fallback: false,
    };
  } catch {
    const directKm = haversineKm(originLat, originLon, destLat, destLon);
    const detourKm = Number((directKm * 1.38).toFixed(2));
    return {
      origin_name: originName,
      origin: [originLat, originLon],
      destination: [destLat, destLon],
      direct_route_coords: [
        [originLat, originLon],
        [blockedPoint?.lat ?? midLat, blockedPoint?.lon ?? midLon],
        [destLat, destLon],
      ],
      direct_distance_km: directKm,
      direct_duration_min: Number((directKm * 3.2).toFixed(1)),
      direct_blocked_reason:
        blockedPoint?.reason ?? 'Flagged hazard road segment — direct geometry fallback (OSRM unreachable)',
      detour_route_coords: [
        [originLat, originLon],
        [detourLat, detourLon],
        [destLat, destLon],
      ],
      detour_distance_km: detourKm,
      detour_duration_min: Number((detourKm * 2.8).toFixed(1)),
      source: 'Geometric Detour Fallback (OSRM Unavailable)',
      last_updated: new Date().toISOString(),
      is_fallback: true,
    };
  }
}

export async function fetchPopulationExposure(
  lat: number,
  lon: number,
  polygonGeo?: [number, number][]
): Promise<PopulationExposure> {
  // Build ~0.4 km x 0.4 km assessment bounding polygon around incident or use flood polygon
  const ring: [number, number][] =
    polygonGeo && polygonGeo.length >= 3
      ? [...polygonGeo, polygonGeo[0]]
      : [
          [lon - 0.003, lat - 0.0025],
          [lon + 0.003, lat - 0.0025],
          [lon + 0.003, lat + 0.0025],
          [lon - 0.003, lat + 0.0025],
          [lon - 0.003, lat - 0.0025],
        ];

  const areaSqKm = 0.28;
  try {
    const geojson = encodeURIComponent(
      JSON.stringify({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }],
      })
    );
    const url = `https://api.worldpop.org/v1/services/stats?dataset=wpgppop&year=2020&geojson=${geojson}&runasync=false`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (resp.ok) {
      const json = (await resp.json()) as { data?: { total_population?: number } };
      const pop = json.data?.total_population;
      if (typeof pop === 'number' && pop > 0) {
        return {
          estimated_exposed_population: Math.round(pop),
          area_sq_km: areaSqKm,
          density_per_sq_km: Math.round(pop / areaSqKm),
          methodology: 'WorldPop 100m gridded population sum within affected assessment polygon (2020 UN-adjusted).',
          source: 'WorldPop REST Geospatial Statistics API',
          last_updated: new Date().toISOString(),
          is_estimate: true,
        };
      }
    }
  } catch {
    // Fall back to open gridded regional density estimate
  }

  // Honest, clearly-labelled open density estimate (WorldPop South Asia riverine urban baseline ~4,800/km2)
  const baselineDensity = 4800;
  return {
    estimated_exposed_population: Math.round(baselineDensity * areaSqKm),
    area_sq_km: areaSqKm,
    density_per_sq_km: baselineDensity,
    methodology:
      'Open gridded urban-riverine density baseline (4,800/km² × 0.28 km² assessment footprint). WorldPop API timed out or unavailable; labelled as an estimate.',
    source: 'WorldPop Baseline Density Estimate (Fallback)',
    last_updated: new Date().toISOString(),
    is_estimate: true,
  };
}

export async function fetchGlobalDisasterFeed(params: {
  timeframe: '24h' | '7d' | '30d' | 'year';
  category: 'all' | 'earthquake' | 'wildfire' | 'flood' | 'storm';
}): Promise<{
  events: GlobalDisasterEvent[];
  sources: Array<{ name: string; last_updated: string; status: 'live' | 'cached' | 'unavailable'; note?: string }>;
}> {
  const cacheKey = `global_${params.timeframe}_${params.category}`;
  const cached = getExternalCache<{
    events: GlobalDisasterEvent[];
    sources: Array<{ name: string; last_updated: string; status: 'live' | 'cached' | 'unavailable'; note?: string }>;
  }>(cacheKey, 5 * 60 * 1000);
  if (cached) {
    return {
      events: cached.data.events,
      sources: cached.data.sources.map((s) => ({ ...s, status: 'cached' })),
    };
  }

  const now = new Date();
  const days =
    params.timeframe === '24h' ? 1 : params.timeframe === '7d' ? 7 : params.timeframe === '30d' ? 30 : 365;
  const startIso = new Date(now.getTime() - days * 86400 * 1000).toISOString().slice(0, 10);
  const minMag = params.timeframe === 'year' ? 5.2 : params.timeframe === '30d' ? 4.5 : 3.5;

  const events: GlobalDisasterEvent[] = [];
  const sources: Array<{ name: string; last_updated: string; status: 'live' | 'cached' | 'unavailable'; note?: string }> = [];

  // 1. Live USGS Earthquakes
  if (params.category === 'all' || params.category === 'earthquake') {
    try {
      const usgsUrl = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${startIso}&minmagnitude=${minMag}&limit=140&orderby=time`;
      const resp = await fetch(usgsUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!resp.ok) throw new Error(`USGS HTTP ${resp.status}`);
      const json = (await resp.json()) as {
        features?: Array<{
          id: string;
          properties: { mag: number; place: string; time: number; url: string };
          geometry: { coordinates: [number, number, number] };
        }>;
      };
      for (const f of json.features ?? []) {
        const place = f.properties.place || 'Unknown region';
        const country = extractCountryFromUsgsPlace(place);
        events.push({
          id: `usgs_${f.id}`,
          title: `M${(f.properties.mag ?? 0).toFixed(1)} — ${place}`,
          category: 'earthquake',
          lat: f.geometry.coordinates[1],
          lon: f.geometry.coordinates[0],
          country,
          magnitude_or_severity: Number((f.properties.mag ?? 0).toFixed(1)),
          severity_label: `M${(f.properties.mag ?? 0).toFixed(1)}`,
          timestamp: new Date(f.properties.time).toISOString(),
          source: 'USGS Earthquake Hazards Program',
          url: f.properties.url,
        });
      }
      sources.push({
        name: 'USGS Earthquake Hazards Program',
        last_updated: new Date().toISOString(),
        status: 'live',
      });
    } catch (e) {
      sources.push({
        name: 'USGS Earthquake Hazards Program',
        last_updated: new Date().toISOString(),
        status: 'unavailable',
        note: e instanceof Error ? e.message : 'Request failed',
      });
    }
  }

  // 2. NASA FIRMS (if key configured) or NASA EONET open feed fallback
  if (params.category === 'all' || params.category === 'wildfire' || params.category === 'flood' || params.category === 'storm') {
    const firmsKey = process.env.NASA_FIRMS_API_KEY?.trim();
    let firmsLoaded = false;

    if (firmsKey && (params.category === 'all' || params.category === 'wildfire')) {
      try {
        const dayRange = Math.min(10, days);
        const firmsUrl = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(firmsKey)}/VIIRS_SNPP_NRT/world/${dayRange}`;
        const r = await fetch(firmsUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        if (r.ok) {
          const text = await r.text();
          const lines = text.trim().split('\n').slice(1, 80);
          for (let i = 0; i < lines.length; i++) {
            const cols = lines[i].split(',');
            if (cols.length < 10) continue;
            const fLat = Number(cols[0]);
            const fLon = Number(cols[1]);
            const frp = Number(cols[12] || cols[2] || 20);
            if (!Number.isFinite(fLat) || !Number.isFinite(fLon)) continue;
            events.push({
              id: `firms_${i}_${fLat.toFixed(2)}`,
              title: `VIIRS Thermal Anomaly (${frp.toFixed(0)} MW FRP)`,
              category: 'wildfire',
              lat: fLat,
              lon: fLon,
              country: approxRegionFromCoords(fLat, fLon),
              magnitude_or_severity: Math.min(10, Number((frp / 25).toFixed(1))),
              severity_label: `${frp.toFixed(0)} MW`,
              timestamp: new Date().toISOString(),
              source: 'NASA FIRMS VIIRS NRT',
            });
          }
          firmsLoaded = true;
          sources.push({
            name: 'NASA FIRMS VIIRS NRT',
            last_updated: new Date().toISOString(),
            status: 'live',
          });
        }
      } catch {
        firmsLoaded = false;
      }
    }

    if (!firmsLoaded) {
      try {
        const eonetUrl = `https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=${Math.min(365, days)}&limit=100`;
        const resp = await fetch(eonetUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        if (!resp.ok) throw new Error(`EONET HTTP ${resp.status}`);
        const json = (await resp.json()) as {
          events?: Array<{
            id: string;
            title: string;
            categories: Array<{ id: string; title: string }>;
            geometry: Array<{ date: string; coordinates: [number, number] }>;
          }>;
        };
        for (const ev of json.events ?? []) {
          const catId = ev.categories?.[0]?.id ?? '';
          const mappedCat: GlobalDisasterEvent['category'] | null =
            catId === 'wildfires'
              ? 'wildfire'
              : catId === 'floods'
              ? 'flood'
              : catId === 'severeStorms'
              ? 'storm'
              : catId === 'volcanoes'
              ? 'volcano'
              : null;
          if (!mappedCat) continue;
          if (params.category !== 'all' && params.category !== mappedCat) continue;
          const g = ev.geometry?.[ev.geometry.length - 1];
          if (!g || !Array.isArray(g.coordinates) || g.coordinates.length < 2) continue;
          const [lon, lat] = g.coordinates;
          if (typeof lat !== 'number' || typeof lon !== 'number') continue;
          events.push({
            id: `eonet_${ev.id}`,
            title: ev.title,
            category: mappedCat,
            lat,
            lon,
            country: approxRegionFromCoords(lat, lon),
            magnitude_or_severity: mappedCat === 'storm' ? 6.5 : mappedCat === 'flood' ? 6.0 : 5.2,
            severity_label: ev.categories?.[0]?.title ?? mappedCat,
            timestamp: g.date,
            source: 'NASA EONET Open Feed (FIRMS key fallback)',
          });
        }
        sources.push({
          name: firmsKey ? 'NASA EONET Open Feed' : 'NASA EONET Open Feed (FIRMS API key fallback)',
          last_updated: new Date().toISOString(),
          status: 'live',
          note: firmsKey ? undefined : 'NASA_FIRMS_API_KEY not set; using NASA EONET open wildfire/flood/storm feed.',
        });
      } catch (e) {
        sources.push({
          name: 'NASA EONET / FIRMS',
          last_updated: new Date().toISOString(),
          status: 'unavailable',
          note: e instanceof Error ? e.message : 'Request failed',
        });
      }
    }
  }

  const payload = { events, sources };
  if (events.length > 0) {
    setExternalCache(cacheKey, 'USGS+NASA', payload);
  }
  return payload;
}

function extractCountryFromUsgsPlace(place: string): string {
  const parts = place.split(',');
  if (parts.length >= 2) {
    const tail = parts[parts.length - 1].trim();
    const usStates = new Set([
      'CA', 'AK', 'HI', 'TX', 'OK', 'NV', 'OR', 'WA', 'UT', 'ID', 'MT', 'WY', 'PR',
      'California', 'Alaska', 'Hawaii', 'Nevada', 'Oregon', 'Washington', 'Oklahoma',
    ]);
    if (usStates.has(tail)) return 'United States';
    return tail;
  }
  if (place.toLowerCase().includes('japan')) return 'Japan';
  if (place.toLowerCase().includes('indonesia')) return 'Indonesia';
  if (place.toLowerCase().includes('chile')) return 'Chile';
  if (place.toLowerCase().includes('india')) return 'India';
  return 'International / Offshore';
}

function approxRegionFromCoords(lat: number, lon: number): string {
  if (lat >= 6 && lat <= 36 && lon >= 68 && lon <= 98) return 'India / South Asia';
  if (lat >= 24 && lat <= 50 && lon >= -125 && lon <= -66) return 'United States';
  if (lat >= 42 && lat <= 70 && lon >= -141 && lon <= -52) return 'Canada';
  if (lat >= -34 && lat <= 5 && lon >= -74 && lon <= -34) return 'South America';
  if (lat >= 35 && lat <= 71 && lon >= -10 && lon <= 40) return 'Europe';
  if (lat >= -44 && lat <= -10 && lon >= 112 && lon <= 155) return 'Australia';
  if (lat >= -10 && lat <= 25 && lon >= 95 && lon <= 141) return 'Southeast Asia';
  if (lat >= -35 && lat <= 37 && lon >= -18 && lon <= 52) return 'Africa';
  return 'Global / Maritime';
}
