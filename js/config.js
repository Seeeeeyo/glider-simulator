// Global satellite & topographic imagery sources — all keyless and CORS-enabled.
//
// Default: Esri World Imagery (sub-meter aerial/satellite up to zoom 17), with
// automatic fallback to EOX Sentinel-2 cloudless if a network hiccup occurs.
// Pilots can switch layers live from the launch screen or settings, or supply a
// custom tile template via localStorage ('cayley.imagery').

export const IMAGERY_SOURCES = {
  esri: {
    id: 'esri',
    label: 'Satellite HD',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 17,
    emptyBelow: 2600,
    credit: 'Imagery © <a href="https://www.esri.com">Esri</a>, Maxar, Earthstar Geographics',
  },
  sentinel: {
    id: 'sentinel',
    label: 'Sentinel-2',
    url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg',
    maxZoom: 14,
    emptyBelow: 0,
    credit: 'Imagery: <a href="https://cloudless.eox.at">EOxCloudless</a> (Copernicus Sentinel data)',
  },
  topo: {
    id: 'topo',
    label: 'Topo Contours',
    url: 'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
    maxZoom: 16,
    emptyBelow: 0,
    credit: 'Map: © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)',
  },
};

export const IMAGERY = IMAGERY_SOURCES.esri;
const FALLBACK = IMAGERY_SOURCES.sentinel;

export function imagery() {
  try {
    const preset = localStorage.getItem('glider.imageryPreset');
    if (preset && IMAGERY_SOURCES[preset]) return IMAGERY_SOURCES[preset];
    const own = JSON.parse(localStorage.getItem('cayley.imagery') || 'null');
    if (own && typeof own.url === 'string' && /^https:\/\//.test(own.url)) {
      const credit = String(own.credit || 'Imagery: custom source').replace(/[<>&]/g, '');
      return { id: 'custom', label: 'Custom', url: own.url, maxZoom: Math.min(19, Math.max(8, own.maxZoom | 0 || 16)), emptyBelow: own.emptyBelow | 0, credit };
    }
  } catch (err) { /* storage blocked: use default */ }
  return IMAGERY;
}

export const live = { source: imagery(), fails: 0 };

export function setImagerySource(id) {
  const next = IMAGERY_SOURCES[id] || IMAGERY;
  live.source = next;
  live.fails = 0;
  try { localStorage.setItem('glider.imageryPreset', next.id); } catch (err) {}
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('cayley-imagery'));
  return next;
}

export function imageryResult(ok) {
  if (live.source === FALLBACK) return;
  live.fails = ok ? 0 : live.fails + 1;
  if (live.fails >= 14) {
    live.source = FALLBACK;
    live.fails = 0;
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('cayley-imagery'));
  }
}
