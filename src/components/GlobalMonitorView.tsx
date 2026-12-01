import React, { useEffect, useMemo, useRef, useState } from 'react';
import Globe, { type GlobeInstance } from 'globe.gl';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import countriesAtlas from 'world-atlas/countries-110m.json';
import {
  AlertOctagon,
  CloudLightning,
  Compass,
  Flame,
  Globe as GlobeIcon,
  Info,
  Pause,
  Play,
  RefreshCw,
  Waves,
} from 'lucide-react';
import type { GlobalDisasterEvent } from '../types/disaster';
import { fetchJson } from '../utils/apiClient';
import { getThemeTokens } from '../utils/themeTokens';

interface CountryFeature {
  type: 'Feature';
  id?: string | number;
  properties: { name?: string };
  geometry: GeoJSON.Geometry;
}

function getWorldCountries(): CountryFeature[] {
  try {
    const topo = countriesAtlas as unknown as Topology<{
      countries: GeometryCollection<{ name?: string }>;
    }>;
    const fc = feature(topo, topo.objects.countries);
    return (fc.features as unknown as CountryFeature[]) ?? [];
  } catch {
    return [];
  }
}

/**
 * Generates a high-resolution (2048x1024) deep-black ocean bathymetry & EO graticule
 * equirectangular globe texture combined with crisp real world country polygons.
 */
function createDetailedObsidianGlobeTexture(): string {
  const tokens = getThemeTokens();
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Deep obsidian bathymetric ocean gradient
  const grad = ctx.createLinearGradient(0, 0, 0, 1024);
  grad.addColorStop(0, '#090C12');
  grad.addColorStop(0.5, tokens.page);
  grad.addColorStop(1, '#080B10');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2048, 1024);

  // Fine 15-degree EO latitude/longitude graticule
  ctx.lineWidth = 1;
  for (let lon = -180; lon <= 180; lon += 15) {
    const x = ((lon + 180) / 360) * 2048;
    ctx.strokeStyle = lon === 0 ? 'rgba(56, 189, 248, 0.22)' : 'rgba(148, 163, 184, 0.08)';
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 1024);
    ctx.stroke();
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    const y = ((90 - lat) / 180) * 1024;
    ctx.strokeStyle = lat === 0 ? 'rgba(56, 189, 248, 0.25)' : 'rgba(148, 163, 184, 0.08)';
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(2048, y);
    ctx.stroke();
  }

  // Tropics & polar circles dashed tracks
  ctx.save();
  ctx.setLineDash([8, 8]);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
  for (const lat of [23.43, -23.43, 66.56, -66.56]) {
    const y = ((90 - lat) / 180) * 1024;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(2048, y);
    ctx.stroke();
  }
  ctx.restore();

  // Subtle continental shelf & tectonic seismic belt highlights
  const tectonicBelts: Array<[number, number][]> = [
    // Pacific Ring of Fire arc (West)
    [[142, -40], [148, -20], [126, 2], [122, 22], [139, 36], [156, 52], [-172, 53]],
    // Pacific Ring of Fire arc (East)
    [[-160, 56], [-132, 50], [-122, 37], [-104, 18], [-82, 4], [-74, -22], [-72, -46]],
    // Alpine-Himalayan belt
    [[-8, 36], [14, 38], [28, 39], [46, 36], [68, 32], [84, 28], [97, 22], [100, 4], [116, -8]],
  ];
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 107, 107, 0.14)';
  ctx.lineWidth = 4;
  ctx.setLineDash([12, 10]);
  for (const belt of tectonicBelts) {
    ctx.beginPath();
    belt.forEach(([lon, lat], i) => {
      const x = ((lon + 180) / 360) * 2048;
      const y = ((90 - lat) / 180) * 1024;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
  ctx.restore();

  return canvas.toDataURL('image/png');
}

export const GlobalMonitorView: React.FC = () => {
  const globeElRef = useRef<HTMLDivElement | null>(null);
  const globeInstanceRef = useRef<GlobeInstance | null>(null);

  const [timeframe, setTimeframe] = useState<'24h' | '7d' | '30d' | 'year'>('7d');
  const [category, setCategory] = useState<'all' | 'earthquake' | 'wildfire' | 'flood' | 'storm'>('all');
  const [events, setEvents] = useState<GlobalDisasterEvent[]>([]);
  const [sources, setSources] = useState<
    Array<{ name: string; last_updated: string; status: string; note?: string }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [selectedCountry, setSelectedCountry] = useState<string>('ALL');
  const [hoverCountry, setHoverCountry] = useState<string | null>(null);
  const [autoRotate, setAutoRotate] = useState(true);

  const worldCountries = useMemo(() => getWorldCountries(), []);

  const fetchFeed = async () => {
    setLoading(true);
    setFeedError(null);
    try {
      const data = await fetchJson<{
        events?: GlobalDisasterEvent[];
        sources?: Array<{ name: string; last_updated: string; status: string; note?: string }>;
      }>(`/api/global-events?timeframe=${timeframe}&category=${category}`);
      setEvents(data.events ?? []);
      setSources(data.sources ?? []);
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to load global disaster feed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchFeed();
  }, [timeframe, category]);

  useEffect(() => {
    if (!globeElRef.current) return;
    const tokens = getThemeTokens();
    const tex = createDetailedObsidianGlobeTexture();

    const globe = new Globe(globeElRef.current)
      .backgroundColor(tokens.page)
      .globeImageUrl(tex)
      .showGraticules(true)
      .showAtmosphere(true)
      .atmosphereColor(tokens.primary)
      .atmosphereAltitude(0.18)
      // Real Natural Earth country polygons
      .polygonsData(worldCountries)
      .polygonAltitude((d: object) => {
        const name = (d as CountryFeature).properties?.name ?? '';
        if (name && (name === selectedCountry || name === hoverCountry)) return 0.018;
        return 0.008;
      })
      .polygonCapColor((d: object) => {
        const name = (d as CountryFeature).properties?.name ?? '';
        if (name && name === selectedCountry) return 'rgba(56, 189, 248, 0.22)';
        if (name && name === hoverCountry) return 'rgba(56, 189, 248, 0.14)';
        return 'rgba(18, 23, 34, 0.92)';
      })
      .polygonSideColor(() => 'rgba(51, 58, 77, 0.45)')
      .polygonStrokeColor((d: object) => {
        const name = (d as CountryFeature).properties?.name ?? '';
        if (name && (name === selectedCountry || name === hoverCountry)) return tokens.primary;
        return tokens.border;
      })
      .polygonLabel((d: object) => {
        const name = (d as CountryFeature).properties?.name;
        if (!name) return '';
        return `<div style="background:${tokens.panel};border:1px solid ${tokens.border};padding:4px 8px;border-radius:4px;font-size:11px;color:${tokens.text}">${name}</div>`;
      })
      .onPolygonHover((d: object | null) => {
        const name = d ? (d as CountryFeature).properties?.name ?? null : null;
        setHoverCountry(name);
      })
      .onPolygonClick((d: object) => {
        const name = (d as CountryFeature).properties?.name;
        if (name) setSelectedCountry((prev) => (prev === name ? 'ALL' : name));
      })
      // Hazard elevation spikes
      .pointLat((d: object) => (d as GlobalDisasterEvent).lat)
      .pointLng((d: object) => (d as GlobalDisasterEvent).lon)
      .pointAltitude((d: object) =>
        Math.min(0.32, 0.035 + ((d as GlobalDisasterEvent).magnitude_or_severity / 10) * 0.25)
      )
      .pointRadius((d: object) =>
        Math.max(0.36, ((d as GlobalDisasterEvent).magnitude_or_severity / 10) * 0.85)
      )
      .pointColor((d: object) => {
        const cat = (d as GlobalDisasterEvent).category;
        if (cat === 'wildfire') return tokens.warning;
        if (cat === 'flood') return tokens.primary;
        if (cat === 'storm') return tokens.highlight;
        return tokens.critical;
      })
      .pointLabel((d: object) => {
        const ev = d as GlobalDisasterEvent;
        return `<div style="background:${tokens.panel};border:1px solid ${tokens.border};padding:6px 8px;border-radius:4px;font-size:11px;color:${tokens.text}">
          <strong>${ev.title}</strong><br/>
          ${ev.category.toUpperCase()} · ${ev.severity_label} · ${ev.country}<br/>
          Source: ${ev.source}
        </div>`;
      })
      .onPointClick((d: object) => {
        const ev = d as GlobalDisasterEvent;
        setSelectedCountry(ev.country);
        globe.pointOfView({ lat: ev.lat, lng: ev.lon, altitude: 1.55 }, 750);
      })
      // Animated shockwave rings on severe events
      .ringLat((d: object) => (d as GlobalDisasterEvent).lat)
      .ringLng((d: object) => (d as GlobalDisasterEvent).lon)
      .ringMaxRadius((d: object) =>
        Math.max(2.2, ((d as GlobalDisasterEvent).magnitude_or_severity / 10) * 6.5)
      )
      .ringPropagationSpeed(1.8)
      .ringRepeatPeriod(1350)
      .ringColor((d: object) => {
        const cat = (d as GlobalDisasterEvent).category;
        if (cat === 'wildfire') return () => tokens.warning;
        if (cat === 'flood') return () => tokens.primary;
        if (cat === 'storm') return () => tokens.highlight;
        return () => tokens.critical;
      })
      // Correlation arcs between top severe clusters
      .arcColor(() => [tokens.primary, tokens.highlight])
      .arcDashLength(0.45)
      .arcDashGap(0.3)
      .arcDashAnimateTime(2600)
      .arcStroke(0.4);

    // Focus initial camera around South Asia / Indian Ocean & Pacific corridor
    globe.pointOfView({ lat: 20, lng: 80, altitude: 2.15 });
    globe.controls().autoRotate = autoRotate;
    globe.controls().autoRotateSpeed = 0.35;

    const resize = () => {
      if (globeElRef.current) {
        globe.width(globeElRef.current.clientWidth);
        globe.height(500);
      }
    };
    resize();
    window.addEventListener('resize', resize);
    globeInstanceRef.current = globe;

    return () => {
      window.removeEventListener('resize', resize);
      if (globeElRef.current) globeElRef.current.innerHTML = '';
    };
  }, [worldCountries]);

  useEffect(() => {
    const globe = globeInstanceRef.current;
    if (!globe) return;
    globe.controls().autoRotate = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    const globe = globeInstanceRef.current;
    if (!globe) return;
    // Trigger polygon re-style when selected or hovered country changes
    const tokens = getThemeTokens();
    globe
      .polygonAltitude((d: object) => {
        const name = (d as CountryFeature).properties?.name ?? '';
        return name && (name === selectedCountry || name === hoverCountry) ? 0.018 : 0.008;
      })
      .polygonCapColor((d: object) => {
        const name = (d as CountryFeature).properties?.name ?? '';
        if (name && name === selectedCountry) return 'rgba(56, 189, 248, 0.22)';
        if (name && name === hoverCountry) return 'rgba(56, 189, 248, 0.14)';
        return 'rgba(18, 23, 34, 0.92)';
      })
      .polygonStrokeColor((d: object) => {
        const name = (d as CountryFeature).properties?.name ?? '';
        return name && (name === selectedCountry || name === hoverCountry)
          ? tokens.primary
          : tokens.border;
      });
  }, [selectedCountry, hoverCountry]);

  useEffect(() => {
    const globe = globeInstanceRef.current;
    if (!globe) return;
    globe.pointsData(events);

    const pulseTargets = [...events]
      .sort((a, b) => b.magnitude_or_severity - a.magnitude_or_severity)
      .slice(0, 14);
    globe.ringsData(pulseTargets);

    const topSeveres = pulseTargets.slice(0, 5);
    const arcs = topSeveres.slice(1).map((ev, idx) => ({
      startLat: topSeveres[0].lat,
      startLng: topSeveres[0].lon,
      endLat: ev.lat,
      endLng: ev.lon,
      id: `arc_${idx}`,
    }));
    globe.arcsData(arcs);
  }, [events]);

  const countryStats = useMemo(() => {
    const map = new Map<
      string,
      {
        country: string;
        count: number;
        maxSeverity: number;
        byCategory: Record<string, number>;
        recent: GlobalDisasterEvent[];
      }
    >();
    for (const ev of events) {
      const entry = map.get(ev.country) ?? {
        country: ev.country,
        count: 0,
        maxSeverity: 0,
        byCategory: {},
        recent: [],
      };
      entry.count += 1;
      entry.maxSeverity = Math.max(entry.maxSeverity, ev.magnitude_or_severity);
      entry.byCategory[ev.category] = (entry.byCategory[ev.category] ?? 0) + 1;
      if (entry.recent.length < 5) entry.recent.push(ev);
      map.set(ev.country, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [events]);

  const activeCountrySummary =
    selectedCountry === 'ALL'
      ? null
      : countryStats.find((c) => c.country === selectedCountry) ?? null;

  const displayedEvents =
    selectedCountry === 'ALL'
      ? events.slice(0, 12)
      : events.filter((e) => e.country === selectedCountry).slice(0, 12);

  return (
    <div className="space-y-6">
      <section className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <GlobeIcon className="w-5 h-5 text-obsidian-primary" />
          <div>
            <h2 className="text-base font-semibold text-obsidian-text">
              Global Hazard Monitor (3D Globe)
            </h2>
            <p className="text-xs text-obsidian-muted">
              Live USGS Earthquakes + NASA FIRMS / EONET Feeds · Country Boundaries & Tectonic Belts
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1 p-1 bg-obsidian-page border border-obsidian-border rounded">
            {(['24h', '7d', '30d', 'year'] as const).map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  timeframe === tf
                    ? 'bg-obsidian-primary text-obsidian-page font-semibold'
                    : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-raised'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 p-1 bg-obsidian-page border border-obsidian-border rounded">
            {(['all', 'earthquake', 'wildfire', 'flood', 'storm'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-2.5 py-1 rounded capitalize cursor-pointer ${
                  category === cat
                    ? 'bg-obsidian-primary text-obsidian-page font-semibold'
                    : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-raised'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setAutoRotate((r) => !r)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-obsidian-border bg-obsidian-page hover:bg-obsidian-raised text-obsidian-text cursor-pointer"
          >
            {autoRotate ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {autoRotate ? 'Pause Spin' : 'Auto Spin'}
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedCountry('ALL');
              globeInstanceRef.current?.pointOfView({ lat: 20, lng: 80, altitude: 2.15 }, 750);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-obsidian-border bg-obsidian-page hover:bg-obsidian-raised text-obsidian-text cursor-pointer"
          >
            <Compass className="w-3.5 h-3.5 text-obsidian-primary" />
            India Focus
          </button>

          <button
            type="button"
            onClick={fetchFeed}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-obsidian-border bg-obsidian-page hover:bg-obsidian-raised text-obsidian-text cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </section>

      {feedError && (
        <div className="border border-obsidian-critical bg-obsidian-panel rounded-lg px-4 py-3 flex items-center gap-2 text-xs text-obsidian-critical">
          <AlertOctagon className="w-4 h-4 shrink-0" />
          <span>{feedError}</span>
        </div>
      )}

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 border border-obsidian-border bg-obsidian-page rounded-lg overflow-hidden relative">
          <div ref={globeElRef} className="w-full h-[500px]" />
          <div className="p-3 border-t border-obsidian-border bg-obsidian-panel flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1 text-obsidian-critical">
                <AlertOctagon className="w-3.5 h-3.5" /> Earthquake
              </span>
              <span className="inline-flex items-center gap-1 text-obsidian-warning">
                <Flame className="w-3.5 h-3.5" /> Wildfire
              </span>
              <span className="inline-flex items-center gap-1 text-obsidian-primary">
                <Waves className="w-3.5 h-3.5" /> Flood
              </span>
              <span className="inline-flex items-center gap-1 text-obsidian-highlight">
                <CloudLightning className="w-3.5 h-3.5" /> Storm
              </span>
            </div>
            <span className="text-obsidian-muted">
              {events.length} active events · {worldCountries.length} territories
            </span>
          </div>
        </div>

        <div className="lg:col-span-5 border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-obsidian-border pb-3">
            <h3 className="text-sm font-semibold text-obsidian-text">Country / Region Breakdown</h3>
            <select
              value={selectedCountry}
              onChange={(e) => setSelectedCountry(e.target.value)}
              className="bg-obsidian-page border border-obsidian-border rounded px-2.5 py-1 text-xs text-obsidian-text max-w-[180px]"
            >
              <option value="ALL">All Regions ({events.length})</option>
              {countryStats.map((c) => (
                <option key={c.country} value={c.country}>
                  {c.country} ({c.count})
                </option>
              ))}
            </select>
          </div>

          <div className="border border-obsidian-border bg-obsidian-page rounded px-3 py-2 flex items-start gap-2 text-[11px] text-obsidian-muted">
            <Info className="w-3.5 h-3.5 text-obsidian-primary shrink-0 mt-0.5" />
            <span>
              <strong className="text-obsidian-text">Frequency vs. Severity:</strong> Raw event counts
              reflect seismic sensor density and observation windows, not overall national disaster
              vulnerability. Click any event or territory to focus the 3D globe.
            </span>
          </div>

          {activeCountrySummary ? (
            <div className="border border-obsidian-border bg-obsidian-page rounded p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-obsidian-text">
                  {activeCountrySummary.country}
                </span>
                <span className="font-mono text-obsidian-highlight">
                  {activeCountrySummary.count} events · Peak severity{' '}
                  {activeCountrySummary.maxSeverity.toFixed(1)}
                </span>
              </div>
              <div className="flex flex-wrap gap-3 font-mono text-[11px] text-obsidian-muted">
                {Object.entries(activeCountrySummary.byCategory).map(([cat, cnt]) => (
                  <span key={cat}>
                    {cat}: {cnt}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 max-h-36 overflow-y-auto pr-1">
              {countryStats.slice(0, 8).map((c) => (
                <button
                  key={c.country}
                  type="button"
                  onClick={() => {
                    setSelectedCountry(c.country);
                    const target = c.recent[0];
                    if (target) {
                      globeInstanceRef.current?.pointOfView(
                        { lat: target.lat, lng: target.lon, altitude: 1.65 },
                        750
                      );
                    }
                  }}
                  className="text-left border border-obsidian-border hover:bg-obsidian-raised bg-obsidian-page rounded px-3 py-2 text-xs cursor-pointer transition-colors"
                >
                  <div className="font-medium text-obsidian-text truncate">{c.country}</div>
                  <div className="text-[11px] font-mono text-obsidian-highlight tabular-nums">
                    {c.count} events · max {c.maxSeverity.toFixed(1)}
                  </div>
                </button>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <div className="text-xs font-medium text-obsidian-muted">Recent Events</div>
            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {displayedEvents.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => {
                    globeInstanceRef.current?.pointOfView(
                      { lat: ev.lat, lng: ev.lon, altitude: 1.45 },
                      750
                    );
                  }}
                  className="w-full text-left border border-obsidian-border hover:bg-obsidian-raised bg-obsidian-page rounded px-3 py-2 text-xs cursor-pointer transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-obsidian-text truncate">{ev.title}</span>
                    <span className="font-mono text-obsidian-highlight shrink-0">
                      {ev.severity_label}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-obsidian-muted mt-0.5">
                    {ev.category} · {new Date(ev.timestamp).toLocaleString()} · {ev.source}
                  </div>
                </button>
              ))}
              {!loading && displayedEvents.length === 0 && (
                <p className="text-xs text-obsidian-muted">No events returned for current filter.</p>
              )}
            </div>
          </div>

          <div className="border-t border-obsidian-border pt-3 space-y-1.5">
            <div className="text-[11px] font-medium text-obsidian-muted">Data Source Provenance</div>
            {sources.map((s) => (
              <div
                key={s.name}
                className="flex flex-wrap items-center justify-between text-[11px] font-mono text-obsidian-muted"
              >
                <span className="text-obsidian-text">{s.name}</span>
                <span>
                  {s.status.toUpperCase()} · {new Date(s.last_updated).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
