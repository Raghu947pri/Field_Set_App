"use client";
// WebGL choropleth of India (MapLibre GL). No basemap tiles or glyph server:
// the only network requests are same-origin GeoJSON files, so the map works
// offline and leaks nothing to third parties. States are coloured by class
// (quantile breaks computed by the page) using the validated sequential ramp.
// The canvas is not the only way in: every value is also in the page's table
// and a State picker, as the canvas cannot be operated by keyboard.
import { useEffect, useRef, useState } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Map as MLMap, MapLayerMouseEvent, GeoJSONSource, ExpressionSpecification } from "maplibre-gl";
import { PALETTES } from "@/lib/palette";
import { useScheme } from "@/lib/scheme";

export interface MapTooltip {
  title: string;
  lines: { label: string; value: string }[];
  foot?: string;
}

export interface IndiaMapProps {
  /** Class index (0..n-1) per feature id; null = no data. */
  classes: Record<string, number | null>;
  nClasses: number;
  /** "states": all States; "districts": districts of `focusState`. */
  mode: "states" | "districts";
  focusState?: string | null;
  selected?: string | null;
  outlined?: string[];
  onSelect?: (id: string) => void;
  tooltip: (id: string) => MapTooltip | null;
  height?: number | string;
  ariaLabel: string;
}

const INDIA_BOUNDS: [[number, number], [number, number]] = [[67.5, 6.0], [98.0, 37.6]];
let workerConfigured = false;

export function IndiaMap({
  classes, nClasses, mode, focusState, selected, outlined = [], onSelect, tooltip, height = 560, ariaLabel,
}: IndiaMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; t: MapTooltip } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const scheme = useScheme();
  const p = PALETTES[scheme];

  const tooltipRef = useRef(tooltip);
  tooltipRef.current = tooltip;
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    let map: MLMap | null = null;
    (async () => {
      const ml = await import("maplibre-gl");
      if (cancelled || !container.current) return;
      if (!workerConfigured) {
        ml.setWorkerUrl(new URL("/vendor/maplibre-gl-worker.mjs", window.location.origin).href);
        workerConfigured = true;
      }
      try {
        map = new ml.Map({
          container: container.current,
          style: { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": p.page } }] },
          bounds: INDIA_BOUNDS,
          fitBoundsOptions: { padding: 12 },
          maxBounds: [[55, -2], [110, 45]],
          minZoom: 2.5,
          maxZoom: 9,
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
          renderWorldCopies: false,
          attributionControl: {
            compact: true,
            customAttribution:
              'Boundaries: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a> (ODbL) via vardhan-maps · not an official map of India',
          },
        });
      } catch (e) {
        setFailed(e instanceof Error ? e.message : "WebGL is not available");
        return;
      }
      mapRef.current = map;
      map.addControl(new ml.NavigationControl({ showCompass: false }), "top-right");
      map.touchZoomRotate.disableRotation();
      map.on("load", () => {
        if (cancelled || !map) return;
        map.addSource("states", { type: "geojson", data: "/geo/states.geojson", promoteId: "code" });
        map.addSource("districts", { type: "geojson", data: { type: "FeatureCollection", features: [] }, promoteId: "id" });
        map.addLayer({ id: "states-fill", type: "fill", source: "states", paint: { "fill-color": p.noData } });
        map.addLayer({ id: "districts-fill", type: "fill", source: "districts", paint: { "fill-color": p.noData } });
        map.addLayer({ id: "districts-line", type: "line", source: "districts", paint: { "line-color": p.boundary, "line-width": 0.6 } });
        map.addLayer({ id: "states-line", type: "line", source: "states", paint: { "line-color": p.boundary, "line-width": 0.8 } });
        map.addLayer({
          id: "hover-line", type: "line", source: "states",
          paint: { "line-color": p.selected, "line-width": ["case", ["boolean", ["feature-state", "hover"], false], 1.6, 0] },
        });
        map.addLayer({
          id: "district-hover-line", type: "line", source: "districts",
          paint: { "line-color": p.selected, "line-width": ["case", ["boolean", ["feature-state", "hover"], false], 1.6, 0] },
        });
        map.addLayer({ id: "outlined-line", type: "line", source: "states", filter: ["in", ["get", "code"], ["literal", []]], paint: { "line-color": p.selected, "line-width": 1.6 } });
        map.addLayer({ id: "selected-line", type: "line", source: "states", filter: ["==", ["get", "code"], ""], paint: { "line-color": p.selected, "line-width": 2.4 } });

        let hovered: { source: string; id: string } | null = null;
        const clearHover = () => {
          if (hovered) map!.setFeatureState({ source: hovered.source, id: hovered.id }, { hover: false });
          hovered = null;
        };
        const onMove = (source: "states" | "districts") => (e: MapLayerMouseEvent) => {
          if (source === "states" && modeRef.current === "districts") {
            // In district view only districts hover; other States stay clickable.
          }
          const f = e.features?.[0];
          if (!f || f.id === undefined) return;
          const id = String(f.id);
          if (!hovered || hovered.id !== id || hovered.source !== source) {
            clearHover();
            hovered = { source, id };
            map!.setFeatureState({ source, id }, { hover: true });
          }
          map!.getCanvas().style.cursor = "pointer";
          const t = tooltipRef.current(id);
          setTip(t ? { x: e.point.x, y: e.point.y, t } : null);
        };
        const onLeave = () => {
          clearHover();
          map!.getCanvas().style.cursor = "";
          setTip(null);
        };
        map.on("mousemove", "states-fill", (e) => {
          if (modeRef.current === "districts") {
            const onDistrict = map!.queryRenderedFeatures(e.point, { layers: ["districts-fill"] }).length > 0;
            if (onDistrict) return;
          }
          onMove("states")(e);
        });
        map.on("mousemove", "districts-fill", onMove("districts"));
        map.on("mouseleave", "states-fill", onLeave);
        map.on("mouseleave", "districts-fill", onLeave);
        map.on("click", (e) => {
          const hits = map!.queryRenderedFeatures(e.point, { layers: ["districts-fill", "states-fill"] });
          const d = hits.find((h) => h.layer.id === "districts-fill");
          const s = hits.find((h) => h.layer.id === "states-fill");
          const target = d ?? s;
          if (target?.id !== undefined) selectRef.current?.(String(target.id));
        });
        setReady(true);
      });
    })();
    return () => {
      cancelled = true;
      map?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Colours (theme or classes changed).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const ramp = rampFor(p.sequential, nClasses);
    const expr: unknown[] = ["match", ["to-string", ["id"]]];
    let n = 0;
    for (const [id, c] of Object.entries(classes)) {
      if (c === null || c === undefined) continue;
      expr.push(id, ramp[Math.min(c, ramp.length - 1)]);
      n++;
    }
    expr.push(p.noData);
    const fill = (n ? expr : p.noData) as ExpressionSpecification;
    map.setPaintProperty("bg", "background-color", p.page);
    if (mode === "states") {
      map.setPaintProperty("states-fill", "fill-color", fill);
      map.setPaintProperty("states-fill", "fill-opacity", 1);
      map.setPaintProperty("districts-fill", "fill-color", p.noData);
    } else {
      map.setPaintProperty("states-fill", "fill-color", p.noData);
      map.setPaintProperty("states-fill", "fill-opacity", ["case", ["==", ["get", "code"], focusState ?? ""], 1, 0.55]);
      map.setPaintProperty("districts-fill", "fill-color", fill);
    }
    for (const l of ["states-line", "districts-line"]) map.setPaintProperty(l, "line-color", p.boundary);
    for (const l of ["hover-line", "district-hover-line", "outlined-line", "selected-line"]) map.setPaintProperty(l, "line-color", p.selected);
  }, [classes, nClasses, p, ready, mode, focusState]);

  // District drill-down: load the focused State's districts and zoom to it.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const src = map.getSource("districts") as GeoJSONSource | undefined;
    if (mode === "districts" && focusState) {
      let alive = true;
      fetch(`/geo/districts/${focusState}.geojson`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((fc: GeoJSON.FeatureCollection) => {
          if (!alive) return;
          src?.setData(fc);
          const b = bbox(fc);
          if (b) map.fitBounds(b, { padding: 40, duration: 600 });
        })
        .catch(() => src?.setData({ type: "FeatureCollection", features: [] }));
      return () => {
        alive = false;
      };
    }
    src?.setData({ type: "FeatureCollection", features: [] });
    map.fitBounds(INDIA_BOUNDS, { padding: 12, duration: 600 });
  }, [mode, focusState, ready]);

  // Selection and comparison outlines.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.setFilter("selected-line", ["==", ["get", "code"], mode === "states" ? selected ?? "" : focusState ?? ""]);
    map.setFilter("outlined-line", ["in", ["get", "code"], ["literal", outlined]]);
  }, [selected, outlined, ready, mode, focusState]);

  if (failed) {
    return (
      <div className="flex items-center justify-center rounded-lg border border-dashed border-line-strong bg-surface-2 p-6 text-sm text-ink-2" style={{ height }}>
        The map needs WebGL, which is unavailable here ({failed}). Every value is in the table below.
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden rounded-lg border border-line" style={{ height }}>
      {/* maplibre's own CSS sets position:relative on the container, so size it explicitly */}
      <div ref={container} className="h-full w-full" role="region" aria-label={ariaLabel} />
      {!ready && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-ink-3" aria-hidden="true">
          Loading boundaries…
        </div>
      )}
      {tip && (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 min-w-44 max-w-64 rounded-lg border border-line-strong bg-surface px-3 py-2 text-xs shadow-lg"
          style={{
            left: Math.min(tip.x + 14, (container.current?.clientWidth ?? 600) - 250),
            top: Math.max(tip.y - 10, 4),
          }}
        >
          <p className="mb-1 font-semibold text-ink">{tip.t.title}</p>
          {tip.t.lines.map((l) => (
            <p key={l.label} className="flex items-baseline justify-between gap-3">
              <span className="num font-semibold text-ink">{l.value}</span>
              <span className="text-right text-ink-2">{l.label}</span>
            </p>
          ))}
          {tip.t.foot && <p className="mt-1 text-[0.6875rem] text-ink-3">{tip.t.foot}</p>}
        </div>
      )}
    </div>
  );
}

function rampFor(ramp: string[], n: number): string[] {
  if (n >= ramp.length) return ramp;
  if (n <= 1) return [ramp[Math.floor(ramp.length / 2)]];
  // Spread n classes across the ramp, keeping both ends.
  return Array.from({ length: n }, (_, i) => ramp[Math.round((i * (ramp.length - 1)) / (n - 1))]);
}

function bbox(fc: GeoJSON.FeatureCollection): [[number, number], [number, number]] | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const visit = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") {
      const [x, y] = c as number[];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    } else if (Array.isArray(c)) c.forEach(visit);
  };
  for (const f of fc.features) if (f.geometry && "coordinates" in f.geometry) visit(f.geometry.coordinates);
  return Number.isFinite(minX) ? [[minX, minY], [maxX, maxY]] : null;
}
