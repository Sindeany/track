import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import { formatDateTime, mapUrl, purposeLabels } from "@/lib/visits";
import { Layers, Maximize2 } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";

export type MapVisitItem = {
  id: number;
  representativeId: number;
  representativeName: string | null;
  representativeOpenId: string;
  clientName: string;
  employeeName: string;
  phone: string;
  address: string;
  city: string | null;
  district: string | null;
  visitPurpose: keyof typeof purposeLabels;
  latitude: number;
  longitude: number;
  locationAccuracy: number | null;
  visitedAt: Date | string;
  photoCount: number;
};

export type MapBoundsPayload = {
  north: number;
  south: number;
  east: number;
  west: number;
};

export type TileLayerKey = "street" | "topo" | "satellite";

const TILE_LAYERS: Record<TileLayerKey, { label: string; url: string; attribution: string; maxZoom: number }> = {
  street: {
    label: "الشوارع",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri",
    maxZoom: 19,
  },
  topo: {
    label: "خريطة تفصيلية",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri",
    maxZoom: 19,
  },
  satellite: {
    label: "قمر صناعي",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri",
    maxZoom: 18,
  },
};

export const REP_COLOR_PALETTE = [
  "#0D625B",
  "#2563EB",
  "#D97706",
  "#7C3AED",
  "#DB2777",
  "#059669",
  "#DC2626",
  "#0891B2",
  "#4F46E5",
  "#EA580C",
] as const;

export function getRepresentativeColor(representativeId: number): string {
  const index = Math.abs(representativeId) % REP_COLOR_PALETTE.length;
  return REP_COLOR_PALETTE[index] ?? REP_COLOR_PALETTE[0];
}

function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildMarkerIcon(color: string, isSelected: boolean, orderNumber?: number): L.DivIcon {
  if (typeof orderNumber === "number") {
    const size = isSelected ? 34 : 28;
    const ring = isSelected ? "box-shadow: 0 0 0 4px rgba(16,73,70,0.28), 0 4px 10px rgba(0,0,0,0.32);" : "box-shadow: 0 3px 8px rgba(0,0,0,0.28);";
    return L.divIcon({
      className: "visit-map-numbered-pin",
      html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${color};color:#fff;border:2.5px solid #fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:${isSelected ? 13 : 11}px;font-family:Tajawal,sans-serif;${ring}">${orderNumber}</div>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      popupAnchor: [0, -size / 2],
    });
  }

  const size = isSelected ? 36 : 30;
  const pulse = isSelected
    ? `<span style="position:absolute;inset:-6px;border-radius:9999px;border:3px solid ${color};opacity:0.45;"></span>`
    : "";

  return L.divIcon({
    className: "visit-map-pin",
    html: `<div style="position:relative;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;">
      ${pulse}
      <svg width="${size}" height="${size}" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 3px 5px rgba(15,23,42,0.35));">
        <path d="M16 2C9.925 2 5 6.925 5 13c0 7.75 9.85 16.05 10.27 16.4a1.15 1.15 0 0 0 1.46 0C17.15 29.05 27 20.75 27 13c0-6.075-4.925-11-11-11Z" fill="${color}" stroke="#FFFFFF" stroke-width="2.2"/>
        <circle cx="16" cy="13" r="4.2" fill="#FFFFFF"/>
      </svg>
    </div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size - 2],
    popupAnchor: [0, -size + 4],
  });
}

function buildClusterIcon(cluster: L.MarkerCluster): L.DivIcon {
  const count = cluster.getChildCount();
  const size = count >= 50 ? 48 : count >= 10 ? 42 : 36;
  const bg = count >= 50 ? "#0B4C46" : count >= 10 ? "#104946" : "#0D756B";

  return L.divIcon({
    className: "visit-map-cluster",
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};color:#D8FFB6;border:3px solid #FFFFFF;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:${count >= 50 ? 14 : 13}px;font-family:Tajawal,sans-serif;box-shadow:0 6px 16px rgba(16,73,70,0.38);">${count}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function buildPopupHtml(visit: MapVisitItem, color: string, orderNumber?: number): string {
  const repName = escapeHtml(visit.representativeName || visit.representativeOpenId);
  const clientName = escapeHtml(visit.clientName);
  const locationTags = [visit.city, visit.district].filter(Boolean).map(escapeHtml).join(" — ");
  const address = escapeHtml(visit.address);
  const purpose = escapeHtml(purposeLabels[visit.visitPurpose] ?? visit.visitPurpose);
  const dateStr = escapeHtml(formatDateTime(visit.visitedAt));
  const googleUrl = escapeHtml(mapUrl(visit.latitude, visit.longitude));
  const orderBadge =
    typeof orderNumber === "number"
      ? `<span style="display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:9999px;background:${color};color:#fff;font-size:11px;font-weight:800;margin-left:6px;">${orderNumber}</span>`
      : "";

  return `
    <div dir="rtl" style="min-width:240px;max-width:290px;font-family:Tajawal,system-ui,sans-serif;text-align:right;color:#0F172A;line-height:1.5;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
        <div style="display:flex;align-items:center;font-weight:800;font-size:14px;color:#153D3A;">
          ${orderBadge}<span>${clientName}</span>
        </div>
        <span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:9999px;background:#E5F3EF;color:#0D625B;white-space:nowrap;">${purpose}</span>
      </div>
      <div style="display:flex;align-items:center;gap:6px;font-size:12px;color:#334155;margin-bottom:4px;">
        <span style="display:inline-block;width:9px;height:9px;border-radius:9999px;background:${color};flex-shrink:0;"></span>
        <strong style="font-weight:700;">المندوب:</strong>
        <span>${repName}</span>
      </div>
      ${
        locationTags
          ? `<div style="font-size:12px;font-weight:700;color:#0D625B;margin-bottom:3px;">📍 ${locationTags}</div>`
          : ""
      }
      <div style="font-size:11.5px;color:#475569;margin-bottom:6px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">${address}</div>
      <div style="display:flex;align-items:center;justify-content:space-between;font-size:11px;color:#64748B;border-top:1px solid #E2E8F0;padding-top:6px;margin-bottom:8px;">
        <span>🕒 ${dateStr}</span>
        <span>📷 ${visit.photoCount} صور</span>
      </div>
      <div style="display:flex;gap:6px;">
        <button type="button" data-open-report-id="${visit.id}" style="flex:1;background:#104946;color:#FFFFFF;border:none;border-radius:8px;padding:6px 10px;font-size:12px;font-weight:700;cursor:pointer;font-family:inherit;">
          عرض التقرير الكامل
        </button>
        <a href="${googleUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;justify-content:center;background:#F1F5F9;color:#153D3A;border:1px solid #CBD5E1;border-radius:8px;padding:6px 10px;font-size:12px;font-weight:700;text-decoration:none;white-space:nowrap;">
          Google Maps
        </a>
      </div>
    </div>
  `;
}

type VisitsInteractiveMapProps = {
  visits: MapVisitItem[];
  selectedVisitId: number | null;
  showRoute: boolean;
  fitTrigger: number;
  onSelectVisit: (visitId: number | null) => void;
  onOpenReport: (visitId: number) => void;
  onViewportChange?: (bounds: MapBoundsPayload) => void;
};

const DEFAULT_CENTER: [number, number] = [24.7136, 46.6753]; // Riyadh, Saudi Arabia
const DEFAULT_ZOOM = 6;

export default function VisitsInteractiveMap({
  visits,
  selectedVisitId,
  showRoute,
  fitTrigger,
  onSelectVisit,
  onOpenReport,
  onViewportChange,
}: VisitsInteractiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const clusterLayerRef = useRef<L.MarkerClusterGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const markersByIdRef = useRef<Map<number, L.Marker>>(new Map());
  const hasAutoFittedRef = useRef(false);

  const onOpenReportRef = useRef(onOpenReport);
  const onSelectVisitRef = useRef(onSelectVisit);
  const onViewportChangeRef = useRef(onViewportChange);
  onOpenReportRef.current = onOpenReport;
  onSelectVisitRef.current = onSelectVisit;
  onViewportChangeRef.current = onViewportChange;

  const [tileKey, setTileKey] = useState<TileLayerKey>("street");

  // Initialize Leaflet map once
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: false,
      preferCanvas: true,
    });

    L.control.zoom({ position: "bottomleft" }).addTo(map);

    const initialLayer = TILE_LAYERS.street;
    tileLayerRef.current = L.tileLayer(initialLayer.url, {
      attribution: initialLayer.attribution,
      maxZoom: initialLayer.maxZoom,
    }).addTo(map);

    const clusterGroup = L.markerClusterGroup({
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: true,
      maxClusterRadius: 46,
      iconCreateFunction: buildClusterIcon,
    });
    clusterLayerRef.current = clusterGroup;
    map.addLayer(clusterGroup);

    const routeGroup = L.layerGroup();
    routeLayerRef.current = routeGroup;
    map.addLayer(routeGroup);

    const handlePopupOpen = (event: L.PopupEvent) => {
      const popupEl = event.popup.getElement();
      if (!popupEl) return;
      const btn = popupEl.querySelector<HTMLButtonElement>("[data-open-report-id]");
      if (btn) {
        btn.onclick = () => {
          const reportId = Number(btn.getAttribute("data-open-report-id"));
          if (reportId > 0) onOpenReportRef.current(reportId);
        };
      }
    };

    const handleMoveEnd = () => {
      const b = map.getBounds();
      onViewportChangeRef.current?.({
        north: b.getNorth(),
        south: b.getSouth(),
        east: b.getEast(),
        west: b.getWest(),
      });
    };

    map.on("popupopen", handlePopupOpen);
    map.on("moveend", handleMoveEnd);

    mapRef.current = map;

    // Ensure accurate sizing when rendered inside responsive layouts
    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      map.off("popupopen", handlePopupOpen);
      map.off("moveend", handleMoveEnd);
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      clusterLayerRef.current = null;
      routeLayerRef.current = null;
      markersByIdRef.current.clear();
    };
  }, []);

  // Switch tile layers cleanly
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = TILE_LAYERS[tileKey];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);
  }, [tileKey]);

  // Render markers and optional chronological route path
  useEffect(() => {
    const map = mapRef.current;
    const clusterGroup = clusterLayerRef.current;
    const routeGroup = routeLayerRef.current;
    if (!map || !clusterGroup || !routeGroup) return;

    clusterGroup.clearLayers();
    routeGroup.clearLayers();
    markersByIdRef.current.clear();

    const validVisits = visits.filter(
      v => Number.isFinite(v.latitude) && Number.isFinite(v.longitude) && (v.latitude !== 0 || v.longitude !== 0),
    );

    if (showRoute) {
      // Chronological ascending order for route sequence (1 -> 2 -> 3...)
      const ordered = [...validVisits].sort(
        (a, b) => new Date(a.visitedAt).getTime() - new Date(b.visitedAt).getTime(),
      );

      if (ordered.length >= 2) {
        const routeColor = getRepresentativeColor(ordered[0].representativeId);
        const latLngs: [number, number][] = ordered.map(v => [v.latitude, v.longitude]);
        L.polyline(latLngs, {
          color: routeColor,
          weight: 3.5,
          opacity: 0.85,
          dashArray: "8 8",
        }).addTo(routeGroup);
      }

      ordered.forEach((visit, idx) => {
        const orderNumber = idx + 1;
        const color = getRepresentativeColor(visit.representativeId);
        const isSelected = visit.id === selectedVisitId;
        const marker = L.marker([visit.latitude, visit.longitude], {
          icon: buildMarkerIcon(color, isSelected, orderNumber),
          zIndexOffset: isSelected ? 1000 : orderNumber,
        });
        marker.bindPopup(buildPopupHtml(visit, color, orderNumber), { maxWidth: 300 });
        marker.on("click", () => onSelectVisitRef.current(visit.id));
        marker.addTo(routeGroup);
        markersByIdRef.current.set(visit.id, marker);
      });
    } else {
      const markers: L.Marker[] = [];
      for (const visit of validVisits) {
        const color = getRepresentativeColor(visit.representativeId);
        const isSelected = visit.id === selectedVisitId;
        const marker = L.marker([visit.latitude, visit.longitude], {
          icon: buildMarkerIcon(color, isSelected),
          zIndexOffset: isSelected ? 1000 : 0,
        });
        marker.bindPopup(buildPopupHtml(visit, color), { maxWidth: 300 });
        marker.on("click", () => onSelectVisitRef.current(visit.id));
        markers.push(marker);
        markersByIdRef.current.set(visit.id, marker);
      }
      clusterGroup.addLayers(markers);
    }

    if (!hasAutoFittedRef.current && validVisits.length > 0) {
      hasAutoFittedRef.current = true;
      const bounds = L.latLngBounds(validVisits.map(v => [v.latitude, v.longitude] as [number, number]));
      map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15 });
    }
  }, [visits, showRoute, selectedVisitId]);

  // Explicit fit-all trigger (when user clicks "احتواء جميع النقاط" or changes major filters)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fitTrigger === 0) return;

    const validVisits = visits.filter(
      v => Number.isFinite(v.latitude) && Number.isFinite(v.longitude) && (v.latitude !== 0 || v.longitude !== 0),
    );
    if (validVisits.length === 0) {
      map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
      return;
    }
    const bounds = L.latLngBounds(validVisits.map(v => [v.latitude, v.longitude] as [number, number]));
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15, animate: true });
  }, [fitTrigger]);

  // Fly to selected visit and open its popup
  useEffect(() => {
    const map = mapRef.current;
    const clusterGroup = clusterLayerRef.current;
    if (!map || !selectedVisitId) return;

    const marker = markersByIdRef.current.get(selectedVisitId);
    if (!marker) return;

    if (!showRoute && clusterGroup) {
      clusterGroup.zoomToShowLayer(marker, () => {
        marker.openPopup();
      });
    } else {
      const pos = marker.getLatLng();
      map.flyTo(pos, Math.max(map.getZoom(), 15), { duration: 0.65 });
      marker.openPopup();
    }
  }, [selectedVisitId, showRoute]);

  const handleFitClick = () => {
    const map = mapRef.current;
    if (!map) return;
    const validVisits = visits.filter(
      v => Number.isFinite(v.latitude) && Number.isFinite(v.longitude) && (v.latitude !== 0 || v.longitude !== 0),
    );
    if (validVisits.length === 0) {
      map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
      return;
    }
    const bounds = L.latLngBounds(validVisits.map(v => [v.latitude, v.longitude] as [number, number]));
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15, animate: true });
  };

  return (
    <div className="relative h-full w-full overflow-hidden rounded-2xl border border-[#DCE8E5] bg-[#E8EFEF] shadow-sm">
      <div ref={containerRef} className="h-full w-full z-0" />

      {/* Floating Map Layer Switcher & Fit Bounds Controls */}
      <div className="pointer-events-none absolute top-3 right-3 left-3 z-[400] flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto inline-flex items-center gap-1 rounded-xl border border-slate-200/90 bg-white/95 p-1 shadow-md backdrop-blur">
          <span className="flex items-center gap-1 px-2 text-xs font-bold text-[#153D3A]">
            <Layers className="h-3.5 w-3.5 text-[#0D756B]" />
            <span className="hidden sm:inline">الطبقة:</span>
          </span>
          {(Object.keys(TILE_LAYERS) as TileLayerKey[]).map(key => (
            <button
              key={key}
              type="button"
              onClick={() => setTileKey(key)}
              className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                tileKey === key
                  ? "bg-[#104946] text-[#D8FFB6]"
                  : "text-slate-600 hover:bg-slate-100 hover:text-[#153D3A]"
              }`}
            >
              {TILE_LAYERS[key].label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleFitClick}
          title="احتواء جميع النقاط الظاهرة"
          className="pointer-events-auto inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white/95 px-3 py-1.5 text-xs font-bold text-[#153D3A] shadow-md backdrop-blur transition-colors hover:bg-[#E5F3EF]"
        >
          <Maximize2 className="h-3.5 w-3.5 text-[#0D756B]" />
          <span>احتواء النقاط</span>
        </button>
      </div>
    </div>
  );
}
