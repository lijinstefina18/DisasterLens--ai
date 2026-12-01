import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  CloudRain,
  Download,
  Layers,
  MapPin,
  Navigation,
  Radio,
  Users,
  Waves,
} from 'lucide-react';
import type { MissionRecord } from '../types/disaster';
import { downloadMissionExport } from '../utils/clientExports';
import { getThemeTokens } from '../utils/themeTokens';

interface GeoIntelligenceViewProps {
  mission: MissionRecord | null;
}

export const GeoIntelligenceView: React.FC<GeoIntelligenceViewProps> = ({ mission }) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const [baseLayer, setBaseLayer] = useState<'osm' | 'satellite'>('osm');
  const [showFlood, setShowFlood] = useState(true);
  const [showFacilities, setShowFacilities] = useState(true);
  const [showRoutes, setShowRoutes] = useState(true);

  useEffect(() => {
    if (!mission || !mapContainerRef.current) return;

    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }

    const tokens = getThemeTokens();
    const map = L.map(mapContainerRef.current, {
      center: [mission.telemetry.lat, mission.telemetry.lon],
      zoom: 16,
      zoomControl: true,
    });
    mapRef.current = map;

    if (baseLayer === 'osm') {
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map);
    } else {
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: '© Esri World Imagery',
          maxZoom: 19,
        }
      ).addTo(map);
    }

    // Drone camera nadir/anchor point
    L.circleMarker([mission.telemetry.lat, mission.telemetry.lon], {
      radius: 7,
      color: tokens.highlight,
      fillColor: tokens.primary,
      fillOpacity: 0.95,
      weight: 2,
    })
      .bindPopup(
        `<div class="text-xs"><strong>UAV Camera Anchor</strong><br/>${mission.telemetry.lat.toFixed(5)}, ${mission.telemetry.lon.toFixed(5)}<br/>Alt: ${mission.telemetry.altitude_m}m · ${mission.telemetry.is_estimated ? 'ESTIMATED' : mission.telemetry.source.toUpperCase()}</div>`
      )
      .addTo(map);

    // Flood polygon
    if (showFlood && mission.gemini.flood_polygon_geo.length >= 3) {
      const latLngs = mission.gemini.flood_polygon_geo.map(
        ([lon, lat]) => [lat, lon] as [number, number]
      );
      L.polygon(latLngs, {
        color: tokens.highlight,
        fillColor: tokens.primary,
        fillOpacity: 0.25,
        weight: 2,
        dashArray: '5 4',
      })
        .bindPopup('<div class="text-xs"><strong>Projected Flood Extent Polygon</strong><br/>Source: Multimodal assessment + pinhole projection</div>')
        .addTo(map);
    }

    // Detection markers
    for (const d of mission.detections) {
      if (d.verification_status === 'rejected') continue;
      const isPerson = d.object_class === 'person';
      const color = isPerson
        ? tokens.critical
        : d.object_class === 'boat'
        ? tokens.warning
        : tokens.primary;
      L.circleMarker([d.lat, d.lon], {
        radius: isPerson ? 7 : 5,
        color: tokens.text,
        fillColor: color,
        fillOpacity: 0.9,
        weight: 1.5,
      })
        .bindPopup(
          `<div class="text-xs"><strong>${d.object_class}${d.track_id !== null ? ` #${d.track_id}` : ''}</strong><br/>Conf: ${(d.confidence * 100).toFixed(1)}%<br/>Coords: ${d.lat.toFixed(5)}, ${d.lon.toFixed(5)}<br/>Method: ${d.georef_method}${d.is_estimated ? ' (estimated)' : ''}<br/>Status: ${d.verification_status}</div>`
        )
        .addTo(map);
    }

    // Road blockages
    for (const rb of mission.gemini.road_blockages) {
      if (rb.lat && rb.lon) {
        L.circleMarker([rb.lat, rb.lon], {
          radius: 8,
          color: tokens.warning,
          fillColor: tokens.raised,
          fillOpacity: 0.95,
          weight: 2,
        })
          .bindPopup(`<div class="text-xs"><strong>Road Blockage (${rb.severity})</strong><br/>${rb.description}</div>`)
          .addTo(map);
      }
    }

    // Facilities
    if (showFacilities) {
      for (const f of mission.facilities) {
        const fColor =
          f.category === 'hospital'
            ? tokens.success
            : f.category === 'fire_station'
            ? tokens.critical
            : tokens.highlight;
        L.circleMarker([f.lat, f.lon], {
          radius: 6,
          color: tokens.page,
          fillColor: fColor,
          fillOpacity: 0.95,
          weight: 1.5,
        })
          .bindPopup(
            `<div class="text-xs"><strong>${f.name}</strong><br/>${f.category.replace('_', ' ')} · ${f.distance_km} km<br/>${f.address}<br/>Source: ${f.source}</div>`
          )
          .addTo(map);
      }
    }

    // Flood-aware OSRM routes
    if (showRoutes && mission.route_comparison) {
      if (mission.route_comparison.direct_route_coords.length >= 2) {
        L.polyline(mission.route_comparison.direct_route_coords, {
          color: tokens.critical,
          weight: 3,
          dashArray: '6 6',
          opacity: 0.9,
        })
          .bindPopup(
            `<div class="text-xs"><strong>Blocked Direct Route</strong><br/>${mission.route_comparison.direct_distance_km} km · ${mission.route_comparison.direct_blocked_reason}</div>`
          )
          .addTo(map);
      }
      if (mission.route_comparison.detour_route_coords.length >= 2) {
        L.polyline(mission.route_comparison.detour_route_coords, {
          color: tokens.success,
          weight: 4,
          opacity: 0.95,
        })
          .bindPopup(
            `<div class="text-xs"><strong>Flood-Aware Safe Detour</strong><br/>${mission.route_comparison.detour_distance_km} km · ${mission.route_comparison.detour_duration_min} min<br/>Source: ${mission.route_comparison.source}</div>`
          )
          .addTo(map);
      }
    }

    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, [mission, baseLayer, showFlood, showFacilities, showRoutes]);

  if (!mission) {
    return (
      <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-8 text-center">
        <p className="text-sm text-obsidian-text">
          No mission loaded. Run the Demo Mission or upload imagery in AI Assessment to inspect
          georeferenced coordinates, flood polygons, and OSRM routes.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-obsidian-text">
              Georeferenced Intelligence Map (Leaflet + OpenStreetMap)
            </h2>
            <div className="text-xs font-mono text-obsidian-muted flex flex-wrap items-center gap-1.5">
              <span>
                Pinhole Model: {mission.telemetry.focal_length_mm}mm · {mission.telemetry.sensor_width_mm}×
                {mission.telemetry.sensor_height_mm}mm · Pitch {mission.telemetry.pitch_deg}°
              </span>
              <span aria-hidden="true">·</span>
              {mission.telemetry.is_estimated ? (
                <span className="inline-flex items-center gap-1 text-obsidian-warning">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Coordinates ESTIMATED (manual anchor)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-obsidian-success">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  GNSS Locked ({mission.telemetry.source.toUpperCase()})
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-1 p-1 bg-obsidian-page border border-obsidian-border rounded">
              <button
                type="button"
                onClick={() => setBaseLayer('osm')}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  baseLayer === 'osm'
                    ? 'bg-obsidian-primary text-obsidian-page font-semibold'
                    : 'text-obsidian-muted hover:text-obsidian-text'
                }`}
              >
                OSM Streets
              </button>
              <button
                type="button"
                onClick={() => setBaseLayer('satellite')}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  baseLayer === 'satellite'
                    ? 'bg-obsidian-primary text-obsidian-page font-semibold'
                    : 'text-obsidian-muted hover:text-obsidian-text'
                }`}
              >
                Satellite
              </button>
            </div>

            <label className="flex items-center gap-1.5 text-obsidian-text cursor-pointer">
              <input
                type="checkbox"
                checked={showFlood}
                onChange={(e) => setShowFlood(e.target.checked)}
                className="accent-obsidian-primary"
              />
              Flood Polygon
            </label>
            <label className="flex items-center gap-1.5 text-obsidian-text cursor-pointer">
              <input
                type="checkbox"
                checked={showFacilities}
                onChange={(e) => setShowFacilities(e.target.checked)}
                className="accent-obsidian-primary"
              />
              Facilities
            </label>
            <label className="flex items-center gap-1.5 text-obsidian-text cursor-pointer">
              <input
                type="checkbox"
                checked={showRoutes}
                onChange={(e) => setShowRoutes(e.target.checked)}
                className="accent-obsidian-primary"
              />
              Flood Detour
            </label>
          </div>
        </div>

        <div
          ref={mapContainerRef}
          className="w-full h-[460px] rounded-md border border-obsidian-border z-0"
        />

        <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono pt-1">
          <span className="inline-flex items-center gap-1 text-obsidian-critical">
            <AlertOctagon className="w-3.5 h-3.5" /> Person detection
          </span>
          <span className="inline-flex items-center gap-1 text-obsidian-highlight">
            <MapPin className="w-3.5 h-3.5" /> Vehicle / Camera anchor
          </span>
          <span className="inline-flex items-center gap-1 text-obsidian-warning">
            <AlertTriangle className="w-3.5 h-3.5" /> Road blockage / Boat
          </span>
          <span className="inline-flex items-center gap-1 text-obsidian-primary">
            <Waves className="w-3.5 h-3.5" /> Flood extent polygon
          </span>
          <span className="inline-flex items-center gap-1 text-obsidian-success">
            <Navigation className="w-3.5 h-3.5" /> Safe OSRM detour
          </span>
          <span className="inline-flex items-center gap-1 text-obsidian-critical">
            <AlertOctagon className="w-3.5 h-3.5" /> Blocked direct route
          </span>
        </div>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-obsidian-text flex items-center gap-1.5">
              <CloudRain className="w-4 h-4 text-obsidian-primary" />
              Open-Meteo Weather
            </span>
            <span className="text-[11px] font-mono text-obsidian-muted">
              {new Date(mission.weather.last_updated).toLocaleTimeString()}
            </span>
          </div>
          <div className="text-lg font-mono font-semibold text-obsidian-text">
            {mission.weather.unavailable
              ? 'Unavailable'
              : `${mission.weather.temperature_c}°C · ${mission.weather.precipitation_mm} mm/h`}
          </div>
          <div className="text-xs text-obsidian-muted">
            {mission.weather.condition} · Wind {mission.weather.wind_kmh} km/h · Humidity{' '}
            {mission.weather.humidity_pct}%
          </div>
          <div className="text-[11px] font-mono text-obsidian-muted">Source: {mission.weather.source}</div>
        </div>

        <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-obsidian-text flex items-center gap-1.5">
              <Users className="w-4 h-4 text-obsidian-warning" />
              Population Exposure (Estimate)
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-obsidian-warning">
              <AlertTriangle className="w-3 h-3" />
              ESTIMATE
            </span>
          </div>
          <div className="text-lg font-mono font-semibold text-obsidian-text tabular-nums">
            ~{mission.population_exposure.estimated_exposed_population.toLocaleString()} residents
          </div>
          <p className="text-xs text-obsidian-muted">{mission.population_exposure.methodology}</p>
          <div className="text-[11px] font-mono text-obsidian-muted">
            Source: {mission.population_exposure.source}
          </div>
        </div>

        <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-obsidian-text flex items-center gap-1.5">
              <Radio className="w-4 h-4 text-obsidian-primary" />
              ISRO Bhuvan & Sentinel-1 SAR
            </span>
            <span className="text-[11px] font-mono text-obsidian-muted">EO Layer</span>
          </div>
          {mission.sar_image_url ? (
            <div className="space-y-1.5">
              <img
                src={mission.sar_image_url}
                alt="SAR VV Flood Backscatter"
                referrerPolicy="no-referrer"
                className="w-full h-24 object-cover rounded border border-obsidian-border"
              />
              <div className="text-[11px] font-mono text-obsidian-highlight">
                SAR VV-Pol Layer Loaded · Ready to integrate live Bhuvan NRSC WMS
              </div>
            </div>
          ) : (
            <div className="text-xs text-obsidian-muted space-y-1">
              <p>
                Bhuvan / ISRO EO & Sentinel-1 GRD API:{' '}
                <span className="text-obsidian-highlight font-mono">Ready to integrate</span> (requires
                NRSC/Copernicus token).
              </p>
              <p>Upload any SAR image in AI Assessment under the SAR Flood Image tab.</p>
            </div>
          )}
        </div>
      </section>

      <section className="border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-obsidian-text flex items-center gap-2">
              <Layers className="w-4 h-4 text-obsidian-primary" />
              Georeferenced Detection Records ({mission.detections.length})
            </h3>
            <p className="text-xs text-obsidian-muted">
              Full schema: object_class, bbox, lat, lon, timestamp, confidence, source_frame,
              georef_method, verification_status
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadMissionExport(mission, 'geojson')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-obsidian-border bg-obsidian-page hover:bg-obsidian-raised text-xs font-medium text-obsidian-text cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-obsidian-primary" />
              Export GeoJSON
            </button>
            <button
              type="button"
              onClick={() => downloadMissionExport(mission, 'csv')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-obsidian-border bg-obsidian-page hover:bg-obsidian-raised text-xs font-medium text-obsidian-text cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-obsidian-primary" />
              Export CSV
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="border-b border-obsidian-border text-obsidian-muted">
              <tr>
                <th className="py-2 pr-3">Class</th>
                <th className="py-2 pr-3">BBox (norm)</th>
                <th className="py-2 pr-3">Lat / Lon</th>
                <th className="py-2 pr-3">Conf</th>
                <th className="py-2 pr-3">Source Frame</th>
                <th className="py-2 pr-3">Georef Method</th>
                <th className="py-2">Verification</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-obsidian-border/60">
              {mission.detections.map((d) => (
                <tr key={d.id} className="hover:bg-obsidian-raised/50">
                  <td className="py-2 pr-3 text-obsidian-text">
                    {d.object_class}
                    {d.track_id !== null ? ` #${d.track_id}` : ''}
                  </td>
                  <td className="py-2 pr-3 text-obsidian-muted tabular-nums">
                    [{d.bbox_norm.map((n) => n.toFixed(2)).join(', ')}]
                  </td>
                  <td className="py-2 pr-3 text-obsidian-highlight tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3" />
                      {d.lat.toFixed(5)}, {d.lon.toFixed(5)}
                    </span>
                  </td>
                  <td className="py-2 pr-3 tabular-nums text-obsidian-text">
                    {(d.confidence * 100).toFixed(1)}%
                  </td>
                  <td className="py-2 pr-3 text-obsidian-muted">{d.source_frame}</td>
                  <td className="py-2 pr-3 text-obsidian-text">
                    {d.georef_method}
                    {d.is_estimated ? ' (est)' : ''}
                  </td>
                  <td className="py-2 text-obsidian-text">{d.verification_status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
