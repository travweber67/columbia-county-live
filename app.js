/* Columbia County Live — v1.1
   Two kinds of data, both honest about freshness:
   (a) LIVE browser-direct feeds with open CORS — NWS alerts/forecast, USGS
       rivers + earthquakes, NOAA nowCOAST radar, NIFC WFIGS wildfires,
       wheretheiss.at ISS position.
   (b) SNAPSHOTS in data/*.json, collected every few minutes by our fetcher
       (runs on Travis's computer) from sources a browser can't read directly
       — ODOT TripCheck, WSDOT, the Wahkiakum ferry page, CivicPlus city
       calendars, AISStream — plus aircraft, because every keyless ADS-B API
       blocks browser CORS. Snapshot panels always show their fetched time.
   Every panel fails independently. No backend. */
'use strict';

/* ---------- config ---------- */
const TOWNS = [
  { name: 'St. Helens',    lat: 45.8595, lon: -122.8210 },
  { name: 'Scappoose',     lat: 45.7407, lon: -122.8773 },
  { name: 'Rainier',       lat: 46.0890, lon: -122.9360 },
  { name: 'Clatskanie',    lat: 46.1018, lon: -123.2037 },
  { name: 'Vernonia',      lat: 45.8596, lon: -123.1911 },
  { name: 'Columbia City', lat: 45.8907, lon: -122.8078 },
  { name: 'Warren',        lat: 45.8193, lon: -122.8743 }
];

const GAUGES = [
  { site: '14246900', label: 'Columbia River at Port Westward', sub: 'Near Quincy · serves Clatskanie / Westport end', lat: 46.1812, lon: -123.1835 },
  { site: '14299800', label: 'Nehalem River near Vernonia',     sub: "Vernonia's flood-watch gauge",                  lat: 45.8071, lon: -123.2832 },
  { site: '14243000', label: 'Cowlitz River at Castle Rock, WA', sub: 'Longview commute side of the bridge',          lat: 46.2748, lon: -122.9146 }
];

// Latest USGS readings by site, filled in by loadRivers(); the gauge map
// cards (v91) read this at open time so a tap shows the current level.
const GAUGE_READINGS = {};

// County bounding box + modest buffer (from county.geojson) — shared scope.
const BBOX = { s: 45.57, w: -123.52, n: 46.34, e: -122.61 };
const inBox = (lat, lon) => lat != null && lon != null
  && lat >= BBOX.s && lat <= BBOX.n && lon >= BBOX.w && lon <= BBOX.e;

/* County zone PLUS the forecast zones covering Columbia County
   (ORZ104 Coast Range Lowlands/Vernonia, ORZ106 North Coast Range
   above 1000 ft, ORZ108 Lower Columbia River). Winter Storm
   Warnings are issued by forecast zone, so ORC009 alone read
   "Weather clear" during the Dec 21 warning. */
const NWS_ALERTS_URL = 'https://api.weather.gov/alerts/active?zone=ORC009,ORZ104,ORZ106,ORZ108';
const USGS_IV_URL = 'https://waterservices.usgs.gov/nwis/iv/?format=json&sites='
  + GAUGES.map(g => g.site).join(',') + '&parameterCd=00065,00060&period=P2D';
const ISS_URL = 'https://api.wheretheiss.at/v1/satellites/25544';
const WFIGS_POINTS_URL = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/'
  + 'WFIGS_Incident_Locations_Current/FeatureServer/0/query?where=1%3D1'
  + '&geometry=' + [BBOX.w, BBOX.s, BBOX.e, BBOX.n].join(',')
  + '&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects'
  + '&outFields=IncidentName,IncidentSize,PercentContained,FireDiscoveryDateTime,IncidentTypeCategory'
  + '&returnGeometry=true&f=geojson';
const WFIGS_PERIM_URL = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/'
  + 'WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query?where=1%3D1'
  + '&geometry=' + [BBOX.w, BBOX.s, BBOX.e, BBOX.n].join(',')
  + '&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects'
  + '&outFields=poly_IncidentName,attr_PercentContained,poly_GISAcres,poly_DateCurrent&returnGeometry=true&f=geojson';

function quakeUrl() {
  const start = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  return 'https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson'
    + '&starttime=' + start
    + '&minlatitude=45.4&maxlatitude=46.4&minlongitude=-123.6&maxlongitude=-122.4'
    + '&minmagnitude=1&orderby=time';
}

/* ---------- helpers ---------- */
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = d => new Intl.DateTimeFormat('en-US',
  { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' }).format(d);
const fmtDayTime = d => new Intl.DateTimeFormat('en-US',
  { timeZone: 'America/Los_Angeles', weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(d);
const fmtDay = d => new Intl.DateTimeFormat('en-US',
  { timeZone: 'America/Los_Angeles', weekday: 'short', month: 'short', day: 'numeric' }).format(d);
const num = (v, dec) => Number(v).toLocaleString('en-US',
  { minimumFractionDigits: dec, maximumFractionDigits: dec });

async function getJSON(url, headers) {
  const r = await fetch(url, { headers: headers || {} });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function getSnapshot(name) {
  const r = await fetch('data/' + name, { cache: 'no-cache' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
const FRESH = {};
function setUpdated(id) {
  const el = $(id);
  if (el) el.textContent = 'Updated ' + fmtTime(new Date());
  FRESH[id] = Date.now();
}
function setSnapUpdated(id, fetchedAtIso) {
  const el = $(id);
  if (!el) return;
  const d = new Date(fetchedAtIso);
  el.textContent = isNaN(d) ? '' : 'Snapshot · collected ' + fmtDayTime(d);
  if (!isNaN(d)) FRESH[id] = d.getTime();
}
function ago(date) {
  const mins = Math.max(0, Math.round((Date.now() - date.getTime()) / 60000));
  if (mins < 60) return mins + ' min ago';
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return hrs + ' hr ago';
  return Math.round(hrs / 24) + ' days ago';
}
const emojiIcon = (ch, size) => (typeof L !== 'undefined')
  ? L.divIcon({ className: 'emoji-pin', html: ch, iconSize: [size || 22, size || 22], iconAnchor: [(size || 22) / 2, (size || 22) / 2] })
  : null;

/* ---------- v91: map info cards (Travis, 2026-11-15) ----------
   Every dot and pin on the Travel map opens a real frosted card on
   tap/click and shows a name tooltip on hover (desktop). Card content
   is rebuilt at open time from the same feed fields the panels use —
   nothing invented; a feed that carries little still yields what it
   is, where it is, and its exact coordinates as the last row.
   Language reads document.documentElement.lang at build time (the
   LANG_ES pass owns that attribute) — never langCur, which is still
   in TDZ when initMap() runs at boot. */
const POP_OPTS = { maxWidth: 284, minWidth: 230, autoPanPadding: [16, 16], className: 'mapcard-pop' };
const popEs = () => document.documentElement.lang === 'es';
const popStr = (en, es) => (popEs() ? es : en);
function popRows(pairs) {
  const rows = (pairs || []).filter(p => p && p[1] != null && p[1] !== '');
  if (!rows.length) return '';
  return '<dl class="mapcard-rows">' + rows.map(p =>
    '<dt>' + p[0] + '</dt><dd>' + p[1] + '</dd>').join('') + '</dl>';
}
function popCard(title, sub, pairs, foot) {
  return '<div class="mapcard"><div class="mapcard-title">' + title + '</div>'
    + (sub ? '<div class="mapcard-sub">' + sub + '</div>' : '')
    + popRows(pairs)
    + (foot ? '<div class="mapcard-foot">' + foot + '</div>' : '')
    + '</div>';
}
function coordPair(lat, lon, label) {
  if (lat == null || lon == null || isNaN(lat) || isNaN(lon)) return null;
  return [label || popStr('Coordinates', 'Coordenadas'),
    '<span class="mapcard-coords">' + Number(lat).toFixed(5) + ', ' + Number(lon).toFixed(5) + '</span>'];
}
function bindCard(marker, buildFn, tip) {
  marker.bindPopup(buildFn(), POP_OPTS);
  marker.on('popupopen', e => {
    try { e.popup.setContent(buildFn()); } catch (err) { /* first build stands */ }
    // Images inside a card (the camera still) arrive after Leaflet has
    // measured and panned for the shorter pre-image card; re-measure on
    // load so autoPan re-runs and the whole card stays on the map.
    try {
      const el = e.popup.getElement();
      if (el) el.querySelectorAll('img').forEach(img => {
        if (!img.complete) {
          img.addEventListener('load', () => { try { e.popup.update(); } catch (err) { /* popup already gone */ } }, { once: true });
        }
      });
    } catch (err) { /* the aspect-ratio box already reserves the height */ }
  });
  if (tip != null && tip !== '') {
    marker.bindTooltip(String(tip),
      { direction: 'top', offset: [0, -4], className: 'maptip', opacity: 1 });
  }
  return marker;
}
/* AIS ship-type codes are a standard table (ITU); decode only what the
   code plainly says, otherwise leave the row off. */
function shipTypeLabel(code) {
  if (code == null) return null;
  const c = Number(code);
  if (c >= 20 && c <= 29) return 'Wing-in-ground craft';
  if (c === 30) return popStr('Fishing vessel', 'Barco de pesca');
  if (c === 31 || c === 32) return popStr('Towing vessel', 'Remolcador');
  if (c === 33) return popStr('Dredging / underwater ops', 'Dragado / obras submarinas');
  if (c === 34) return popStr('Dive vessel', 'Barco de buceo');
  if (c === 35) return popStr('Military vessel', 'Buque militar');
  if (c === 36) return popStr('Sailing vessel', 'Velero');
  if (c === 37) return popStr('Pleasure craft', 'Embarcación de recreo');
  if (c >= 40 && c <= 49) return popStr('High-speed craft', 'Embarcación rápida');
  if (c === 50) return popStr('Pilot vessel', 'Barco de práctico');
  if (c === 51) return popStr('Search & rescue', 'Búsqueda y rescate');
  if (c === 52) return popStr('Tug', 'Remolcador');
  if (c === 53) return popStr('Port tender', 'Lancha portuaria');
  if (c === 55) return popStr('Law enforcement', 'Patrulla');
  if (c >= 60 && c <= 69) return popStr('Passenger ship', 'Barco de pasajeros');
  if (c >= 70 && c <= 79) return popStr('Cargo ship', 'Buque de carga');
  if (c >= 80 && c <= 89) return popStr('Tanker', 'Buque tanque');
  if (c >= 90 && c <= 99) return popStr('Other ship type', 'Otro tipo de buque');
  return null;
}
function shipNavLabel(code) {
  const m = {
    0: popStr('Under way', 'En marcha'),
    1: popStr('At anchor', 'Anclado'),
    5: popStr('Moored', 'Amarrado')
  };
  return (code != null && m[code]) || null;
}
function aisTime(raw, fallbackIso) {
  let d = null;
  if (raw) {
    const m = String(raw).match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/);
    if (m) d = new Date(m[1] + 'T' + m[2] + 'Z');
  }
  if ((!d || isNaN(d)) && fallbackIso) d = new Date(fallbackIso);
  return (d && !isNaN(d)) ? d : null;
}
function gaugeCard(g) {
  const s = GAUGE_READINGS[g.site];
  const pairs = [];
  if (s && s.height != null) {
    pairs.push([popStr('River level', 'Nivel del río'), num(s.height, 2) + ' ft']);
    if (s.flow != null) pairs.push([popStr('Flow', 'Caudal'), num(s.flow, s.flow < 100 ? 1 : 0) + ' cfs']);
    if (s.height24 != null) {
      const d = s.height - s.height24;
      pairs.push([popStr('Change in 24 hrs', 'Cambio en 24 h'),
        (d > 0.05 ? '▲ ' : d < -0.05 ? '▼ ' : '→ ') + num(Math.abs(d), 2) + ' ft']);
    }
    if (s.time) pairs.push([popStr('Reading', 'Lectura'), fmtDayTime(s.time) + ' · ' + ago(s.time)]);
  }
  pairs.push(coordPair(g.lat, g.lon));
  return popCard('🌊 ' + esc(g.label), esc(g.sub), pairs,
    '<a href="https://waterdata.usgs.gov/monitoring-location/' + g.site
    + '/" target="_blank" rel="noopener">' + popStr('Live data at USGS →', 'Datos en vivo en USGS →') + '</a>'
    + ' · USGS ' + popStr('gauge', 'medidor') + ' ' + g.site);
}
function quakeCard(f) {
  const c = f.geometry.coordinates, p = f.properties;
  const pairs = [
    [popStr('Depth', 'Profundidad'), num(c[2], 1) + ' km'],
    [popStr('Time', 'Hora'), fmtDay(new Date(p.time)) + ' · ' + fmtTime(new Date(p.time)) + ' (' + ago(new Date(p.time)) + ')']
  ];
  if (p.tsunami) pairs.push([popStr('Tsunami', 'Tsunami'), popStr('Flag set by USGS, check tsunami.gov', 'Alerta marcada por USGS, revise tsunami.gov')]);
  if (p.updated) pairs.push([popStr('Report updated', 'Informe actualizado'), fmtDayTime(new Date(p.updated))]);
  pairs.push(coordPair(c[1], c[0]));
  return popCard('🫨 ' + popStr('Earthquake', 'Terremoto') + ' M' + num(p.mag, 1), esc(p.place), pairs,
    p.url ? '<a href="' + esc(p.url) + '" target="_blank" rel="noopener">USGS event page →</a>' : null);
}
function aircraftCard(a, fetchedAt) {
  const pairs = [];
  if (a.alt_ft === 'ground') pairs.push([popStr('Altitude', 'Altitud'), popStr('On the ground', 'En tierra')]);
  else if (a.alt_ft != null) pairs.push([popStr('Altitude', 'Altitud'), num(a.alt_ft, 0) + ' ft']);
  if (a.gs_kn != null) pairs.push([popStr('Speed', 'Velocidad'), num(a.gs_kn, 0) + ' kt']);
  if (a.track != null) pairs.push([popStr('Heading', 'Rumbo'), num(a.track, 0) + '°']);
  if (a.type) pairs.push([popStr('Aircraft type', 'Tipo de avión'), esc(a.type)]);
  if (a.hex) pairs.push(['ICAO', '<span class="mapcard-coords">' + esc(a.hex) + '</span>']);
  pairs.push(coordPair(a.lat, a.lon));
  const d = fetchedAt ? new Date(fetchedAt) : null;
  return popCard('✈️ ' + esc(a.callsign || a.hex || 'Aircraft'), null, pairs,
    (d && !isNaN(d)) ? popStr('ADS-B snapshot · collected ', 'ADS-B · recopilado ') + fmtDayTime(d) : 'ADS-B snapshot');
}
function issCard(d, lat, lon) {
  const pairs = [
    [popStr('Altitude', 'Altitud'), num(d.altitude, 0) + ' km'],
    [popStr('Velocity', 'Velocidad'), num(d.velocity, 0) + ' km/h']
  ];
  if (d.visibility) {
    pairs.push([popStr('Visibility', 'Visibilidad'),
      d.visibility === 'eclipsed' ? popStr("In Earth's shadow", 'En la sombra de la Tierra')
        : popStr('In sunlight', 'A la luz del sol')]);
  }
  pairs.push(coordPair(lat, lon));
  return popCard('🛰️ ' + popStr('International Space Station', 'Estación Espacial Internacional'), null, pairs,
    d.timestamp ? popStr('Position at ', 'Posición a las ') + fmtDayTime(new Date(d.timestamp * 1000)) : null);
}
function shipCard(s, fetchedAt) {
  const pairs = [];
  const tl = shipTypeLabel(s.type_code);
  if (tl) pairs.push([popStr('Type', 'Tipo'), tl]);
  if (s.sog_kn != null) pairs.push([popStr('Speed', 'Velocidad'), num(s.sog_kn, 1) + ' kt']);
  if (s.cog != null) pairs.push([popStr('Course', 'Curso'), num(s.cog, 0) + '°']);
  if (s.heading != null && Number(s.heading) !== 511) pairs.push([popStr('Heading', 'Rumbo'), num(s.heading, 0) + '°']);
  const nav = shipNavLabel(s.nav_status);
  if (nav) pairs.push([popStr('Status', 'Estado'), nav]);
  pairs.push([popStr('Destination', 'Destino'),
    s.destination ? esc(s.destination) : popStr('Not broadcast', 'No transmitido')]);
  if (s.mmsi) pairs.push(['MMSI', '<span class="mapcard-coords">' + s.mmsi + '</span>']);
  pairs.push(coordPair(s.lat, s.lon));
  const d = aisTime(s.updated, fetchedAt);
  return popCard('🚢 ' + esc(s.name || ('MMSI ' + s.mmsi)), null, pairs,
    d ? popStr('Last AIS report ', 'Último informe AIS ') + fmtDayTime(d) + ' · ' + ago(d) : null);
}
function cameraCard(c, bust) {
  const img = c.image_url
    ? '<img class="mapcard-img" src="' + esc(c.image_url + (c.image_url.indexOf('?') >= 0 ? '&' : '?') + 'snap=' + bust)
      + '" alt="" onerror="this.remove()">'
    : '';
  return '<div class="mapcard"><div class="mapcard-title">📷 ' + esc(c.name) + '</div>' + img
    + popRows([
      c.route ? [popStr('Route', 'Ruta'), esc(c.route)] : null,
      coordPair(c.lat, c.lon)
    ])
    + '<div class="mapcard-foot">' + popStr('Latest frame · ODOT TripCheck', 'Última imagen · ODOT TripCheck') + '</div></div>';
}
function fireCard(f) {
  const p = f.properties || {}, c = (f.geometry && f.geometry.coordinates) || [];
  const pairs = [];
  if (p.IncidentTypeCategory) {
    pairs.push([popStr('Type', 'Tipo'),
      p.IncidentTypeCategory === 'WF' ? popStr('Wildfire', 'Incendio forestal')
        : p.IncidentTypeCategory === 'RX' ? popStr('Prescribed fire', 'Quema prescrita')
        : esc(p.IncidentTypeCategory)]);
  }
  pairs.push([popStr('Size', 'Tamaño'),
    p.IncidentSize != null ? num(p.IncidentSize, 0) + ' acres' : popStr('Not yet reported', 'Aún no reportado')]);
  pairs.push([popStr('Contained', 'Contenido'),
    p.PercentContained != null ? num(p.PercentContained, 0) + '%' : popStr('Not yet reported', 'Aún no reportado')]);
  if (p.FireDiscoveryDateTime) {
    const d = new Date(p.FireDiscoveryDateTime);
    if (!isNaN(d)) pairs.push([popStr('Discovered', 'Descubierto'), fmtDay(d) + ' · ' + fmtTime(d)]);
  }
  pairs.push(coordPair(c[1], c[0]));
  return popCard('🔥 ' + esc(p.IncidentName || popStr('Unnamed incident', 'Incidente sin nombre')), null, pairs, 'NIFC WFIGS');
}

/* ---------- clock ---------- */
function tickClock() {
  const el = $('clock');
  if (el) el.textContent = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', weekday: 'short', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit', second: '2-digit'
  }).format(new Date());
}
setInterval(tickClock, 1000); tickClock();

/* ---------- map + layers ---------- */
let map = null, quakeLayer = null, aircraftLayer = null, shipLayer = null,
    fireLayer = null, issLayer = null, issMarker = null, salmonLayer = null;
function initMap() {
  if (typeof L === 'undefined') return; // Leaflet CDN failed; panels still work
  map = L.map('map', { scrollWheelZoom: false }).setView([46.02, -122.98], 10);
  map.on('focus', () => map.scrollWheelZoom.enable());
  map.on('blur', () => map.scrollWheelZoom.disable());
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);

  // County boundary (geometry from the NWS county zone for ORC009)
  // interactive:false is load-bearing (v91): the boundary is decorative,
  // but as an interactive path it lands on top of the town / gauge /
  // camera dots in the overlay pane and swallows every tap and hover
  // over the whole county — the dots under it never saw a click.
  fetch('county.geojson').then(r => r.json()).then(gj => {
    L.geoJSON(gj, { interactive: false, style: { color: '#38bdf8', weight: 2, fillColor: '#38bdf8', fillOpacity: 0.05 } }).addTo(map);
  }).catch(() => { /* boundary is decorative; skip silently */ });

  // Towns
  TOWNS.forEach(t => {
    bindCard(
      L.circleMarker([t.lat, t.lon], { radius: 5, color: '#0b1220', weight: 1, fillColor: '#38bdf8', fillOpacity: 1 }).addTo(map),
      () => popCard('📍 ' + esc(t.name), popStr('Columbia County, Oregon', 'Condado de Columbia, Oregón'),
        [coordPair(t.lat, t.lon)]),
      t.name);
  });
  // Gauges
  GAUGES.forEach(g => {
    bindCard(
      L.circleMarker([g.lat, g.lon], { radius: 6, color: '#0b1220', weight: 1, fillColor: '#34d399', fillOpacity: 1 }).addTo(map),
      () => gaugeCard(g),
      g.label);
  });
  // Landmarks: bridge + ferry
  const pin = html => L.divIcon({ className: 'emoji-pin', html: html, iconSize: [22, 22], iconAnchor: [11, 11] });
  bindCard(L.marker([46.1058, -122.9607], { icon: pin('🌉') }).addTo(map),
    () => popCard('🌉 Lewis & Clark Bridge', popStr('Rainier, Oregon ↔ Longview, Washington', 'Rainier, Oregón ↔ Longview, Washington'),
      [[popStr('Route', 'Ruta'), 'SR 433'], coordPair(46.1058, -122.9607)],
      '<a href="https://wsdot.com/traffic/" target="_blank" rel="noopener">WSDOT traffic →</a>'),
    'Lewis & Clark Bridge');
  bindCard(L.marker([46.1328, -123.3717], { icon: pin('⛴️') }).addTo(map),
    () => popCard('⛴️ Oscar B Ferry: Westport landing', popStr('Oregon side', 'Lado de Oregón'),
      [[popStr('Departs', 'Salidas'), popStr(':15 past every hour', ':15 de cada hora')],
       coordPair(46.1328, -123.3717, popStr('Landing (approx.)', 'Embarcadero (aprox.)'))]),
    'Oscar B Ferry: Westport');
  bindCard(L.marker([46.1597, -123.3797], { icon: pin('⛴️') }).addTo(map),
    () => popCard('⛴️ Oscar B Ferry: Puget Island landing', popStr('Washington side', 'Lado de Washington'),
      [[popStr('Departs', 'Salidas'), popStr('On the hour', 'En punto, cada hora')],
       coordPair(46.1597, -123.3797, popStr('Landing (approx.)', 'Embarcadero (aprox.)'))]),
    'Oscar B Ferry: Puget Island');
  L.polyline([[46.1328, -123.3717], [46.1597, -123.3797]],
    { color: '#fbbf24', weight: 2, dashArray: '5 6', interactive: false }).addTo(map);

  // Toggleable live layers
  quakeLayer = L.layerGroup().addTo(map);
  aircraftLayer = L.layerGroup().addTo(map);
  shipLayer = L.layerGroup();
  salmonLayer = L.layerGroup();
  fireLayer = L.layerGroup().addTo(map);
  issLayer = L.layerGroup().addTo(map);
  const radarLayer = L.tileLayer.wms(
    'https://nowcoast.noaa.gov/geoserver/observations/weather_radar/ows', {
      layers: 'conus_base_reflectivity_mosaic', format: 'image/png',
      transparent: true, version: '1.1.1', opacity: 0.65,
      attribution: 'NOAA nowCOAST · MRMS radar'
    });
  const layersCtl = L.control.layers(null, {
    '🌧️ Weather radar (NOAA)': radarLayer,
    '✈️ Aircraft (ADS-B)': aircraftLayer,
    '🚢 Ships (AIS)': shipLayer,
    '🐟 Salmon heat (estimate)': salmonLayer,
    '🔥 Wildfire perimeters': fireLayer,
    '🛰️ Space station (ISS)': issLayer,
    '🫨 Earthquakes': quakeLayer
  }, { collapsed: true }).addTo(map);
  window.CCL_MAP = map;
  window.CCL_LAYERS_CTL = layersCtl;
  /* WS-1d 2026-11-04 (Travis, from his phone): the layers panel used to
     sit permanently open over the map (collapsed:false) — on a phone it
     covered most of the map with no way to shrink it away. Now the panel
     starts collapsed everywhere: on desktop it expands on hover
     (Leaflet's standard pattern), on touch a tap on the layer button
     opens it, tapping the map closes it, and tapping the button while
     it is open closes it too (Leaflet's own touch handler only ever
     expands, so the close half is wired here, capture-phase, and keeps
     the event from re-opening it). Mobile sizing caps are in style.css:
     ≤70vw wide, max-height with internal scroll, compact rows. */
  try {
    map.on('click', () => { if (layersCtl && layersCtl.collapse) layersCtl.collapse(); });
    const ctlBox = layersCtl && layersCtl.getContainer ? layersCtl.getContainer() : null;
    /* The Leaflet map click above does not fire when the tap lands on a
       marker (markers don't bubble their click to the map by default,
       and Leaflet stops marker click events from bubbling in the DOM
       too — a bubble-phase listener on the container never sees them;
       both failure modes were measured live). So the same close also
       listens on the map container in the CAPTURE phase: any tap inside
       the map that isn't on the layers control itself collapses the
       panel, whatever it lands on. */
    const mapEl = $('map');
    if (mapEl && mapEl.addEventListener) {
      mapEl.addEventListener('click', e => {
        if (ctlBox && ctlBox.contains && e.target && ctlBox.contains(e.target)) return;
        if (layersCtl && layersCtl.collapse) layersCtl.collapse();
      }, true);
    }
    const ctlLink = ctlBox && ctlBox.querySelector
      ? ctlBox.querySelector('.leaflet-control-layers-toggle') : null;
    if (ctlBox && ctlLink) {
      ctlLink.setAttribute('aria-label', 'Map layers, show or hide the layer list');
      ctlBox.addEventListener('click', e => {
        if (e.target === ctlLink
            && ctlBox.classList.contains('leaflet-control-layers-expanded')) {
          e.preventDefault();
          e.stopPropagation();
          layersCtl.collapse();
        }
      }, true);
    }
  } catch (e) { /* the panel still works Leaflet's way without the close wiring */ }
}

/* ---------- map toolbar: near me, town jumps, full screen ---------- */
let meMarker = null;
function initMapTools() {
  const townsWrap = $('map-towns');
  if (townsWrap) {
    TOWNS.forEach(t => {
      const b = document.createElement('button');
      b.className = 'map-town-chip';
      b.type = 'button';
      b.textContent = t.name;
      b.addEventListener('click', () => { if (map) map.flyTo([t.lat, t.lon], 12, { duration: 0.8 }); });
      townsWrap.appendChild(b);
    });
  }
  const nearBtn = $('map-near-btn');
  if (nearBtn) {
    nearBtn.addEventListener('click', () => {
      if (!map || !navigator.geolocation) return;
      nearBtn.textContent = 'Locating…';
      navigator.geolocation.getCurrentPosition(pos => {
        const lat = pos.coords.latitude, lon = pos.coords.longitude;
        if (meMarker) meMarker.remove();
        meMarker = bindCard(L.marker([lat, lon], { icon: emojiIcon('📍', 24) }).addTo(map),
          () => popCard('📍 ' + popStr('You are here', 'Estás aquí'),
            inBox(lat, lon)
              ? popStr('Inside the Columbia County box.', 'Dentro del área del condado de Columbia.')
              : popStr('Outside the Columbia County box, the county is the blue outline.', 'Fuera del área del condado, el condado es el contorno azul.'),
            [coordPair(lat, lon)]));
        map.flyTo([lat, lon], 12, { duration: 0.8 });
        // Open the popup once the flight lands — bindPopup alone leaves the
        // "You are here" answer hidden behind a second tap on the pin
        // (feature audit 2026-11-04: marker placed, popup never opened).
        setTimeout(() => { if (meMarker) { try { meMarker.openPopup(); } catch (e) { /* popup is a bonus */ } } }, 900);
        nearBtn.textContent = '📍 Near me';
      }, () => {
        nearBtn.textContent = '📍 Location unavailable';
        setTimeout(() => { nearBtn.textContent = '📍 Near me'; }, 3000);
      }, { timeout: 8000 });
    });
  }
  const fullBtn = $('map-full-btn');
  if (fullBtn) {
    fullBtn.addEventListener('click', () => {
      const el = $('map');
      if (el && el.requestFullscreen) el.requestFullscreen().catch(() => {});
    });
  }
  document.addEventListener('fullscreenchange', () => {
    setTimeout(() => { if (map) map.invalidateSize(); }, 250);
  });
}

/* ---------- REDESIGN ITEM 2: hero status spots ----------
   Plain text links on the header photo (Bridge / Weather / Highway).
   Normal text color when clear; the .bad class turns the word red
   when it is not. Same live data that fed the old sticky pills. */
function setSpot(id, text, bad) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('bad', !!bad);
}

/* ---------- weather alerts (NWS) ---------- */
async function loadAlerts() {
  const body = $('alerts-body');
  try {
    const d = await getJSON(NWS_ALERTS_URL, { 'Accept': 'application/geo+json' });
    const feats = d.features || [];
    const banner = $('alert-banner');
    if (!feats.length) {
      body.innerHTML = '<p class="no-alerts">No active watches, warnings, or advisories for Columbia County right now.</p>';
      banner.hidden = true;
      setSpot('spot-weather', 'Weather clear', false);
    } else {
      const anyWarning = feats.some(f => /warning/i.test((f.properties || {}).event || ''));
      const topEv = (feats.find(f => /warning/i.test((f.properties || {}).event || '')) || feats[0]).properties.event;
      setSpot('spot-weather', topEv || (anyWarning ? 'Weather warning' : 'Weather advisory'), true);
      body.innerHTML = feats.map(f => {
        const p = f.properties || {};
        const sev = /warning/i.test(p.event || '') ? ' severe' : '';
        const when = p.ends ? ' · until ' + fmtDayTime(new Date(p.ends)) : '';
        return '<div class="alert-item' + sev + '"><h3>' + esc(p.event) + '</h3><p>'
          + esc(p.headline || p.areaDesc || '') + esc(when) + '</p></div>';
      }).join('');
      const first = feats[0].properties || {};
      banner.innerHTML = '<strong>' + esc(first.event) + ':</strong> ' + esc(first.headline || 'See Weather Alerts below.');
      banner.hidden = false;
    }
    setUpdated('alerts-updated');
  } catch (e) {
    body.innerHTML = '<p class="fallback">⚠️ Couldn\'t load alerts just now. Check the '
      + '<a href="https://www.weather.gov/pqr/" target="_blank" rel="noopener">National Weather Service</a> directly, and treat any severe weather as in effect until you confirm otherwise.</p>';
    setSpot('spot-weather', 'Weather alerts unavailable', true);
  }
}

/* ---------- forecast (NWS points → gridpoint forecast) ---------- */
const forecastUrlCache = {};
let currentTown = TOWNS[0];
/* v71 — one county-wide forecast: the St. Helens gridpoint stands
   in for all of Columbia County and the town picker is gone, so
   loadForecast always uses this town and labels read Columbia County. */
const COUNTY_TOWN = { name: 'Columbia County', lat: TOWNS[0].lat, lon: TOWNS[0].lon };

/* ---------- 7-day strip (top of the forecast card) ----------
   The same NWS gridpoint response the period list below uses carries
   14 periods — seven full days of day/night pairs. This groups them by
   calendar date into one column per day: weekday, a condition picture
   matched to the day's own shortForecast text, and the day's high/low.
   The icons live in img/wx/ as one matching illustrated set. */
function wxIconFor(text, windStr) {
  const s = (text || '').toLowerCase();
  const nums = (String(windStr || '').match(/\d+/g) || []).map(Number);
  const windMax = nums.length ? Math.max.apply(null, nums) : 0;
  if (/thunder|t-storm/.test(s)) return ['wx-storm', 'Thunderstorms'];
  if (/snow|flurr/.test(s)) return ['wx-snow', 'Snow'];
  if (/rain|shower|drizzle/.test(s)) return ['wx-rain', 'Rain'];
  if (/fog|mist/.test(s)) return ['wx-fog', 'Fog'];
  if (/windy/.test(s) || windMax >= 25) return ['wx-wind', 'Windy'];
  if (/partly/.test(s)) return ['wx-partly', 'Partly cloudy'];
  if (/sunny|clear|fair/.test(s)) return ['wx-sunny', 'Sunny'];
  return ['wx-cloudy', 'Cloudy'];
}
function wxBuildWeek(periods) {
  const days = [];
  const byKey = {};
  (periods || []).forEach(p => {
    const d = new Date(p.startTime);
    if (isNaN(d)) return;
    const key = d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
    if (!byKey[key]) { byKey[key] = { date: d, hi: null, lo: null, dayText: '', nightText: '', wind: '', pop: null }; days.push(byKey[key]); }
    const day = byKey[key];
    if (p.isDaytime) { day.hi = p.temperature; day.dayText = p.shortForecast || ''; day.wind = p.windSpeed || day.wind; }
    else { day.lo = p.temperature; day.nightText = p.shortForecast || ''; if (!day.wind) day.wind = p.windSpeed || ''; }
    const pv = p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value;
    if (pv != null && (day.pop == null || pv > day.pop)) day.pop = pv;
  });
  return days.slice(0, 7);
}
function renderWeekStrip(periods) {
  const el = $('forecast-week');
  if (!el) return;
  const days = wxBuildWeek(periods);
  if (!days.length) { el.innerHTML = ''; return; }
  const dowNames = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  el.innerHTML = days.map((d, i) => {
    const cond = d.dayText || d.nightText;
    const icon = wxIconFor(cond, d.wind);
    const dow = i === 0 ? 'Today' : dowNames[d.date.getDay()];
    const hi = d.hi != null ? d.hi + '°' : '–';
    const lo = d.lo != null ? d.lo + '°' : '–';
    const pop = d.pop != null && d.pop > 0 ? '💧 ' + Math.round(d.pop) + '%' : '';
    return '<div class="wx-day' + (i === 0 ? ' wx-today' : '') + '">'
      + '<span class="wx-temps"><strong class="wx-hi">' + hi + '</strong><span class="wx-lo">' + lo + '</span></span>'
      + '<img class="wx-ico" src="img/wx/' + icon[0] + '.png" alt="' + esc(icon[1]) + '" title="' + esc(cond) + '" loading="lazy" decoding="async">'
      + '<span class="wx-pop">' + pop + '</span>'
      + '<span class="wx-dow">' + dow + '</span></div>';
  }).join('');
}
/* Round 2 (F1): grab-and-pull drag scrolling for the pill strip —
   a desktop mouse has no swipe, so wherever the strip overflows it
   can be dragged sideways instead. Delegated on the document so the
   pinned copy of the strip gets it too; touch keeps native swipe. */
(function () {
  let drag = null;
  document.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse') return;
    const strip = e.target && e.target.closest ? e.target.closest('.forecast-week') : null;
    if (!strip || strip.scrollWidth <= strip.clientWidth + 2) return;
    drag = { strip, x: e.clientX, left: strip.scrollLeft, moved: false };
  });
  document.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 4) return;
    drag.moved = true;
    drag.strip.classList.add('dragging');
    drag.strip.scrollLeft = drag.left - dx;
    e.preventDefault();
  });
  const endDrag = () => {
    if (drag) drag.strip.classList.remove('dragging');
    drag = null;
  };
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);
})();
async function loadForecast(town) {
  town = COUNTY_TOWN; /* v71: county-wide only — no town picker */
  currentTown = town;
  document.querySelectorAll('.town-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.town === town.name);
    if (b.setAttribute) b.setAttribute('aria-pressed', b.dataset.town === town.name ? 'true' : 'false');
  });
  const body = $('forecast-body');
  body.innerHTML = '<p class="loading">Loading forecast for ' + esc(town.name) + '…</p>';
  try {
    if (!forecastUrlCache[town.name]) {
      const pts = await getJSON('https://api.weather.gov/points/'
        + town.lat.toFixed(4) + ',' + town.lon.toFixed(4));
      forecastUrlCache[town.name] = pts.properties.forecast;
    }
    const fc = await getJSON(forecastUrlCache[town.name]);
    renderWeekStrip(fc.properties.periods || []);
    const periods = (fc.properties.periods || []).slice(0, 6);
    body.innerHTML = '<div class="forecast-periods">' + periods.map(p =>
      '<div class="period"><h4>' + esc(p.name) + '</h4>'
      + '<span class="temp">' + p.temperature + '°' + esc(p.temperatureUnit) + '</span>'
      + '<p>' + esc(p.shortForecast) + '</p>'
      + '<p>Wind ' + esc(p.windSpeed) + ' ' + esc(p.windDirection)
      + (p.windGust && /\d/.test(p.windGust) ? ' · Gusts ' + esc(p.windGust) : '')
      + (p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value != null
          ? ' · Rain ' + p.probabilityOfPrecipitation.value + '%' : '')
      + '</p></div>').join('') + '</div>';
    setUpdated('forecast-updated');
  } catch (e) {
    const wk = $('forecast-week');
    if (wk) wk.innerHTML = '';
    body.innerHTML = '<p class="fallback">⚠️ Forecast unavailable right now. See '
      + '<a href="https://forecast.weather.gov/MapClick.php?lat=' + town.lat + '&lon=' + town.lon
      + '" target="_blank" rel="noopener">weather.gov for ' + esc(town.name) + '</a>.</p>';
  }
}

/* ---------- river levels (USGS NWIS) ---------- */
async function loadRivers() {
  const body = $('rivers-body');
  try {
    const d = await getJSON(USGS_IV_URL);
    const bySite = {};
    (d.value.timeSeries || []).forEach(ts => {
      const code = ts.sourceInfo.siteCode[0].value;
      const varCode = ts.variable.variableCode[0].value;
      const vals = (ts.values[0] && ts.values[0].value) || [];
      if (!vals.length) return;
      const clean = vals.filter(v => v.value !== '-999999');
      if (!clean.length) return;
      const last = clean[clean.length - 1];
      bySite[code] = bySite[code] || {};
      if (varCode === '00065') {
        bySite[code].height = parseFloat(last.value);
        bySite[code].time = new Date(last.dateTime);
        // value closest to 24h before the latest reading (same tide phase on the Columbia)
        const target = bySite[code].time.getTime() - 24 * 3600 * 1000;
        let best = clean[0], bd = Infinity;
        clean.forEach(v => {
          const dd = Math.abs(new Date(v.dateTime).getTime() - target);
          if (dd < bd) { bd = dd; best = v; }
        });
        bySite[code].height24 = parseFloat(best.value);
        bySite[code].series = clean
          .filter((v, i) => i % 4 === 0 || i === clean.length - 1)
          .map(v => ({ t: new Date(v.dateTime).getTime(), v: parseFloat(v.value) }));
      }
      if (varCode === '00060') bySite[code].flow = parseFloat(last.value);
    });
    GAUGES.forEach(g => { if (bySite[g.site]) GAUGE_READINGS[g.site] = bySite[g.site]; });
    const rows = GAUGES.map(g => {
      const s = bySite[g.site];
      if (!s || s.height == null) {
        return '<div class="river-row"><div><div class="river-name">' + esc(g.label) + '</div>'
          + '<div class="river-sub">' + esc(g.sub) + '</div></div>'
          + '<div class="river-nums"><span class="river-sub">no reading right now</span></div></div>';
      }
      let trend = '<span class="trend-flat">→ steady vs 24 hrs ago</span>';
      if (s.height24 != null) {
        const delta = s.height - s.height24;
        if (delta > 0.05) trend = '<span class="trend-up">▲ ' + num(delta, 2) + ' ft vs 24 hrs ago</span>';
        else if (delta < -0.05) trend = '<span class="trend-down">▼ ' + num(Math.abs(delta), 2) + ' ft vs 24 hrs ago</span>';
      }
      let spark = '';
      if (s.series && s.series.length > 3) {
        const vals = s.series.map(p => p.v);
        const lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
        const range = (hi - lo) || 1;
        const pts = s.series.map((p, i) =>
          (i / (s.series.length - 1) * 260).toFixed(1) + ',' + (42 - ((p.v - lo) / range) * 38).toFixed(1)
        ).join(' ');
        const rising = (vals[vals.length - 1] - vals[0]) > 0.5;
        const stroke = rising ? '#fbbf24' : '#53c7de';
        spark = '<div class="river-spark"><svg viewBox="0 0 260 46" preserveAspectRatio="none" role="img" aria-label="River height, last 48 hours">'
          + '<polygon points="0,46 ' + pts + ' 260,46" fill="' + stroke + '" opacity="0.13"></polygon>'
          + '<polyline points="' + pts + '" fill="none" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"></polyline></svg>'
          + '<div class="river-spark-cap">Last 48 hrs · low ' + num(lo, 2) + ' ft · high ' + num(hi, 2) + ' ft'
          + (rising ? ' · <span class="trend-up">rising over the window</span>' : '') + '</div></div>';
      }
      return '<div class="river-row"><div><div class="river-name">' + esc(g.label) + '</div>'
        + '<div class="river-sub">' + esc(g.sub) + ' · read ' + ago(s.time) + '</div>'
        + '<div class="river-sub">' + trend + '</div></div>'
        + '<div class="river-nums"><div class="big">' + num(s.height, 2) + ' ft</div>'
        + '<div class="river-sub">' + (s.flow != null ? num(s.flow, s.flow < 100 ? 1 : 0) + ' cfs flow' : '') + '</div></div>'
        + spark + '</div>';
    }).join('');
    body.innerHTML = rows;
    setUpdated('rivers-updated');
  } catch (e) {
    body.innerHTML = '<p class="fallback">⚠️ Couldn\'t load gauge readings just now. See '
      + '<a href="https://waterdata.usgs.gov/" target="_blank" rel="noopener">USGS Water Data</a> for the latest.</p>';
  }
}

/* ---------- earthquakes (USGS FDSN) ---------- */
async function loadQuakes() {
  const body = $('quakes-body');
  try {
    const d = await getJSON(quakeUrl());
    const feats = (d.features || []).slice(0, 8);
    if (quakeLayer) {
      quakeLayer.clearLayers();
      (d.features || []).forEach(f => {
        const c = f.geometry.coordinates, p = f.properties;
        bindCard(
          L.circleMarker([c[1], c[0]], {
            radius: Math.max(4, p.mag * 2.4), color: '#7f1d1d', weight: 1,
            fillColor: '#f87171', fillOpacity: 0.75
          }).addTo(quakeLayer),
          () => quakeCard(f),
          'M' + num(p.mag, 1) + ', ' + (p.place || ''));
      });
    }
    body.innerHTML = feats.length ? feats.map(f => {
      const p = f.properties;
      return '<div class="quake-row"><div class="quake-mag' + (p.mag >= 2.5 ? ' hot' : '') + '">'
        + num(p.mag, 1) + '</div><div><div class="quake-place">' + esc(p.place) + '</div>'
        + '<div class="quake-time">' + fmtDayTime(new Date(p.time)) + ' · ' + ago(new Date(p.time)) + '</div></div></div>';
    }).join('') : '<p class="no-alerts">✅ No earthquakes M1+ recorded in the region in the last 30 days.</p>';
    setUpdated('quakes-updated');
  } catch (e) {
    body.innerHTML = '<p class="fallback">⚠️ Couldn\'t load earthquake data just now. See '
      + '<a href="https://earthquake.usgs.gov/earthquakes/map/" target="_blank" rel="noopener">USGS Latest Earthquakes</a>.</p>';
  }
}

/* ---------- wildfires (NIFC WFIGS, live from browser) ---------- */
async function loadFires() {
  const body = $('fires-body');
  try {
    const [pts, per] = await Promise.all([
      getJSON(WFIGS_POINTS_URL).catch(() => null),
      getJSON(WFIGS_PERIM_URL).catch(() => null)
    ]);
    const feats = (pts && pts.features) || [];
    if (fireLayer) {
      fireLayer.clearLayers();
      if (per && per.features && per.features.length) {
        L.geoJSON(per, {
          style: { color: '#f97316', weight: 2, fillColor: '#f97316', fillOpacity: 0.25 },
          onEachFeature: (feat, layer) => {
            const p = feat.properties || {};
            let center = null;
            try {
              let ring = null;
              if (feat.geometry && feat.geometry.type === 'Polygon') ring = feat.geometry.coordinates[0];
              else if (feat.geometry && feat.geometry.type === 'MultiPolygon') ring = feat.geometry.coordinates[0][0];
              if (ring && ring.length) {
                let la = 0, lo = 0;
                ring.forEach(pt => { lo += pt[0]; la += pt[1]; });
                center = coordPair(la / ring.length, lo / ring.length,
                  popStr('Perimeter center (approx.)', 'Centro del perímetro (aprox.)'));
              }
            } catch (e) { /* center row is a bonus; the card stands without it */ }
            bindCard(layer, () => popCard('🔥 ' + esc(p.poly_IncidentName || popStr('Wildfire perimeter', 'Perímetro del incendio')),
              popStr('Reported fire perimeter, tap the 🔥 point for the incident card', 'Perímetro reportado, toque el punto 🔥 para la ficha del incidente'),
              [
                p.attr_PercentContained != null ? [popStr('Contained', 'Contenido'), num(p.attr_PercentContained, 0) + '%'] : null,
                p.poly_GISAcres != null ? [popStr('Size', 'Tamaño'), num(p.poly_GISAcres, 0) + ' acres'] : null,
                p.poly_DateCurrent ? [popStr('Perimeter updated', 'Perímetro actualizado'), fmtDay(new Date(p.poly_DateCurrent))] : null,
                center
              ], 'NIFC WFIGS'),
              p.poly_IncidentName || null);
          }
        }).addTo(fireLayer);
      }
      // Incident points: the 🔥 dots themselves get full cards (v91) —
      // before, the points feed only fed the list and the map showed
      // bare perimeters with nothing to tap for details.
      feats.forEach(f => {
        const c = f.geometry && f.geometry.coordinates;
        if (!c) return;
        bindCard(
          L.marker([c[1], c[0]], { icon: emojiIcon('🔥', 22) }).addTo(fireLayer),
          () => fireCard(f),
          (f.properties && f.properties.IncidentName) || null);
      });
    }
    if (!pts) throw new Error('points feed failed');
    body.innerHTML = feats.length ? feats.map(f => {
      const p = f.properties || {};
      const size = p.IncidentSize != null ? num(p.IncidentSize, 0) + ' acres' : 'size not yet reported';
      const cont = p.PercentContained != null ? p.PercentContained + '% contained' : 'containment not yet reported';
      return '<div class="fire-row"><div class="fire-name">🔥 ' + esc(p.IncidentName || 'Unnamed incident') + '</div>'
        + '<div class="fire-sub">' + esc(size) + ' · ' + esc(cont) + '</div></div>';
    }).join('') : '<p class="no-alerts">✅ No active wildfire incidents reported in or near Columbia County right now.</p>';
    setUpdated('fires-updated');
  } catch (e) {
    body.innerHTML = '<p class="fallback">⚠️ Couldn\'t load wildfire data just now. See '
      + '<a href="https://inciweb.wildfire.gov/" target="_blank" rel="noopener">InciWeb</a> for official incident information.</p>';
  }
}

/* ---------- sky: aircraft (fetcher snapshot) + ISS ---------- */
let skyCache = null;
let currentSkyFilter = 'all';
function drawSkyMarkers(list) {
  if (!aircraftLayer) return;
  aircraftLayer.clearLayers();
  const fetchedAt = skyCache && skyCache.fetchedAt;
  list.forEach(a => {
    if (a.lat == null || a.lon == null) return;
    const rot = a.track != null ? ' style="display:inline-block;transform:rotate(' + (Number(a.track) - 45) + 'deg)"' : '';
    bindCard(
      L.marker([a.lat, a.lon], {
        icon: L.divIcon({ className: 'emoji-pin plane-pin', html: '<span' + rot + '>✈️</span>', iconSize: [20, 20], iconAnchor: [10, 10] })
      }).addTo(aircraftLayer),
      () => aircraftCard(a, fetchedAt),
      a.callsign || a.hex || null);
  });
}
function renderSkyList() {
  const body = $('sky-body');
  if (!skyCache) return;
  const list = skyCache.list, sourceLabel = skyCache.sourceLabel;
  if (!list.length) {
    body.innerHTML = '<p class="no-alerts">No aircraft inside the county box at the last reading, normal for a rural county; Portland traffic passes just south and east.</p>';
    return;
  }
  let shown, sortFn;
  if (currentSkyFilter === 'low') {
    shown = list.filter(a => a.alt_ft !== 'ground' && a.alt_ft != null && Number(a.alt_ft) < 10000);
    sortFn = (x, y) => (Number(x.alt_ft) || 0) - (Number(y.alt_ft) || 0);
  } else if (currentSkyFilter === 'ground') {
    shown = list.filter(a => a.alt_ft === 'ground');
    sortFn = () => 0;
  } else {
    shown = list.slice();
    sortFn = (x, y) => (Number(y.alt_ft) || 0) - (Number(x.alt_ft) || 0);
  }
  if (!shown.length) {
    body.innerHTML = '<p class="sky-count"><strong>' + list.length + '</strong> aircraft over the county <span class="river-sub">(' + esc(sourceLabel) + ')</span></p>'
      + '<p class="no-alerts">' + (currentSkyFilter === 'low'
        ? 'Nothing low and local right now, everything overhead is cruise traffic passing through.'
        : 'Nothing on the ground at a county strip right now.') + '</p>';
    return;
  }
  const sorted = shown.sort(sortFn);
  body.innerHTML = '<p class="sky-count"><strong>' + list.length + '</strong> aircraft over the county <span class="river-sub">(' + esc(sourceLabel) + ' · refreshes every 45 sec)</span></p>'
    + sorted.slice(0, 8).map(a =>
      '<div class="sky-row"><span class="sky-cs">' + esc(a.callsign || a.hex || '—') + '</span>'
      + '<span class="sky-meta">' + esc(a.type || '') + '</span>'
      + '<span class="sky-alt">' + (a.alt_ft === 'ground' ? 'ground' : (a.alt_ft != null ? num(a.alt_ft, 0) + ' ft' : '')) + '</span></div>'
    ).join('');
}
function renderAircraft(list, sourceLabel, fetchedAt) {
  skyCache = { list: list, sourceLabel: sourceLabel, fetchedAt: fetchedAt };
  drawSkyMarkers(list);
  renderSkyList();
}
function initSkyFilters() {
  const wrap = $('sky-filters');
  if (!wrap) return;
  wrap.querySelectorAll('.sky-filter-btn').forEach(b => {
    b.addEventListener('click', () => {
      currentSkyFilter = b.dataset.skyfilter;
      wrap.querySelectorAll('.sky-filter-btn').forEach(x => {
        x.classList.toggle('active', x === b);
        if (x.setAttribute) x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
      });
      renderSkyList();
    });
  });
}
async function loadAircraft() {
  // Snapshot only — the fetcher collects ADS-B and publishes data/aircraft.json.
  // The browser used to try adsb.fi direct first, but their API sends no CORS
  // headers, so every load burned failed fetches and sat on the "Loading…"
  // state for seconds before falling back to this same snapshot. Removed
  // 2026-11-09 (v54, full-audit defect); the snapshot is the one data route.
  try {
    const snap = await getSnapshot('aircraft.json');
    renderAircraft(snap.aircraft || [], 'ADS-B snapshot', snap.fetched_at);
    setSnapUpdated('sky-updated', snap.fetched_at);
  } catch (e) {
    $('sky-body').innerHTML = '<p class="fallback">⚠️ Aircraft data unavailable right now.</p>';
  }
}
async function loadISS() {
  const body = $('iss-body');
  try {
    const d = await getJSON(ISS_URL);
    const lat = Number(d.latitude), lon = Number(d.longitude);
    if (issLayer) {
      issLayer.clearLayers();
      issMarker = bindCard(L.marker([lat, lon], { icon: emojiIcon('🛰️', 24) }).addTo(issLayer),
        () => issCard(d, lat, lon), 'ISS');
    }
    const here = inBox(lat, lon);
    body.innerHTML = '<p>🛰️ <strong>ISS</strong> is currently over <strong>'
      + num(Math.abs(lat), 1) + '° ' + (lat >= 0 ? 'N' : 'S') + ', '
      + num(Math.abs(lon), 1) + '° ' + (lon >= 0 ? 'E' : 'W') + '</strong>'
      + (here ? ', <strong>that\'s over Columbia County right now.</strong> Look up!'
              : ', not over the county at the moment; it circles the Earth every ~93 minutes.')
      + '</p>';
  } catch (e) {
    body.innerHTML = '<p class="fallback">ISS position unavailable right now.</p>';
  }
}

/* ---------- incident rows: what / why / since when / source ----------
   (build batch 2026-11-04, research ADD 2: WSDOT's most-quoted complaint
   is a red road with no reason why — every incident row here carries its
   place, its impact, when ODOT first reported it, and its source.) */
function incidentRow(i) {
  const meta = [];
  if (i.place) meta.push(i.place);
  else if (i.route) meta.push(i.route);
  if (i.impact) meta.push(i.impact);
  if (i.start) {
    const sd = new Date(i.start);
    if (!isNaN(sd)) meta.push('since ' + fmtDayTime(sd));
  }
  meta.push('Source: ' + (i.source || 'ODOT TripCheck'));
  return '<div class="incident-row"><strong>' + esc(i.title) + '</strong>'
    + (i.route ? ' <span class="river-sub">' + esc(i.route) + '</span>' : '')
    + (i.desc ? '<p>' + esc(i.desc) + '</p>' : '')
    + '<div class="incident-meta">' + esc(meta.join(' · ')) + '</div></div>';
}

/* ---------- incident cards (v76 — Travis approved the preview) ----------
   The ODOT list was one long wall of text inside the Roads card. Each
   incident is now its own glass card standing on the page background,
   collapsed to a route pill, the headline, and one compact meta line
   (place · impact); the full description, the since/source line and
   the project link live behind the tap. ODOT embeds a raw "Link to
   Additional Information: https://…" tail in the description —
   splitIncidentDesc pulls that URL out so it renders as one tidy link
   and never as body text. incidentRow above is NOT touched: the bridge box still renders with it. The expand
   control is a stacked double chevron with a tiny "See more" label
   under it (Travis: make it obvious the card opens); expanded, the
   chevrons flip and the label reads "See less" (ES: Ver más / Ver
   menos). The incidents block is its own pinnable unit (incidents-card
   in PIN_CARDS): initPins grows its 📌 button in the floating head,
   and the pinned copy carries the heading + the live alert cards. */
function splitIncidentDesc(desc) {
  let text = String(desc || '');
  let url = '';
  const m = text.match(/https?:\/\/[^\s<]+/);
  if (m) {
    url = m[0].replace(/[).,;]+$/, '');
    text = text.replace(/Link to Additional Information:\s*/i, ' ').replace(m[0], ' ');
  }
  return { text: text.replace(/\s+/g, ' ').trim(), url };
}

function alertToggleLabel(open) {
  if (langCur === 'es') return open ? 'Ver menos' : 'Ver más';
  return open ? 'See less' : 'See more';
}

function incidentCard(i) {
  const parts = splitIncidentDesc(i.desc);
  const meta = [];
  if (i.place) meta.push(i.place);
  else if (i.route) meta.push(i.route);
  if (i.impact) meta.push(i.impact);
  const foot = [];
  if (i.start) {
    const sd = new Date(i.start);
    if (!isNaN(sd)) foot.push('since ' + fmtDayTime(sd));
  }
  foot.push('Source: ' + (i.source || 'ODOT TripCheck'));
  const srcName = /wsdot/i.test(i.source || '') ? 'WSDOT'
    : /odot/i.test(i.source || '') ? 'ODOT' : '';
  let h = '<article class="alert-card">'
    + '<button class="alert-head" type="button" aria-expanded="false">'
    + '<span class="alert-main">'
    + (i.route ? '<span class="route-pill">' + esc(i.route) + '</span>' : '')
    + '<span class="alert-title">' + esc(i.title) + '</span>'
    + (meta.length ? '<span class="alert-meta">' + esc(meta.join(' · ')) + '</span>' : '')
    + '</span>'
    + '<span class="alert-toggle">'
    + '<svg class="alert-chev" viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 4.5 12 11l7-6.5"/><path d="M5 12.5 12 19l7-6.5"/></svg>'
    + '<span class="alert-toggle-label">' + alertToggleLabel(false) + '</span>'
    + '</span>'
    + '</button>'
    + '<div class="alert-more"><div class="alert-more-in"><div class="alert-body">';
  if (parts.text) h += '<p class="alert-desc">' + esc(parts.text) + '</p>';
  h += '<div class="alert-foot">' + esc(foot.join(' · ')) + '</div>';
  if (parts.url) {
    h += '<a class="alert-link" href="' + esc(parts.url) + '" target="_blank" rel="noopener">More info'
      + (srcName ? ' from ' + srcName : '') + ' →</a>';
  }
  h += '</div></div></div></article>';
  return h;
}

function wireAlertCards(root) {
  if (!root) return;
  root.querySelectorAll('.alert-head').forEach(btn => {
    btn.addEventListener('click', () => {
      const card = btn.closest('.alert-card');
      if (!card) return;
      const open = card.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      const lbl = card.querySelector('.alert-toggle-label');
      if (lbl) lbl.textContent = alertToggleLabel(open);
    });
  });
}

/* ---------- freshness board collapse (batch Nov 15, item 14) ----------
   The per-source list tucks behind the little double-chevron in the
   corner of the freshness card. Wired by delegation on document so the
   original card and any pinned copy behave the same way. */
document.addEventListener('click', e => {
  const btn = e.target && e.target.closest ? e.target.closest('.fresh-toggle') : null;
  if (!btn) return;
  const card = btn.closest('.freshness-card');
  if (!card) return;
  const open = card.classList.toggle('open');
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  const lbl = btn.querySelector('.fresh-toggle-label');
  if (lbl) lbl.textContent = alertToggleLabel(open);
});

/* ---------- My Route camera strip (build batch 2026-11-04, ADD 1 / R3) ----------
   The most-loved pattern in the DOT-app reviews is cameras grouped by
   route; CCL already had them on the map and in one flat list — this
   strip puts the commute corridors' stills in driving order, so the
   morning check is one horizontal sweep instead of 37 thumbnails. */
function renderMyRoute(camerasSnap) {
  const el = $('myroute-body');
  if (!el) return;
  const cams = (camerasSnap && camerasSnap.cameras) || [];
  if (!cams.length) {
    el.innerHTML = '<p class="status-note">📷 Route cameras arrive with the ODOT camera snapshot.</p>';
    return;
  }
  const bust = encodeURIComponent((camerasSnap && camerasSnap.fetched_at) || 'live');
  const src = u => esc(u + (u.indexOf('?') >= 0 ? '&' : '?') + 'snap=' + bust);
  const groups = [
    { label: 'US-30 northwest: St. Helens → Rainier → the Lewis & Clark Bridge',
      list: cams.filter(c => c.route === 'US30' && c.lon != null && c.lon <= -122.90)
                .sort((a, b) => b.lon - a.lon) },
    { label: 'US-30 southeast: St. Johns Bridge & the Portland end',
      list: cams.filter(c => c.route === 'US30' && c.lon != null && c.lon > -122.90)
                .sort((a, b) => b.lat - a.lat) },
    { label: 'Cornelius Pass Rd (OR-127), the ridge detour',
      list: cams.filter(c => c.route === 'OR127')
                .sort((a, b) => a.name.localeCompare(b.name)) }
  ].filter(g => g.list.length);
  if (!groups.length) {
    el.innerHTML = '<p class="status-note">No corridor cameras in the latest snapshot.</p>';
    return;
  }
  el.innerHTML = groups.map(g =>
    '<div class="route-group"><div class="route-group-name">' + esc(g.label) + '</div>'
    + '<div class="route-strip">' + g.list.map(c =>
        '<figure class="camera-fig">'
        + (c.image_url ? '<img loading="lazy" src="' + src(c.image_url) + '" alt="Road camera: ' + esc(c.name) + '" onerror="this.parentNode.classList.add(\'cam-dead\');this.remove();">' : '')
        + '<figcaption>' + esc(c.name) + '</figcaption></figure>').join('')
    + '</div></div>').join('');
}

/* v100: one short reason phrase from a WSDOT headline — drops the
   schedule tail ("beginning at ...", "until further notice") and the
   ", use caution ..." advisory tail, then caps at a word boundary.
   Prefix-only shortening: it never rewords the source, so the phrase
   can't drift from what WSDOT actually said. */
function bridgeWhy(text) {
  let t = (text || '').replace(/\s+/g, ' ').trim();
  t = t.replace(/\s+beginning at\b.*$/i, '');
  t = t.replace(/,?\s*use caution\b.*$/i, '');
  t = t.replace(/\s+until further notice\.?$/i, '');
  t = t.replace(/[\s,;:.]+$/, '');
  if (t.length > 120) {
    const cut = t.slice(0, 120), sp = cut.lastIndexOf(' ');
    t = (sp > 60 ? cut.slice(0, sp) : cut) + '…';
  }
  return t;
}
/* ---------- snapshot: roads + bridge + cameras ---------- */
function renderRoads(roads, camerasSnap) {
  setSnapUpdated('roads-updated', roads.fetched_at);
  // Bridge block
  const b = roads.bridge || {};
  const bEl = $('bridge-body');
  const icon = { clear: 'icon-check', work: 'icon-alert', alert: 'icon-block', unknown: 'icon-unknown' }[b.status] || 'icon-unknown';
  let bh = '<div class="bridge-box bridge-' + esc(b.status || 'unknown') + '">'
    + '<div class="bridge-title"><img class="inc-ico" src="img/icons/' + icon + '.png" alt="" aria-hidden="true"> Lewis &amp; Clark Bridge, '
    + ({ clear: 'no alerts', work: 'work scheduled', alert: 'ALERT posted', unknown: 'status unknown' }[b.status] || 'status unknown')
    + '</div>';
  /* v100: one glanceable why-line at the top of the card — the first
     alert's (or work zone's) reason, shortened by bridgeWhy, plus a
     "+N more" count, so a visitor no longer has to scroll and piece
     together what happened on the bridge. The WSDOT bridge feed
     carries no delay field, so no delay is shown or invented here. */
  const bAlerts = b.alerts || [], bZones = b.work_zones || [];
  const whySrc = bAlerts.length ? (bAlerts[0].title || bAlerts[0].desc || '')
    : bZones.length ? (bZones[0].description || '') : '';
  const whyN = bAlerts.length ? bAlerts.length + bZones.length : bZones.length;
  const why = bridgeWhy(whySrc);
  if (why) {
    bh += '<p class="bridge-why">' + ''
      + esc(why) + (whyN > 1 ? ' · +' + (whyN - 1) + ' more' : '') + '</p>';
  } else {
    bh += '<p>' + esc(b.note || '') + '</p>';
  }
  (b.alerts || []).forEach(a => {
    /* v100: the fetcher's desc often repeats the title word for word —
       print it once, not twice. */
    const aT = (a.title || '').trim(), aD = (a.desc || '').trim();
    bh += '<div class="incident-row"><strong>' + esc(aT) + '</strong>'
      + (aD && aD !== aT ? '<p>' + esc(aD) + '</p>' : '') + '</div>';
  });
  (b.work_zones || []).forEach(z => {
    bh += '<div class="incident-row"><strong><img class="inc-ico" src="img/icons/icon-alert.png" alt="" aria-hidden="true"> Work zone</strong>, ' + esc(z.description || (z.roads || []).join(', '))
      + (z.start ? '<p>' + esc(z.start) + (z.end ? ' → ' + esc(z.end) : '') + '</p>' : '')
      + '<div class="incident-meta">Source: WSDOT</div></div>';
  });
  bh += '</div>';
  bEl.innerHTML = bh;
  setSpot('spot-bridge', b.status === 'clear' ? 'Lewis & Clark Bridge clear' : 'Lewis & Clark Bridge not clear', b.status !== 'clear');
  /* Highway spot: any live ODOT incident on the US-30 corridor whose
     own title reports real impacts (the feed also carries "No traffic
     impacts" notices — those are not incidents) = not clear. */
  const hwBad = (roads.incidents || []).some(i => /^US30/.test(i.route || '')
    && !/no traffic impacts/i.test(i.title || ''));
  setSpot('spot-highway', hwBad ? 'Highway 30 not clear' : 'Highway 30 clear', hwBad);
  // ODOT incidents — scoped by the fetcher to the ones ODOT locates in
  // the county area (build batch 2026-11-04, research ADD 2 / R1: the
  // verdict and this list used to carry the whole statewide feed count).
  const iEl = $('incidents-body');
  const scEl = $('incidents-scope');
  const tc = (roads.sources || [])[0] || {};
  if ((roads.incidents || []).length) {
    /* v76: the scope note lives in the floating heading column (its
       own element, #incidents-scope), never in the list — the heading
       row's 📌 Pin button sits in its own flex space beside that
       column, so the note can never run under the button. The list
       itself is cards only. */
    if (scEl) {
      if (typeof roads.odot_active_statewide === 'number') {
        scEl.innerHTML = 'ODOT lists ' + roads.odot_active_statewide
          + ' active incidents across Oregon right now, these ' + roads.incidents.length
          + ' are the ones it locates in the county &amp; commute corridors.';
        scEl.hidden = false;
      } else {
        scEl.innerHTML = '';
        scEl.hidden = true;
      }
    }
    iEl.innerHTML = roads.incidents.map(incidentCard).join('');
    wireAlertCards(iEl); /* v76: chevron toggles on the incident cards */
  } else if (tc.status === 'ok') {
    if (scEl) { scEl.innerHTML = ''; scEl.hidden = true; }
    iEl.innerHTML = '<p class="no-alerts">✅ No ODOT incidents reported in the county area in the latest snapshot.</p>';
  } else {
    if (scEl) { scEl.innerHTML = ''; scEl.hidden = true; }
    iEl.innerHTML = '<p class="status-note">🛠️ The bridge status above and event/ferry panels are live now. ODOT\'s incident feed itself needs ODOT\'s free developer key added to our fetcher, the plumbing is built and waiting on that one signup (it\'s free; it just has to be done by a person). Until then, the snapshot above is WSDOT + county sources only for roads.</p>';
  }
  // Cameras — batch Nov 15 (item 9): the main grid keeps only the cameras
  // that matter to county drivers — US-30, Cornelius Pass (OR-127) and
  // OR-47 out of Vernonia (Stub Stewart) — and sorts the in-county
  // cameras first (stable sort: feed order is kept inside each group;
  // cameras without coordinates ride with the out-of-county group). The
  // cut is keyed to the route so it survives feed refreshes. My Route
  // below still reads the full snapshot; the map markers follow the grid.
  // REDESIGN ITEM 4l (Travis, 2026-11-20 23:06): I-5 is OUT entirely —
  // the Nov 15 build included the I-5 Columbia crossing and Travis has
  // reversed that: Columbia County corridors only, and any camera whose
  // name says I-5 / Interstate 5 is dropped even if its route key would
  // pass. And the grid shows the first SIX cameras only; the rest sit
  // behind a "See more cameras" expander.
  const cEl = $('cameras-body');
  const cams = (camerasSnap && camerasSnap.cameras) || [];
  const GRID_ROUTES = { US30: 1, OR127: 1, OR47: 1 };
  const gridCams = cams.filter(c => GRID_ROUTES[c.route] && !/\bI-?5\b|Interstate\s*5/i.test(c.name || ''))
    .sort((a, b) => (inBox(b.lat, b.lon) ? 1 : 0) - (inBox(a.lat, a.lon) ? 1 : 0));
  if (gridCams.length) {
    // TripCheck stills live at static URLs that update in place — without a
    // per-snapshot cache-buster, browsers/CDNs keep serving the first frame
    // they cached. Key the bust to this snapshot's fetched_at: a fresh
    // snapshot yields fresh stills, an unchanged one stays cached.
    const camBust = encodeURIComponent((camerasSnap && camerasSnap.fetched_at) || 'live');
    const camSrc = u => esc(u + (u.indexOf('?') >= 0 ? '&' : '?') + 'snap=' + camBust);
    const camFig = c =>
      '<figure class="camera-fig">'
      + (c.image_url ? '<img loading="lazy" src="' + camSrc(c.image_url) + '" alt="Road camera: ' + esc(c.name) + '" onerror="this.parentNode.classList.add(\'cam-dead\');this.remove();">' : '')
      + '<figcaption>' + esc(c.name) + (c.route ? ' · ' + esc(c.route) : '') + '</figcaption></figure>';
    const firstCams = gridCams.slice(0, 6), restCams = gridCams.slice(6);
    cEl.innerHTML = '<div class="camera-grid">' + firstCams.map(camFig).join('') + '</div>'
      + (restCams.length ? '<details class="cams-more"><summary>See more cameras (' + restCams.length + ' more)</summary><div class="camera-grid">' + restCams.map(camFig).join('') + '</div></details>' : '')
      + '<p class="card-note small">Camera stills are the latest snapshot frame; the fetcher refreshes the list every run.</p>';
    if (map && !renderRoads._camsDrawn) {
      renderRoads._camsDrawn = true;
      gridCams.forEach(c => {
        if (c.lat != null && c.lon != null) {
          bindCard(
            L.circleMarker([c.lat, c.lon], { radius: 4, color: '#0b1220', weight: 1, fillColor: '#f59e0b', fillOpacity: 0.9 }).addTo(map),
            () => cameraCard(c, camBust),
            c.name);
        }
      });
    }
  } else {
    cEl.innerHTML = '<p class="status-note">📷 Camera inventory arrives with the same free ODOT key as incidents, one signup unlocks both.</p>';
  }
  renderMyRoute(camerasSnap);
}
async function loadRoads() {
  try {
    const [roads, cams] = await Promise.all([
      getSnapshot('roads.json'),
      getSnapshot('cameras.json').catch(() => null)
    ]);
    renderRoads(roads, cams);
  } catch (e) {
    $('bridge-body').innerHTML = '<p class="fallback">⚠️ Road snapshot unavailable right now, check <a href="https://www.tripcheck.com/" target="_blank" rel="noopener">TripCheck</a> and <a href="https://wsdot.com/traffic/" target="_blank" rel="noopener">WSDOT</a> directly before you drive.</p>';
    $('incidents-body').innerHTML = '';
    const scElErr = $('incidents-scope');
    if (scElErr) { scElErr.innerHTML = ''; scElErr.hidden = true; }
    $('cameras-body').innerHTML = '';
    const mrEl = $('myroute-body');
    if (mrEl) mrEl.innerHTML = '';
  }
}

/* ---------- route-ahead forecast (build batch 2026-11-04, ADD 3) ----------
   An Oregon 511 reviewer asked for a route forecast to anticipate ice
   and snow; this is the commute-window version: the next 8 hourly NWS
   periods for the US-30 corridor towns plus the Portland end, with the
   hazards flagged in plain words. Keyless NWS, same pattern (and the
   same points->forecastHourly route) as the forecast card. */
const CORRIDOR_POINTS = [
  { name: 'Rainier', lat: 46.0890, lon: -122.9360 },
  { name: 'St. Helens', lat: 45.8595, lon: -122.8210 },
  { name: 'Scappoose', lat: 45.7407, lon: -122.8773 },
  { name: 'Portland end: St. Johns', lat: 45.5897, lon: -122.7730 }
];
const routeHourlyCache = {};
function wxFlags(periods) {
  const flags = [], seen = {};
  const push = t => { if (!seen[t]) { seen[t] = 1; flags.push(t); } };
  periods.forEach(p => {
    const s = (p.shortForecast || '').toLowerCase();
    const pop = p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value;
    if (/snow|flurr|squall/.test(s)) push('❄️ snow');
    if (/freezing|sleet|\bice\b|icy/.test(s) || (p.temperature <= 32 && pop != null && pop >= 30)) push('🧊 ice risk');
    if (/fog/.test(s)) push('🌫️ fog');
    if (/heavy rain|downpour/.test(s) || (pop != null && pop >= 80 && /rain/.test(s))) push('🌧️ heavy rain');
    if (/thunder/.test(s)) push('⛈️ thunderstorms');
  });
  return flags;
}
async function loadRouteAhead() {
  const body = $('routeahead-body');
  if (!body) return;
  const blocks = await Promise.all(CORRIDOR_POINTS.map(async pt => {
    try {
      if (!routeHourlyCache[pt.name]) {
        const pts = await getJSON('https://api.weather.gov/points/'
          + pt.lat.toFixed(4) + ',' + pt.lon.toFixed(4));
        routeHourlyCache[pt.name] = pts.properties.forecastHourly;
      }
      const fc = await getJSON(routeHourlyCache[pt.name]);
      const now = Date.now();
      const periods = (fc.properties.periods || [])
        .filter(p => new Date(p.endTime) > now).slice(0, 8);
      if (!periods.length) throw new Error('no hourly periods');
      const flags = wxFlags(periods);
      return '<div class="ra-town"><div class="ra-town-name">' + esc(pt.name) + '</div>'
        + '<div class="ra-strip">' + periods.map(p =>
            '<div class="ra-chip"><div class="ra-hour">' + esc(fmtTime(new Date(p.startTime))) + '</div>'
            + '<div class="ra-temp">' + p.temperature + '°' + esc(p.temperatureUnit) + '</div>'
            + '<div class="ra-wx">' + esc(p.shortForecast) + '</div>'
            + (p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value != null
                ? '<div class="ra-pop">💧 ' + p.probabilityOfPrecipitation.value + '%</div>' : '')
            + '</div>').join('') + '</div>'
        + (flags.length
            ? '<div class="ra-flags">Watch for: ' + esc(flags.join(' · ')) + '</div>'
            : '<div class="ra-flags ra-clear">Nothing flagged for ice, fog, or snow in this window.</div>')
        + '</div>';
    } catch (e) {
      return '<div class="ra-town"><div class="ra-town-name">' + esc(pt.name) + '</div>'
        + '<p class="fallback">Hourly forecast unavailable for this point right now.</p></div>';
    }
  }));
  body.innerHTML = blocks.join('');
}

/* ---------- Mt. Hood cameras (v85, Travis's change 2026-11-15) ----------
   The Bend run card is gone. In its place, one simple card: the two
   US-26 TripCheck cameras that show what Mt. Hood is doing right now —
   Government Camp (pid624, MP 54) and Blue Box Pass Summit (pid1919,
   MP 64), the high stretch over the mountain. The stills load straight
   from ODOT TripCheck — the same image URLs the fetcher snapshots
   carry — with a 10-minute cache-bust bucket, and the card re-renders
   on the same 10-minute beat the Bend run used. */
const MTHOOD_CAMS = [
  { name: 'Government Camp: US-26 at Timberline Hwy · MP 54', url: 'https://www.TripCheck.com/roadcams/cams/GovernmentCamp_pid624.jpg' },
  { name: 'Blue Box Pass Summit: US-26 · MP 64', url: 'https://www.TripCheck.com/roadcams/cams/Blue%20Box%20Pass_pid1919.JPG' }
];
function loadMtHood() {
  const body = $('mthood-body');
  if (!body) return;
  const bust = Math.floor(Date.now() / 600000);
  body.innerHTML = '<div class="mthood-featured">' + MTHOOD_CAMS.map(c =>
    '<figure class="camera-fig">'
    + '<img loading="lazy" src="' + c.url + '?snap=' + bust + '" alt="Mt. Hood camera: ' + esc(c.name) + '" onerror="this.parentNode.classList.add(\'cam-dead\');this.remove();">'
    + '<figcaption>' + esc(c.name) + '</figcaption></figure>').join('') + '</div>';
  setUpdated('mthood-updated');
}

/* ---------- fish counts + salmon tracker (2026-11-04) ----------
   Counts are facts: U.S. Army Corps of Engineers dam counts via the
   Fish Passage Center (latest day + season totals) and DART (the daily
   series), snapshotted by the fetcher into fish.json. The tracker is an
   estimation model built on those counts and nothing else: wave windows
   use the pace band the 2026 season itself measured (fish.json "model"
   carries the basis text the card prints), steelhead are never
   projected because their dam-to-dam travel failed that same check,
   and every projected element is worded as the estimate it is. */
const FISH_TOWNS = [
  { name: 'Clatskanie', rm: 49 }, { name: 'Rainier', rm: 67 },
  { name: 'Columbia City', rm: 82 }, { name: 'St. Helens', rm: 86 },
  { name: 'Scappoose', rm: 96 }
];
const DAY_MS = 86400000;
function isoDay(isoStr) {
  const p = String(isoStr).split('-');
  return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2], 12)); // UTC noon: PT-safe
}
function ptTodayDate() {
  const s = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit',
    day: '2-digit'
  }).format(new Date());
  return isoDay(s);
}
const fmtMD = d => new Intl.DateTimeFormat('en-US',
  { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(d);
function winText(a, b) {
  return fmtMD(a) === fmtMD(b) ? fmtMD(a) : fmtMD(a) + '–' + fmtMD(b);
}
const FISH_SP_LABEL = { chinook: 'Chinook', coho: 'Coho',
  steelhead: 'Steelhead', sockeye: 'Sockeye', chum: 'Chum' };
const spLabel = sp => sp === 'coho' ? 'coho' : 'Chinook';
function fishSeries(fish, damId, sp) {
  const daily = (fish.daily || {})[damId] || [];
  let rows = daily.filter(r => r[sp] != null)
    .map(r => [isoDay(r.date), r[sp]]);
  if (!rows.length) {
    const rec = ((fish.dams || {})[damId] || {}).recent_days || [];
    rows = rec.filter(r => (r.counts || {})[sp] != null)
      .map(r => [isoDay(r.date), r.counts[sp]]);
  }
  return rows.sort((a, b) => a[0] - b[0]);
}


/* ----- the counts card ----- */
function fishCountRows(counts) {
  const jackFor = { chinook: 'chinook_jack', coho: 'coho_jack' };
  return ['chinook', 'coho', 'steelhead', 'sockeye', 'chum']
    .filter(sp => counts && counts[sp] != null).map(sp => {
      const j = jackFor[sp] ? counts[jackFor[sp]] : null;
      return '<div class="fish-sp"><span class="fish-sp-name">'
        + FISH_SP_LABEL[sp] + '</span><span class="fish-sp-num">'
        + num(counts[sp]) + '</span>'
        + (j != null && j > 0
            ? '<span class="fish-sp-jack">+' + num(j) + ' jacks</span>' : '')
        + '</div>';
    }).join('');
}
function fishSeasonLine(ytd) {
  if (!ytd) return '';
  const parts = [];
  if (ytd.chinook != null) {
    let s = '<strong>' + num(ytd.chinook) + ' Chinook</strong>';
    const subs = [['fall_chinook', 'fall'], ['spring_chinook', 'spring'],
      ['summer_chinook', 'summer']]
      .filter(([k]) => ytd[k] != null && ytd[k] > 0);
    if (subs.length) {
      s += ' (' + subs.map(([k, l]) => num(ytd[k]) + ' ' + l).join(' · ')
        + ')';
    }
    parts.push(s);
  }
  if (ytd.coho != null) parts.push('<strong>' + num(ytd.coho) + ' coho</strong>');
  if (ytd.steelhead != null) {
    parts.push('<strong>' + num(ytd.steelhead) + ' steelhead</strong>');
  }
  if (ytd.sockeye != null) {
    parts.push('<strong>' + num(ytd.sockeye) + ' sockeye</strong>');
  }
  return parts.length
    ? '<p class="fish-season">Season so far at Bonneville: '
      + parts.join(' · ') + '.</p>'
    : '';
}
function fishLadderLine(fish) {
  const dams = fish.dams || {};
  const parts = [];
  ['TDA', 'JDA'].forEach(id => {
    const d = dams[id];
    if (!d || !d.counts) return;
    const bits = ['chinook', 'coho', 'steelhead']
      .filter(sp => d.counts[sp] != null)
      .map(sp => FISH_SP_LABEL[sp] + ' ' + num(d.counts[sp])).join(' · ');
    parts.push('<strong>' + esc(d.name.replace(' Dam', '')) + '</strong> ('
      + fmtMD(isoDay(d.latest_date)) + '): ' + bits);
  });
  if (!parts.length) return '';
  let lag = '';
  const bon = dams.BON || {}, tda = dams.TDA;
  if (bon.latest_date && tda && tda.latest_date
      && Math.round((isoDay(bon.latest_date) - isoDay(tda.latest_date))
        / DAY_MS) >= 2) {
    lag = ' The Dalles posts a few days behind Bonneville, its video'
      + ' counts are reviewed before they publish.';
  }
  return '<p class="fish-ladder">Up the ladder, ' + parts.join(' &nbsp;·&nbsp; ')
    + '.' + lag + '</p>';
}
const FISH_RUNS = [
  { name: 'Spring Chinook', win: 'Mar – Jun', sp: 'spring_chinook', months: [3, 4, 5, 6] },
  { name: 'Summer Chinook', win: 'mid-Jun – Jul', sp: 'summer_chinook', months: [6, 7] },
  { name: 'Sockeye', win: 'Jun – Jul', sp: 'sockeye', months: [6, 7] },
  { name: 'Fall Chinook', win: 'Aug – Oct', sp: 'fall_chinook', countSp: 'chinook', months: [8, 9, 10], timing: 'fall_chinook' },
  { name: 'Coho', win: 'Aug – Nov', sp: 'coho', months: [8, 9, 10, 11], timing: 'coho' },
  { name: 'Steelhead', win: 'summer + winter runs', sp: 'steelhead', months: [] }
];
function runState(run, fish, month) {
  const bon = (fish.dams || {}).BON || {};
  const ytd = bon.ytd || {};
  const counts = bon.counts || {};
  const latest = counts[run.countSp || run.sp];
  const latestTxt = latest != null && bon.latest_date
    ? num(latest) + ' counted ' + fmtMD(isoDay(bon.latest_date)) : null;
  const timing = run.timing && fish.timing && fish.timing.by_species
    ? fish.timing.by_species[run.timing] : null;
  if (run.sp === 'steelhead') {
    return 'Two runs a year (summer + winter), counted, not wave-tracked:'
      + ' their dam-to-dam travel was too erratic to project honestly'
      + ' (see the Tracker).'
      + (latestTxt ? ' Latest at Bonneville: ' + latestTxt + '.' : '');
  }
  if (run.months.indexOf(month) >= 0) {
    let s = 'In its typical window now.';
    if (timing) {
      s += ' In a typical year ~' + timing.pct_past_typical
        + '% of this run has passed Bonneville by now (' + timing.years + ').';
    }
    if (latestTxt) s += ' Latest at Bonneville: ' + latestTxt + '.';
    return s;
  }
  if (timing && latest != null && latest > 0) {
    return 'Winding down, in a typical year ~' + timing.pct_past_typical
      + '% of this run has passed Bonneville by now (' + timing.years
      + '), and the tail is still moving: ' + latestTxt + ' at Bonneville.';
  }
  if (ytd[run.sp] != null) {
    return 'Done for this year, ' + num(ytd[run.sp])
      + ' past Bonneville for the season.';
  }
  return 'Outside its typical window.';
}

/* ----- the tracker ----- */
function waveTownWindow(waveDate, rm, slow, fast) {
  const dist = 146 - rm;
  return [new Date(waveDate.getTime() - Math.ceil(dist / slow) * DAY_MS),
          new Date(waveDate.getTime() - Math.floor(dist / fast) * DAY_MS)];
}
function waveDamWindow(waveDate, damRm, slow, fast) {
  const dist = damRm - 146;
  return [new Date(waveDate.getTime() + Math.ceil(dist / fast) * DAY_MS),
          new Date(waveDate.getTime() + Math.ceil(dist / slow) * DAY_MS)];
}
/* ----- the likelihood surface: counted waves + run bodies, 5-mi bins -----
   Each bin's score is the strongest signal in it: a counted wave's kernel
   (crisp near its anchor dam, widening as it travels — uncertainty grows
   honestly) or an active run's body through the lower river. A bin with
   no signal stays gray: "the counts say nothing here," never "no fish." */
const HEAT_BIN_MI = 5, HEAT_MAX_RM = 230;
const HEAT_COLORS = ['#fdeeda', '#fbd9a8', '#f5b74d', '#ee8f2e', '#c2540a'];
const HEAT_WORDS = ['a few fish around', 'some fish moving through',
  'fish likely here', 'a strong push likely here',
  'hot, fish likely here now'];
function heatBucket(score) {
  if (!(score > 0.02)) return -1;
  return Math.min(4, Math.floor(score * 5));
}
const RUN_BASELINES = [
  { sp: 'spring_chinook', label: 'spring Chinook', div: 900, months: [3, 4, 5, 6] },
  { sp: 'summer_chinook', label: 'summer Chinook', div: 900, months: [6, 7] },
  { sp: 'sockeye', label: 'sockeye', div: 1600, months: [6, 7] },
  { sp: 'chinook', label: 'fall Chinook', div: 1200, months: [8, 9, 10, 11], timing: 'fall_chinook' },
  { sp: 'coho', label: 'coho', div: 450, months: [8, 9, 10, 11, 12], timing: 'coho' }
];
function runTrend(fish, sp) {
  const rows = fishSeries(fish, 'BON', sp);
  if (!rows.length) return null;
  const avg = a => a.reduce((s, r) => s + r[1], 0) / a.length;
  const a3 = avg(rows.slice(-3));
  const prev3 = rows.slice(-6, -3);
  let word = 'holding steady';
  if (prev3.length === 3) {
    const p3 = avg(prev3);
    if (p3 > 0 && a3 >= p3 * 1.25) word = 'building';
    else if (p3 > 0 && a3 <= p3 * 0.8) word = 'tapering off';
  }
  return { avg3: a3, latest: rows[rows.length - 1][1],
    latestDate: rows[rows.length - 1][0], word };
}
function heatModel(fish, dayOffset) {
  const nBins = HEAT_MAX_RM / HEAT_BIN_MI;
  const scores = new Array(nBins).fill(0);
  const target = new Date(ptTodayDate().getTime()
    + (dayOffset || 0) * DAY_MS);
  const month = target.getUTCMonth() + 1;
  const pace = (fish.model || {}).pace_mi_per_day || [13, 26];
  const mid = (pace[0] + pace[1]) / 2, spread = (pace[1] - pace[0]) / 2;
  (fish.waves || []).forEach(w => {
    const dt = Math.round((target - isoDay(w.date)) / DAY_MS);
    if (dt < 0) return;
    const center = 146 + mid * dt;
    const halfW = Math.max(9, spread * dt);
    const weight = Math.min(1, w.count / 2500);
    for (let i = 0; i < nBins; i++) {
      const rm = i * HEAT_BIN_MI + HEAT_BIN_MI / 2;
      const k = Math.max(0, 1 - Math.abs(rm - center) / halfW) * weight;
      if (k > scores[i]) scores[i] = k;
    }
  });
  const timing = (fish.timing || {}).by_species || {};
  const runs = [];
  RUN_BASELINES.forEach(rb => {
    if (rb.months.indexOf(month) < 0) return;
    const tr = runTrend(fish, rb.sp);
    if (!tr || tr.avg3 < 5) return;
    let inten = Math.min(0.8, tr.avg3 / rb.div);
    const t = rb.timing ? timing[rb.timing] : null;
    if (t && t.pct_past_typical >= 97) inten *= 0.5;
    else if (t && t.pct_past_typical >= 90) inten *= 0.75;
    if (inten <= 0.02) return;
    runs.push({ label: rb.label, sp: rb.sp, inten, trend: tr, timing: t });
    for (let i = 0; i < nBins; i++) {
      const rm = i * HEAT_BIN_MI + HEAT_BIN_MI / 2;
      let v = 0;
      if (rm >= 5 && rm <= 146) v = inten;
      else if (rm > 146 && rm <= 216) v = inten * 0.35;
      else if (rm < 5) v = inten * 0.5;
      if (v > scores[i]) scores[i] = v;
    }
  });
  runs.sort((a, b) => b.inten - a.inten);
  return {
    scores, runs, driver: runs.length ? runs[0] : null,
    homeScore(rm) {
      let sum = 0, n = 0;
      for (let i = 0; i < nBins; i++) {
        const c = i * HEAT_BIN_MI + HEAT_BIN_MI / 2;
        if (Math.abs(c - rm) <= 12) { sum += scores[i]; n++; }
      }
      return n ? sum / n : 0;
    }
  };
}
function verdictHTML(fish, model) {
  const townName = (homeTown && homeTown.name) || 'St. Helens';
  const tref = TOWN_RIVER[townName] || TOWN_RIVER['St. Helens'];
  const hs = model.homeScore(tref.rm);
  const rating = hs >= 0.45 ? 'GOOD' : hs >= 0.18 ? 'FAIR' : 'SLOW';
  const d = model.driver;
  let clause;
  if (d && rating !== 'SLOW') {
    clause = 'the ' + d.label + ' run is the story, ' + num(d.trend.latest)
      + ' counted at Bonneville on ' + fmtMD(d.trend.latestDate)
      + ', about ' + num(Math.round(d.trend.avg3)) + ' a day lately, '
      + d.trend.word + '.';
  } else if (d) {
    clause = 'very little is moving, the latest ' + d.label
      + ' count was ' + num(d.trend.latest) + ' at Bonneville on '
      + fmtMD(d.trend.latestDate) + '.';
  } else {
    clause = 'no run is moving right now that the dam counts can see.';
  }
  let html = '<div class="verdict"><span class="verdict-pill pill-'
    + rating.toLowerCase() + '">' + rating + '</span>'
    + '<p class="verdict-text">Fishing below <strong>' + esc(tref.at)
    + '</strong> today: ' + clause + '</p></div>';
  if (rating !== 'GOOD'
      && heatModel(fish, 1).homeScore(tref.rm) >= 0.45) {
    html += '<p class="verdict-tomorrow">Tomorrow looks better on your'
      + ' stretch, the same math puts it at GOOD.</p>';
  }
  return html;
}
function whyHTML(fish, model, slow, fast) {
  const bon = (fish.dams || {}).BON || {};
  const parts = [];
  if (bon.counts && bon.latest_date) {
    const bits = ['chinook', 'coho', 'steelhead']
      .filter(sp => bon.counts[sp] != null)
      .map(sp => num(bon.counts[sp]) + ' '
        + FISH_SP_LABEL[sp].toLowerCase());
    if (bits.length) {
      parts.push('On ' + fmtDay(isoDay(bon.latest_date))
        + ', Bonneville counted ' + bits.join(', ') + '.');
    }
  }
  const d = model.driver;
  if (d) {
    parts.push('The ' + d.label + ' run drives the call: about '
      + num(Math.round(d.trend.avg3))
      + ' a day over the last three counted days, ' + d.trend.word + '.');
    if (d.timing) {
      parts.push('Season clock: in a typical year ~'
        + d.timing.pct_past_typical + '% of the ' + d.label
        + ' run has passed Bonneville by now (' + d.timing.years + ').');
    }
  }
  const w = (fish.waves || [])[0];
  if (w) {
    const wd = isoDay(w.date);
    const sh = waveTownWindow(wd, 86, slow, fast);
    parts.push('The biggest recent surge: ' + num(w.count) + ' '
      + spLabel(w.species) + ' counted at Bonneville on ' + fmtDay(wd)
      + ', at the measured pace it passed St. Helens about '
      + winText(sh[0], sh[1]) + '.');
  }
  parts.push('The pace is measured, not guessed: in 2026\'s own counts,'
    + ' surges took about 2 days from Bonneville to The Dalles and 3 to'
    + ' John Day, inside the published 13–26 miles a day for Columbia'
    + ' Chinook.');
  let basis = '';
  const bm = fish.model || {};
  if (bm.basis) {
    basis = '<p>How these estimates are made: a “wave” is a day whose'
      + ' Bonneville count is at least twice the median of the 14 days'
      + ' before it, and at least 100 fish. ' + esc(bm.basis)
      + ' Positions are bands, never points, a real school spreads'
      + ' over miles and days.</p>';
  }
  return '<details class="why-box"><summary>Why this call?, the counts'
    + ' behind it</summary><p>This call is an estimate built from the'
    + ' dam counts on the card above, where the runs are, at the pace'
    + ' this year’s counts actually measured. Counted numbers are'
    + ' facts; positions and ratings are the honest math between'
    + ' them.</p><p>' + parts.join(' ') + '</p>' + basis + '</details>';
}
function renderSalmonLayer(model) {
  if (!salmonLayer || typeof L === 'undefined'
      || typeof salmonLayer.clearLayers !== 'function'
      || typeof L.polyline !== 'function') return;
  salmonLayer.clearLayers();
  for (let i = 0; i < RIVER_LINE.length - 1; i++) {
    const a = RIVER_LINE[i], b = RIVER_LINE[i + 1];
    const midRM = (a[2] + b[2]) / 2;
    const s = model.scores[Math.floor(midRM / HEAT_BIN_MI)] || 0;
    const bk = heatBucket(s);
    if (bk < 0) continue;
    L.polyline([[a[0], a[1]], [b[0], b[1]]],
      { color: HEAT_COLORS[bk], weight: 7, opacity: 0.85 })
      .addTo(salmonLayer)
      .bindPopup('<div class="mapcard"><div class="mapcard-title">🐟 '
        + popStr('River miles ~', 'Millas del río ~') + a[2] + '–' + b[2]
        + '</div><div>' + HEAT_WORDS[bk]
        + ' (estimate)</div>'
        + popRows([coordPair((a[0] + b[0]) / 2, (a[1] + b[1]) / 2,
          popStr('Segment middle', 'Mitad del tramo'))])
        + '<div class="mapcard-foot">From today\'s dam counts, the Salmon Tracker'
        + ' card in Outdoors shows the work.</div></div>', POP_OPTS);
  }
}
function heatStripHTML(model) {
  const pct = rm => (rm / HEAT_MAX_RM * 100).toFixed(1) + '%';
  let bins = '';
  model.scores.forEach(s => {
    const b = heatBucket(s);
    bins += '<span class="heat-bin" style="background:'
      + (b < 0 ? '#dde3ea' : HEAT_COLORS[b]) + '"></span>';
  });
  /* Positions under the strip are bare ticks — the five towns and the
     three dams. Text is limited to three anchors that cannot crowd
     each other: Ocean (left edge), Bonneville Dam, John Day. The old
     two-row town labels collided into mush at phone width; now the
     county stretch carries the only other words, as one zone label
     above the strip. fitHeatLabels() below enforces the no-overlap
     rule mechanically after every render. */
  let ticks = '';
  FISH_TOWNS.forEach(t => {
    ticks += '<span class="heat-tick" style="left:' + pct(t.rm)
      + '"></span>';
  });
  [146, 192, 216].forEach(rm => {
    ticks += '<span class="heat-tick tick-dam" style="left:' + pct(rm)
      + '"></span>';
  });
  const anchors =
      '<span class="heat-anchor a-l" style="left:0">Ocean</span>'
    + '<span class="heat-anchor a-c" style="left:' + pct(146)
    + '">Bonneville Dam <span class="a-rm">· 146</span></span>'
    + '<span class="heat-anchor a-r" style="left:' + pct(216)
    + '">John Day <span class="a-rm">· 216</span></span>';
  return '<div class="heat-wrap">'
    + '<div class="heat-zone"><span style="left:' + pct(72)
    + '">Columbia County · RM 44–100</span></div>'
    + '<div class="heat-box"><div class="heat-county" style="left:'
    + pct(44) + ';width:' + pct(100 - 44) + '"></div>'
    + '<div class="heat-row">' + bins + '</div>'
    + '<div class="heat-ticks">' + ticks + '</div></div>'
    + '<div class="heat-anchors">' + anchors + '</div></div>'
    + '<p class="heat-legend"><span class="lg" style="background:#c2540a">'
    + '</span>Strong · <span class="lg" style="background:#f5b74d">'
    + '</span>Some · <span class="lg" style="background:#fdeeda"></span>'
    + 'A few · <span class="lg" style="background:#dde3ea"></span>'
    + 'No signal</p>'
    + '<p class="track-caption">Estimated from today’s dam counts, by'
    + ' river mile. Gray means no signal from the counts, not that'
    + ' the water is empty.</p>';
}
/* The no-overlap rule, enforced mechanically: once the strip is in
   the page, measure the three anchor labels (2D — labels on separate
   lines cannot clash). If any pair overlaps, first drop John Day to
   its own line (.split, suffixes kept); then shed the river-mile
   suffixes (.no-rm); only then drop to ticks only (.no-labels). At
   360px the one-line labels collide by ~55px and even the bare names
   by ~11px — both measured on the live page — while the split layout
   fits outright. The check runs after render, on resize, and when
   the Outdoors view is shown (the strip renders inside a hidden view
   on most visits, where there is no layout to measure). In the
   mini-DOM harness there is no layout — the guard simply returns. */
function fitHeatLabels() {
  const row = document.querySelector('.heat-anchors');
  if (!row || typeof row.getBoundingClientRect !== 'function') return;
  const labels = Array.prototype.slice.call(
    row.querySelectorAll('.heat-anchor'));
  if (labels.length < 2) return;
  const overlaps = () => {
    const rects = labels.map(el => el.getBoundingClientRect());
    if (rects.some(r => !r.width)) return null; // no layout — bail
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        if (rects[i].left < rects[j].right - 2
            && rects[j].left < rects[i].right - 2
            && rects[i].top < rects[j].bottom - 2
            && rects[j].top < rects[i].bottom - 2) return true;
      }
    }
    return false;
  };
  row.classList.remove('no-labels');
  row.classList.remove('no-rm');
  row.classList.remove('split');
  let o = overlaps();
  if (o === null) return;
  if (o) { row.classList.add('split'); o = overlaps(); }
  if (o) { row.classList.add('no-rm'); o = overlaps(); }
  if (o) row.classList.add('no-labels');
}
let heatFitTimer = null;
window.addEventListener('resize', () => {
  if (heatFitTimer) return;
  heatFitTimer = setTimeout(() => {
    heatFitTimer = null; fitHeatLabels();
  }, 150);
});
function waveList(fish, slow, fast) {
  const waves = (fish.waves || []).slice(0, 4);
  if (!waves.length) {
    return '<p class="status-note">No distinct surge in the last 45 days'
      + ' of Bonneville counts, lately the runs have moved as a'
      + ' trickle, not in waves. The next surge day (a count at least'
      + ' twice the recent two-week median) will appear here with its'
      + ' estimated windows.</p>';
  }
  const today = ptTodayDate();
  const items = waves.map(w => {
    const wd = isoDay(w.date);
    const sh = waveTownWindow(wd, 86, slow, fast);
    const ra = waveTownWindow(wd, 67, slow, fast);
    const tda = waveDamWindow(wd, 192, slow, fast);
    const jda = waveDamWindow(wd, 216, slow, fast);
    const dt = Math.round((today - wd) / DAY_MS);
    const lo = 146 + slow * dt, hi = 146 + fast * dt;
    let nowTxt;
    if (dt === 0) nowTxt = 'It is at Bonneville today.';
    else if (hi < 192) nowTxt = 'Today it is estimated between Bonneville and The Dalles.';
    else if (lo < 192) nowTxt = 'Today it is estimated around The Dalles.';
    else if (hi < 216) nowTxt = 'Today it is estimated between The Dalles and John Day.';
    else if (lo < 216) nowTxt = 'Today it is estimated around John Day.';
    else nowTxt = 'By now it is estimated past John Day.';
    return '<li><strong>' + spLabel(w.species) + ' wave, ' + num(w.count)
      + ' counted at Bonneville on ' + fmtDay(wd) + '.</strong><br>'
      + 'Estimated past St. Helens ' + winText(sh[0], sh[1])
      + ' · past Rainier ' + winText(ra[0], ra[1]) + '<br>'
      + 'At The Dalles about ' + winText(tda[0], tda[1])
      + ' · John Day about ' + winText(jda[0], jda[1]) + '. ' + nowTxt
      + '</li>';
  });
  return '<ul class="wave-list">' + items.join('') + '</ul>';
}
/* ----- the river's current: the quadrant's engine -----
   NOAA CO-OPS publishes real tidal CURRENT predictions, but only
   two stations serve the county reach — PCT1251 Walker Island
   (~RM 64) and PCT1231 Cathlamet Channel (~RM 38). Walker Island
   is the reference the fishing quadrant's tide axis reads. If
   CO-OPS doesn't answer, loadCurrents falls back to an estimate
   synthesized from the St. Helens tide curve the tides card
   already loads — and says so. (The day-plan card and the
   "Worth Going?" chooser that also drank from this feed were
   retired 2026-11-11 — Travis: no fill-in widgets, the square
   only.) */
const CURRENT_STATION = { id: 'PCT1251',
  label: 'Walker Island, below Rainier (river mile ~64)' };
let currentEvents = null; // [{t: epoch ms, vel: knots, + flood / - ebb}]
let currentMode = null;   // 'noaa' | 'tidecurve'
function currentsUrl() {
  const parts = todayStrPT().split('-').map(Number);
  const base = Date.UTC(parts[0], parts[1] - 1, parts[2]);
  return 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter'
    + '?begin_date=' + tideYmd(base - DAY_MS)
    + '&end_date=' + tideYmd(base + 6 * DAY_MS)
    + '&station=' + CURRENT_STATION.id
    + '&product=currents_predictions&datum=MLLW&time_zone=lst_ldt'
    + '&interval=MAX_SLACK&units=english'
    + '&application=columbiacountylive&format=json';
}
function interpVel(events, t) {
  if (!events || !events.length) return 0;
  if (t <= events[0].t) return events[0].vel;
  if (t >= events[events.length - 1].t) {
    return events[events.length - 1].vel;
  }
  for (let i = 0; i < events.length - 1; i++) {
    const a = events[i], b = events[i + 1];
    if (t >= a.t && t <= b.t) {
      const f = (t - a.t) / Math.max(1, b.t - a.t);
      return a.vel + (b.vel - a.vel) * f;
    }
  }
  return 0;
}
function ptDayStr(offset) {
  const d = new Date(ptTodayDate().getTime() + (offset || 0) * DAY_MS);
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-'
    + p(d.getUTCDate());
}
/* ----- the fishing call: one square, four ways to fish -----
   Travis's redesign (2026-11-11): no method picker, no remembered
   settings, nothing to fill in — pick a day and read the dot.
   The square: further right = stronger tide push, higher up =
   rougher weather. Corners: strong push + calm = Anchoring;
   strong push + rough = Trolling; slack + rough = Plunking;
   slack + calm = Bank steelhead. X comes from the same NOAA
   Walker Island current predictions the day plan always used
   (peak + mean |current| across the 5 AM–8 PM fishing day);
   Y comes from the NWS daily forecast for St. Helens (wind,
   gusts, rain chance). The why-line quotes the real numbers,
   and the small ghost dots are the days either side. */
let quadDay = 0;
let quadWx = null;        // { 'YYYY-MM-DD': {wind, gust, pop, short} }
let quadWxState = 'idle'; // idle | loading | done | failed
function quadClamp01(v) { return Math.max(0, Math.min(1, v)); }
function quadTideX(offset) {
  const dayStr = ptDayStr(offset);
  let peak = 0, sum = 0, n = 0;
  for (let mins = 300; mins < 1200; mins += 30) {
    const hh = String(Math.floor(mins / 60)).padStart(2, '0');
    const mm = String(mins % 60).padStart(2, '0');
    const t = tideInstant(dayStr + ' ' + hh + ':' + mm);
    const v = Math.abs(interpVel(currentEvents, t + 15 * 60000));
    if (v > peak) peak = v;
    sum += v; n++;
  }
  const mean = n ? sum / n : 0;
  return { x: quadClamp01((0.55 * peak + 0.45 * mean) / 1.05),
    peak: peak, mean: mean };
}
function quadWeather(dayStr) {
  if (!quadWx || !quadWx[dayStr]) return null;
  const w = quadWx[dayStr];
  const rough = quadClamp01(0.40 * ((w.gust || w.wind || 0) / 34)
    + 0.30 * ((w.wind || 0) / 24) + 0.30 * ((w.pop || 0) / 100));
  return { rough: rough, w: w };
}
async function loadQuadWx() {
  if (quadWxState === 'loading' || quadWxState === 'done') return;
  quadWxState = 'loading';
  try {
    const town = TOWNS[0]; // St. Helens
    if (!forecastUrlCache[town.name]) {
      const pts = await getJSON('https://api.weather.gov/points/'
        + town.lat.toFixed(4) + ',' + town.lon.toFixed(4));
      forecastUrlCache[town.name] = pts.properties.forecast;
    }
    const fc = await getJSON(forecastUrlCache[town.name]);
    const map = {};
    (fc.properties.periods || []).forEach(p => {
      if (!p.isDaytime) return;
      const nums = String(p.windSpeed || '').match(/\d+/g) || [];
      const wind = nums.length
        ? Math.max.apply(null, nums.map(Number)) : 0;
      const gnums = String(p.windGust || '').match(/\d+/g) || [];
      const gust = gnums.length
        ? Math.max.apply(null, gnums.map(Number)) : wind;
      map[String(p.startTime).slice(0, 10)] = {
        wind: wind, gust: gust,
        pop: (p.probabilityOfPrecipitation
          && p.probabilityOfPrecipitation.value) || 0,
        short: p.shortForecast || '' };
    });
    quadWx = map;
    quadWxState = 'done';
  } catch (e) { quadWxState = 'failed'; }
  renderDayPlan();
}
const QUAD_CORNERS = {
  anchor: { name: 'Anchoring', cls: 'qc-br', icon: 'preview-icon-anchor.jpg',
    line: 'Anchor up and let the push work your gear.' },
  troll: { name: 'Trolling', cls: 'qc-tr', icon: 'preview-icon-troll.jpg',
    line: 'Too rough to sit still, keep moving and troll through it.' },
  plunk: { name: 'Plunking', cls: 'qc-tl', icon: 'preview-icon-plunk.jpg',
    line: 'Bank weather, plunk it with enough lead to hold bottom.' },
  steel: { name: 'Bank steelhead', cls: 'qc-bl', icon: 'preview-icon-steel.jpg',
    line: 'Soft water, work the bank and the creeks.' }
};
function quadCall(x, rough) {
  if (x >= 0.5) return rough >= 0.5 ? 'troll' : 'anchor';
  return rough >= 0.5 ? 'plunk' : 'steel';
}
function quadDayLabel(offset) {
  if (offset === 0) return 'Today';
  if (offset === 1) return 'Tomorrow';
  try {
    return new Intl.DateTimeFormat('en-US',
      { weekday: 'long', timeZone: 'America/Los_Angeles' })
      .format(new Date(tideInstant(ptDayStr(offset) + ' 12:00')));
  } catch (e) { return 'Day +' + offset; }
}
function renderDayPlan() {
  const body = $('dayplan-body');
  if (!body) return;
  if (!currentEvents) {
    body.innerHTML = '<p class="status-note">🌊 The current predictions'
      + ' didn\'t load, no fishing call right now. The tide card above'
      + ' still shows the turns, and slack water is dead time for'
      + ' plunking and wobblers either way.</p>';
    return;
  }
  if (quadWxState === 'idle') loadQuadWx();
  const chips = [0, 1, 2, 3, 4].map(o =>
    '<button type="button" class="plan-chip'
    + (quadDay === o ? ' active' : '') + '" data-qday="' + o + '">'
    + (o === 0 ? 'Today' : quadDayLabel(o).slice(0, 3)) + '</button>'
  ).join('');
  const t = quadTideX(quadDay);
  const wq = quadWeather(ptDayStr(quadDay));
  const rough = wq ? wq.rough : 0.5;
  const call = quadCall(t.x, rough);
  const disp = v => (6 + v * 88).toFixed(1); // keep the dot off the edges
  let ghosts = '';
  [quadDay - 1, quadDay + 1].forEach(o => {
    if (o < 0 || o > 4) return;
    const gw = quadWeather(ptDayStr(o));
    if (!gw) return;
    const gx = quadTideX(o).x;
    ghosts += '<span class="quad-ghost" style="left:' + disp(gx)
      + '%;bottom:' + disp(gw.rough) + '%"></span>';
  });
  const corners = Object.keys(QUAD_CORNERS).map(k =>
    '<span class="quad-corner ' + QUAD_CORNERS[k].cls
    + (k === call ? ' on' : '') + '"><img class="quad-ico" src="'
    + QUAD_CORNERS[k].icon + '" alt="" aria-hidden="true" loading="lazy">'
    + '<span>' + QUAD_CORNERS[k].name + '</span></span>'
  ).join('');
  const quad = '<div class="quad" role="img" aria-label="Fishing call'
    + ' chart: the dot leans toward ' + QUAD_CORNERS[call].name
    + ' for ' + quadDayLabel(quadDay) + '">'
    + '<span class="quad-axis-y">rougher weather &uarr;</span>'
    + corners + ghosts
    + '<span class="quad-dot" style="left:' + disp(t.x) + '%;bottom:'
    + disp(rough) + '%"></span></div>'
    + '<p class="quad-axis-x">&larr; slack water &middot; tide push'
    + ' &middot; strong push &rarr;</p>';
  const tidePhrase = t.peak >= 0.9
      ? 'a hard push (peak ' + t.peak.toFixed(1) + ' kn)'
    : t.peak >= 0.55
      ? 'a working push (peak ' + t.peak.toFixed(1) + ' kn)'
    : t.peak >= 0.3
      ? 'a gentle push (peak ' + t.peak.toFixed(1) + ' kn)'
    : 'mostly slack water (peak ' + t.peak.toFixed(1) + ' kn)';
  let wxPhrase;
  if (wq) {
    const w = wq.w;
    wxPhrase = rough >= 0.66
      ? 'wind and rain in the forecast (gusts ' + w.gust
        + ' mph, rain ' + w.pop + '%)'
      : rough >= 0.4
      ? 'some weather around (wind ' + w.wind + ' mph, rain '
        + w.pop + '%)'
      : 'calm, settled weather (wind ' + w.wind + ' mph, rain '
        + w.pop + '%)';
  } else {
    wxPhrase = quadWxState === 'failed'
      ? 'the weather feed didn\'t answer, so this call leans on'
        + ' the tide alone'
      : 'the forecast still loading, so this call leans on the'
        + ' tide alone for now';
  }
  const why = '<p class="quad-why"><strong>' + quadDayLabel(quadDay)
    + ': ' + QUAD_CORNERS[call].name + '.</strong> The river has '
    + tidePhrase + ' at Walker Island, with ' + wxPhrase + ', '
    + QUAD_CORNERS[call].line + '</p>';
  const src = currentMode === 'noaa'
    ? 'Currents: NOAA predictions for Walker Island (RM ~64), the'
      + ' county\'s lower-river reference. Weather: National Weather'
      + ' Service for St. Helens. A rough guide, not a promise,'
      + ' the river gets the last word.'
    : 'Currents estimated from the St. Helens tide curve: NOAA\'s'
      + ' current station didn\'t answer. Weather: National Weather'
      + ' Service for St. Helens. A rough guide, not a promise.';
  body.innerHTML = '<div class="plan-chips">' + chips + '</div>'
    + quad + why + '<p class="card-note small">' + src + '</p>';
  body.querySelectorAll('[data-qday]').forEach(btn => {
    btn.addEventListener('click', () => {
      quadDay = Number(btn.dataset.qday) || 0;
      renderDayPlan();
    });
  });
}

async function loadCurrents() {
  const body = $('dayplan-body');
  if (!body) return;
  try {
    const d = await getJSON(currentsUrl());
    const cp = (d && d.current_predictions
      && d.current_predictions.cp) || [];
    const ev = cp.map(p => ({ t: tideInstant(p.Time),
        vel: parseFloat(p.Velocity_Major) }))
      .filter(e => !isNaN(e.t) && !isNaN(e.vel))
      .sort((a, b) => a.t - b.t);
    if (ev.length >= 6) {
      currentEvents = ev; currentMode = 'noaa';
      renderDayPlan();
      return;
    }
    throw new Error('thin currents response');
  } catch (e) { /* fall through to the tide-curve estimate */ }
  const preds = tideData['9439201'];
  if (preds && preds.length >= 3) {
    const ev = [];
    preds.forEach((p, i) => {
      ev.push({ t: p.t, vel: 0 });
      const nx = preds[i + 1];
      if (nx) {
        ev.push({ t: (p.t + nx.t) / 2, vel: nx.type === 'L' ? -0.8 : 0.4 });
      }
    });
    currentEvents = ev.sort((a, b) => a.t - b.t);
    currentMode = 'tidecurve';
  }
  renderDayPlan();
}

let fishData = null; // the loaded fish.json, shared with the tracker
async function loadFish() {
  const fbody = $('fish-body'), tbody = $('tracker-body');
  if (!fbody && !tbody) return;
  let fish = null;
  try { fish = await getSnapshot('fish.json'); } catch (e) { /* below */ }
  if (!fish || !fish.dams || !fish.dams.BON) {
    const msg = '<p class="status-note">🐟 The dam counts didn\'t load'
      + ', the fish snapshot is missing from the latest collection.'
      + ' The counters\' numbers will be back with the next one.</p>';
    if (fbody) fbody.innerHTML = msg;
    if (tbody) tbody.innerHTML = msg;
    return;
  }
  fishData = fish;
  setSnapUpdated('fish-updated', fish.fetched_at);
  setSnapUpdated('tracker-updated', fish.fetched_at);
  const month = ptTodayDate().getUTCMonth() + 1;
  if (fbody) {
    const bon = fish.dams.BON;
    fbody.innerHTML =
      '<h3 class="subhead">Bonneville Dam, counted '
      + fmtDay(isoDay(bon.latest_date)) + '</h3>'
      + '<div class="fish-rows">' + fishCountRows(bon.counts || {}) + '</div>'
      + fishSeasonLine(bon.ytd)
      + fishLadderLine(fish)
      + '<h3 class="subhead">Run timing, what\'s moving, what\'s next</h3>'
      + '<div class="run-rows">' + FISH_RUNS.map(r =>
          '<div class="run-row"><span class="run-name">' + r.name
          + '</span><span class="run-win">' + r.win
          + '</span><span class="run-state">' + runState(r, fish, month)
          + '</span></div>').join('') + '</div>';
  }
  if (tbody) {
    const model = fish.model || { pace_mi_per_day: [13, 26] };
    const slow = model.pace_mi_per_day[0], fast = model.pace_mi_per_day[1];
    const heat = heatModel(fish, 0);
    tbody.innerHTML = verdictHTML(fish, heat)
      + heatStripHTML(heat)
      + whyHTML(fish, heat, slow, fast)
      + '<details class="wave-details"><summary>Wave detail, the'
      + ' counted surges and their windows</summary>'
      + waveList(fish, slow, fast) + '</details>';
    renderSalmonLayer(heat);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(fitHeatLabels);
    }
  }
}

/* ---------- Steelhead Day Index (small rivers) ----------
   Per-river "is it a good day for steelhead?" judged from CONDITIONS —
   never from fish positions. There are no in-season machine-readable
   steelhead counts for these creeks: the hatchery traps (Big Creek, NF
   Klaskanine, Nehalem, Bonnie Falls on NF Scappoose Creek) are counted,
   but the numbers reach the public only as episodic ODFW prose and
   lagged annual PDFs (research: steelhead-tributary-research-2026-11-04
   .md). So the index scores what an angler can honestly check the night
   before: run timing, flow, clarity, cold, and weather.
   Inputs: USGS NWIS gauges fetched live in the browser (Wilson River
   14301500; Nehalem at Foss 14301000 + at Vernonia 14299800, with each
   gauge's typical range for the date from NWIS daily statistics);
   basin rainfall from the fetcher's steelhead.json (NOAA MRMS radar-
   gauge rain averaged over each creek's drainage); the NWS hourly
   forecast for each river's nearest town; first light from the
   almanac's sun math. Model basis (research doc): fish enter on the
   rise and the fishing turns on as the river drops; the falling limb
   is clearer than the rising limb at the same flow; the first big
   storm after a dry spell (first flush) dirties the water longest;
   small creeks clear first (ODFW's published clearing order), so each
   river carries a clearing-speed class. The cold tiers are Travis's
   own practitioner rule — he fishes these rivers: near/below freezing
   the rod guides and line ice up, and below about 28°F the reel
   freezes too and most anglers stay home. No agency is cited for
   those numbers; they are labeled as local knowledge on the card.
   Verdict for TODAY before noon Pacific, TOMORROW after — it is a
   plan-the-trip call, built from the river's state right now plus
   the target day's forecast. */

const SH_RIVERS = [
  { id: 'wilson', name: 'Wilson River', county: false, kind: 'gauge', gauge: '14301500',
    gaugeLabel: 'Wilson River gauge (USGS)', hardLowQ: 35,
    basin: 'wilson', tau: 1.3,
    season: [[1201, 1214, 0.45], [1215, 131, 0.8], [201, 331, 1.0], [401, 415, 0.72]],
    window: 'its hatchery and wild fish run January–April, wild peak February–March',
    anchor: { key: 'tillamook', lat: 45.4568, lon: -123.8446 },
    sun: { lat: 45.54, lon: -123.62 } },
  { id: 'nehalem', name: 'Nehalem River', county: true, kind: 'gauge', gauge: '14301000',
    gaugeLabel: 'Nehalem River gauge at Foss (USGS)', rainGauge: '14299800',
    basin: 'nehalem', tau: 1.9,
    season: [[1120, 1130, 0.45], [1201, 131, 0.72], [201, 320, 1.0], [321, 410, 0.72]],
    window: 'its wild run peaks February–March, with fish January–April',
    anchor: { key: 'vernonia', lat: 45.8597, lon: -123.1927 },
    sun: { lat: 45.86, lon: -123.19 } },
  { id: 'nf_nehalem', name: 'North Fork Nehalem', county: false, kind: 'proxy',
    basin: 'nf_nehalem', tau: 1.3,
    season: [[1110, 1119, 0.45], [1120, 1209, 0.72], [1210, 131, 1.0], [201, 320, 0.72], [321, 331, 0.45]],
    window: 'its hatchery run starts in December; broodstock and wild fish run into March',
    anchor: { key: 'nfnehalem', lat: 46.005, lon: -123.595 },
    sun: { lat: 46.0, lon: -123.6 } },
  { id: 'big_creek', name: 'Big Creek', county: false, kind: 'rain',
    basin: 'big_creek', tau: 0.7,
    season: [[1110, 1119, 0.45], [1120, 1209, 0.72], [1210, 131, 1.0], [201, 215, 0.72], [216, 228, 0.45]],
    window: 'it has the region\u2019s earliest hatchery run, fish from December into January',
    anchor: { key: 'knappa', lat: 46.13, lon: -123.60 },
    sun: { lat: 46.14, lon: -123.58 } },
  { id: 'gnat_creek', name: 'Gnat Creek', county: false, kind: 'rain',
    basin: 'gnat_creek', tau: 0.7,
    season: [[1115, 1124, 0.45], [1125, 1219, 0.72], [1220, 205, 1.0], [206, 220, 0.72]],
    window: 'its hatchery fish run late December–February',
    anchor: { key: 'knappa', lat: 46.13, lon: -123.60 },
    sun: { lat: 46.12, lon: -123.55 } },
  { id: 'klaskanine', name: 'Klaskanine River', county: false, kind: 'rain',
    basin: 'klaskanine', tau: 0.7,
    season: [[1115, 1124, 0.45], [1125, 1219, 0.72], [1220, 205, 1.0], [206, 225, 0.72]],
    window: 'its hatchery fish run late December–February',
    anchor: { key: 'astoria', lat: 46.1879, lon: -123.8310 },
    sun: { lat: 46.10, lon: -123.75 } },
  { id: 'clatskanie', name: 'Clatskanie River', county: true, kind: 'rain',
    basin: 'clatskanie', tau: 1.0,
    season: [[1201, 1214, 0.45], [1215, 131, 0.72], [201, 320, 1.0], [321, 331, 0.72]],
    window: 'its wild fish run January–March',
    anchor: { key: 'clatskanie', lat: 46.1035, lon: -123.2038 },
    sun: { lat: 46.10, lon: -123.20 } },
  { id: 'scappoose', name: 'Scappoose Creek', county: true, kind: 'rain',
    basin: 'scappoose', tau: 1.0,
    season: [[1201, 1214, 0.45], [1215, 131, 0.72], [201, 320, 1.0], [321, 331, 0.72]],
    window: 'its wild fish run January–March; a trap at Bonnie Falls counts them, but the counts are published only after the season',
    anchor: { key: 'scappoose', lat: 45.7475, lon: -122.8775 },
    sun: { lat: 45.78, lon: -122.90 } },
];

/* County-first ordering (Travis, 2026-11-14): rivers that run through
   Columbia County list before the out-of-county favourites (the Wilson,
   the Clatsop creeks) in every render built from this array — the same
   rule as the St. Johns trip: kept because locals fish them, sorted
   last because they are not county water. Array.prototype.sort is
   stable, so the hand-set order inside each group survives. */
SH_RIVERS.sort((a, b) => (b.county ? 1 : 0) - (a.county ? 1 : 0));

const shState = { fc: {} };
let shByDay = null; // per-day index results, shared with the answer card

function shPtParts(d) {
  const parts = {};
  try {
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(d).forEach(p => { parts[p.type] = p.value; });
  } catch (e) { /* fall back to local getters below */ }
  if (!parts.year) {
    parts.year = String(d.getFullYear());
    parts.month = String(d.getMonth() + 1).padStart(2, '0');
    parts.day = String(d.getDate()).padStart(2, '0');
    parts.hour = String(d.getHours()).padStart(2, '0');
  }
  return parts;
}

async function shFetchJson(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

/* NWIS instantaneous values (5 days) for the three gauges. */
function shParseIv(j) {
  const out = {};
  ((j && j.value && j.value.timeSeries) || []).forEach(ts => {
    const site = ts.sourceInfo.siteCode[0].value;
    const code = ts.variable.variableCode[0].value;
    const vals = ((ts.values || [])[0] || {}).value || [];
    const series = vals.map(p => ({ t: Date.parse(p.dateTime), v: parseFloat(p.value) }))
      .filter(p => !isNaN(p.t) && !isNaN(p.v) && p.v > -999000);
    if (series.length) { out[site] = out[site] || {}; out[site][code] = series; }
  });
  return out;
}

/* NWIS daily statistics (typical range for the date) per gauge. */
async function shFetchStats() {
  const url = 'https://waterservices.usgs.gov/nwis/stat/?format=rdb'
    + '&sites=14301500,14301000,14299800&parameterCd=00060'
    + '&statTypeCd=p10,p25,p50,p75,p95';
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const lines = (await r.text()).split('\n').filter(l => l && l[0] !== '#');
  const idx = {};
  lines[0].split('\t').forEach((h, i) => { idx[h.trim()] = i; });
  const out = {};
  lines.slice(2).forEach(l => {
    const c = l.split('\t');
    const site = c[idx.site_no];
    const md = (+c[idx.month_nu]) * 100 + (+c[idx.day_nu]);
    if (!site || !md) return;
    const g = name => parseFloat(c[idx[name]]);
    out[site] = out[site] || {};
    out[site][md] = { p10: g('p10_va'), p25: g('p25_va'), p50: g('p50_va'),
                      p75: g('p75_va'), p95: g('p95_va') };
  });
  return out;
}

function shAnalyzeGauge(series, stats, hardLowQ) {
  if (!series || !series.length) return null;
  const nowMs = series[series.length - 1].t;
  const qNow = series[series.length - 1].v;
  const mean = arr => arr.length ? arr.reduce((a, p) => a + p.v, 0) / arr.length : null;
  const last72 = series.filter(p => p.t >= nowMs - 72 * 3600e3);
  let peak = -1, tPeak = 0;
  last72.forEach(p => { if (p.v > peak) { peak = p.v; tPeak = p.t; } });
  const mean3 = mean(series.filter(p => p.t >= nowMs - 3 * 3600e3));
  const meanPrev = mean(series.filter(p => p.t <= nowMs - 21 * 3600e3 && p.t >= nowMs - 27 * 3600e3));
  const hrsSincePeak = peak > 0 ? (nowMs - tPeak) / 3600e3 : 99;
  let state;
  if (peak > 0 && qNow <= 0.93 * peak && hrsSincePeak <= 72) state = 'dropping';
  else if (mean3 != null && meanPrev != null && mean3 > meanPrev * 1.12) state = 'rising';
  else if (mean3 != null && meanPrev != null && mean3 < meanPrev * 0.88) state = 'dropping';
  else state = (peak > 0 && qNow > 0.95 * peak && hrsSincePeak <= 12) ? 'at its peak' : 'steady';
  let level = null;
  if (stats && !isNaN(stats.p25) && !isNaN(stats.p75)) {
    if (hardLowQ && qNow < hardLowQ) level = 'too low to fish well';
    else if (qNow < stats.p25) level = 'low';
    else if (qNow <= stats.p75) level = 'in the fishable band';
    else if (stats.p95 && qNow > stats.p95) level = 'blown high';
    else level = 'high';
  }
  let score;
  if (level === 'blown high') score = 0;
  else if (level === 'too low to fish well') score = 6;
  else if (level === 'low') score = state === 'dropping' ? 17 : 13;
  else if (level === 'high') score = state === 'dropping' ? 21 : (state === 'rising' ? 6 : 12);
  else score = state === 'dropping' ? 35 : state === 'rising' ? 17 : 30;
  return { qNow, peak, hrsSincePeak, state, level, score, statsUsed: !!level };
}

function shRainFlow(basin) {
  if (!basin || basin.p24_in == null || basin.p72_in == null) return null;
  const p24 = basin.p24_in, p72 = basin.p72_in;
  if (p72 < 0.15) return { state: 'low', score: 10, daysSincePeak: 4, p24, p72 };
  if (p24 >= 0.45 && p24 >= 0.5 * p72) return { state: 'rising', score: 16, daysSincePeak: 0.15, p24, p72 };
  if (p72 >= 0.6 && p24 < 0.4 * p72) return { state: 'dropping', score: 33, daysSincePeak: 1.4, p24, p72 };
  if (p72 >= 0.3 && p24 < 0.25 * p72) return { state: 'dropping', score: 30, daysSincePeak: 1.8, p24, p72 };
  return { state: 'holding', score: 22, daysSincePeak: 0.5, p24, p72 };
}

function shClarity(rainFlow, daysSincePeak, tau, firstFlush, risingHard) {
  if (!rainFlow) return null;
  let load = rainFlow.p24 * 22 + Math.max(0, rainFlow.p72 - rainFlow.p24) * 9;
  if (firstFlush) load *= 1.45;
  let t = 3 + load * Math.exp(-daysSincePeak / tau);
  if (risingHard) t = Math.max(t, 48);
  const band = t < 8 ? 'clear' : t < 16 ? 'steelhead green' : t < 30 ? 'stained' : t < 55 ? 'muddy' : 'blown out';
  const score = { 'steelhead green': 30, stained: 25, clear: 13, muddy: 7, 'blown out': 0 }[band];
  return { index: t, band, score };
}

function shTiming(river, md) {
  for (const seg of river.season) {
    const s = seg[0], e = seg[1], m = seg[2];
    const hit = s <= e ? (md >= s && md <= e) : (md >= s || md <= e);
    if (hit) return { mult: m, inSeason: true };
  }
  return { mult: 0.2, inSeason: false };
}

async function shForecastPeriods(anchor) {
  if (shState.fc[anchor.key]) return shState.fc[anchor.key];
  const pts = await shFetchJson('https://api.weather.gov/points/' + anchor.lat + ',' + anchor.lon);
  const hourly = await shFetchJson(pts.properties.forecastHourly);
  const periods = hourly.properties.periods || [];
  shState.fc[anchor.key] = periods;
  return periods;
}

/* Forecast rain for a future day, shaped like the fetcher's measured
   basin read: p24 = the QPF total for the target Pacific day itself,
   p72 = the target day plus the two before it (the windows END with
   the target day, so the rain expected ON that day counts toward its
   state — by midday it is part of the river). Returns null when the
   hourly forecast carries no QPF values in the window at all, so the
   caller can decline honestly instead of inventing rain. */
function shForecastRain(periods, keys) {
  if (!periods || !periods.length) return null;
  let p24 = 0, p72 = 0, cov = 0, inWindow = 0;
  periods.forEach(p => {
    const pp = shPtParts(new Date(p.startTime));
    const idx = keys.indexOf(pp.year + '-' + pp.month + '-' + pp.day);
    if (idx < 0) return;
    inWindow++;
    const q = p.quantitativePrecipitation
      && p.quantitativePrecipitation.value;
    if (q == null) return;
    cov++;
    p72 += q / 25.4;
    if (idx === 2) p24 += q / 25.4;
  });
  if (!inWindow || !cov) return null;
  return { p24_in: p24, p72_in: p72 };
}

function shDayWeather(periods, targetKey) {
  const day = periods.filter(p => {
    const pp = shPtParts(new Date(p.startTime));
    return pp.year + '-' + pp.month + '-' + pp.day === targetKey;
  });
  let tMin = null;
  day.forEach(p => {
    const h = +shPtParts(new Date(p.startTime)).hour;
    if (h >= 4 && h <= 11 && (tMin == null || p.temperature < tMin)) tMin = p.temperature;
  });
  let qpf = 0, pop = 0, gust = 0, hasQpf = false;
  day.forEach(p => {
    const h = +shPtParts(new Date(p.startTime)).hour;
    if (h < 5 || h > 17) return;
    if (p.quantitativePrecipitation && p.quantitativePrecipitation.value != null) {
      qpf += p.quantitativePrecipitation.value / 25.4; hasQpf = true;
    }
    if (p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value != null) {
      pop = Math.max(pop, p.probabilityOfPrecipitation.value);
    }
    const g = parseInt(p.windGust, 10);
    if (!isNaN(g)) gust = Math.max(gust, g);
  });
  return { tMin, qpfIn: qpf, hasQpf, pop, gust };
}

/* One river’s index computation, extracted verbatim from the card
   renderer so the answer card can read the same verdicts for BOTH
   target days (today and tomorrow). The math is unchanged: ctx
   carries the target day (month-day, forecast key, Pacific date
   parts), env the shared fetched inputs, fossAnalysis the Foss
   gauge read for that day. Returns the card HTML plus the pieces
   the answer card summarizes — verdict, why, first light. */
function shStatFor(stats, site, md) {
  return (stats && stats[site]) ? stats[site][md] : null;
}
function shRiverResult(river, ctx, env, fossAnalysis) {
  const fc = !!ctx.forecast;
  const basin = env.snap && env.snap.basins ? env.snap.basins[river.basin] : null;
  const rainFlow = shRainFlow(basin);
  const timing = shTiming(river, ctx.md);
  let flow = null, flowLine = '', daysSincePeak = rainFlow ? rainFlow.daysSincePeak : 3;
  if (fc) {
    /* Forecast mode (the answer card's days +2..+4): nothing about
       that day is measured, so flow for EVERY river kind — gauged
       included, there is no measured future flow — comes from the
       synthetic forecast basin through the same shRainFlow mapping
       the ungauged creeks use. The weights below (clarity, freeze,
       weather, timing, the base formula) are the index's own,
       untouched; only the inputs are forecast, and the lines say so. */
    if (rainFlow) {
      flow = { state: rainFlow.state, score: rainFlow.score };
      flowLine = 'Flow, forecast read: no gauge can measure a day that has not happened, so the rain expected over the basin runs through the same rain-to-river read the ungauged creeks use, '
        + rainFlow.p24.toFixed(2) + ' in in 24 h, ' + rainFlow.p72.toFixed(2)
        + ' in in 72 h through that day: ' + rainFlow.state + '. Forecast estimate.';
    } else {
      flow = { state: 'unknown', score: 12 };
      flowLine = 'Flow, the forecast feed carried no rain amounts for that day, so the river part of this call leans on timing and weather alone.';
    }
  } else if (river.kind === 'gauge') {
    const g = env.gauges[river.gauge] ? shAnalyzeGauge(
      env.gauges[river.gauge]['00060'], shStatFor(env.stats, river.gauge, ctx.md),
      river.hardLowQ || null) : null;
    if (g) {
      flow = { state: g.state, score: g.score };
      daysSincePeak = g.hrsSincePeak / 24;
      flowLine = 'Flow, ' + esc(river.gaugeLabel) + ': ' + Math.round(g.qNow)
        + ' cfs right now, ' + g.state
        + (g.level ? ', ' + g.level + ' for this date' : '')
        + (g.peak > 0 && g.state === 'dropping'
          ? ' (down from ' + Math.round(g.peak) + ' cfs in the last 3 days)' : '') + '.';
      if (river.rainGauge && env.gauges[river.rainGauge] && env.gauges[river.rainGauge]['00060']) {
        const v = env.gauges[river.rainGauge]['00060'];
        flowLine += ' Higher up at Vernonia: ' + Math.round(v[v.length - 1].v) + ' cfs.';
      }
    } else if (rainFlow) {
      flow = { state: rainFlow.state, score: Math.round(rainFlow.score * 0.8) };
      flowLine = 'Flow, the gauge feed did not answer, so this falls back to basin rain: '
        + rainFlow.p24.toFixed(2) + ' in in the last 24 hours over the basin, read as ' + rainFlow.state + '.';
    }
  } else if (river.kind === 'proxy') {
    if (rainFlow) {
      flow = { state: rainFlow.state, score: rainFlow.score };
      if (fossAnalysis) {
        flow.score = Math.round((rainFlow.score + fossAnalysis.score) / 2);
        if (fossAnalysis.state === 'rising' && rainFlow.p24 >= 0.3) flow.state = 'rising';
      }
      flowLine = 'Flow, no gauge on this fork. Read from rain over its own basin ('
        + rainFlow.p24.toFixed(2) + ' in in 24 h, ' + rainFlow.p72.toFixed(2) + ' in in 72 h, ' + rainFlow.state + ')'
        + (fossAnalysis ? ' and the Foss gauge on the main Nehalem (' + fossAnalysis.state + ' at '
          + Math.round(fossAnalysis.qNow) + ' cfs)' : '') + '. Estimate.';
    }
  } else if (rainFlow) {
    flow = { state: rainFlow.state, score: rainFlow.score };
    flowLine = 'Flow, ungauged creek: no gauge exists here, so flow is read from rain over its basin, '
      + rainFlow.p24.toFixed(2) + ' in in the last 24 hours, ' + rainFlow.p72.toFixed(2)
      + ' in in the last 72: ' + rainFlow.state + '. Rain-based estimate.';
  }
  if (!flow) {
    flow = { state: 'unknown', score: 12 };
    flowLine = 'Flow, neither the env.gauges nor the basin-rain snapshot answered this time; the call leans on timing and weather alone.';
  }

  const risingHard = flow.state === 'rising' && rainFlow && rainFlow.p24 >= 0.75;
  const clarity = shClarity(rainFlow, daysSincePeak, river.tau,
    !!(basin && basin.first_flush), risingHard);
  let clarityScore = clarity ? clarity.score : 10;
  if (flow.score <= 17) clarityScore = Math.min(clarityScore, 16); /* low water: even green water fishes hard */
  if (flow.state === 'rising') clarityScore = Math.min(clarityScore, 20);
  const clarityLine = clarity
    ? (fc
      ? 'Clarity, forecast ' + clarity.band + ' (estimate). Modeled from the rain expected over the basin '
        + 'and this creek\u2019s clearing speed, a forecast read, not measured water'
        + (basin && basin.first_flush
          ? '; this is the season\u2019s first big rain after a dry spell, which dirties the water longest' : '') + '.'
      : 'Clarity, ' + clarity.band + ' (estimate). Modeled from basin rain, how long since the river peaked, '
        + 'and this creek\u2019s clearing speed' + (basin && basin.first_flush
          ? '; this is the season\u2019s first big rain after a dry spell, which dirties the water longest' : '') + '.')
    : (fc
      ? 'Clarity, no forecast rain data for that day, so clarity is not scored.'
      : 'Clarity, no basin-rain data this time, so clarity is not scored.');

  const periods = env.forecasts[river.anchor.key];
  const wx = periods ? shDayWeather(periods, ctx.key) : null;
  let freeze = 0, coldLine = 'Cold, forecast unavailable this time.';
  if (wx && wx.tMin != null) {
    if (wx.tMin < 28) freeze = -40;
    else if (wx.tMin < 32) freeze = -15;
    else if (wx.tMin < 34) freeze = -5;
    coldLine = 'Cold, ' + wx.tMin + '\u00b0F around first light. ' + (wx.tMin < 28
      ? 'Below about 28\u00b0F the line, the rod guides and the reel all freeze, most anglers stay home. (Local knowledge, not an agency number.)'
      : wx.tMin < 32
        ? 'Below freezing the rod guides and line ice up, fishable, but you will be picking ice out of the guides. (Local knowledge, not an agency number.)'
        : wx.tMin < 34
          ? 'Right at the edge of icing, guides may skim over early.'
          : 'Above freezing, no icing problem.');
  }
  let weatherPen = 0, weatherLine = 'Weather, forecast unavailable this time.';
  if (wx) {
    if (wx.hasQpf && wx.qpfIn >= 0.3) weatherPen -= 10;
    else if (wx.hasQpf && wx.qpfIn >= 0.15) weatherPen -= 6;
    else if (wx.hasQpf && wx.qpfIn >= 0.05) weatherPen -= 3;
    else if (!wx.hasQpf && wx.pop >= 80) weatherPen -= 6;
    if (wx.gust >= 30) weatherPen -= 5; else if (wx.gust >= 22) weatherPen -= 2;
    weatherPen = Math.max(weatherPen, -14);
    weatherLine = 'Weather, ' + (wx.hasQpf
      ? (wx.qpfIn >= 0.05
        ? 'about ' + wx.qpfIn.toFixed(2) + ' in of rain expected in daylight hours, the river may rise again'
        : 'little or no rain expected in daylight hours')
      : (wx.pop >= 50 ? wx.pop + '% chance of rain in daylight hours' : 'rain not expected in daylight hours'))
      + (wx.gust >= 22 ? '; gusts to ' + wx.gust + ' mph make casting work' : '') + '.';
  }

  let base = Math.round((flow.score + clarityScore) / 65 * 100) + freeze + weatherPen;
  base = Math.max(0, Math.min(100, base));
  const score = Math.round(base * timing.mult);
  const blown = (clarity && clarity.band === 'blown out') || flow.state === 'blown high';
  let verdict = score >= 65 ? 'Good day' : score >= 40 ? 'Fair day' : 'Poor day';
  if (blown || !timing.inSeason) verdict = 'Poor day';

  let why;
  if (!timing.inSeason) {
    /* Every season profile here starts in Nov–Dec and ends by
       mid-April, so an out-of-season date from May on is BEFORE the
       next run; one in Jan–Apr is past this year's. */
    const before = ctx.md >= 501;
    why = (before ? 'Too early for this river, ' : 'Past this river\u2019s run for the year, ') + river.window + '.'
      + (base >= 55 ? ' The water itself is in decent shape.' : '');
  } else if (clarity && clarity.band === 'blown out') {
    why = 'Blown out, too much color in the water after the rain. Wait for the drop.';
  } else if (freeze <= -40) {
    why = 'Bitter cold at first light, line, guides and reel will freeze. Most anglers stay home.';
  } else if (flow.state === 'dropping' && clarity && (clarity.band === 'steelhead green' || clarity.band === 'stained')) {
    why = 'Dropping into ' + clarity.band + ', the window every winter angler waits for'
      + (timing.mult >= 1 ? ', and the run is on' : '') + '.';
  } else if (flow.state === 'rising') {
    why = 'On the rise, fresh fish push in on water like this; the fishing turns on as it starts to drop.';
  } else if (flow.state === 'low') {
    why = 'Low water, what fish are here will be spooky. Go small, quiet, and early.';
  } else if (freeze === -15) {
    why = 'Fishable water, but below freezing at first light, expect iced guides and stiff fingers.';
  } else if (clarity && clarity.band === 'muddy') {
    why = 'Still muddy from the last rain, it fishes better a day or two into the drop.';
  } else {
    why = 'A workable day, nothing blown out, nothing perfect. First light is your best shot.';
  }

  const sun = almDay(ctx.tp, river.sun);
  let lightLine = 'First light, ';
  if (sun.dawn && sun.rise && sun.set) {
    const legalStart = new Date(sun.rise.getTime() - 3600e3);
    const legalEnd = new Date(sun.set.getTime() + 3600e3);
    lightLine += almClock(sun.dawn) + ' (sunrise ' + almClock(sun.rise) + '). General Oregon rule: steelhead '
      + 'angling hours run ' + almClock(legalStart) + '\u2013' + almClock(legalEnd)
      + ' here today, one hour before sunrise to one hour after sunset; check your river\u2019s regs for exceptions.';
  } else {
    lightLine += 'sun times unavailable this time.';
  }
  const timingLine = 'Timing, ' + (timing.inSeason
    ? (timing.mult >= 1 ? 'heart of the run: ' : timing.mult >= 0.7 ? 'in season: ' : 'edge of the season: ')
      + river.window + '.'
    : 'outside the run: ' + river.window + '.');
  const tag = river.kind === 'gauge' ? 'Gauged' : river.kind === 'proxy' ? 'Proxy gauge' : 'Ungauged \u00b7 rain estimate';
  const pillClass = verdict === 'Good day' ? 'sh-good' : verdict === 'Fair day' ? 'sh-fair' : 'sh-poor';
  const dawnTxt = (sun.dawn && sun.rise && sun.set) ? almClock(sun.dawn) : null;
  const html = '<div class="sh-row">'
    + '<button type="button" class="sh-head" data-sh="' + river.id + '" aria-expanded="false">'
    + '<span class="sh-name">' + esc(river.name) + ' <span class="sh-tag">' + tag + '</span></span>'
    + '<span class="sh-pill ' + pillClass + '">' + verdict + '</span></button>'
    + '<p class="sh-why">' + esc(why) + '</p>'
    + '<div class="sh-detail" hidden>'
    + '<p>' + flowLine + '</p>'
    + '<p>' + clarityLine + '</p>'
    + '<p>' + esc(coldLine) + '</p>'
    + '<p>' + esc(weatherLine) + '</p>'
    + '<p>' + esc(timingLine) + '</p>'
    + '<p>' + esc(lightLine) + '</p>'
    + '</div></div>';
  return { html, verdict, why, dawnTxt };
}

/* The forecast-mode env for one river and one future day: a copy of
   env whose basin entry for this river is synthetic — p24/p72 built
   from the NWS hourly QPF at the river's anchor over the three
   Pacific days ending with the target day (shForecastRain). Gauges,
   stats and forecasts pass through, but shRiverResult's forecast
   branch never reads the measured gauges. first_flush carries over
   from the measured basin: it is a property of the rain EVENT — if
   the season's first-flush storm is the one in the forecast window,
   its extra dirtiness belongs in the future call too. */
function shForecastEnv(river, off, env, ctxFor) {
  const periods = env.forecasts[river.anchor.key];
  const keys = [off - 2, off - 1, off].map(o => ctxFor(o).key);
  const rain = shForecastRain(periods, keys);
  const ob = env.snap && env.snap.basins
    ? env.snap.basins[river.basin] : null;
  const basins = Object.assign({}, env.snap && env.snap.basins);
  basins[river.basin] = rain
    ? { p24_in: rain.p24_in, p72_in: rain.p72_in,
        first_flush: !!(ob && ob.first_flush) }
    : null;
  return { snap: Object.assign({}, env.snap, { basins }),
    gauges: env.gauges, stats: env.stats, forecasts: env.forecasts };
}

async function loadSteelhead() {
  const rowsEl = $('steelhead-rows');
  if (!rowsEl) return;
  const nowParts = shPtParts(new Date());
  const targetOffset = (+nowParts.hour) < 12 ? 0 : 1;
  const tp = almPtDate(targetOffset);   /* {y, m (0-based), d} Pacific parts */
  const md = (tp.m + 1) * 100 + tp.d;
  const targetKey = tp.y + '-'
    + String(tp.m + 1).padStart(2, '0') + '-'
    + String(tp.d).padStart(2, '0');
  const targetDateObj = new Date(tp.y, tp.m, tp.d, 12);
  const targetEl = $('steelhead-target');
  if (targetEl) {
    targetEl.textContent = (targetOffset === 0 ? 'Today\u2019s call' : 'Tomorrow\u2019s call')
      + ', ' + fmtDay(targetDateObj)
      + ' \u00b7 river state as of right now, weather from the forecast';
  }

  const [snap, iv, stats] = await Promise.all([
    getSnapshot('steelhead.json').catch(() => null),
    shFetchJson('https://waterservices.usgs.gov/nwis/iv/?format=json'
      + '&sites=14301500,14301000,14299800&period=P5D&parameterCd=00060,00065,00045')
      .then(shParseIv).catch(() => null),
    shFetchStats().catch(() => null),
  ]);
  if (snap) setSnapUpdated('steelhead-updated', snap.fetched_at);
  const gauges = iv || {};

  const forecasts = {};
  await Promise.all([...new Set(SH_RIVERS.map(r => r.anchor.key))].map(async key => {
    const river = SH_RIVERS.find(r => r.anchor.key === key);
    try { forecasts[key] = await shForecastPeriods(river.anchor); }
    catch (e) { forecasts[key] = null; }
  }));

  /* Both target days are computed from the same fetched inputs —
     the index card renders its own day (today before noon Pacific,
     tomorrow after); the answer card reads either on demand. */
  const env = { snap, gauges, stats, forecasts };
  const ctxFor = offset => {
    const p = almPtDate(offset);
    return { tp: p, md: (p.m + 1) * 100 + p.d,
      key: p.y + '-' + String(p.m + 1).padStart(2, '0') + '-'
        + String(p.d).padStart(2, '0') };
  };
  const byDay = {};
  [0, 1].forEach(off => {
    const ctx = ctxFor(off);
    const foss = gauges['14301000']
      ? shAnalyzeGauge(gauges['14301000']['00060'],
          shStatFor(stats, '14301000', ctx.md), null)
      : null;
    byDay[off] = {};
    SH_RIVERS.forEach(river => {
      byDay[off][river.id] = shRiverResult(river, ctx, env, foss);
    });
  });
  /* Days +2..+4 exist only as forecast calls, for the answer card:
     the same index, run in forecast mode (ctx.forecast) on forecast
     inputs — NWS rain amounts through the rain-to-river mapping for
     flow and clarity, the same day's forecast for cold and weather,
     the calendar for timing. The index card itself keeps rendering
     its own measured day (today/tomorrow), exactly as before. */
  [2, 3, 4].forEach(off => {
    const ctx = Object.assign(ctxFor(off), { forecast: true });
    byDay[off] = {};
    SH_RIVERS.forEach(river => {
      byDay[off][river.id] = shRiverResult(river, ctx,
        shForecastEnv(river, off, env, ctxFor), null);
    });
  });
  shByDay = byDay;
  const cards = SH_RIVERS.map(r => byDay[targetOffset][r.id].html);

  rowsEl.innerHTML = cards.join('');
  rowsEl.querySelectorAll('.sh-head').forEach(btn => {
    btn.addEventListener('click', () => {
      const detail = btn.parentElement.querySelector('.sh-detail');
      const open = detail.hidden;
      detail.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
    });
  });
  const noteEl = $('steelhead-note');
  if (noteEl) {
    noteEl.textContent = 'How this works: no fish counts exist for these creeks mid-season, so this judges the day, not the fish, '
      + 'run timing, flow, clarity, cold and weather. Gauges: USGS. Rain: NOAA MRMS over each creek\u2019s basin'
      + (snap && snap.valid_time ? ' (through ' + esc(almClock(new Date(snap.valid_time))) + ')' : '')
      + '. Clarity and ungauged flow are estimates, labeled as such.';
  }
}

/* ---------- ships "passing soon" (build batch 2026-11-04, ADD 4 / R2) ----------
   MarineTraffic's redesign is hated for burying the simple near-me list;
   this IS that list: vessels sorted by when they pass the visitor's home
   town. The ETA projects each AIS position onto a Columbia River
   reference line (river miles), reads direction off course vs. the
   channel bearing, and divides the along-river distance by the
   along-river speed. Honesty rules: no ETA when the position report is
   stale (>20 min), the along-river speed is under a knot, or the ship is
   heading away — the row says so instead of inventing a time. */
// [lat, lon, river mile], Astoria -> Portland (RM from the USACE channel survey, approx.)
const RIVER_LINE = [
  [46.245, -123.795, 14], [46.190, -123.440, 44], [46.105, -123.250, 56],
  [46.090, -122.954, 68], [45.965, -122.795, 80], [45.860, -122.820, 86],
  [45.700, -122.800, 95], [45.620, -122.674, 106]
];
// Where each home town meets the river: river mile + the name to print.
const TOWN_RIVER = {
  'St. Helens': { rm: 86, at: 'St. Helens' },
  'Columbia City': { rm: 84, at: 'Columbia City' },
  'Warren': { rm: 88, at: 'Warren' },
  'Scappoose': { rm: 90, at: 'Scappoose' },
  'Rainier': { rm: 68, at: 'Rainier' },
  'Clatskanie': { rm: 57, at: 'Clatskanie' },
  'Vernonia': { rm: 86, at: 'St. Helens (nearest river point)' }
};
function riverProject(lat, lon) {
  let best = null;
  for (let i = 0; i < RIVER_LINE.length - 1; i++) {
    const A = RIVER_LINE[i], B = RIVER_LINE[i + 1];
    const dx = B[1] - A[1], dy = B[0] - A[0];
    const L2 = dx * dx + dy * dy;
    let t = L2 ? ((lon - A[1]) * dx + (lat - A[0]) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = A[1] + t * dx, py = A[0] + t * dy;
    const d2 = (lon - px) * (lon - px) + (lat - py) * (lat - py);
    if (!best || d2 < best.d2) {
      best = { d2, rm: A[2] + t * (B[2] - A[2]),
               bearing: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360 };
    }
  }
  return best;
}
function parseAisTime(s) {
  const m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
}
function shipEtaInfo(s, townRef, snapMs) {
  const out = { dir: null, etaMin: null, moving: false, rm: null, toward: false };
  if (s.lat == null || s.lon == null) return out;
  const proj = riverProject(s.lat, s.lon);
  if (!proj) return out;
  out.rm = proj.rm;
  out.moving = s.sog_kn != null && s.sog_kn >= 0.5;
  if (!out.moving || s.cog == null) return out;
  const dot = Math.cos((s.cog - proj.bearing) * Math.PI / 180);
  out.dir = dot > 0.35 ? 'up' : dot < -0.35 ? 'down' : null;
  if (!out.dir) return out;
  const dRm = townRef.rm - proj.rm;
  out.toward = (out.dir === 'up' && dRm > 0.5) || (out.dir === 'down' && dRm < -0.5);
  const reported = parseAisTime(s.updated);
  const ageMin = reported ? (snapMs - reported.getTime()) / 60000 : null;
  const alongKn = Math.abs(dot) * s.sog_kn;
  if (out.toward && alongKn >= 1 && ageMin != null && ageMin <= 20) {
    const eta = Math.abs(dRm) * 0.868976 / alongKn * 60; // river miles are statute
    if (eta <= 12 * 60) out.etaMin = eta;
  }
  return out;
}
function renderShipEtas(ships, fetchedAt) {
  const townName = (homeTown && homeTown.name) || 'St. Helens';
  const townRef = TOWN_RIVER[townName] || TOWN_RIVER['St. Helens'];
  const snapMs = fetchedAt ? new Date(fetchedAt).getTime() : Date.now();
  const snapAgeMin = Math.max(0, (Date.now() - snapMs) / 60000);
  const rows = ships.map(s => ({ s, info: shipEtaInfo(s, townRef, snapMs) }));
  const rank = r => r.info.etaMin != null ? 0 : r.info.moving ? 1 : 2;
  rows.sort((a, b) => {
    const d = rank(a) - rank(b);
    if (d) return d;
    if (a.info.etaMin != null && b.info.etaMin != null) return a.info.etaMin - b.info.etaMin;
    const da = a.info.rm == null ? 999 : Math.abs(a.info.rm - townRef.rm);
    const db = b.info.rm == null ? 999 : Math.abs(b.info.rm - townRef.rm);
    return da - db;
  });
  const head = snapAgeMin > 20
    ? '<p class="incident-scope">This snapshot\'s positions are ' + Math.round(snapAgeMin)
      + ' min old, too old for honest ETAs, so none are shown.</p>'
    : '';
  return head + rows.map(({ s, info }) => {
    const dirTxt = info.dir === 'up' ? '▲ Upriver (toward Portland)'
      : info.dir === 'down' ? '▼ Downriver (toward Astoria)'
      : info.moving ? 'Underway' : 'Moored or anchored';
    let etaTxt = '';
    if (info.etaMin != null) {
      etaTxt = info.etaMin < 2
        ? 'Passing ' + townRef.at + ' right about now'
        : 'Passes ' + townRef.at + ' ≈ ' + fmtTime(new Date(Date.now() + info.etaMin * 60000))
          + ', ' + fmtAway(Math.round(info.etaMin)) + ' at its current reported speed';
    } else if (info.moving && info.dir) {
      etaTxt = info.toward
        ? 'Heading toward ' + townRef.at + ', no ETA shown (position too old or speed too low to call)'
        : 'Heading away from ' + townRef.at + ' for now';
    }
    return '<div class="ship-row"><div><div class="river-name">🚢 ' + esc(s.name || ('MMSI ' + s.mmsi)) + '</div>'
      + '<div class="river-sub">' + esc(dirTxt) + (etaTxt ? ' · ' + esc(etaTxt) : '') + '</div>'
      + '<div class="river-sub">' + (s.destination ? 'Bound for ' + esc(s.destination) : 'Destination not broadcast')
      + '</div></div><div class="river-nums"><div class="big">' + (s.sog_kn != null ? num(s.sog_kn, 1) + ' kt' : '—') + '</div>'
      + '<div class="river-sub">' + (s.cog != null ? 'course ' + num(s.cog, 0) + '°' : '') + '</div></div></div>';
  }).join('');
}

/* ---------- snapshot: ships ---------- */
async function loadShips() {
  const body = $('ships-body');
  try {
    const snap = await getSnapshot('ships.json');
    setSnapUpdated('ships-updated', snap.fetched_at);
    const ships = snap.ships || [];
    if (shipLayer) {
      shipLayer.clearLayers();
      ships.forEach(s => {
        if (s.lat == null || s.lon == null) return;
        bindCard(L.marker([s.lat, s.lon], { icon: emojiIcon('🚢', 22) }).addTo(shipLayer),
          () => shipCard(s, snap.fetched_at),
          s.name || (s.mmsi ? 'MMSI ' + s.mmsi : null));
      });
    }
    if (snap.status === 'ok' && ships.length) {
      body.innerHTML = renderShipEtas(ships, snap.fetched_at);
    } else if (snap.status === 'ok') {
      body.innerHTML = '<p class="no-alerts">No vessels broadcasting AIS inside the county box at the last collection, the river has quiet stretches, especially at night.</p>';
    } else {
      body.innerHTML = '<p class="status-note">🛠️ River traffic is wired end-to-end, the map layer, panel, and collector are built. Ship positions come from AISStream\'s free tier, which needs a free API key added to our fetcher (a person has to do the 2-minute signup; we don\'t create accounts silently). The moment that key lands, live Columbia River ships appear here and on the map.</p>';
    }
  } catch (e) {
    body.innerHTML = '<p class="fallback">⚠️ River traffic snapshot unavailable right now.</p>';
  }
}

/* ---------- snapshot: ferry alerts ---------- */
async function loadFerry() {
  try {
    const snap = await getSnapshot('ferry.json');
    setSnapUpdated('ferry-updated', snap.fetched_at);
    ferryAlertActive = (snap.status === 'ok' && !!snap.alert);
    tickFerryNext();
    tickFerryMini();
    const el = $('ferry-alert-body');
    if (snap.status === 'ok' && snap.alert) {
      el.innerHTML = '<div class="alert-item severe"><h3>⚠️ Ferry closure alert posted</h3><p>' + esc(snap.alert) + '</p></div>';
    } else if (snap.status === 'ok') {
      el.innerHTML = '<p class="no-alerts">✅ No ferry closure alerts posted on the county page at the last check, the Oscar B is running its normal schedule.</p>';
    } else {
      el.innerHTML = '<p class="status-note">Ferry alert check didn\'t complete in the latest snapshot, if you\'re counting on the ferry, glance at the official page linked below.</p>';
    }
  } catch (e) {
    $('ferry-alert-body').innerHTML = '';
  }
}

/* ---------- ferry: next-boat countdown (from the fixed timetable) ---------- */
let ferryAlertActive = false;
const FERRY_SIDES = [
  { key: 'or', label: 'Westport, OR side', to: 'Puget Island', minute: 15, firstHour: 5, lastHour: 22 },
  { key: 'wa', label: 'Puget Island, WA side', to: 'Westport', minute: 0, firstHour: 5, lastHour: 22 }
];
function ptNowParts() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', hour12: false,
    hour: '2-digit', minute: '2-digit', weekday: 'short'
  }).formatToParts(new Date());
  const get = t => (parts.find(p => p.type === t) || {}).value;
  return { h: parseInt(get('hour'), 10) % 24, m: parseInt(get('minute'), 10) };
}
function nextSailing(side, now) {
  const nowMin = now.h * 60 + now.m;
  for (let h = side.firstHour; h <= side.lastHour; h++) {
    const dep = h * 60 + side.minute;
    if (dep > nowMin) return { minsAway: dep - nowMin, hour: h, minute: side.minute, tomorrow: false, isLast: h === side.lastHour };
  }
  const first = side.firstHour * 60 + side.minute;
  return { minsAway: (24 * 60 - nowMin) + first, hour: side.firstHour, minute: side.minute, tomorrow: true, isLast: false };
}
function fmtClock(h, m) {
  const hr12 = ((h + 11) % 12) + 1;
  return hr12 + ':' + String(m).padStart(2, '0') + ' ' + (h >= 12 ? 'PM' : 'AM');
}
function fmtAway(mins) {
  if (mins < 1) return 'now';
  if (mins < 60) return 'in ' + mins + ' min';
  return 'in ' + Math.floor(mins / 60) + ' hr ' + (mins % 60 ? (mins % 60) + ' min' : '').trim();
}
function tickFerryNext() {
  const el = $('ferry-next');
  if (!el) return;
  if (ferryAlertActive) {
    el.innerHTML = '<div class="ferry-next-head">Sailings may be disrupted, see the closure alert above before heading to the landing.</div>';
    return;
  }
  const now = ptNowParts();
  const nexts = FERRY_SIDES.map(s => ({ side: s, n: nextSailing(s, now) }));
  const soonest = nexts.slice().sort((a, b) => a.n.minsAway - b.n.minsAway)[0];
  el.innerHTML = '<div class="ferry-next-head">Next Oscar B sailing: '
    + esc(soonest.side.label.replace(' side', '')) + ' → ' + esc(soonest.side.to)
    + ' <span class="fn-when">' + esc(fmtAway(soonest.n.minsAway)) + '</span>'
    + (soonest.n.tomorrow ? ' (tomorrow, ' + fmtClock(soonest.n.hour, soonest.n.minute) + ')' : ' (' + fmtClock(soonest.n.hour, soonest.n.minute) + ')')
    + '</div>'
    + '<div class="ferry-next-grid">' + nexts.map(({ side, n }) =>
        '<div class="ferry-next-box' + (n.isLast ? ' last-boat' : '') + '">'
        + '<div class="fn-side">From ' + esc(side.label) + (n.isLast ? '<span class="fn-last">Last boat today</span>' : '') + '</div>'
        + '<div class="fn-count">' + esc(fmtAway(n.minsAway)) + '</div>'
        + '<div class="fn-time">Departs ' + fmtClock(n.hour, n.minute) + (n.tomorrow ? ' tomorrow' : '') + ' · cash only</div>'
        + '</div>').join('') + '</div>';
}

/* ---------- ferry at a glance: the little chart card (2026-11-14) ----------
   Travis asked for a small, clean, separate card that reads at a
   glance — pin it and the boat is right at the top: where it is now,
   the next sailing from each side, the last boat of the day. The big
   ferry card above is untouched; this card derives everything from
   the same fixed timetable (FERRY_SIDES) and the county alert state.
   The crossing takes about 12 minutes (the operator's stated
   average), so from a departure until departure+12 the boat reads as
   on the river; the rest of the time it is at the dock it last
   reached. There is NO live tracker — the note under the card says
   the position comes from the printed timetable. */
const FERRY_CROSS_MIN = 12;
const FM_TXT = {
  en: { onRiver: 'On the river', left: 'left', arrives: 'gets in about', atDock: 'At the dock',
        nextFromHere: 'next boat from here', tomorrow: 'tomorrow',
        disrupted: 'Sailings may be disrupted, see the closure alert on the big ferry card above before heading to the landing.',
        fromSide: 'From', departs: 'Departs', lastBoat: 'Last boat today' },
  es: { onRiver: 'En el río', left: 'salió a las', arrives: 'llega hacia las', atDock: 'En el muelle',
        nextFromHere: 'el próximo barco desde aquí sale a las', tomorrow: 'mañana',
        disrupted: 'Los viajes pueden estar interrumpidos, mira el aviso de cierre en la tarjeta grande del ferry antes de ir al embarcadero.',
        fromSide: 'Desde', departs: 'Sale', lastBoat: 'Último barco de hoy' }
};
function ferrySideShort(side) { return side.key === 'or' ? 'Westport' : 'Puget Island'; }
function ferryPhase(now) {
  const nowMin = now.h * 60 + now.m;
  const sail = [];
  FERRY_SIDES.forEach(s => {
    for (let h = s.firstHour; h <= s.lastHour; h++) sail.push({ side: s, dep: h * 60 + s.minute });
  });
  sail.sort((a, b) => a.dep - b.dep);
  let last = null;
  for (const s of sail) { if (s.dep <= nowMin) last = s; else break; }
  if (!last) return { state: 'dock', atKey: 'wa' }; // before the first boat: tied up on the Puget Island side, where its day starts
  const dest = FERRY_SIDES.find(s => s.key !== last.side.key);
  const arr = last.dep + FERRY_CROSS_MIN;
  if (nowMin < arr) return { state: 'river', from: last.side, to: dest, dep: last.dep, arr: arr, frac: (nowMin - last.dep) / FERRY_CROSS_MIN };
  return { state: 'dock', atKey: dest.key };
}
function tickFerryMini() {
  const el = $('ferry-mini-body');
  if (!el) return;
  let fmLang = 'en';
  try { fmLang = langCur; } catch (e) { /* langCur is a let declared further down the file; on the boot path it is still in its TDZ, and this card renders again the moment the ferry feed lands */ }
  const T = FM_TXT[fmLang === 'es' ? 'es' : 'en'];
  if (ferryAlertActive) {
    el.innerHTML = '<div class="fm-status">⚠️ ' + esc(T.disrupted) + '</div>';
    return;
  }
  const now = ptNowParts();
  const ph = ferryPhase(now);
  let status, pos;
  if (ph.state === 'river') {
    status = '⛴ ' + T.onRiver + ', ' + ferrySideShort(ph.from) + ' → ' + ferrySideShort(ph.to)
      + ' · ' + T.left + ' ' + fmtClock(Math.floor(ph.dep / 60), ph.dep % 60)
      + ', ' + T.arrives + ' ' + fmtClock(Math.floor(ph.arr / 60), ph.arr % 60);
    pos = ph.from.key === 'or' ? ph.frac : 1 - ph.frac; // the track runs Westport (left) to Puget Island (right)
  } else {
    const atSide = FERRY_SIDES.find(s => s.key === ph.atKey);
    const nx = nextSailing(atSide, now);
    status = '⚓ ' + T.atDock + ', ' + ferrySideShort(atSide)
      + ' · ' + T.nextFromHere + ' ' + fmtClock(nx.hour, nx.minute) + (nx.tomorrow ? ' ' + T.tomorrow : '');
    pos = ph.atKey === 'or' ? 0 : 1;
  }
  const nexts = FERRY_SIDES.map(s => ({ side: s, n: nextSailing(s, now) }));
  el.innerHTML = '<div class="fm-status">' + esc(status) + '</div>'
    + '<div class="fm-track" aria-hidden="true"><span class="fm-dock">Westport, OR</span>'
    + '<span class="fm-line"><span class="fm-boat" style="left:' + Math.round(pos * 100) + '%">⛴️</span></span>'
    + '<span class="fm-dock">Puget Island, WA</span></div>'
    + '<div class="ferry-next-grid">' + nexts.map(({ side, n }) =>
        '<div class="ferry-next-box' + (n.isLast ? ' last-boat' : '') + '">'
        + '<div class="fn-side">' + esc(T.fromSide) + ' ' + esc(side.label) + (n.isLast ? '<span class="fn-last">' + esc(T.lastBoat) + '</span>' : '') + '</div>'
        + '<div class="fn-count">' + esc(fmtAway(n.minsAway)) + '</div>'
        + '<div class="fn-time">' + esc(T.departs) + ' ' + fmtClock(n.hour, n.minute) + (n.tomorrow ? ' ' + esc(T.tomorrow) : '') + '</div>'
        + '</div>').join('') + '</div>';
}
tickFerryMini();
setInterval(() => { try { tickFerryMini(); } catch (e) { /* keep the big card's tick independent */ } try { tickFerryNext(); } catch (e) { /* ditto */ } }, 30 * 1000);
var langSetFerryMiniPrev = langSet;
langSet = function (lang) { langSetFerryMiniPrev(lang); tickFerryMini(); };

/* ---------- snapshot: events ---------- */
function parseTimeToMinutes(t) {
  const m = /(\d{1,2})(?::(\d{2}))?\s*(AM|PM)/i.exec(t || '');
  if (!m) return 0;
  let h = parseInt(m[1], 10) % 12;
  if (/PM/i.test(m[3])) h += 12;
  return h * 60 + parseInt(m[2] || '0', 10);
}
let eventsCache = null;
let currentEventFilter = 'all';
/* Facebook public events (data/fb-events.json, refreshed ~twice a day by
   the FB events checker) merge into the calendar list below: same
   normalized title + same date means the calendar entry wins; FB-only
   events ride along tagged source "Facebook" with their permalink. */
let fbEventsSnapPromise = null;
function getFbEventsSnap() {
  if (!fbEventsSnapPromise) {
    fbEventsSnapPromise = getSnapshot('fb-events.json').catch(() => null);
  }
  return fbEventsSnapPromise;
}
function normalizeEventTitle(t) {
  return (t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function evIsListingNotEvent(ev) {
  /* Rental/vacancy listings scraped as Facebook events are not events
     (Travis, Dec 21 2026: the Myrtle Street "For Rent" vacancy). */
  return /^for rent\b/i.test((ev && ev.title) || '') ||
    /\bvacancy (coming )?open\b/i.test(((ev && ev.title) || '') + ' ' + ((ev && ev.note) || ''));
}
function mergeFbInto(events, fbSnap) {
  const base = (events || []).filter(ev => !evIsListingNotEvent(ev));
  if (!fbSnap || !Array.isArray(fbSnap.events)) return base.slice();
  const seen = new Set(base.map(ev => ev.date + '|' + normalizeEventTitle(ev.title)));
  const out = base.slice();
  fbSnap.events.forEach(ev => {
    if (!ev || !ev.date || !ev.title || evIsListingNotEvent(ev)) return;
    const key = ev.date + '|' + normalizeEventTitle(ev.title);
    if (seen.has(key)) return; // the calendar version wins
    seen.add(key);
    out.push({ date: ev.date, time: ev.time || '', title: ev.title, source: 'Facebook',
               url: ev.url || '', location: ev.location || '', note: ev.note || '',
               fb: true, kind: 'comm' });
  });
  return out;
}
/* Community events (data/community-events.json): hand-added by the site
   team from the county Facebook groups - flyers and posts that never
   become formal Facebook events or calendar entries. Merged last;
   calendar and Facebook-event entries win date+title collisions.
   Entries may carry a note (a details line under the row), an img
   (the event's flyer photo, shown under the row) and a community flag
   the renderer uses to keep them visible past the 16-row cap. */
let communityEventsSnapPromise = null;
function getCommunityEventsSnap() {
  if (!communityEventsSnapPromise) {
    communityEventsSnapPromise = getSnapshot('community-events.json').catch(() => null);
  }
  return communityEventsSnapPromise;
}
function evFuzzySame(a, b) {
  if (!a || !b || a.date !== b.date) return false;
  const ta = normalizeEventTitle(a.title), tb = normalizeEventTitle(b.title);
  if (ta === tb) return true;
  const stop = { the: 1, a: 1, an: 1, of: 1, with: 1, at: 1, and: 1, annual: 1, free: 1, family: 1 };
  const sig = t => t.split(' ').filter(w => w && !stop[w] && !/^\d+(rd|th|st|nd)?$/.test(w));
  const sa = sig(ta), sb = sig(tb);
  if (!sa.length || !sb.length) return false;
  const inter = sa.filter(w => sb.indexOf(w) >= 0);
  return inter.length >= 2 && inter.length >= Math.min(sa.length, sb.length) - 1;
}
function mergeCommunityInto(events, cSnap) {
  const base = events || [];
  if (!cSnap || !Array.isArray(cSnap.events)) return base.slice();
  const seen = new Set(base.map(ev => ev.date + '|' + normalizeEventTitle(ev.title)));
  const out = base.slice();
  cSnap.events.forEach(ev => {
    if (!ev || !ev.date || !ev.title) return;
    // A bare Facebook scrape of this same event under different wording
    // loses to the hand-added community entry, which carries the fuller
    // description and location. (v162: the Scappoose Santa photos event
    // shipped twice this way - FB title differed, so the exact-title
    // check above never caught it. Since v163 FB entries may carry a
    // description of their own, the o.fb flag - not the missing note -
    // is what marks a scrape.)
    for (let i = out.length - 1; i >= 0; i--) {
      const o = out[i];
      if (o && !o.community && o.kind === 'comm' && (o.fb || !o.note) && evFuzzySame(o, ev)) {
        seen.delete(o.date + '|' + normalizeEventTitle(o.title));
        out.splice(i, 1);
      }
    }
    const key = ev.date + '|' + normalizeEventTitle(ev.title);
    if (seen.has(key)) {
      /* A real photo pinned to this community event still belongs on the
         surviving card (image swap, Dec 2026): the calendar/FB entry that
         covers this date+title carries no image of its own, so lend it
         the community entry's photo instead of leaving a generic behind. */
      if (ev.img && ev.img_origin && ev.img_origin !== 'generated') {
        const ex = out.find(o => (o.date + '|' + normalizeEventTitle(o.title)) === key);
        if (ex && !ex.img) { ex.img = ev.img; ex.img_origin = ev.img_origin; ex.img_credit = ev.img_credit || ''; }
      }
      return; // a calendar or FB-event entry already covers it
    }
    seen.add(key);
    out.push({ date: ev.date, time: ev.time || '', title: ev.title, source: ev.source || 'Facebook',
               url: ev.url || '', location: ev.location || '', note: ev.note || '',
               img: ev.img || '', img_origin: ev.img_origin || '', img_credit: ev.img_credit || '', community: true, kind: 'comm' });
  });
  return out;
}
function eventDayDiff(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [ty, tm, td] = todayStrPT().split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86400000);
}
function eventMatchesFilter(ev, filter) {
  const diff = eventDayDiff(ev.date);
  if (filter === 'today') return diff === 0;
  if (filter === 'week') return diff >= 0 && diff <= 6;
  if (filter === 'weekend') {
    if (diff < 0 || diff > 7) return false;
    const dow = new Date(ev.date + 'T12:00:00').getDay();
    return dow === 0 || dow === 6;
  }
  return diff >= -0; // 'all' = today onward within the snapshot window
}
/* ---------- REDESIGN (Nov 19, 2026, shipped v121): events as cards ----------
   Travis asked for the Keep It Local pattern instead of the day-block
   calendar: a mini-month (desktop) / swipeable day-pill strip (mobile)
   for picking a day, then one frosted card per event — date badge,
   title, when, place, source pill, and the ＋ Add calendar button
   INSIDE the card (the old row layout let the button hang off the
   card's right edge on phones). Same merged snapshot, same 16-row cap
   + community/library exemptions, same evcal keys — only the
   presentation changed. */
let cevDay = null;      // 'YYYY-MM-DD' picked in the mini-month / pill strip
let cevOpen = false;    // "See more events" expanded
/* Calendar split (Travis, 2026-11-21): municipal vs community, told
   apart at a glance. Classification is by SOURCE FILE, stamped at
   merge time: entries from the official city/county calendar feed
   (data/events.json) are municipal; Facebook events and community
   submissions are stamped kind:'comm' by their merge functions.
   Anything unstamped defaults to municipal. Both kinds wear a color
   pill (steel blue = City & County, warm orange = Community) plus a
   matching left stripe on the card, and the chips above the list
   filter to one kind. 'All' stays strictly chronological. */
let cevKind = 'all';    // 'all' | 'comm' | 'muni'
function evKindOf(ev) { return ev && ev.kind === 'comm' ? 'comm' : 'muni'; }
function cevKindLabel(kind) {
  if (kind === 'muni') return langCur === 'es' ? 'Ciudad y Condado' : 'City & County';
  return langCur === 'es' ? 'Comunidad' : 'Community';
}
function cevKindBar() {
  const opts = [['all', langCur === 'es' ? 'Todo' : 'All'],
                ['comm', cevKindLabel('comm')],
                ['muni', cevKindLabel('muni')]];
  let h = '<div class="cev-kindbar" role="group" aria-label="Show events by kind">';
  opts.forEach(function (o) {
    h += '<button type="button" class="cev-kind-chip" data-cev-kind="' + o[0]
      + '" aria-pressed="' + (cevKind === o[0]) + '">' + esc(o[1]) + '</button>';
  });
  h += '</div>';
  h += '<p class="cev-legend"><span class="cev-dot cev-dot-comm" aria-hidden="true"></span>'
    + esc(cevKindLabel('comm'))
    + '<span class="cev-legend-sep" aria-hidden="true">·</span>'
    + '<span class="cev-dot cev-dot-muni" aria-hidden="true"></span>'
    + esc(cevKindLabel('muni')) + '</p>';
  return h;
}
const CEV_FIRST = 8;
const CEV_MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CEV_DOW3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function cevParts(dateStr) { const p = String(dateStr || '').split('-').map(Number); return { y: p[0], m: p[1], d: p[2] }; }
function cevLongDate(dateStr) {
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
    .format(new Date(dateStr + 'T12:00:00'));
}
/* v163 (Travis, 2026-11-25): a calendar card OPENS its detail on site -
   the description reads here, without leaving the page - and the source
   element (the Facebook pill, a city/library name) is a real link to the
   event's own page. The kind label (Community / City & County) is plain
   attribution text, styled so it no longer reads as a button. */
function cevSrcLinkLabel(ev) {
  const es = langCur === 'es';
  if (ev.source === 'Facebook') return es ? 'Ver el original en Facebook →' : 'See the original on Facebook →';
  const s = ev.source || 'the source';
  return es ? 'Ver el original en ' + s + ' →' : 'See the original at ' + s + ' →';
}
function cevToggleDetail(card, force) {
  if (!card) return;
  const det = card.querySelector('.cev-detail');
  if (!det) return;
  const open = typeof force === 'boolean' ? force : det.hidden;
  det.hidden = !open;
  card.classList.toggle('cev-open', open);
  const btn = card.querySelector('[data-cev-details]');
  if (btn) {
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.textContent = (langCur === 'es' ? (open ? 'Ocultar' : 'Detalles') : (open ? 'Hide' : 'Details')) + (open ? ' ▴' : ' ▾');
  }
}
function cevCard(ev, today) {
  const p = cevParts(ev.date);
  const dow = new Date(ev.date + 'T12:00:00').getDay();
  const es = langCur === 'es';
  /* Community notes print inline on the card (the standing layout);
     any other description waits inside the detail so long Facebook
     write-ups do not balloon the list. */
  const detailNote = !!ev.note && !ev.community;
  const hasDetail = detailNote || !!ev.url;
  let h = '<article class="cev-card cev-k-' + evKindOf(ev) + (hasDetail ? ' cev-has-detail' : '')
    + '" data-evkey="' + esc(evcalKeyOf(ev)) + '">';
  h += '<div class="cev-badge" aria-hidden="true"><span class="cev-mon">' + CEV_MON3[p.m - 1] + '</span>'
    + '<span class="cev-daynum">' + p.d + '</span><span class="cev-dow">' + CEV_DOW3[dow] + '</span></div>';
  h += '<div class="cev-main' + (ev.img ? ' cev-hasmedia' : '') + '">';
  h += '<div class="cev-text">';
  h += '<h3 class="cev-title">' + esc(String(ev.displayTitle || ev.title||'').replace(/\*+/g,'').trim()) + '</h3>';
  h += '<p class="cev-when">' + esc(cevLongDate(ev.date)) + (ev.time ? ' · ' + esc(ev.time) : '')
    + (ev.date === today ? ' <span class="event-today-badge">Today</span>' : '') + '</p>';
  if (ev.location) h += '<p class="cev-place">' + esc(ev.location) + '</p>';
  if (ev.note && ev.community) h += '<p class="cev-note">' + esc(ev.note) + '</p>';
  h += '</div>';
  if (ev.img) {
    h += '<figure class="cev-media"><img class="cev-photo" src="' + esc(ev.img) + '" alt="' + esc(ev.img_caption || ev.title) + '" loading="lazy" decoding="async">';
    if (ev.img_credit) h += '<figcaption class="cev-photo-credit">' + eventPhotoCredit(ev) + '</figcaption>';
    h += '</figure>';
  }
  h += '<div class="cev-actions">';
  if (!evcalIsCancelled(ev)) {
    h += '<button type="button" class="evcal-btn" data-evcal="' + esc(evcalKeyOf(ev))
      + '" title="Add this event to your calendar">＋ Add</button>';
  }
  if (hasDetail) {
    h += '<button type="button" class="cev-details-btn" data-cev-details="1" aria-expanded="false">'
      + (es ? 'Detalles' : 'Details') + ' ▾</button>';
  }
  h += '<span class="cev-kind cev-kind-' + evKindOf(ev) + '">' + esc(cevKindLabel(evKindOf(ev))) + '</span>';
  if (ev.source === 'Facebook') {
    h += ev.url
      ? '<a class="event-fb-tag cev-src-link" href="' + esc(ev.url) + '" target="_blank" rel="noopener">Facebook</a>'
      : '<span class="event-fb-tag">Facebook</span>';
  } else if (ev.source) {
    h += ev.url
      ? '<a class="cev-src cev-src-link" href="' + esc(ev.url) + '" target="_blank" rel="noopener">' + esc(ev.source) + '</a>'
      : '<span class="cev-src">' + esc(ev.source) + '</span>';
  }
  h += '</div>';
  if (hasDetail) {
    h += '<div class="cev-detail" hidden>';
    if (detailNote) h += '<p class="cev-detail-note">' + esc(ev.note) + '</p>';
    if (ev.url) {
      h += '<a class="cev-src-btn' + (ev.source === 'Facebook' ? ' cev-src-btn-fb' : '')
        + '" href="' + esc(ev.url) + '" target="_blank" rel="noopener">' + esc(cevSrcLinkLabel(ev)) + '</a>';
    }
    h += '</div>';
  }
  h += '</div></article>';
  return h;
}
/* CALENDAR COMPACT (Travis, 2026-12-05): the coming-up list is emitted
   as DAY GROUPS - on desktop the groups flow two-across so a fortnight
   of days takes about half the scrolling, each day wearing its own
   date header; on phone the groups stack in one column and the headers
   hide (every card already carries its date badge), so the phone list
   renders exactly as before. A picked day gets no header of its own -
   the list head above already names it. */
function cevDayGroups(list, today, singleDay) {
  const groups = [];
  let cur = null;
  list.forEach(ev => {
    if (!cur || cur.date !== ev.date) { cur = { date: ev.date, evs: [] }; groups.push(cur); }
    cur.evs.push(ev);
  });
  let h = '<div class="cev-days' + (groups.length === 1 ? ' cev-days-one' : '') + '">';
  groups.forEach(g => {
    h += '<section class="cev-day" data-date="' + esc(g.date) + '">';
    if (!singleDay) {
      h += '<h4 class="cev-day-h">' + esc(cevLongDate(g.date))
        + (g.date === today ? ' <span class="event-today-badge">Today</span>' : '') + '</h4>';
    }
    h += g.evs.map(ev => cevCard(ev, today)).join('');
    h += '</section>';
  });
  h += '</div>';
  return h;
}
function cevMiniMonth(baseList) {
  const today = todayStrPT();
  const tp = cevParts(today);
  const y = tp.y, m = tp.m;
  const evDays = {};
  baseList.forEach(ev => { const p = cevParts(ev.date); if (p.y === y && p.m === m) evDays[p.d] = true; });
  const first = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  const monthName = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' })
    .format(new Date(y, m - 1, 1));
  let h = '<div class="cev-mini-head">' + esc(monthName) + '</div><table class="cev-mini-cal"><thead><tr>';
  ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].forEach(d => { h += '<th>' + d + '</th>'; });
  h += '</tr></thead><tbody><tr>';
  let cell = 0;
  for (let i = 0; i < first; i++) { h += '<td></td>'; cell++; }
  for (let d = 1; d <= days; d++) {
    if (cell > 0 && cell % 7 === 0) h += '</tr><tr>';
    const ds = y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    const has = !!evDays[d];
    const cls = ((has ? ' has' : '') + (ds === today ? ' today' : '') + (cevDay === ds ? ' sel' : '')).trim();
    h += '<td class="' + cls + '">' + (has
      ? '<button type="button" data-cev-day="' + ds + '" aria-pressed="' + (cevDay === ds)
        + '" aria-label="Events on ' + CEV_MON3[m - 1] + ' ' + d + '">' + d + '</button>'
      : String(d)) + '</td>';
    cell++;
  }
  while (cell % 7 !== 0) { h += '<td></td>'; cell++; }
  h += '</tr></tbody></table>';
  return h;
}
function cevPills(baseList) {
  const today = todayStrPT();
  const evDays = {};
  baseList.forEach(ev => { evDays[ev.date] = true; });
  const tp = cevParts(today);
  let h = '';
  for (let i = 0; i < 14; i++) {
    const dt = new Date(tp.y, tp.m - 1, tp.d + i);
    const ds = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0')
      + '-' + String(dt.getDate()).padStart(2, '0');
    h += '<button type="button" class="cev-pill' + (ds === today ? ' today' : '') + (cevDay === ds ? ' sel' : '')
      + '" data-cev-day="' + ds + '" aria-pressed="' + (cevDay === ds)
      + '" aria-label="Events on ' + esc(cevLongDate(ds)) + '">'
      + '<span class="cev-pill-dow">' + CEV_DOW3[dt.getDay()] + '</span>'
      + '<span class="cev-pill-num">' + dt.getDate() + '</span>'
      + (evDays[ds] ? '<span class="cev-pill-dot" aria-hidden="true"></span>' : '') + '</button>';
  }
  return h;
}
function renderEvents() {
  if (typeof evsEnrichAll === 'function') evsEnrichAll();
  const body = $('events-body');
  if (!eventsCache) return;
  const snap = eventsCache;
  const evs = (snap.events || []).filter(ev => ev.date >= todayStrPT()).sort((a, b) =>
    a.date === b.date ? parseTimeToMinutes(a.time) - parseTimeToMinutes(b.time)
                      : (a.date < b.date ? -1 : 1));
  const inFilter = evs.filter(ev => eventMatchesFilter(ev, currentEventFilter));
  /* Calendar split: the kind chips narrow the same merged list by
     source kind before the cap below, so each kind view gets its own
     full set. 'All' is the untouched chronological merge. */
  const kindShown = cevKind === 'all' ? inFilter
    : inFilter.filter(ev => evKindOf(ev) === cevKind);
  /* The 16-row cap keeps the card compact, but hand-picked community
     events always render: they were added on purpose, and some (a
     December fundraiser, a season-long campaign) sort past the cap.
     Scappoose Public Library events get the same exemption (Travis
     approved 2026-11-17, after a resident asked for them by name):
     their full two-week program would otherwise hide past the cap. */
  const shown = kindShown.slice(0, 16);
  kindShown.slice(16).forEach(ev => { if (ev.community || ev.source === 'Scappoose Public Library') shown.push(ev); });
  shown.sort((a, b) => a.date === b.date ? parseTimeToMinutes(a.time) - parseTimeToMinutes(b.time)
                      : (a.date < b.date ? -1 : 1));
  const today = todayStrPT();
  /* Keep the add-to-calendar key map complete: the ＋ Add buttons are
     rendered directly into the cards now, and the delegated click
     handler in initEvCal resolves them through evcalByKey. */
  evcalByKey = {};
  (snap.events || []).forEach(ev => { evcalByKey[evcalKeyOf(ev)] = ev; });
  let html = cevKindBar();
  if (shown.length) {
    /* v163: a picked day lists ALL of that day's events from the full
       kind-filtered set, not just the ones that survived the 16-row
       "coming up" cap - picking Nov 28 used to show 2 of its ~8 events
       and hide the rest entirely, bazaar included. The day markers
       likewise read the full set, so a day with events always shows
       its dot. The default coming-up list keeps the cap as designed. */
    let list = shown.filter(ev => !evEnded(ev, today));
    if (cevDay) list = kindShown.filter(ev => ev.date === cevDay);
    const collapsed = !cevDay && !cevOpen && list.length > CEV_FIRST;
    const visible = collapsed ? list.slice(0, CEV_FIRST) : list;
    html += '<div class="cev-wrap">';
    html += '<div class="cev-mini">' + cevMiniMonth(kindShown) + '</div>';
    html += '<div class="cev-side">';
    html += '<div class="cev-pills" aria-label="Pick a day">' + cevPills(kindShown) + '</div>';
    html += '<div class="cev-list-head">' + (cevDay
      ? '<h3 class="cev-list-h">' + esc(cevLongDate(cevDay)) + '</h3>'
        + '<button type="button" class="cev-reset" data-cev-reset="1">‹ Coming up</button>'
      : '<h3 class="cev-list-h">What&rsquo;s coming up</h3>') + '</div>';
    if (visible.length) html += cevDayGroups(visible, today, !!cevDay);
    else html += '<p class="cev-none">Nothing listed for that day yet.</p>';
    if (!cevDay && list.length > CEV_FIRST) {
      html += '<div class="cev-more-wrap"><button type="button" class="cev-more" data-cev-more="1" aria-expanded="'
        + cevOpen + '">' + (cevOpen
          ? 'Show fewer events'
          : 'See more events <span class="cev-more-n">(' + (list.length - CEV_FIRST) + ' more)</span>')
        + '</button></div>';
    }
    html += '</div></div>';
  } else {
    html += '<p class="no-alerts">' + (cevKind === 'muni'
      ? (langCur === 'es' ? 'Nada en los calendarios de la ciudad o el condado por ahora.'
                          : 'Nothing from the city or county calendars right now.')
      : cevKind === 'comm'
      ? (langCur === 'es' ? 'No hay eventos de la comunidad por ahora.'
                          : 'No community events right now.')
      : ({
      today: 'Nothing left on the calendars for today, the full two weeks are under "All".',
      weekend: 'Nothing on the calendars this weekend in the current snapshot, try "Next 7 days".',
      week: 'Nothing on the calendars in the next 7 days in the current snapshot.'
    }[currentEventFilter] || 'No upcoming events found on the city calendars for the next two weeks.')) + '</p>';
  }
  const county = (snap.sources || []).find(s => /Columbia County/.test(s.name));
  if (county && county.status === 'blocked_needs_browser') {
    html += '<p class="status-note">🏛️ Columbia County\'s own calendar is the one holdout: their website only reveals events inside a full web browser (no readable feed exists). Capturing it from Travis\'s computer is the next fetcher step, the city calendars above are already flowing.</p>';
  }
  if (shown.some(ev => ev.source === 'Facebook')) {
    html += '<p class="status-note">' + (langCur === 'es'
      ? '📘 Además, eventos públicos de Facebook, los más grandes; no todos los volantes aparecen allí.'
      : '📘 Plus public events from Facebook, the big ones; not every flyer gets listed there.') + '</p>';
  }
  body.innerHTML = html;
  /* Keep the picked day's pill in view after a re-render. */
  if (cevDay) {
    const sel = body.querySelector('.cev-pill.sel');
    if (sel && sel.scrollIntoView) { try { sel.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) { /* older browser */ } }
  }
  buildEventScroller();
}
function cevResetView() { cevDay = null; cevOpen = true; renderEvents(); }
function initCevNav() {
  const body = $('events-body');
  if (!body || body.dataset.cevNav) return;
  body.dataset.cevNav = '1';
  body.addEventListener('click', e => {
    const t = e && e.target;
    if (!t || typeof t.closest !== 'function') return;
    const kindBtn = t.closest('[data-cev-kind]');
    if (kindBtn) {
      cevKind = kindBtn.getAttribute('data-cev-kind') || 'all';
      renderEvents();
      return;
    }
    const dayBtn = t.closest('[data-cev-day]');
    if (dayBtn) {
      const ds = dayBtn.getAttribute('data-cev-day');
      cevDay = (cevDay === ds) ? null : ds;
      cevOpen = false;
      renderEvents();
      return;
    }
    if (t.closest('[data-cev-reset]')) { cevDay = null; cevOpen = false; renderEvents(); return; }
    if (t.closest('[data-cev-more]')) { cevOpen = !cevOpen; renderEvents(); return; }
    /* v163: the Details button toggles its card's detail; any other
       click on the card's main area does the same. Clicks on links and
       buttons inside the card (the source link, ＋ Add) keep their own
       behavior and NEVER toggle the detail - the guard below is what
       keeps the Facebook link and the card-open action from fighting. */
    const detBtn = t.closest('[data-cev-details]');
    if (detBtn) {
      const card = detBtn.closest('.cev-card');
      if (card) cevToggleDetail(card);
      return;
    }
    if (t.closest('a, button')) return;
    const card = t.closest('.cev-card');
    if (card) cevToggleDetail(card);
  });
}
initCevNav();
function initEventFilters() {
  const wrap = $('event-filters');
  if (!wrap) return;
  wrap.querySelectorAll('.event-filter-btn').forEach(b => {
    b.addEventListener('click', () => {
      currentEventFilter = b.dataset.filter;
      wrap.querySelectorAll('.event-filter-btn').forEach(x => {
        x.classList.toggle('active', x === b);
        if (x.setAttribute) x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
      });
      renderEvents();
    });
  });
}
async function loadEvents() {
  const body = $('events-body');
  try {
    const snap = await getSnapshot('events.json');
    setSnapUpdated('events-updated', snap.fetched_at);
    eventsCache = snap;
    const fbSnap = await getFbEventsSnap();
    eventsCache.events = mergeFbInto(snap.events || [], fbSnap);
    const cSnap = await getCommunityEventsSnap();
    eventsCache.events = mergeCommunityInto(eventsCache.events, cSnap);
    renderEvents();
  } catch (e) {
    body.innerHTML = '<p class="fallback">⚠️ Events snapshot unavailable right now.</p>';
  }
}

/* ---------- at a glance (synthesis strip) ---------- */
/* The river tile leads with the TIDE (Travis, 2026-11-05): at a
   glance it must say high / low / incoming in plain words, with the
   Port Westward gauge level demoted to the sub-line. The tide state
   comes from the same NOAA predictions the tides card loads
   (tideData['9439201'], St. Helens) — never estimated here. Until
   those land (or if they fail), the tile honestly carries the gauge
   reading it always had. */
let glanceGauge = null; // { h, arrow, glyph } from the USGS fetch below
function glanceTideText() {
  const preds = tideData['9439201'];
  if (!preds || !preds.length) return null;
  const now = Date.now();
  const next = preds.find(p => p.t > now);
  if (!next) return null;
  const when = fmtTime(new Date(next.t));
  const es = langCur === 'es';
  if (next.t - now <= 30 * 60000) { // at the turn: name the tide itself
    return (next.type === 'H'
      ? (es ? 'Marea alta ' : 'High tide ')
      : (es ? 'Marea baja ' : 'Low tide ')) + when + (es ? ' · ahora' : ' · now');
  }
  return next.type === 'H'
    ? (es ? 'Marea entrante · Alta ' : 'Incoming tide · High ') + when
    : (es ? 'Marea saliente · Baja ' : 'Outgoing tide · Low ') + when;
}
function updateGlanceRiver() {
  const valEl = $('glance-river-val');
  if (!valEl) return;
  const subEl = $('glance-river-sub');
  const es = langCur === 'es';
  const tide = glanceTideText();
  if (tide) {
    valEl.textContent = tide;
    if (subEl) subEl.textContent = glanceGauge
      ? (es ? 'Río ' : 'River ') + num(glanceGauge.h, 2) + ' ft ' + glanceGauge.glyph + ' · Port Westward'
      : 'St. Helens · NOAA';
  } else if (glanceGauge) {
    valEl.textContent = num(glanceGauge.h, 2) + ' ft' + glanceGauge.arrow;
    if (subEl) subEl.textContent = es ? 'Medidor de Port Westward · USGS' : 'Port Westward gauge · USGS';
  }
}
function todayStrPT() {
  return new Intl.DateTimeFormat('en-CA',
    { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/* Next-event pill only (Travis, Dec 21, 2026): closure, canceled,
   no-meeting and furlough notices stay in the full calendar but never
   get promoted as the next event. Asterisks from source titles are
   stripped for display. */
function glanceIsNotice(ev) {
  return evsIsNonEvent(ev);
}
function nowMinutesPT(){var p=new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",hour:"numeric",minute:"numeric",hour12:false}).formatToParts(new Date());var h=+p.find(x=>x.type==="hour").value%24,m=+p.find(x=>x.type==="minute").value;return h*60+m;}
function evEnded(ev,today){if(ev.date<today)return true;if(ev.date>today)return false;var t=parseTimeToMinutes(ev.time);return t>0&&t<nowMinutesPT();}
function glanceEventTitle(ev) { return String(ev.title || "").replace(/\*+/g, "").trim(); }
async function loadGlanceNextEvent() {
  // Next event tile — from the events snapshot, FB events merged in
  try {
    const snap = await getSnapshot('events.json');
    const fbSnap = await getFbEventsSnap();
    const today = todayStrPT();
    const cSnap = await getCommunityEventsSnap();
    const evs = mergeCommunityInto(mergeFbInto(snap.events || [], fbSnap), cSnap).filter(ev => !evEnded(ev,today) && !glanceIsNotice(ev)).slice().sort((a, b) =>
      a.date === b.date ? parseTimeToMinutes(a.time) - parseTimeToMinutes(b.time)
                        : (a.date < b.date ? -1 : 1));
    const el = $('glance-events-val');
    if (evs.length) {
      const ev = evs[0];
      glanceNextEvKey = evcalKeyOf(ev);
      const when = ev.date === today ? 'Today ' + (ev.time || '')
        : fmtDay(new Date(ev.date + 'T12:00:00')) + ' ' + (ev.time || '');
      el.textContent = glanceEventTitle(ev);
      el.title = glanceEventTitle(ev);
      el.closest('.glance-tile').querySelector('.glance-sub').textContent = when + (ev.source ? ' · ' + ev.source : '');
    } else {
      el.textContent = 'None scheduled';
    }
  } catch (e) { const el2 = $('glance-events-val'); if (el2 && /Checking/.test(el2.textContent)) el2.textContent = 'See events below'; }
}
async function loadGlance() {
  loadGlanceNextEvent();
  // Bridge tile — from the roads snapshot
  try {
    const roads = await getSnapshot('roads.json');
    const b = roads.bridge || {};
    const el = $('glance-bridge-val');
    el.textContent = { clear: 'Clear', work: 'Work scheduled', alert: 'ALERT posted', unknown: 'Status unknown' }[b.status] || 'Status unknown';
    el.className = 'glance-val ' + (b.status === 'clear' ? 'ok' : b.status === 'alert' ? 'bad' : b.status === 'work' ? 'warn' : '');
  } catch (e) { /* tile keeps its placeholder */ }
  // Alerts tile — live from NWS
  try {
    const d = await getJSON(NWS_ALERTS_URL, { 'Accept': 'application/geo+json' });
    const feats = d.features || [];
    const el = $('glance-alerts-val');
    if (!feats.length) { el.textContent = 'All clear'; el.className = 'glance-val ok'; }
    else {
      const ev = ((feats.find(f => /warning/i.test((f.properties || {}).event || '')) || feats[0]).properties || {}).event || 'Alert';
      el.textContent = feats.length + (feats.length === 1 ? ' alert' : ' alerts') + ' · ' + ev;
      el.className = 'glance-val ' + (/warning/i.test(ev) ? 'bad' : 'warn');
    }
  } catch (e) { /* keep placeholder */ }
  // River tile — Columbia at Port Westward, live from USGS
  try {
    const d = await getJSON(USGS_IV_URL);
    const ts = (d.value.timeSeries || []).find(t =>
      t.sourceInfo.siteCode[0].value === GAUGES[0].site && t.variable.variableCode[0].value === '00065');
    const clean = ((ts.values[0] && ts.values[0].value) || []).filter(v => v.value !== '-999999');
    if (clean.length) {
      const last = clean[clean.length - 1];
      const h = parseFloat(last.value);
      const target = new Date(last.dateTime).getTime() - 24 * 3600 * 1000;
      let best = clean[0], bd = Infinity;
      clean.forEach(v => { const dd = Math.abs(new Date(v.dateTime).getTime() - target); if (dd < bd) { bd = dd; best = v; } });
      const delta = h - parseFloat(best.value);
      const arrow = delta > 0.05 ? ' ▲ rising' : delta < -0.05 ? ' ▼ falling' : ' → steady';
      glanceGauge = { h: h, arrow: arrow, glyph: delta > 0.05 ? '▲' : delta < -0.05 ? '▼' : '→' };
      updateGlanceRiver();
    }
  } catch (e) { /* keep placeholder */ }
}

/* ---------- share + home-screen install ---------- */
let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstallPrompt = e;
});
function initShare() {
  const shareBtn = $('share-btn');
  if (shareBtn) {
    shareBtn.addEventListener('click', async () => {
      const payload = {
        title: 'Columbia County Live',
        text: 'Roads, rivers, weather & the Oscar B ferry for Columbia County, Oregon, one live look:',
        url: 'https://columbiacountylive.com/'
      };
      if (navigator.share) {
        try { await navigator.share(payload); } catch (e) { /* user dismissed */ }
      } else if (navigator.clipboard) {
        try {
          await navigator.clipboard.writeText(payload.url);
          shareBtn.textContent = '✅ Link copied, paste it anywhere';
          setTimeout(() => { shareBtn.textContent = 'Share this page'; }, 3500);
        } catch (e) { /* clipboard unavailable */ }
      }
    });
  }
  const installBtn = $('install-btn');
  const help = $('install-help');
  if (installBtn && help) {
    installBtn.addEventListener('click', async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        try { await deferredInstallPrompt.userChoice; } catch (e) { /* ignore */ }
        deferredInstallPrompt = null;
        return;
      }
      const ua = navigator.userAgent || '';
      if (/iphone|ipad|ipod/i.test(ua)) {
        help.textContent = 'On iPhone/iPad: tap the Share button in Safari (the square with an arrow), then choose "Add to Home Screen".';
      } else if (/android/i.test(ua)) {
        help.textContent = 'On Android: open your browser menu (⋮) and choose "Add to Home screen" or "Install app".';
      } else {
        help.textContent = 'On a computer: look for the install icon at the right of the address bar in Chrome or Edge, or just bookmark this page (Ctrl/Cmd + D), it updates itself.';
      }
      help.hidden = false;
    });
  }
}

/* ---------- the ONE install card (v5, PWA finish) ----------
   The browser's install offer is captured at the top of this file's
   share module (beforeinstallprompt → deferredInstallPrompt). This
   card — in Events & News, the share bar's home — is the single
   proactive surface for it: it appears only when an install is
   actually on offer, the page isn't already running installed, and
   the visitor hasn't dismissed it (the dismissal is remembered in
   localStorage). The share bar's Add-to-home-screen button keeps its
   manual instructions for browsers that never fire the event. */
const INSTALL_DISMISS_KEY = 'ccl-install-dismissed-v1';
/* v40: the dismissal is a timestamp that EXPIRES after 30 days — the
   v5 code stored a bare flag, so one accidental ✕ tap in week one hid
   the card forever. (Values written by the old code don't parse as a
   recent timestamp, so they read as already-expired — intended.) */
const INSTALL_DISMISS_MS = 30 * 24 * 60 * 60 * 1000;
function installDismissed() {
  try {
    const ts = parseInt(window.localStorage.getItem(INSTALL_DISMISS_KEY) || '', 10);
    return !!ts && (Date.now() - ts) < INSTALL_DISMISS_MS;
  } catch (e) { return false; }
}
function initInstallCard() {
  const card = $('install-card');
  if (!card) return;
  let dismissed = installDismissed();
  const standalone = !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  function maybeShow() {
    if (dismissed || standalone || !deferredInstallPrompt) return;
    card.hidden = false;
  }
  window.addEventListener('beforeinstallprompt', () => setTimeout(maybeShow, 600));
  window.addEventListener('appinstalled', () => { card.hidden = true; });
  const go = $('install-card-btn');
  if (go) go.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try { await deferredInstallPrompt.userChoice; } catch (e) { /* ignore */ }
    deferredInstallPrompt = null;
    card.hidden = true;
  });
  const dis = $('install-card-dismiss');
  if (dis) dis.addEventListener('click', () => {
    card.hidden = true;
    try { window.localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now())); } catch (e) { /* session-only */ }
  });
  maybeShow();
}

/* ---------- get the app: the install sheet (v40) ----------
   The diagnosis (~/workspace/ccl-install-fix/DIAGNOSIS.md): the only
   install doors lived in Events & News, and the proactive card only
   appears when beforeinstallprompt fires — never inside Facebook's
   browser, never on iOS. Three neighbours told the 4C's group they
   "cannot see a button anywhere", and they were right. This sheet is
   the fix: a masthead button + drawer entry open it from anywhere;
   inside, the visitor gets STEP 0 first when they're trapped in an
   app webview (Facebook/Instagram, or a non-Safari iOS browser —
   where Add to Home Screen silently no-ops, per Travis's field
   report), then numbered steps for the device they're actually on,
   the other devices' steps folded below, and a real Install button
   whenever the browser has offered one. All copy is static chrome in
   index.html (data-i18n / LANG_ES); this module only decides what
   shows and wires the prompt. */
function initGetApp() {
  const sheet = $('getapp-sheet'), backdrop = $('getapp-backdrop');
  if (!sheet) return;
  const openBtns = [$('getapp-btn'), $('drawer-getapp-btn')].filter(Boolean);
  const closeBtn = $('getapp-close');
  const installBtn = $('getapp-install');
  const step0fb = $('getapp-step0-fb'), step0ios = $('getapp-step0-ios');
  const plats = { ios: $('getapp-ios'), android: $('getapp-android'), desktop: $('getapp-desktop') };
  const other = $('getapp-other'), otherBody = $('getapp-other-body');
  const ua = navigator.userAgent || '';
  const isIOS = /iphone|ipad|ipod/i.test(ua)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /android/i.test(ua);
  const inAppBrowser = /FBAN|FBAV|FB_IAB|Instagram/i.test(ua);
  const iosNonSafari = isIOS && /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  const platform = isIOS ? 'ios' : isAndroid ? 'android' : 'desktop';
  /* Show the detected platform; fold the others into the details. */
  Object.keys(plats).forEach(k => {
    const el = plats[k];
    if (!el) return;
    if (k === platform) { el.hidden = false; }
    else if (otherBody) { el.hidden = false; otherBody.appendChild(el); }
  });
  if (other && otherBody && otherBody.children.length) other.hidden = false;
  function render() {
    if (step0fb) step0fb.hidden = !(inAppBrowser && !isIOS);
    if (step0ios) step0ios.hidden = !(isIOS && (inAppBrowser || iosNonSafari));
    if (installBtn) installBtn.hidden = !deferredInstallPrompt;
  }
  window.addEventListener('beforeinstallprompt', render);
  window.addEventListener('appinstalled', () => { if (installBtn) installBtn.hidden = true; });
  let lastFocus = null;
  function openSheet() {
    render();
    lastFocus = document.activeElement;
    sheet.hidden = false;
    if (backdrop) backdrop.hidden = false;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      sheet.classList.add('open');
      if (backdrop) backdrop.classList.add('open');
    }));
    document.body.classList.add('getapp-on');
    openBtns.forEach(b => b.setAttribute('aria-expanded', 'true'));
    if (closeBtn) closeBtn.focus();
  }
  function closeSheet() {
    if (sheet.hidden) return;
    sheet.classList.remove('open');
    if (backdrop) backdrop.classList.remove('open');
    document.body.classList.remove('getapp-on');
    openBtns.forEach(b => b.setAttribute('aria-expanded', 'false'));
    setTimeout(() => { sheet.hidden = true; if (backdrop) backdrop.hidden = true; }, 320);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  openBtns.forEach(b => b.addEventListener('click', () => {
    /* The drawer entry: close the drawer first, then open the sheet. */
    if (b.id === 'drawer-getapp-btn') {
      const dc = $('drawer-close');
      if (dc && !$('drawer').hidden) { dc.click(); setTimeout(openSheet, 340); return; }
    }
    openSheet();
  }));
  if (closeBtn) closeBtn.addEventListener('click', closeSheet);
  if (backdrop) backdrop.addEventListener('click', closeSheet);
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeSheet(); });
  if (installBtn) installBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try { await deferredInstallPrompt.userChoice; } catch (e) { /* ignore */ }
    deferredInstallPrompt = null;
    installBtn.hidden = true;
    closeSheet();
  });
  window.CCLOpenGetApp = openSheet;
}
/* ---------- Oregon Trail Lanes full sponsor card sheet (v69) ----------
   Same sheet mechanics as Get the app. The full card is the one her
   approved preview promised — "the bigger card visitors open from
   the panel and the directory": the Spot 1 panel cell opens it (tap
   anywhere on the cell except its links/buttons), and so does the
   "See hours & what's on" button on her panel cell and on her
   directory listing. */
function initOtlCard() {
  const sheet = $('otl-sheet');
  if (!sheet) return;
  const backdrop = $('otl-backdrop');
  const closeBtn = $('otl-close');
  const openBtns = Array.from(document.querySelectorAll('[data-otl-open]'));
  let lastFocus = null;
  function openSheet() {
    lastFocus = document.activeElement;
    sheet.hidden = false;
    if (backdrop) backdrop.hidden = false;
    requestAnimationFrame(() => {
      sheet.classList.add('open');
      if (backdrop) backdrop.classList.add('open');
    });
    document.body.classList.add('sponsor-on');
    openBtns.forEach(b => b.setAttribute('aria-expanded', 'true'));
    if (closeBtn) closeBtn.focus();
  }
  function closeSheet() {
    if (sheet.hidden) return;
    sheet.classList.remove('open');
    if (backdrop) backdrop.classList.remove('open');
    document.body.classList.remove('sponsor-on');
    openBtns.forEach(b => b.setAttribute('aria-expanded', 'false'));
    setTimeout(() => { sheet.hidden = true; if (backdrop) backdrop.hidden = true; }, 320);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  openBtns.forEach(b => b.addEventListener('click', openSheet));
  const cell = document.querySelector('[data-otl-cell]');
  if (cell) cell.addEventListener('click', e => {
    if (e.target.closest('a, button')) return;
    openSheet();
  });
  if (closeBtn) closeBtn.addEventListener('click', closeSheet);
  if (backdrop) backdrop.addEventListener('click', closeSheet);
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeSheet(); });
}


/* ---------- end-of-Today signpost (v40) ---------- */
function initSignpost() {
  document.querySelectorAll('[data-signpost-view]').forEach(b =>
    b.addEventListener('click', () => {
      cclShowView(b.dataset ? b.dataset.signpostView : null);
      if (window.scrollTo) { try { window.scrollTo(0, 0); } catch (e) { /* noop */ } }
    }));
}

/* ---------- freshness board ---------- */
const FRESH_ROWS = [
  ['National Weather Service, alerts', 'alerts-updated', 'live'],
  ['National Weather Service, town forecasts', 'forecast-updated', 'live'],
  ['USGS, river gauges', 'rivers-updated', 'live'],
  ['NOAA, river tide predictions', 'tides-updated', 'live'],
  ['Sun & moon, computed on this page (almanac)', 'almanac-updated', 'live'],
  ['USGS, earthquakes', 'quakes-updated', 'live'],
  ['NIFC WFIGS, wildfires', 'fires-updated', 'live'],
  ['Air quality: Open-Meteo model estimate', 'air-updated', 'live'],
  ['ADS-B, aircraft overhead', 'sky-updated', 'mixed'],
  ['ISS orbit data, pass predictions (CelesTrak)', 'iss-passes-updated', 'live'],
  ['Tonight\u2019s sky, clouds & aurora (Open-Meteo / NOAA SWPC)', 'dark-updated', 'live'],
  ['Fetcher, roads, bridge & cameras (ODOT/WSDOT)', 'roads-updated', 'snapshot'],
  ['ODOT TripCheck: Mt. Hood cameras', 'mthood-updated', 'live'],
  ['Fetcher: Oscar B ferry alerts (Wahkiakum Co.)', 'ferry-updated', 'snapshot'],
  ['Fetcher, events (city & county calendars)', 'events-updated', 'snapshot'],
  ['Fetcher, river traffic (AIS)', 'ships-updated', 'snapshot'],
  ['Fetcher, fish counts & salmon tracker (FPC / DART)', 'fish-updated', 'snapshot'],
  ['Fetcher, steelhead basin rain (NOAA MRMS)', 'steelhead-updated', 'snapshot']
];
function renderFreshness() {
  const body = $('freshness-body');
  if (!body) return;
  body.innerHTML = FRESH_ROWS.map(([label, id, kind]) => {
    const t = FRESH[id];
    if (!t) {
      return '<div class="fresh-row"><span class="fresh-dot dot-none"></span><span class="fresh-label">'
        + esc(label) + '</span><span class="fresh-age">not loaded yet</span></div>';
    }
    const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
    const cls = mins < 25 ? 'dot-ok' : mins < 75 ? 'dot-warn' : 'dot-bad';
    const age = mins < 1 ? 'just now' : mins < 60 ? mins + ' min old' : Math.round(mins / 60) + ' hr old';
    const verb = kind === 'snapshot' ? 'collected ' : 'updated ';
    return '<div class="fresh-row"><span class="fresh-dot ' + cls + '"></span><span class="fresh-label">'
      + esc(label) + '</span><span class="fresh-age">' + verb + age + '</span></div>';
  }).join('');
}

/* ---------- go ---------- */
initMap();
initMapTools();
/* v71: no town picker — initTownPicker removed */
initShare();
initInstallCard();
initGetApp();
initOtlCard();
initSignpost();
initEventFilters();
initSkyFilters();
loadGlance();
loadAlerts();
loadForecast(currentTown);
loadRivers();
loadQuakes();
loadFires();
loadAircraft();
loadISS();
loadRoads();
loadRouteAhead();
loadMtHood();

loadShips();
loadFerry();
tickFerryNext();
loadEvents();
setInterval(loadGlance, 10 * 60 * 1000);
setInterval(loadAlerts, 10 * 60 * 1000);
setInterval(loadRivers, 10 * 60 * 1000);
setInterval(loadQuakes, 30 * 60 * 1000);
setInterval(loadFires, 15 * 60 * 1000);
setInterval(loadAircraft, 45 * 1000);
setInterval(loadISS, 15 * 1000);
setInterval(loadRoads, 10 * 60 * 1000);
setInterval(loadMtHood, 10 * 60 * 1000);
setInterval(loadFish, 10 * 60 * 1000);
setInterval(loadCurrents, 30 * 60 * 1000);
setInterval(loadRouteAhead, 30 * 60 * 1000);
setInterval(loadShips, 10 * 60 * 1000);
setInterval(loadFerry, 10 * 60 * 1000);
setInterval(tickFerryNext, 20 * 1000);
setInterval(loadEvents, 30 * 60 * 1000);
setTimeout(renderFreshness, 2500);
setInterval(renderFreshness, 30 * 1000);

/* ---------- since you were away (return-visit briefing) ---------- */
const SINCE_KEY = 'ccl-since-v1';
function sinceLoad() {
  try { return JSON.parse(localStorage.getItem(SINCE_KEY) || 'null'); } catch (e) { return null; }
}
function sinceSave(state) {
  try { localStorage.setItem(SINCE_KEY, JSON.stringify(state)); } catch (e) { /* storage unavailable */ }
}
async function initSince() {
  const card = $('since-card');
  const body = $('since-body');
  if (!card || !body) return;
  const dismiss = $('since-dismiss');
  if (dismiss) dismiss.addEventListener('click', () => { card.hidden = true; });
  const prev = sinceLoad();
  const cur = { t: Date.now(), alerts: null, riverFt: null, evKeys: null, evList: null };
  // Weather alerts — live from NWS, the same feed the alerts card uses
  try {
    const d = await getJSON(NWS_ALERTS_URL, { 'Accept': 'application/geo+json' });
    cur.alerts = (d.features || []).map(f => (f.properties || {}).event || 'Alert');
  } catch (e) { /* signal unavailable this visit */ }
  // Columbia River at Port Westward — live from USGS, the same series as the river tile
  try {
    const d = await getJSON(USGS_IV_URL);
    const ts = (d.value.timeSeries || []).find(t =>
      t.sourceInfo.siteCode[0].value === GAUGES[0].site && t.variable.variableCode[0].value === '00065');
    const clean = ((ts.values[0] && ts.values[0].value) || []).filter(v => v.value !== '-999999');
    if (clean.length) cur.riverFt = parseFloat(clean[clean.length - 1].value);
  } catch (e) { /* signal unavailable this visit */ }
  // Events — the same calendar snapshot the events card renders
  try {
    const snap = await getSnapshot('events.json');
    const today = todayStrPT();
    const evs = (snap.events || []).filter(ev => ev.date >= today).slice().sort((a, b) =>
      a.date === b.date ? parseTimeToMinutes(a.time) - parseTimeToMinutes(b.time)
                        : (a.date < b.date ? -1 : 1));
    cur.evList = evs.map(ev => ({ key: ev.date + '|' + ev.title, title: ev.title, date: ev.date, time: ev.time || '' }));
    cur.evKeys = cur.evList.map(e => e.key);
  } catch (e) { /* signal unavailable this visit */ }

  if (!prev) {
    body.innerHTML = '<p class="since-welcome"><strong>First visit?</strong> This spot keeps watch between your visits. Come back later and it will tell you what changed while you were away, new weather alerts, river movement, and new events on the calendar.</p>';
    card.hidden = false;
  } else if (cur.alerts || cur.riverFt != null || cur.evKeys) {
    const when = fmtDayTime(new Date(prev.t));
    const items = [];
    if (prev.alerts && cur.alerts) {
      const fresh = cur.alerts.filter(a => !prev.alerts.includes(a));
      const cleared = prev.alerts.filter(a => !cur.alerts.includes(a));
      fresh.slice(0, 2).forEach(a => items.push('⚠️ <strong>New alert:</strong> ' + esc(a)));
      if (fresh.length > 2) items.push('⚠️ …and ' + (fresh.length - 2) + ' more new alerts, see Weather Alerts below.');
      if (!fresh.length && cleared.length) {
        items.push('✅ Cleared since then: ' + esc(cleared[0]) + (cleared.length > 1 ? ' and ' + (cleared.length - 1) + ' more' : '') + '.');
      }
    }
    if (prev.riverFt != null && cur.riverFt != null) {
      const delta = cur.riverFt - prev.riverFt;
      if (Math.abs(delta) >= 0.3) {
        items.push('🌊 The Columbia at Port Westward is <strong>' + (delta > 0 ? 'up ' : 'down ')
          + num(Math.abs(delta), 1) + ' ft</strong> since your last visit, now ' + num(cur.riverFt, 2) + ' ft.');
      }
    }
    if (prev.evKeys && cur.evKeys) {
      const freshKeys = cur.evKeys.filter(k => !prev.evKeys.includes(k));
      if (freshKeys.length) {
        const first = (cur.evList || []).find(e => freshKeys.includes(e.key));
        items.push('📅 <strong>' + freshKeys.length + (freshKeys.length === 1 ? ' new event' : ' new events')
          + '</strong> added to the calendar' + (first
            ? ', soonest: ' + esc(first.title) + ' (' + esc(fmtDay(new Date(first.date + 'T12:00:00'))) + (first.time ? ' ' + esc(first.time) : '') + ')'
            : '') + '.');
      }
    }
    body.innerHTML = '<p class="since-when">Since your last visit · ' + esc(when) + '</p>'
      + (items.length
        ? '<ul class="since-list">' + items.map(i => '<li>' + i + '</li>').join('') + '</ul>'
        : '<p class="since-quiet">All quiet, no new alerts, the river is holding, and nothing new on the calendar. The good kind of boring.</p>');
    card.hidden = false;
  }
  // This visit becomes the new baseline — per signal, so a feed that failed
  // today never erases a good older reading for that signal.
  sinceSave({ t: cur.t,
    alerts: cur.alerts || (prev && prev.alerts) || null,
    riverFt: cur.riverFt != null ? cur.riverFt : (prev && prev.riverFt != null ? prev.riverFt : null),
    evKeys: cur.evKeys || (prev && prev.evKeys) || null });
}
initSince();

/* ---------- the county briefing: today's answers, ready to take with you ----------
   Composed entirely from what the panels on this page are already showing —
   it never claims anything the page itself isn't showing. Anything still
   loading (or failed) is left out or said plainly, never filled in. */
function briefingClean(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
function briefingPending(txt) { return !txt || /Loading|Checking|Locating|Working out|Putting/.test(txt); }
function buildBriefing() {
  const now = new Date();
  const lines = ['🌲 COLUMBIA COUNTY LIVE, ' + fmtDay(now) + ' · ' + fmtTime(now) + ' PT', ''];
  // rows = the same gathered facts, structured for the card's visual front.
  // One pass over the panels feeds both renderings — the designed summary a
  // visitor reads and the plain-text note the Copy button produces — so the
  // two can never drift apart.
  const rows = [];
  let ready = 0;
  // Weather alerts — from the alerts panel's own rendered state
  const ab = $('alerts-body');
  if (ab) {
    if (ab.querySelector('.no-alerts')) {
      lines.push('⚠️ Weather: no active watches, warnings, or advisories for Columbia County.');
      rows.push({ icon: '⚠️', label: 'Weather', body: 'No active watches, warnings, or advisories for Columbia County.' });
      ready++;
    } else {
      const heads = ab.querySelectorAll('.alert-item h3');
      if (heads.length) {
        lines.push('⚠️ WEATHER ALERTS IN EFFECT:');
        const items = [];
        heads.forEach(h => { const t = briefingClean(h.textContent); lines.push('• ' + t); items.push(t); });
        rows.push({ icon: '⚠️', label: 'Weather alerts in effect', items, alert: true });
        ready++;
      } else if (ab.querySelector('.fallback')) {
        lines.push('⚠️ Weather alerts couldn\'t load just now, check weather.gov before heading out.');
        rows.push({ icon: '⚠️', label: 'Weather', body: 'Alerts couldn\'t load just now, check weather.gov before heading out.' });
      }
    }
  }
  // Forecast — the first period of the town the forecast card is showing
  const fb = $('forecast-body');
  if (fb) {
    const per = fb.querySelector('.period');
    if (per) {
      const name = briefingClean((per.querySelector('h4') || {}).textContent);
      const temp = briefingClean((per.querySelector('.temp') || {}).textContent);
      const paras = per.querySelectorAll('p');
      const short = paras.length ? briefingClean(paras[0].textContent) : '';
      const extra = paras.length > 1 ? briefingClean(paras[1].textContent) : '';
      lines.push('🌦️ ' + currentTown.name + (name ? ' · ' + name : '') + ': ' + temp
        + (short ? ', ' + short : '') + (extra ? ' (' + extra + ')' : ''));
      rows.push({ icon: '🌦️', label: currentTown.name + (name ? ' · ' + name : ''),
        temp, body: (short ? ', ' + short : '') + (extra ? ' (' + extra + ')' : '') });
      ready++;
    }
  }
  // Bridge + river — the same glance tiles at the top of the page
  const bv = briefingClean(($('glance-bridge-val') || {}).textContent);
  if (bv && !briefingPending(bv)) { lines.push('🌉 Lewis & Clark Bridge: ' + bv + '.'); rows.push({ icon: '🌉', label: 'Lewis & Clark Bridge', body: bv + '.' }); ready++; }
  const rv = briefingClean(($('glance-river-val') || {}).textContent);
  if (rv && !briefingPending(rv)) { lines.push('🌊 Columbia River at Port Westward: ' + rv + '.'); rows.push({ icon: '🌊', label: 'Columbia River at Port Westward', body: rv + '.' }); ready++; }
  // Ferry — the next-boat headline the ferry card is showing
  const fn = $('ferry-next');
  if (fn) {
    const head = fn.querySelector('.ferry-next-head');
    if (head && !briefingPending(head.textContent)) {
      const t = briefingClean(head.textContent);
      lines.push('⛴️ ' + t);
      rows.push({ icon: '⛴️', body: t });
      ready++;
    }
  }
  // Today's events — from the same snapshot the events card renders
  if (eventsCache && (eventsCache.events || []).length) {
    const today = todayStrPT();
    const todays = eventsCache.events.filter(ev => ev.date === today && !evsIsNonEvent(ev) && !evEnded(ev, today))
      .slice().sort((a, b) => parseTimeToMinutes(a.time) - parseTimeToMinutes(b.time));
    if (todays.length) {
      lines.push('📅 Today around the county (' + todays.length + (todays.length === 1 ? ' event' : ' events') + '):');
      const items = [];
      todays.slice(0, 4).forEach(ev => {
        const t = (ev.time ? ev.time + ', ' : '') + ev.title + (ev.source ? ' (' + ev.source + ')' : '');
        lines.push('• ' + t); items.push(t);
      });
      /* Item 2i (Travis, 2026-11-20): the card's visual front no
         longer shows a bare count — today's events render as
         individual clickable cards (row.evs, see briefingRowHtml).
         The copied/spoken text keeps its compact list form. */
      const row = { icon: '📅', label: 'Today around the county', evs: todays };
      if (todays.length > 4) { const more = '…and ' + (todays.length - 4) + ' more, the full list is on the page.'; lines.push('• ' + more); }
      if (todays.length > 6) { row.note = '…and ' + (todays.length - 6) + ' more today, the full list is in the events card.'; }
      rows.push(row);
    } else {
      lines.push('📅 Nothing on the city/county calendars today.');
      rows.push({ icon: '📅', body: 'Nothing on the city/county calendars today.' });
    }
    ready++;
  }
  lines.push('');
  lines.push('Live page (updates all day): https://columbiacountylive.com/');
  lines.push('Sources: National Weather Service · USGS · ODOT/WSDOT snapshots · city & county calendars. Assembled '
    + fmtTime(now) + ' PT, the live page always has the newest numbers.');
  return { text: lines.join('\n'), ready, rows };
}
/* The card's visual front: the briefing rendered as designed rows, built
   from the same structured pass (buildBriefing) that produces the copied
   text — so what a visitor reads here and what they paste from the Copy
   button are the same words from the same source. The raw note text is
   never displayed; it is generated in the background for copy/share. */
const BRIEF_ICO = { '⚠️': 'alert', '🌦️': 'weather', '🌉': 'bridge', '🌊': 'river', '⛴️': 'ferry', '📅': 'calendar' };
function briefingRowHtml(r) {
  const icoName = BRIEF_ICO[r.icon] || null;
  let h = '<div class="briefing-row' + (r.alert ? ' briefing-row-alert' : '') + '">'
    + '<span class="briefing-ico" aria-hidden="true">' + (icoName
      ? '<img src="img/icons/icon-' + icoName + '.png" alt="">' : esc(r.icon || '')) + '</span>'
    + '<div class="briefing-main">';
  if (r.label) h += '<div class="briefing-label">' + esc(r.label) + '</div>';
  if (r.temp || r.body) {
    h += '<div class="briefing-body">'
      + (r.temp ? '<span class="briefing-temp">' + esc(r.temp) + '</span>' : '')
      + (r.body ? esc(r.body) : '') + '</div>';
  }
  if (r.evs && r.evs.length) {
    /* Item 2i: today's events as individual clickable cards —
       calendar-style rows that deep-link to the event, same
       evsOpenEvent path as the event scroller. */
    h += '<div class="brief-ev-grid">' + r.evs.slice(0, 6).map(ev =>
      '<a class="brief-ev-card" href="#events-card" data-evkey="' + esc(evcalKeyOf(ev)) + '">'
      + '<span class="bec-time">' + esc(ev.time || 'All day') + '</span>'
      + '<span class="bec-main"><span class="bec-title">' + esc(ev.title || '') + '</span>'
      + ((ev.location || ev.source) ? '<span class="bec-loc">' + esc(ev.location || ev.source) + '</span>' : '')
      + '</span></a>').join('') + '</div>';
  } else if (r.items && r.items.length) {
    h += '<ul class="briefing-items">' + r.items.map(i => '<li>' + esc(i) + '</li>').join('') + '</ul>';
  }
  if (r.note) h += '<div class="briefing-more">' + esc(r.note) + '</div>';
  return h + '</div></div>';
}
/* v40: the composed HTML is cached and the DOM is only replaced when
   it actually changed. The old code rebuilt #briefing-view from
   scratch every 30 s; on browsers without scroll anchoring (iOS
   Safari, app webviews) each rebuild could yank the page back to the
   card — the "it bounces back to the briefing" report. Identical
   rebuilds, the common case, are now no-ops: the node is untouched. */
let lastBriefingHtml = null;
function refreshBriefing() {
  const view = $('briefing-view');
  if (!view) return;
  const b = buildBriefing();
  const html = b.ready
    ? b.rows.map(briefingRowHtml).join('')
      + '<p class="briefing-foot">Sources: National Weather Service · USGS · ODOT/WSDOT snapshots · city &amp; county calendars. The live page always has the newest numbers.</p>'
    : '<p class="briefing-loading">Still gathering today\'s answers, the panels on this page update first, and this summary follows within the minute.</p>';
  if (html !== lastBriefingHtml) {
    lastBriefingHtml = html;
    view.innerHTML = html;
  }
  const up = $('briefing-updated');
  if (up && b.ready) up.textContent = 'Assembled ' + fmtTime(new Date());
}
function initBriefing() {
  if (!$('briefing-card')) return;
  const note = $('briefing-note');
  const showNote = msg => { if (note) { note.textContent = msg; note.hidden = false; } };
  const copyBtn = $('briefing-copy-btn');
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    refreshBriefing();
    const text = buildBriefing().text;
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { /* clipboard API unavailable — manual fallback below */ }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = !!document.execCommand('copy');
        ta.remove();
      } catch (e) { ok = false; }
    }
    showNote(ok
      ? '✅ Copied, paste it into a text, a post, anywhere. It is stamped with the time it was assembled; the live page stays newer.'
      : 'Copy didn\'t work in this browser, try again, or use Share as text if that button shows above.');
  });
  const shareBtn = $('briefing-share-btn');
  if (shareBtn && navigator.share) {
    shareBtn.hidden = false;
    shareBtn.addEventListener('click', async () => {
      refreshBriefing();
      try { await navigator.share({ title: 'Columbia County Live, today\'s briefing', text: buildBriefing().text }); }
      catch (e) { /* the visitor closed the share sheet — nothing to report */ }
    });
  }
  setTimeout(refreshBriefing, 6000);
  setInterval(refreshBriefing, 30 * 1000);
}
initBriefing();

/* ---------- my town: the page tunes itself around where you live ----------
   Phase 1 is a daily habit, and habits are personal. Pick a home town once
   (kept in this browser's local storage) and the
   forecast opens on it, the map starts there, that town's calendar events
   wear a 📍 badge, and the at-a-glance strip prefers its next event. */
const HOME_KEY = 'ccl-home-town-v1';
let homeTown = null;
let homeVisitor = false;
let homeForecastTouched = false;
// Towns whose calendars the fetcher actually reads (see data/events.json sources).
const HOME_CAL_TOWNS = ['St. Helens', 'Scappoose'];

function homeLoadPref() {
  try {
    const v = window.localStorage.getItem(HOME_KEY);
    if (v === 'visitor') homeVisitor = true;
    else if (v) homeTown = TOWNS.find(t => t.name === v) || null;
  } catch (e) { /* storage blocked — the picker still works for this visit */ }
}
function homeSavePref() {
  try {
    if (homeTown) window.localStorage.setItem(HOME_KEY, homeTown.name);
    else if (homeVisitor) window.localStorage.setItem(HOME_KEY, 'visitor');
    else window.localStorage.removeItem(HOME_KEY);
  } catch (e) { /* non-fatal */ }
}
/* (a) Real, openly licensed photos per town (sources + licenses are
   logged in ~/workspace/ccl-redesign/BUILD-LIST.md). No pick = the
   Beaver Falls scenic (Beaver Creek, Columbia County). */
var TOWN_PHOTOS = {
  'St. Helens': { src: 'img/town-st-helens.jpg', credit: 'Columbia View Park, St. Helens, photo by Cacophony, CC BY 3.0, Wikimedia Commons' },
  'Scappoose': { src: 'img/town-scappoose.jpg', credit: 'Welcome to Scappoose, photo by Cacophony, CC BY 3.0, Wikimedia Commons' },
  'Rainier': { src: 'img/town-rainier.jpg', credit: 'The Columbia River and Lewis & Clark Bridge from Rainier, photo by Kingofthedead, CC BY-SA 4.0, Wikimedia Commons' },
  'Clatskanie': { src: 'img/town-clatskanie.jpg', credit: 'Clatskanie from the air (1930s): U.S. Army aerial via the National Archives, public domain, Wikimedia Commons' },
  'Vernonia': { src: 'img/town-vernonia.jpg', credit: 'The Welcome to Vernonia sign, photo by Geirfuglasker, CC BY-SA 4.0, Wikimedia Commons' },
  'Columbia City': { src: 'img/town-columbia-city.jpg', credit: 'The railroad crossing, Columbia City, photo by M.O. Stevens, CC BY-SA 4.0, Wikimedia Commons' },
  'Warren': { src: 'img/town-warren.jpg', credit: 'The Warren Elementary School sign, Warren, photo by Tedder, CC BY 3.0, Wikimedia Commons' }
};
var TOWN_PHOTO_DEFAULT = { src: 'img/town-default.jpg', credit: 'Beaver Falls, Columbia County, photo by DJ Cane, CC BY-SA 4.0, Wikimedia Commons' };
/* REDESIGN FIX BATCH item 3o (Travis, 2026-11-20 22:20): on a town
   pick the card's TEXT never moves — only the background picture
   changes, with motion: the old photo slides off to the LEFT and the
   new town's photo slides in from the RIGHT underneath the unmoving
   text (same slide language as the view transitions). Applies to
   every pick change, including default scenic → first pick.
   Reduced motion (or a photo that fails to load) = instant swap. */
var homeSlideToken = 0;
function homePhotoApply() {
  var img = document.getElementById('home-bg-img');
  if (!img) return;
  var p = (homeTown && TOWN_PHOTOS[homeTown.name]) || TOWN_PHOTO_DEFAULT;
  var c = document.getElementById('home-photo-credit');
  if (c) c.textContent = p.credit;
  if (img.getAttribute('src') === p.src) return;
  var layer = img.parentNode;
  var reduced = false;
  try { reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { /* keep false */ }
  if (reduced || !layer) { img.setAttribute('src', p.src); return; }
  var token = ++homeSlideToken;
  var pre = new Image();
  pre.onload = function () {
    if (token !== homeSlideToken) return;
    var fresh = document.createElement('img');
    fresh.src = p.src; fresh.alt = '';
    fresh.className = 'town-slide-in';
    layer.appendChild(fresh);
    img.classList.add('town-slide-out');
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        fresh.classList.add('town-slide-go');
        img.classList.add('town-slide-go');
      });
    });
    setTimeout(function () {
      if (token !== homeSlideToken) { fresh.remove(); return; }
      img.classList.remove('town-slide-out', 'town-slide-go');
      img.setAttribute('src', p.src);
      fresh.remove();
    }, 460);
  };
  pre.onerror = function () { if (token === homeSlideToken) img.setAttribute('src', p.src); };
  pre.src = p.src;
}

/* v75: the Your town card's own composed strings (status label, See
   events button, events note). langCur is read only through
   homeLang(): initHome() runs long before the i18n module's
   `let langCur` executes, so a direct read on the boot path would
   hit the temporal dead zone and throw. */
function homeLang() { try { return langCur; } catch (e) { return 'en'; } }
function homeTownLabelHTML() {
  return (homeLang() === 'es' ? 'Tu pueblo: ' : 'Your town: ')
    + '<strong>' + esc(homeTown.name) + '</strong>';
}
function homeEventsLabel() {
  return homeLang() === 'es'
    ? 'Ver los eventos de ' + homeTown.name + ' →'
    : 'See ' + homeTown.name + ' events →';
}
/* Refresh the card's composed strings in place (no refetch, no
   flicker) — called by the langSet wrap further down, and once at
   boot after initLang has applied a stored language pref. */
function homeLangRefresh() {
  if (!homeTown) return;
  const lbl = $('home-status-label');
  if (lbl) lbl.innerHTML = homeTownLabelHTML();
  const btn = $('home-events-btn');
  if (btn) btn.textContent = homeEventsLabel();
  homeRefreshCalNote();
}
function renderHome() {
  const body = $('home-body');
  if (!body) return;
  homePhotoApply();
  if (homeTown) {
    body.innerHTML = '<p class="home-status"><span id="home-status-label">' + homeTownLabelHTML() + '</span> '
      + '<span id="home-cal-note"></span></p>'
      + '<p class="town-line" id="town-forecast">Reading today\'s forecast for ' + esc(homeTown.name) + '…</p>'
      + '<p class="town-line" id="town-river">Reading the river gauges…</p>'
      + '<div class="home-actions">'
      + '<button class="share-btn primary" id="home-events-btn" type="button">' + homeEventsLabel() + '</button>'
      + '<button class="share-btn" id="home-change-btn" type="button">Change town</button>'
      + '<button class="share-btn" id="home-clear-btn" type="button">Show the whole county</button></div>';
    $('home-events-btn').addEventListener('click', () => {
      cclRouteAnchor({ getAttribute: () => '#events-card' });
    });
    $('home-change-btn').addEventListener('click', renderHomePicker);
    $('home-clear-btn').addEventListener('click', () => {
      homeTown = null; homeVisitor = false; homeSavePref();
      renderHomePicker();
      homeApplyBadges();
      loadGlance(); // restore the county-wide next-event tile
      loadShips(); // ETAs fall back to the St. Helens river point
    });
    homeRefreshCalNote();
    townFillForecast(homeTown);
    townFillRiver();
  } else if (homeVisitor) {
    body.innerHTML = '<p class="home-status">🌎 Showing the whole county, no home town set. '
      + '<button class="home-linkbtn" id="home-pick-btn" type="button">Pick a home town instead</button></p>';
    $('home-pick-btn').addEventListener('click', renderHomePicker);
  } else {
    renderHomePicker();
  }
}
function renderHomePicker() {
  const body = $('home-body');
  if (!body) return;
  homePhotoApply();
  body.innerHTML = '<p class="card-note">Where\'s home? Pick your town once and this page remembers, and tunes itself around you: your forecast first, your town on the map, your town\'s events badged, its next event preferred up top.</p>'
    + '<div class="home-chips">' + TOWNS.map(t =>
        '<button class="home-chip' + (homeTown && homeTown.name === t.name ? ' active' : '')
        + '" type="button" data-home-town="' + esc(t.name) + '">' + esc(t.name) + '</button>').join('') + '</div>'
    + '<p class="home-visit"><button class="home-linkbtn" id="home-visitor-btn" type="button">Just visiting, show me the whole county</button></p>';
  body.querySelectorAll('.home-chip').forEach(b => b.addEventListener('click', () => {
    const t = TOWNS.find(x => x.name === b.dataset.homeTown);
    if (!t) return;
    homeTown = t; homeVisitor = false; homeSavePref();
    renderHome();
    homeApplyAll(true);
  }));
  $('home-visitor-btn').addEventListener('click', () => {
    homeTown = null; homeVisitor = true; homeSavePref();
    renderHome();
    homeApplyBadges();
  });
}
function homeRefreshCalNote() {
  const note = $('home-cal-note');
  if (!note || !homeTown) return;
  if (HOME_CAL_TOWNS.indexOf(homeTown.name) === -1) {
    note.textContent = homeTown.name + ' doesn\'t have a calendar in our sources yet, so events stay county-wide for you.';
    return;
  }
  if (!eventsCache) {
    note.textContent = 'Events from ' + homeTown.name + '\'s calendar wear a 📍 badge.';
    return;
  }
  const n = (eventsCache.events || []).filter(ev => (ev.source || '').indexOf(homeTown.name) !== -1).length;
  note.textContent = n
    ? (homeLang() === 'es'
      ? homeTown.name + ' tiene ' + n + ' evento' + (n === 1 ? '' : 's') + ' próximo' + (n === 1 ? '' : 's') + ', ' + (n === 1 ? 'lleva' : 'llevan') + ' una insignia 📍 en la pestaña de Eventos.'
      : homeTown.name + ' has ' + n + ' upcoming event' + (n === 1 ? '' : 's') + ', ' + (n === 1 ? 'it wears' : 'they wear') + ' a 📍 Your town badge over in Events.')
    : homeTown.name + '\'s calendar is in our sources, it\'s quiet right now, and its events will wear a 📍 badge when they appear.';
}
// Switch the forecast once the boot-time load has settled, so the two loads
// never race to paint the card. Gives up if the visitor picks a forecast
// town by hand in the meantime.
function homeForecastSettle() {
  if (!homeTown || homeTown.name === currentTown.name) return;
  const attempt = () => {
    if (!homeTown || homeForecastTouched || currentTown.name === homeTown.name) return true;
    const b = $('forecast-body');
    if (b && !/Loading/.test(b.textContent || '')) { loadForecast(homeTown); return true; }
    return false;
  };
  if (attempt()) return;
  let tries = 0;
  const iv = setInterval(() => { tries++; if (attempt() || tries > 20) clearInterval(iv); }, 400);
}
function homeApplyBadges() {
  const body = $('events-body');
  if (!body) return;
  const want = homeTown ? homeTown.name : '';
  const hasBadges = !!body.querySelector('.cev-home-badge');
  if (body.dataset.homeBadged === want && hasBadges === !!want) return; // converged — observer-safe
  body.querySelectorAll('.cev-home-badge').forEach(el => el.remove());
  body.querySelectorAll('.cev-card-home').forEach(el => el.classList.remove('cev-card-home'));
  if (want && eventsCache && eventsCache.events) {
    const byKey = {};
    eventsCache.events.forEach(ev => { byKey[evcalKeyOf(ev)] = ev; });
    body.querySelectorAll('.cev-card').forEach(card => {
      const ev = byKey[card.getAttribute('data-evkey') || ''];
      if (!ev) return;
      /* Same match the old rows used: the town name in the event's
         source (city calendars) or its location (Facebook events). */
      const hay = (ev.source || '') + ' ' + (ev.location || '');
      if (hay.indexOf(want) !== -1) {
        card.classList.add('cev-card-home');
        const slot = card.querySelector('.cev-actions');
        if (slot) {
          const badge = document.createElement('span');
          badge.className = 'cev-home-badge event-home-badge';
          badge.textContent = '📍 Your town';
          slot.appendChild(badge);
        }
      }
    });
  }
  body.dataset.homeBadged = want;
}
// Prefer the home town's next event in the at-a-glance tile; if the town has
// nothing coming up, leave the county-wide answer the glance loader put there.
function homeGlancePass() {
  if (!homeTown || !eventsCache || !eventsCache.events) return;
  const today = todayStrPT();
  const mine = eventsCache.events
    .filter(ev => !evEnded(ev,today) && !glanceIsNotice(ev) && (ev.source || '').indexOf(homeTown.name) !== -1)
    .sort((a, b) => a.date === b.date
      ? parseTimeToMinutes(a.time) - parseTimeToMinutes(b.time)
      : (a.date < b.date ? -1 : 1));
  if (!mine.length) return;
  const ev = mine[0];
  const el = $('glance-events-val');
  if (!el) return;
  const tile = el.closest('.glance-tile');
  const sub = tile && tile.querySelector('.glance-sub');
  const when = ev.date === today ? 'Today ' + (ev.time || '')
    : fmtDay(new Date(ev.date + 'T12:00:00')) + ' ' + (ev.time || '');
  const wantSub = when + ' · in ' + homeTown.name;
  if (el.textContent !== glanceEventTitle(ev)) el.textContent = glanceEventTitle(ev);
  el.title = glanceEventTitle(ev);
  if (sub && sub.textContent !== wantSub) sub.textContent = wantSub;
}
function homeApplyAll(flyMap) {
  if (!homeTown) return;
  homeForecastSettle();
  if (flyMap && map) { try { map.flyTo([homeTown.lat, homeTown.lon], 12); } catch (e) { /* map is decorative here */ } }
  homeApplyBadges();
  homeGlancePass();
  loadShips(); // the passing-soon ETAs are computed at the home town
}
function initHome() {
  homeLoadPref();
  renderHome();
  const tp = $('town-picker');
  if (tp) tp.addEventListener('click', () => { homeForecastTouched = true; }, true);
  if (window.MutationObserver) {
    const eb = $('events-body');
    if (eb) new MutationObserver(() => { homeApplyBadges(); homeGlancePass(); homeRefreshCalNote(); })
      .observe(eb, { childList: true, subtree: true });
    const gv = $('glance-events-val');
    const tile = gv && gv.closest('.glance-tile');
    if (tile) new MutationObserver(() => homeGlancePass())
      .observe(tile, { childList: true, subtree: true, characterData: true });
  }
  if (homeTown) homeApplyAll(true);
}
initHome();

/* ---------- offline: service worker + the honest offline note (X20 R4) ----------
   The corridor has dead zones, and the moments this page matters most —
   storms, closures, high water — are the moments signal is worst. A service
   worker (sw.js) keeps the shell, the photos, and the last real snapshots on
   the phone: return visits load instantly, and an offline visit shows the
   last collected readings instead of a browser error. Live feeds are never
   cached by the worker, so nothing offline ever pretends to be live — the
   snapshot stamps and the freshness board keep telling their true ages.
   Registration failure is silent: the site works exactly as before without it. */
function initOffline() {
  if ('serviceWorker' in navigator) {
    try {
      /* Update path (v86). Register with updateViaCache 'none' so the
         browser always asks the network whether sw.js changed, and ask
         again every time the app returns to the foreground — an
         installed app kept alive in recents otherwise runs the old
         build indefinitely. When a new worker takes over, the page
         never reloads itself: it offers one small toast, and the
         refresh happens only on the tap. */
      /* Arm the toast for any controller change AFTER the first claim:
         a first-ever visit starts uncontrolled, and its own install
         claiming the page is not an update — but a later change in the
         same session is, so the flag flips instead of staying false. */
      let updateArmed = !!navigator.serviceWorker.controller;
      let updateToastShown = false;
      const showUpdateToast = () => {
        if (updateToastShown || $('update-toast')) return;
        updateToastShown = true;
        const es = homeLang() === 'es';
        const bar = document.createElement('div');
        bar.id = 'update-toast';
        bar.className = 'update-toast';
        bar.setAttribute('role', 'status');
        const msg = document.createElement('span');
        msg.className = 'update-toast-msg';
        msg.textContent = es ? 'Hay una versión nueva del sitio.' : 'A fresh version is ready, tap to refresh';
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'update-toast-go';
        go.textContent = es ? 'Actualizar' : 'Refresh';
        go.addEventListener('click', () => { window.location.reload(); });
        const no = document.createElement('button');
        no.type = 'button';
        no.className = 'update-toast-no';
        no.setAttribute('aria-label', es ? 'Descartar' : 'Dismiss');
        no.textContent = '✕';
        no.addEventListener('click', () => { bar.remove(); });
        bar.append(msg, go, no);
        document.body.appendChild(bar);
      };
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!updateArmed) { updateArmed = true; return; }
        showUpdateToast();
      });
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              try { reg.update().catch(() => {}); } catch (e) { /* older browser */ }
            }
          });
        })
        .catch(() => {});
    } catch (e) { /* no worker, no problem */ }
  }
  const note = $('offline-note');
  if (!note) return;
  const paint = () => { note.hidden = navigator.onLine !== false; };
  window.addEventListener('offline', paint);
  window.addEventListener('online', paint);
  paint();
}
initOffline();

/* ---------- tonight & tomorrow: the evening planning brief (X20 R5) ----------
   Every synthesis on this page so far is present-tense — the glance, the
   commute verdict, the since-card, the briefing all answer "right now". But
   a commuter county runs on two checks a day, and the second one happens
   the night before: tonight's low and frost, tomorrow morning's drive
   weather, the first ferry sailings, what's on tomorrow. This card
   assembles that forward brief from the same official feeds the rest of
   the page already uses (NWS forecast periods, USGS gauge series, the
   Wahkiakum timetable, the calendar snapshot) — nothing is predicted here
   that a source didn't say first, and each line is omitted or stated
   plainly when its source can't be read. */
function planPtDateStr(date) {
  return new Intl.DateTimeFormat('en-CA',
    { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
function planTomorrowStr() {
  const parts = new Intl.DateTimeFormat('en-CA',
    { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date());
  const get = t => parseInt((parts.find(p => p.type === t) || {}).value, 10);
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day') + 1)).toISOString().slice(0, 10);
}
async function planForecastLines(town) {
  if (!forecastUrlCache[town.name]) {
    const pts = await getJSON('https://api.weather.gov/points/'
      + town.lat.toFixed(4) + ',' + town.lon.toFixed(4));
    forecastUrlCache[town.name] = pts.properties.forecast;
  }
  const fc = await getJSON(forecastUrlCache[town.name]);
  const periods = fc.properties.periods || [];
  const nowMs = Date.now();
  const tonight = periods.find(p => !p.isDaytime && new Date(p.endTime).getTime() > nowMs) || null;
  let morning = null;
  if (tonight) {
    const tEnd = new Date(tonight.endTime).getTime();
    morning = periods.find(p => p.isDaytime && new Date(p.startTime).getTime() >= tEnd - 60000) || null;
  }
  if (!morning) {
    const tm = planTomorrowStr();
    morning = periods.find(p => p.isDaytime && planPtDateStr(new Date(p.startTime)) === tm) || null;
  }
  const lines = [];
  if (tonight) {
    lines.push('<li><span class="plan-ico">🌙</span><span><strong>' + esc(tonight.name)
      + ' in ' + esc(town.name) + ':</strong> ' + esc(tonight.shortForecast)
      + ' · low around ' + tonight.temperature + '°' + esc(tonight.temperatureUnit) + '.</span></li>');
  }
  if (morning) {
    const rain = (morning.probabilityOfPrecipitation && morning.probabilityOfPrecipitation.value != null)
      ? ' · rain ' + morning.probabilityOfPrecipitation.value + '%' : '';
    let warn = '';
    if (/(snow|ice|icy|frost|freez)/i.test(morning.shortForecast || '')) {
      warn = ' <span class="plan-warn">⚠️ The forecast itself mentions it, that can mean slick roads before sunrise; leave extra margin.</span>';
    }
    lines.push('<li><span class="plan-ico">🌅</span><span><strong>Tomorrow morning ('
      + esc(fmtDay(new Date(morning.startTime))) + '):</strong> ' + esc(morning.shortForecast)
      + ' · ' + morning.temperature + '°' + esc(morning.temperatureUnit) + rain + '.' + warn + '</span></li>');
  }
  return lines;
}
async function planFerryLine() {
  let alert = false;
  try {
    const snap = await getSnapshot('ferry.json');
    alert = (snap.status === 'ok' && !!snap.alert);
  } catch (e) { /* timetable below is fixed regardless */ }
  const firsts = FERRY_SIDES.map(s => {
    const n = nextSailing(s, { h: 0, m: 1 });
    return { label: s.label.replace(' side', ''), when: fmtClock(n.hour, n.minute) };
  }).sort((a, b) => parseTimeToMinutes(a.when) - parseTimeToMinutes(b.when));
  let html = '<li><span class="plan-ico">⛴️</span><span><strong>First Oscar B sailings tomorrow:</strong> '
    + firsts.map(f => esc(f.label) + ' ' + esc(f.when)).join(' · ') + '.';
  if (alert) html += ' <span class="plan-warn">⚠️ A ferry closure alert is posted, check the ferry card below before counting on them.</span>';
  return html + '</span></li>';
}
async function planEventsLine() {
  const snap = await getSnapshot('events.json');
  const fbSnap = await getFbEventsSnap();
  const allEvents = mergeFbInto(snap.events || [], fbSnap);
  const tm = planTomorrowStr();
  const list = allEvents.filter(ev => ev.date === tm)
    .slice().sort((a, b) => parseTimeToMinutes(a.time) - parseTimeToMinutes(b.time));
  const tp = tm.split('-').map(Number);
  const label = fmtDay(new Date(Date.UTC(tp[0], tp[1] - 1, tp[2], 12)));
  if (!list.length) {
    return '<li><span class="plan-ico">📅</span><span><strong>Tomorrow (' + esc(label)
      + '):</strong> nothing on the city or county calendars.</span></li>';
  }
  const named = list.slice(0, 3).map(ev =>
    (ev.time ? esc(ev.time) + ' ' : '') + esc(ev.title)).join(' · ');
  const more = list.length > 3 ? ' · +' + (list.length - 3) + ' more in the events card' : '';
  return '<li><span class="plan-ico">📅</span><span><strong>Tomorrow (' + esc(label) + '):</strong> '
    + list.length + (list.length === 1 ? ' event' : ' events') + ' around the county, ' + named + more + '.</span></li>';
}
async function planRiverLine() {
  const d = await getJSON(USGS_IV_URL);
  const want = { '14246900': 'Columbia at Port Westward', '14299800': 'Nehalem at Vernonia' };
  const found = {};
  (d.value.timeSeries || []).forEach(ts => {
    const code = ts.sourceInfo.siteCode[0].value;
    if (!want[code] || ts.variable.variableCode[0].value !== '00065') return;
    const clean = ((ts.values[0] && ts.values[0].value) || []).filter(v => v.value !== '-999999');
    if (clean.length < 2) return;
    const last = clean[clean.length - 1];
    const target = new Date(last.dateTime).getTime() - 6 * 3600 * 1000;
    let best = clean[0], bd = Infinity;
    clean.forEach(v => {
      const dd = Math.abs(new Date(v.dateTime).getTime() - target);
      if (dd < bd) { bd = dd; best = v; }
    });
    const delta = parseFloat(last.value) - parseFloat(best.value);
    found[code] = { v: parseFloat(last.value), dir: delta > 0.05 ? 'rising' : (delta < -0.05 ? 'falling' : 'steady') };
  });
  const bits = Object.keys(want).filter(c => found[c])
    .map(c => want[c] + ' ' + num(found[c].v, 2) + ' ft and ' + found[c].dir);
  if (!bits.length) return null;
  return '<li><span class="plan-ico">🌊</span><span><strong>Rivers heading into tomorrow:</strong> '
    + esc(bits.join(' · ')) + ' (last 6 hours).</span></li>';
}
async function buildPlan() {
  const body = $('plan-body');
  if (!body) return;
  const town = homeTown || TOWNS[0];
  const settle = p => p.catch(() => null);
  const [fcLines, ferry, events, river] = await Promise.all([
    settle(planForecastLines(town)), settle(planFerryLine()),
    settle(planEventsLine()), settle(planRiverLine())
  ]);
  const lines = [];
  if (fcLines) lines.push.apply(lines, fcLines);
  if (river) lines.push(river);
  if (ferry) lines.push(ferry);
  if (events) lines.push(events);
  if (!lines.length) {
    body.innerHTML = '<p class="fallback">Tonight\'s brief couldn\'t be assembled just now, the panels below carry the live numbers as always.</p>';
    return;
  }
  body.innerHTML = '<ul class="plan-lines">' + lines.join('') + '</ul>'
    + '<p class="plan-src">Sources: National Weather Service forecast for ' + esc(town.name)
    + ' · USGS gauges · Wahkiakum County ferry timetable · city &amp; county calendars.</p>';
  const up = $('plan-updated');
  if (up) up.textContent = 'Assembled ' + fmtTime(new Date());
}
function initPlan() {
  if (!$('plan-card')) return;
  buildPlan();
  setTimeout(buildPlan, 10000);
  setInterval(buildPlan, 5 * 60 * 1000);
}
initPlan();

/* ---------- events: take it with you (add to your own calendar) ---------- */
// The events card stops being read-only. Every upcoming event gets a
// one-tap "＋ Add" that builds a real .ics calendar file on the spot —
// title, the Pacific start time converted to UTC, the listing source, and
// the official event page — so the visitor's own phone calendar becomes
// the reminder system: it pings them the day of the library storytime or
// the council meeting, and every ping is a reason this page exists.
// The file is generated in the browser from the same snapshot the card
// renders. Cancelled
// events get no button — adding a cancelled meeting to your calendar is
// a trap, not a feature. The calendar block is set to one hour and the
// file says so honestly, pointing at the official page for the real end
// time; events with no listed time become all-day entries.
let evcalByKey = {};
function evcalKeyOf(ev) {
  return [ev.date || '', ev.time || '', ev.title || ''].join('|');
}
function evcalIsCancelled(ev) {
  return /cancel{1,2}ed/i.test(ev.title || '');
}
function evcalHasTime(ev) {
  return /\d{1,2}(:\d{2})?\s*(AM|PM)/i.test(ev.time || '');
}
function evcalPtOffsetMs(utcMs) {
  // How far Pacific Time's wall clock sits ahead of UTC at this instant.
  const parts = {};
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(utcMs))
    .forEach(p => { parts[p.type] = p.value; });
  const wallAsUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day,
    (+parts.hour) % 24, +parts.minute, +parts.second);
  return wallAsUtc - Math.floor(utcMs / 1000) * 1000;
}
function evcalStartUtc(ev) {
  const [y, mo, d] = String(ev.date || '').split('-').map(Number);
  if (!y || !mo || !d) return null;
  const mins = parseTimeToMinutes(ev.time);
  const wallUtc = Date.UTC(y, mo - 1, d, Math.floor(mins / 60), mins % 60);
  // Two passes: the offset depends on the instant, which depends on it.
  let utc = wallUtc - evcalPtOffsetMs(wallUtc + 8 * 3600e3);
  utc = wallUtc - evcalPtOffsetMs(utc);
  return new Date(utc);
}
function evcalStamp(date) {
  const p = n => String(n).padStart(2, '0');
  return date.getUTCFullYear() + p(date.getUTCMonth() + 1) + p(date.getUTCDate())
    + 'T' + p(date.getUTCHours()) + p(date.getUTCMinutes()) + p(date.getUTCSeconds()) + 'Z';
}
function evcalDateStr(dateStr, addDays) {
  const [y, mo, d] = String(dateStr || '').split('-').map(Number);
  if (!y || !mo || !d) return '';
  const dt = new Date(Date.UTC(y, mo - 1, d + (addDays || 0)));
  const p = n => String(n).padStart(2, '0');
  return dt.getUTCFullYear() + p(dt.getUTCMonth() + 1) + p(dt.getUTCDate());
}
function evcalEscText(s) {
  return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/;/g, '\\;')
    .replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}
function evcalFold(line) {
  // RFC 5545 folds content lines at 75 octets; titles here are short, this
  // guards the long description / URL lines.
  const out = [];
  let rest = String(line);
  while (rest.length > 73) { out.push(rest.slice(0, 73)); rest = ' ' + rest.slice(73); }
  out.push(rest);
  return out;
}
function evcalUid(ev) {
  const s = evcalKeyOf(ev);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return 'evcal-' + h.toString(16) + '@columbiacountylive';
}
function evcalIcs(ev) {
  const desc = 'Listed by ' + (ev.source || 'a local calendar')
    + ' and collected by Columbia County Live.'
    + (evcalHasTime(ev)
      ? ' The calendar block is set to one hour, check the official event page for the real end time, the place, and any changes: '
      : ' No start time was listed, this is an all-day entry. Check the official event page for the time, the place, and any changes: ')
    + (ev.url || '');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'PRODID:-//Columbia County Live//Events//EN',
    'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:' + evcalUid(ev),
    'DTSTAMP:' + evcalStamp(new Date())
  ];
  if (evcalHasTime(ev)) {
    const start = evcalStartUtc(ev);
    if (!start) return null;
    lines.push('DTSTART:' + evcalStamp(start), 'DURATION:PT1H');
  } else {
    const day = evcalDateStr(ev.date, 0);
    if (!day) return null;
    lines.push('DTSTART;VALUE=DATE:' + day, 'DTEND;VALUE=DATE:' + evcalDateStr(ev.date, 1));
  }
  lines.push('SUMMARY:' + evcalEscText(ev.title));
  lines.push('DESCRIPTION:' + evcalEscText(desc));
  if (ev.url) lines.push('URL:' + ev.url);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.flatMap(evcalFold).join('\r\n') + '\r\n';
}
function evcalDownload(ev, btn) {
  const ics = evcalIcs(ev);
  if (!ics) return;
  try {
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ccl-' + String(ev.title || 'event').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) + '.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) {} }, 4000);
    if (btn) {
      const old = btn.textContent;
      btn.textContent = '✓ Added, open the file';
      btn.classList.add('evcal-added');
      setTimeout(() => { btn.textContent = old; btn.classList.remove('evcal-added'); }, 3500);
    }
  } catch (e) { /* very old browser: the row's official-page link still works */ }
}
function evcalAddButtons() {
  const body = $('events-body');
  if (!body || !eventsCache || !eventsCache.events) return;
  evcalByKey = {};
  eventsCache.events.forEach(ev => { evcalByKey[evcalKeyOf(ev)] = ev; });
  body.querySelectorAll('.event-row').forEach(row => {
    if (row.querySelector('.evcal-btn')) return; // already served — observer-safe
    const timeEl = row.querySelector('.event-time');
    const titleEl = row.querySelector('.event-title');
    if (!titleEl) return;
    const link = titleEl.querySelector('a');
    const title = (link ? link.textContent : titleEl.textContent || '').trim();
    const time = timeEl ? (timeEl.textContent || '').trim() : '';
    const href = link
      ? (typeof link.getAttribute === 'function' ? link.getAttribute('href')
         : (link.attrs && link.attrs.href) || link.href || '')
      : '';
    const cands = eventsCache.events.filter(e =>
      (e.title || '') === title && (e.time || '') === time);
    if (!cands.length) return;
    const ev = (cands.length > 1 && href
      ? cands.find(e => e.url === href) : null) || cands[0];
    if (!ev || evcalIsCancelled(ev)) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'evcal-btn';
    btn.textContent = '＋ Add';
    btn.title = 'Add "' + ev.title + '" to your calendar';
    btn.dataset.evcal = evcalKeyOf(ev);
    row.appendChild(btn);
  });
}
function initEvCal() {
  const body = $('events-body');
  if (!body) return;
  body.addEventListener('click', e => {
    const t = e && e.target;
    const btn = t && typeof t.closest === 'function' ? t.closest('.evcal-btn') : null;
    if (!btn) return;
    const ev = evcalByKey[btn.dataset.evcal];
    if (ev) evcalDownload(ev, btn);
  });
  if (typeof MutationObserver !== 'undefined') {
    let busy = false;
    const obs = new MutationObserver(() => {
      if (busy) return;
      busy = true;
      try { evcalAddButtons(); } finally { busy = false; }
    });
    obs.observe(body, { childList: true, subtree: true });
  }
  evcalAddButtons();
}
initEvCal();

/* ---------- hear it: the spoken briefing ----------
   Sixteen changes in, everything on this page was visual — but the page's
   core moments are eyes-busy: the US-30 drive the commute verdict serves,
   the run to the ferry landing, hands full, eyes tired, low vision. So the
   briefing card grows a voice. The script is composed for ears from the
   same rendered panel state the text briefing reads — weather alerts
   first, by name; anything not yet loaded is skipped, never invented; a
   failed alerts feed is announced out loud, not hidden. Speech uses the
   phone's own built-in voice (SpeechSynthesis). Each composed line is
   its own short utterance, which also dodges the long-utterance cutoffs
   some browsers impose. The button only appears where the browser can actually speak —
   the same progressive-enhancement rule as the share button. */
let voiceOn = false;
let voiceSession = 0;
function voiceClean(s) {
  return briefingClean(s)
    .replace(/&/g, ' and ')
    .replace(/·/g, ', ')
    .replace(/[—–]/g, ', ')
    .replace(/°F/g, ' degrees')
    .replace(/\(s\)/g, 's')
    .replace(/\bSt\./g, 'Saint')
    .replace(/\bMt\./g, 'Mount')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2300}-\u{23FF}\u{2500}-\u{25FF}\u{2190}-\u{21FF}\uFE0F]/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.])/g, '$1')
    .trim();
}
function buildSpokenBriefing() {
  const now = new Date();
  const lines = ['Columbia County Live. Your county briefing for ' + fmtDay(now)
    + ', as of ' + fmtTime(now) + ' Pacific time.'];
  let ready = 0;
  // Weather alerts first — safety before everything, by name
  const ab = $('alerts-body');
  if (ab) {
    if (ab.querySelector('.no-alerts')) {
      lines.push('Weather alerts: none in effect for Columbia County.');
      ready++;
    } else {
      const names = [];
      ab.querySelectorAll('.alert-item h3').forEach(h => names.push(voiceClean(h.textContent)));
      if (names.length) {
        lines.push('Weather alerts in effect: ' + names.join('. ') + '.');
        ready++;
      } else if (ab.querySelector('.fallback')) {
        lines.push('Weather alerts could not load just now. Check weather dot gov before heading out.');
      }
    }
  }
  // Forecast — the town and first period the forecast card is showing
  const fb = $('forecast-body');
  if (fb) {
    const per = fb.querySelector('.period');
    if (per) {
      const name = briefingClean((per.querySelector('h4') || {}).textContent);
      const temp = briefingClean((per.querySelector('.temp') || {}).textContent);
      const paras = per.querySelectorAll('p');
      const short = paras.length ? briefingClean(paras[0].textContent) : '';
      const extra = paras.length > 1 ? briefingClean(paras[1].textContent) : '';
      lines.push(voiceClean(currentTown.name + ' forecast' + (name ? ', ' + name : '') + ': '
        + temp + (short ? '. ' + short : '') + (extra ? '. ' + extra : '') + '.'));
      ready++;
    }
  }
  // Bridge + river — the glance tiles, translated for ears
  const bv = briefingClean(($('glance-bridge-val') || {}).textContent);
  if (bv && !briefingPending(bv)) { lines.push('Lewis and Clark Bridge: ' + voiceClean(bv) + '.'); ready++; }
  let rv = briefingClean(($('glance-river-val') || {}).textContent);
  if (rv && !briefingPending(rv)) {
    rv = rv.replace('▲ rising', 'and rising').replace('▼ falling', 'and falling').replace('→ steady', 'and steady')
           .replace('▲', 'and rising').replace('▼', 'and falling').replace('→', 'and steady')
           .replace(/\bft\b/g, 'feet');
    lines.push('Columbia River at Port Westward: ' + voiceClean(rv) + '.');
    ready++;
  }
  // Ferry — the next-boat headline, arrows and abbreviations spelled out
  const fn = $('ferry-next');
  if (fn) {
    const head = fn.querySelector('.ferry-next-head');
    if (head && !briefingPending(head.textContent)) {
      lines.push(voiceClean(head.textContent.replace(/→/g, ' to ')
        .replace(/\b(\d+) min\b/g, '$1 minutes')) + '.');
      ready++;
    }
  }
  // Today's events — counted, soonest few named
  if (eventsCache && (eventsCache.events || []).length) {
    const today = todayStrPT();
    const todays = eventsCache.events.filter(ev => ev.date === today && !evsIsNonEvent(ev) && !evEnded(ev, today))
      .slice().sort((a, b) => parseTimeToMinutes(a.time) - parseTimeToMinutes(b.time));
    if (todays.length) {
      let line = 'Today around the county, ' + todays.length + (todays.length === 1 ? ' event' : ' events') + ': '
        + todays.slice(0, 3).map(ev => (ev.time ? ev.time + ', ' : '') + ev.title
            + (ev.source ? ', ' + ev.source : '')).join('. ') + '.';
      if (todays.length > 3) line += ' And ' + (todays.length - 3) + ' more on the page.';
      lines.push(voiceClean(line));
    } else {
      lines.push('Nothing on the city or county calendars today.');
    }
    ready++;
  }
  if (!ready) {
    return { lines: ['Today\'s answers are still loading. Give the page a few seconds, then try listening again.'], ready: 0 };
  }
  lines.push('That\'s the briefing. The live page has the newest numbers, updated all day.');
  return { lines, ready };
}
function voiceSetBtn(on) {
  voiceOn = on;
  const btn = $('briefing-listen-btn');
  if (!btn) return;
  btn.classList.toggle('speaking', on);
  btn.textContent = on ? 'Stop the briefing' : 'Hear the briefing';
  if (btn.setAttribute) btn.setAttribute('aria-pressed', on ? 'true' : 'false');
}
function voiceStop() {
  voiceSession++;
  try { window.speechSynthesis.cancel(); } catch (e) { /* no engine — nothing to stop */ }
  voiceSetBtn(false);
}
function voiceSpeak() {
  const synth = window.speechSynthesis;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return;
  refreshBriefing();
  const b = buildSpokenBriefing();
  voiceStop();
  const session = voiceSession;
  voiceSetBtn(true);
  let pending = b.lines.length;
  const done = () => { if (session === voiceSession && --pending <= 0) voiceSetBtn(false); };
  b.lines.forEach(text => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    u.rate = 1.02;
    u.onend = done;
    u.onerror = done;
    synth.speak(u);
  });
}
function initVoice() {
  const btn = $('briefing-listen-btn');
  if (!btn) return;
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return;
  try { window.speechSynthesis.getVoices(); } catch (e) { /* warm-up only */ }
  btn.hidden = false;
  btn.addEventListener('click', () => { if (voiceOn) voiceStop(); else voiceSpeak(); });
  addEventListener('pagehide', voiceStop);
}
initVoice();

/* ---------- river tides: the ocean, on a schedule (X20 R8) ----------
   Seventeen changes deep, the page knew the river's height (USGS gauges),
   its 48-hour shape (sparklines), and its direction into tomorrow — but
   never the river's own timetable. The Columbia is tidal the whole way
   past St. Helens: twice a day the ocean reaches up the channel and turns
   around, and for anyone launching a boat, working a dock, walking a
   river beach, or timing a fishing hour, the turn IS the schedule. NOAA
   Tides & Currents publishes predictions for two stations inside the
   county — St. Helens (9439201) and Wauna (9439099) — on a free, keyless,
   CORS-open API, the same class of feed as NWS and USGS, so it loads
   browser-direct like they do and the service worker never touches it.
   The card answers three things per station: which way the tide is
   moving right now, when it next turns (with a live countdown), and the
   next four turns after that. Predictions are labeled as predictions —
   river flow shoves real water off them — and each station fails on its
   own with an honest pointer to NOAA. */
const TIDE_STATIONS = [
  { id: '9439201', label: 'St. Helens', sub: 'Downtown waterfront · Columbia City shore' },
  { id: '9439099', label: 'Wauna', sub: 'Up past Clatskanie · the Westport ferry end' }
];
let tideData = {}; // station id -> [{ t: ms epoch, v: feet, type: 'H'|'L' }] sorted by t
function tideYmd(ms) {
  const d = new Date(ms), p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate());
}
function tideWindow() {
  // Pacific calendar days yesterday..tomorrow, so "now" is always bracketed
  // by a previous and a next turn. Date math runs on the PT date in UTC.
  const parts = todayStrPT().split('-').map(Number);
  const base = Date.UTC(parts[0], parts[1] - 1, parts[2]);
  return [tideYmd(base - 864e5), tideYmd(base + 864e5)];
}
function tideInstant(tstr) {
  // NOAA's lst_ldt strings are Pacific wall-clock ("2026-11-04 13:28").
  // Convert with the same two-pass offset the calendar module uses — the
  // offset depends on the instant, which depends on the offset.
  const m = String(tstr || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return NaN;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let utc = wall - evcalPtOffsetMs(wall + 8 * 3600e3);
  utc = wall - evcalPtOffsetMs(utc);
  return utc;
}
function tideUrl(st) {
  const w = tideWindow();
  return 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?begin_date=' + w[0]
    + '&end_date=' + w[1] + '&station=' + st.id + '&product=predictions&datum=MLLW'
    + '&time_zone=lst_ldt&interval=hilo&units=english'
    + '&application=columbiacountylive&format=json';
}
function tideAway(ms) {
  const mins = Math.round(ms / 60000);
  if (mins < 1) return 'any minute now';
  if (mins < 60) return 'in ' + mins + ' min';
  const h = Math.floor(mins / 60), r = mins % 60;
  return 'in ' + h + (r ? 'h ' + String(r).padStart(2, '0') + 'm' : ' hr');
}
async function loadTides() {
  /* The next-turn tides card retired 2026-11-26 — the Tide Chart card
     carries its content now — but the glance tile still leads with this
     same tide data, so the loader runs without the card body. */
  let any = false;
  await Promise.all(TIDE_STATIONS.map(async st => {
    try {
      const d = await getJSON(tideUrl(st));
      const preds = (d.predictions || []).map(p => ({
        t: tideInstant(p.t), v: parseFloat(p.v), type: p.type
      })).filter(p => !isNaN(p.t) && !isNaN(p.v)).sort((a, b) => a.t - b.t);
      if (preds.length) { tideData[st.id] = preds; any = true; }
    } catch (e) { /* this station keeps its last good predictions — or its honest fallback below */ }
  }));
  if (any) setUpdated('tides-updated');
  renderTides();
  updateGlanceRiver(); // the glance tile leads with this same tide data
}
function renderTides() {
  const body = $('tides-body');
  if (!body) return;
  const now = Date.now();
  body.innerHTML = TIDE_STATIONS.map(st => {
    const head = '<div><div class="river-name">' + esc(st.label) + '</div>'
      + '<div class="river-sub">' + esc(st.sub) + '</div></div>';
    const preds = tideData[st.id];
    if (!preds || !preds.length) {
      return '<div class="tide-station">' + head
        + '<p class="fallback">Tide predictions couldn\'t load just now, the official numbers live at '
        + '<a href="https://tidesandcurrents.noaa.gov/stationhome.html?id=' + st.id
        + '" target="_blank" rel="noopener">NOAA Tides &amp; Currents</a>.</p></div>';
    }
    const nextIdx = preds.findIndex(p => p.t > now);
    const next = nextIdx >= 0 ? preds[nextIdx] : null;
    if (!next) {
      return '<div class="tide-station">' + head
        + '<p class="tide-line">The prediction window ran out, a reload brings the next turns.</p></div>';
    }
    const kind = next.type === 'H' ? 'High tide' : 'Low tide';
    let line;
    if (next.t - now <= 30 * 60000) {
      line = '🌊 About <strong>slack water</strong> now, ' + kind.toLowerCase() + ' '
        + num(next.v, 1) + ' ft at ' + fmtTime(new Date(next.t))
        + ' (' + tideAway(next.t - now) + ').';
    } else {
      line = 'The tide is <strong>' + (next.type === 'H' ? 'coming in' : 'going out')
        + '</strong>, next, <strong>' + kind.toLowerCase() + ' ' + num(next.v, 1)
        + ' ft</strong> at ' + fmtTime(new Date(next.t))
        + ' (' + tideAway(next.t - now) + ').';
    }
    const turns = preds.slice(nextIdx, nextIdx + 4).map(p =>
      '<li><span class="tide-turn-t">' + (p.type === 'H' ? '▲ High' : '▼ Low') + ' '
      + fmtTime(new Date(p.t)) + '</span><span class="tide-turn-v">'
      + num(p.v, 1) + ' ft</span></li>').join('');
    return '<div class="tide-station">' + head
      + '<p class="tide-line">' + line + '</p>'
      + '<ul class="tide-turns">' + turns + '</ul></div>';
  }).join('');
}
function tickTides() { if (Object.keys(tideData).length) { renderTides(); updateGlanceRiver(); } }
function initTides() {
  loadTides();
  setInterval(loadTides, 30 * 60 * 1000);
  setInterval(tickTides, 60 * 1000);
}
initTides();

/* ---------- tide chart: the whole curve, three days ----------
   Travis asked for it plainly (2026-11-25): a card like the River
   Levels card, but for the tides — the full predicted curve, not just
   the next turns the Bay/River Tides card lists. The fetcher pulls
   NOAA's hourly predictions (plus the high/low turns) into
   data/tide-chart.json on its normal run; stations whose NOAA feed
   carries only high/low predictions get their curve drawn through
   their own predicted turns, exact at every turn. A high tide in the
   top handful of the year for its station wears a King tide tag —
   the threshold rides in the data (king_ft, the station's ~99th
   percentile predicted high for 2026). */
const TCHART_L = {
  en: {
    loading: 'Loading the tide curve…',
    fail: 'The tide curve couldn\'t load just now, the official predictions live at <a href="https://tidesandcurrents.noaa.gov/" target="_blank" rel="noopener">NOAA Tides &amp; Currents</a>.',
    stnFail: 'Tide predictions couldn\'t load for this station just now, the official numbers live at ',
    rising: 'coming in', falling: 'going out',
    highWord: 'high tide', lowWord: 'low tide',
    nextHigh: 'Next high tide', nextLow: 'Next low tide',
    king: 'King tide', today: 'Today', tomorrow: 'Tomorrow', nowMark: 'now',
    ft: 'ft', predNow: 'predicted height right now'
  },
  es: {
    loading: 'Cargando la curva de mareas…',
    fail: 'La curva de mareas no cargó esta vez, las predicciones oficiales están en <a href="https://tidesandcurrents.noaa.gov/" target="_blank" rel="noopener">NOAA Tides &amp; Currents</a>.',
    stnFail: 'Las predicciones no cargaron para esta estación, los números oficiales están en ',
    rising: 'subiendo', falling: 'bajando',
    highWord: 'pleamar', lowWord: 'bajamar',
    nextHigh: 'Próxima pleamar', nextLow: 'Próxima bajamar',
    king: 'Marea real', today: 'Hoy', tomorrow: 'Mañana', nowMark: 'ahora',
    ft: 'pies', predNow: 'altura predicha ahora mismo'
  }
};
let tchartData = null;   // parsed data/tide-chart.json, kept as last good
let tchartStn = null;    // selected station id
function tchartLang() { try { return homeLang() === 'es' ? 'es' : 'en'; } catch (e) { return 'en'; } }
function tchartAway(ms, es) {
  const mins = Math.round(ms / 60000);
  if (mins < 1) return es ? 'en cualquier momento' : 'any minute now';
  if (mins < 60) return (es ? 'en ' : 'in ') + mins + ' min';
  const h = Math.floor(mins / 60), r = mins % 60;
  return (es ? 'en ' : 'in ') + h + (r ? 'h ' + String(r).padStart(2, '0') + 'm' : (es ? ' h' : ' hr'));
}
function tchartDayKey(ms) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date(ms));
  const g = t => (parts.find(p => p.type === t) || {}).value;
  return g('year') + '-' + g('month') + '-' + g('day');
}
function tchartDayLabel(ms, L) {
  const key = tchartDayKey(ms);
  if (key === todayStrPT()) return L.today;
  if (key === tchartDayKey(Date.now() + 864e5)) return L.tomorrow;
  return new Intl.DateTimeFormat(tchartLang() === 'es' ? 'es' : 'en-US',
    { timeZone: 'America/Los_Angeles', weekday: 'short' }).format(new Date(ms));
}
function tchartIsKing(st, p) { return p && p.type === 'H' && st.king_ft != null && p.v >= st.king_ft; }
async function loadTideChart() {
  const body = $('tidechart-body');
  if (!body) return;
  try {
    const d = await getJSON('data/tide-chart.json');
    if (d && d.stations && d.stations.length) {
      tchartData = d;
      if (!tchartStn || !d.stations.some(s => s.id === tchartStn)) {
        let saved = null;
        try { saved = localStorage.getItem('tchart-stn'); } catch (e) { /* private mode */ }
        tchartStn = d.stations.some(s => s.id === saved) ? saved : d.stations[0].id;
      }
      setUpdated('tidechart-updated');
      renderTideChart();
    } else if (!tchartData) {
      body.innerHTML = '<p class="fallback">⚠️ ' + TCHART_L[tchartLang()].fail + '</p>';
    }
  } catch (e) {
    if (!tchartData) body.innerHTML = '<p class="fallback">⚠️ ' + TCHART_L[tchartLang()].fail + '</p>';
    /* else: keep the last good curve on screen */
  }
}
function renderTideChart() {
  const body = $('tidechart-body');
  if (!body || !tchartData) return;
  const es = tchartLang() === 'es', L = TCHART_L[tchartLang()];
  const st = tchartData.stations.find(s => s.id === tchartStn) || tchartData.stations[0];
  let html = '<div class="tchart-stations" role="group" aria-label="Tide station">'
    + tchartData.stations.map(s =>
      '<button type="button" class="go-trip-btn tchart-stn' + (s.id === st.id ? ' active' : '')
      + '" data-tchart-stn="' + s.id + '" aria-pressed="' + (s.id === st.id) + '">'
      + esc(s.label) + '</button>').join('') + '</div>'
    + '<div class="river-sub tchart-sub">' + esc(st.sub || '') + '</div>';
  if (st.status !== 'ok' || !st.curve || !st.curve.length || !st.hilo || !st.hilo.length) {
    body.innerHTML = html + '<p class="fallback">' + L.stnFail
      + '<a href="https://tidesandcurrents.noaa.gov/stationhome.html?id=' + st.id
      + '" target="_blank" rel="noopener">NOAA Tides &amp; Currents (' + esc(st.label) + ')</a>.</p>';
    return;
  }
  const now = Date.now();
  const curve = st.curve, hilo = st.hilo;
  /* current predicted height: straight interpolation on the curve */
  let cur = null;
  for (let i = 0; i < curve.length - 1; i++) {
    if (curve[i].t <= now && curve[i + 1].t >= now) {
      const f = (now - curve[i].t) / (curve[i + 1].t - curve[i].t);
      cur = curve[i].v + (curve[i + 1].v - curve[i].v) * f;
      break;
    }
  }
  if (cur == null) cur = now < curve[0].t ? curve[0].v : curve[curve.length - 1].v;
  const nextIdx = hilo.findIndex(p => p.t > now);
  const next = nextIdx >= 0 ? hilo[nextIdx] : null;
  const nextHigh = hilo.find(p => p.t > now && p.type === 'H') || null;
  const nextLow = hilo.find(p => p.t > now && p.type === 'L') || null;
  /* the now line, in the Bay Tides card's own phrasing */
  if (next) {
    const kind = next.type === 'H' ? L.highWord : L.lowWord;
    const kingNote = tchartIsKing(st, next) && next.type === 'H'
      ? ' <span class="tchart-king">' + L.king + '</span>' : '';
    if (next.t - now <= 30 * 60000) {
      html += '<p class="tide-line tchart-now">🌊 ' + (es ? 'Casi ' : 'About ')
        + '<strong>' + (es ? 'aguas en calma' : 'slack water') + '</strong> '
        + (es ? 'ahora, ' : 'now, ') + '<strong>' + kind + ' ' + num(next.v, 1) + ' ' + L.ft + '</strong> '
        + (es ? 'a las ' : 'at ') + fmtTime(new Date(next.t))
        + ' (' + tchartAway(next.t - now, es) + ').' + kingNote + '</p>';
    } else {
      html += '<p class="tide-line tchart-now">' + (es ? 'La marea está ' : 'The tide is ')
        + '<strong>' + (next.type === 'H' ? L.rising : L.falling) + '</strong>, '
        + (es ? 'unas ' : 'about ') + '<strong>' + num(cur, 1) + ' ' + L.ft + '</strong> '
        + (es ? 'ahora mismo, rumbo a la ' : 'right now, headed for ')
        + '<strong>' + kind + ' ' + num(next.v, 1) + ' ' + L.ft + '</strong> '
        + (es ? 'a las ' : 'at ') + fmtTime(new Date(next.t))
        + ' (' + tchartAway(next.t - now, es) + ').' + kingNote + '</p>';
    }
  }
  /* next high / next low boxes */
  const box = (p, label) => {
    if (!p) return '<div class="tchart-next-box"><span class="tchart-next-k">' + label
      + '</span><span class="tchart-next-t">—</span></div>';
    return '<div class="tchart-next-box"><span class="tchart-next-k">'
      + (p.type === 'H' ? '▲ ' : '▼ ') + label
      + (tchartIsKing(st, p) ? '<span class="tchart-king">' + L.king + '</span>' : '')
      + '</span><span class="tchart-next-v">' + num(p.v, 1) + ' ' + L.ft + '</span>'
      + '<span class="tchart-next-t">' + tchartDayLabel(p.t, L) + ' · ' + fmtTime(new Date(p.t))
      + ' · ' + tchartAway(p.t - now, es) + '</span></div>';
  };
  html += '<div class="tchart-next">' + box(nextHigh, L.nextHigh) + box(nextLow, L.nextLow) + '</div>';
  /* the curve — the river sparkline's family, grown up: filled SVG area,
     day lines, the turns marked on the water, and a now line */
  const W = 720, H = 236, padL = 40, padR = 8, padT = 18, padB = 22;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const x0 = curve[0].t, x1 = curve[curve.length - 1].t;
  let lo = Infinity, hi = -Infinity;
  curve.concat(hilo).forEach(p => { if (p.v < lo) lo = p.v; if (p.v > hi) hi = p.v; });
  lo -= 0.7; hi += 0.7;
  const X = t => padL + (t - x0) / (x1 - x0) * plotW;
  const Y = v => padT + (hi - v) / (hi - lo) * plotH;
  const botY = padT + plotH;
  const pts = curve.map(p => X(p.t).toFixed(1) + ',' + Y(p.v).toFixed(1)).join(' ');
  let svg = '<div class="tchart-chart"><svg viewBox="0 0 ' + W + ' ' + H
    + '" role="img" aria-label="' + (es ? 'Altura predicha de la marea, tres días' : 'Predicted tide height, three days') + '">';
  for (let d = 1; d <= 2; d++) {
    const mx = X(x0 + d * 864e5);
    svg += '<line x1="' + mx.toFixed(1) + '" y1="' + padT + '" x2="' + mx.toFixed(1)
      + '" y2="' + botY + '" stroke="var(--border)" stroke-width="1"></line>';
  }
  for (let d = 0; d <= 2; d++) {
    svg += '<text class="tchart-axis" x="' + (X(x0 + d * 864e5) + 5).toFixed(1) + '" y="' + (H - 6) + '">'
      + tchartDayLabel(x0 + d * 864e5, L) + '</text>';
  }
  svg += '<text class="tchart-axis" x="' + (padL - 5) + '" y="' + (Y(hi - 0.7) + 4).toFixed(1)
    + '" text-anchor="end">' + num(hi - 0.7, 1) + ' ' + L.ft + '</text>'
    + '<text class="tchart-axis" x="' + (padL - 5) + '" y="' + (Y(lo + 0.7) + 4).toFixed(1)
    + '" text-anchor="end">' + num(lo + 0.7, 1) + ' ' + L.ft + '</text>';
  svg += '<polygon points="' + X(x0).toFixed(1) + ',' + botY + ' ' + pts + ' '
    + X(x1).toFixed(1) + ',' + botY + '" fill="#53c7de" opacity="0.13"></polygon>'
    + '<polyline points="' + pts + '" fill="none" stroke="#53c7de" stroke-width="2" stroke-linejoin="round"></polyline>';
  hilo.forEach(p => {
    if (p.t < x0 || p.t > x1) return;
    const king = tchartIsKing(st, p);
    svg += '<circle cx="' + X(p.t).toFixed(1) + '" cy="' + Y(p.v).toFixed(1) + '" r="3.4" fill="var(--panel)" stroke="'
      + (king ? 'var(--warn)' : '#53c7de') + '" stroke-width="2"></circle>'
      + '<text class="' + (king ? 'tchart-pt-king' : 'tchart-pt') + '" x="' + X(p.t).toFixed(1)
      + '" y="' + (p.type === 'H' ? Y(p.v) - 8 : Y(p.v) + 16).toFixed(1)
      + '" text-anchor="middle">' + num(p.v, 1) + '</text>';
  });
  if (now >= x0 && now <= x1) {
    const nx = X(now);
    svg += '<line x1="' + nx.toFixed(1) + '" y1="' + padT + '" x2="' + nx.toFixed(1)
      + '" y2="' + botY + '" stroke="#f59e0b" stroke-width="1.4" stroke-dasharray="4 3"></line>'
      + '<circle cx="' + nx.toFixed(1) + '" cy="' + Y(cur).toFixed(1) + '" r="3.6" fill="#f59e0b"></circle>'
      + '<text class="tchart-pt-now" x="' + Math.max(padL + 14, Math.min(W - 14, nx)).toFixed(1)
      + '" y="' + (padT - 6) + '" text-anchor="middle">' + L.nowMark + '</text>';
  }
  svg += '</svg></div>';
  html += svg;
  /* the next turns, as a list */
  if (nextIdx >= 0) {
    html += '<ul class="tide-turns tchart-turns">' + hilo.slice(nextIdx, nextIdx + 6).map(p =>
      '<li><span class="tide-turn-t">' + (p.type === 'H' ? '▲ ' + (es ? 'Pleamar' : 'High') : '▼ ' + (es ? 'Bajamar' : 'Low'))
      + ' · ' + tchartDayLabel(p.t, L) + ' ' + fmtTime(new Date(p.t)) + '</span>'
      + '<span class="tide-turn-v">' + num(p.v, 1) + ' ' + L.ft
      + (tchartIsKing(st, p) ? '<span class="tchart-king">' + L.king + '</span>' : '')
      + '</span></li>').join('') + '</ul>';
  }
  body.innerHTML = html;
}
function initTideChart() {
  const body = $('tidechart-body');
  if (!body) return;
  body.addEventListener('click', e => {
    const b = e.target && e.target.closest ? e.target.closest('[data-tchart-stn]') : null;
    if (!b) return;
    tchartStn = b.getAttribute('data-tchart-stn');
    try { localStorage.setItem('tchart-stn', tchartStn); } catch (err) { /* private mode */ }
    renderTideChart();
  });
  loadTideChart();
  setInterval(loadTideChart, 30 * 60 * 1000);
  setInterval(() => { if (tchartData) renderTideChart(); }, 60 * 1000);
}
initTideChart();


/* ---------- fishing conditions: wind, waves and the tide, one card ----------
   Travis-directed, 2026-11-26. The old next-turn tides card (River
   Tides / Bay Tides) is retired: the Tide Chart card above already
   carries the current height, the state, the next high and low and the
   next six turns — a superset of everything it showed. This card takes
   its slot and adds what the chart does not have: the wind (speed +
   gusts), the waves (height + direction, where real data exists) and
   the official marine outlook, all from fetcher-built
   data/fishing.json (NWS gridpoint forecasts, NDBC buoy observations,
   NOAA tide predictions, USGS gauges where the site carries them).
   Charts follow the Tide Chart card's family — filled SVG curves, big
   plain labels, a dashed NOW line — one idea per chart, readable in
   one look, never a multi-axis data dump. Factual only: no fishing
   promises, the numbers and the official outlook, plainly labeled. */
const FISH_L = {
  en: {
    fail: 'Fishing conditions couldn\'t load just now, try again in a bit.',
    compass: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'],
    from: 'from the', wind: 'Wind', waves: 'Waves', tide: 'Tide',
    gustsTo: 'gusts to', mph: 'mph', ft: 'ft', king: 'King tide',
    buoyWord: 'buoy reading', fcstWord: 'forecast for this hour',
    rising: 'coming in', falling: 'going out',
    highWord: 'high tide', lowWord: 'low tide',
    riverLevel: 'River level',
    windChartT: 'Wind, the next 24 hours',
    windChart10T: 'Wind, the next 10 days',
    range24: '24 hours', range10: '10 days',
    waveChartT: 'Waves, the next day and a half',
    windWord: 'Wind', gustWord: 'Gusts', nowMark: 'now',
    waveEvery: 'about every', sec: 'sec',
    outlook: 'The official outlook'
  },
  es: {
    fail: 'Las condiciones de pesca no cargaron esta vez, inténtelo de nuevo en un rato.',
    compass: ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'],
    from: 'desde el', wind: 'Viento', waves: 'Olas', tide: 'Marea',
    gustsTo: 'ráfagas de', mph: 'mph', ft: 'pies', king: 'Marea real',
    buoyWord: 'medición de la boya', fcstWord: 'pronóstico para esta hora',
    rising: 'subiendo', falling: 'bajando',
    highWord: 'pleamar', lowWord: 'bajamar',
    riverLevel: 'Nivel del río',
    windChartT: 'Viento, las próximas 24 horas',
    windChart10T: 'Viento, los próximos 10 días',
    range24: '24 horas', range10: '10 días',
    waveChartT: 'Olas, el próximo día y medio',
    windWord: 'Viento', gustWord: 'Ráfagas', nowMark: 'ahora',
    waveEvery: 'cada', sec: 'seg',
    outlook: 'El pronóstico oficial'
  }
};
let fishwxData = null;    // parsed data/fishing.json, kept as last good
let fishwxPlace = null;   // selected place id (CCL: river / bar)
let fishwxRange = '24h';  // wind chart range: '24h' (default) or '10d'
function fishwxLang() { try { return homeLang() === 'es' ? 'es' : 'en'; } catch (e) { return 'en'; } }
function fishwxCompass(deg, L) {
  if (deg == null || isNaN(deg)) return '';
  return L.compass[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}
function fishwxNowLine(X, now, x0, x1, padT, botY, W, padL, L) {
  if (now < x0 || now > x1) return '';
  const nx = X(now);
  return '<line x1="' + nx.toFixed(1) + '" y1="' + padT + '" x2="' + nx.toFixed(1)
    + '" y2="' + botY + '" stroke="#f59e0b" stroke-width="1.4" stroke-dasharray="4 3"></line>'
    + '<text class="tchart-pt-now" x="' + Math.max(padL + 14, Math.min(W - 14, nx)).toFixed(1)
    + '" y="' + (padT - 6) + '" text-anchor="middle">' + L.nowMark + '</text>';
}
function fishwxTiles(place, L, es) {
  const now = Date.now();
  let tiles = '';
  const w = place.wind_now;
  if (w) {
    tiles += '<div class="tchart-next-box"><span class="tchart-next-k">' + L.wind
      + ' · ' + (w.src === 'buoy' ? L.buoyWord : L.fcstWord) + '</span>'
      + '<span class="tchart-next-v">' + w.mph + ' ' + L.mph + '</span>'
      + '<span class="tchart-next-t">' + L.from + ' ' + fishwxCompass(w.dir_deg, L)
      + (w.gust_mph ? ' · ' + L.gustsTo + ' ' + w.gust_mph + ' ' + L.mph : '')
      + '</span></div>';
  }
  const wv = place.wave_now;
  if (wv) {
    tiles += '<div class="tchart-next-box"><span class="tchart-next-k">' + L.waves
      + ' · ' + L.buoyWord + '</span>'
      + '<span class="tchart-next-v">' + num(wv.ft, 1) + ' ' + L.ft + '</span>'
      + '<span class="tchart-next-t">' + L.from + ' ' + fishwxCompass(wv.dir_deg, L)
      + (wv.period_s ? ' · ' + L.waveEvery + ' ' + Math.round(wv.period_s) + ' ' + L.sec : '')
      + '</span></div>';
  }
  (place.tides || []).forEach(td => {
    tiles += '<div class="tchart-next-box"><span class="tchart-next-k">'
      + esc(td.label) + ' · ' + L.tide + '</span>'
      + '<span class="tchart-next-v">' + (td.state === 'rising' ? '▲ ' : '▼ ')
      + (td.state === 'rising' ? L.rising : L.falling)
      + (td.cur_ft != null ? ' · ' + num(td.cur_ft, 1) + ' ' + L.ft : '') + '</span>'
      + '<span class="tchart-next-t">' + (td.next.type === 'H' ? L.highWord : L.lowWord)
      + ' ' + num(td.next.v, 1) + ' ' + L.ft + ' · ' + fmtTime(new Date(td.next.t))
      + ' (' + tchartAway(td.next.t - now, es) + ')'
      + (td.next.king ? ' · 👑 ' + L.king : '') + '</span></div>';
  });
  if (place.river) {
    tiles += '<div class="tchart-next-box"><span class="tchart-next-k">' + L.riverLevel + '</span>'
      + '<span class="tchart-next-v">' + num(place.river.ft, 1) + ' ' + L.ft + '</span>'
      + '<span class="tchart-next-t">' + esc(place.river.label) + ' · '
      + fmtTime(new Date(place.river.t)) + '</span></div>';
  }
  return tiles ? '<div class="tchart-next fishwx-tiles">' + tiles + '</div>' : '';
}
function fishwxWindChart(place, L, es) {
  const all = place.wind_series;
  if (!all || all.length < 2) return '';
  /* Range toggle (Travis, 2026-11-26): the detailed next-24-hours
     chart stays the default; the 10-day view plots the same hourly
     series (NWS first day + Open-Meteo extension from the fetcher)
     with day separators, a short date label per day and that day's
     peak wind labeled, so it still reads at a glance on a phone.
     Hourly points are plotted as-is — never daily averages. */
  const ten = fishwxRange === '10d';
  const t0 = all[0].t;
  const s = all.filter(p => p.t <= t0 + (ten ? 10 : 1) * 24 * 3600000);
  if (s.length < 2) return '';
  const title = ten ? L.windChart10T : L.windChartT;
  const now = Date.now();
  const W = 720, H = 216, padL = 42, padR = 10, padT = 20, padB = 22;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const x0 = s[0].t, x1 = s[s.length - 1].t;
  let hi = 10;
  s.forEach(p => { hi = Math.max(hi, p.mph, p.gust_mph || 0); });
  hi = Math.ceil((hi + 4) / 5) * 5;
  const X = t => padL + (t - x0) / (x1 - x0) * plotW;
  const Y = v => padT + (hi - v) / hi * plotH;
  const botY = padT + plotH;
  let svg = '<div class="tchart-stations fishwx-range" role="group" aria-label="' + title + '">'
    + '<button type="button" class="go-trip-btn tchart-stn' + (ten ? '' : ' active')
    + '" data-fishwx-range="24h" aria-pressed="' + (!ten) + '">' + L.range24 + '</button>'
    + '<button type="button" class="go-trip-btn tchart-stn' + (ten ? ' active' : '')
    + '" data-fishwx-range="10d" aria-pressed="' + ten + '">' + L.range10 + '</button></div>'
    + '<div class="fishwx-chart-t">' + title + '</div>'
    + '<div class="tchart-chart"><svg viewBox="0 0 ' + W + ' ' + H
    + '" role="img" aria-label="' + title + '">';
  svg += '<text class="tchart-axis" x="' + (padL - 5) + '" y="' + (Y(hi) + 4).toFixed(1)
    + '" text-anchor="end">' + hi + ' ' + L.mph + '</text>'
    + '<text class="tchart-axis" x="' + (padL - 5) + '" y="' + (Y(0) + 4).toFixed(1)
    + '" text-anchor="end">0</text>';
  let dayGroups = null;
  if (!ten) {
    s.forEach((p, i) => {
      if (i % 6 === 0) svg += '<text class="tchart-axis" x="' + X(p.t).toFixed(1)
        + '" y="' + (H - 6) + '" text-anchor="middle">' + fmtTime(new Date(p.t)) + '</text>';
    });
  } else {
    /* day separators + short date labels, one group per local day */
    const groups = [];
    s.forEach(p => {
      const d = new Date(p.t);
      const key = d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
      if (!groups.length || groups[groups.length - 1].key !== key) {
        groups.push({ key, date: d, first: p, peak: p });
      }
      const g = groups[groups.length - 1];
      if (p.mph > g.peak.mph) g.peak = p;
    });
    groups.forEach((g, gi) => {
      if (gi > 0) {
        svg += '<line x1="' + X(g.first.t).toFixed(1) + '" y1="' + padT
          + '" x2="' + X(g.first.t).toFixed(1) + '" y2="' + botY
          + '" stroke="#8fa89c" stroke-width="1" opacity="0.35"></line>';
      }
      const nextT = gi + 1 < groups.length ? groups[gi + 1].first.t : x1;
      const midX = (X(g.first.t) + X(nextT)) / 2;
      const lab = g.date.toLocaleDateString(es ? 'es-US' : 'en-US', { weekday: 'short' })
        + ' ' + g.date.getDate();
      svg += '<text class="tchart-axis" x="' + midX.toFixed(1)
        + '" y="' + (H - 6) + '" text-anchor="middle">' + esc(lab) + '</text>';
    });
    dayGroups = groups; /* day peaks are drawn after the curve, below */
  }
  const gpts = s.filter(p => p.gust_mph != null)
    .map(p => X(p.t).toFixed(1) + ',' + Y(p.gust_mph).toFixed(1)).join(' ');
  if (gpts) svg += '<polyline points="' + gpts + '" fill="none" stroke="#1f8a6d"'
    + ' stroke-width="1.6" stroke-dasharray="5 3" stroke-linejoin="round"></polyline>';
  const pts = s.map(p => X(p.t).toFixed(1) + ',' + Y(p.mph).toFixed(1)).join(' ');
  svg += '<polygon points="' + X(x0).toFixed(1) + ',' + botY + ' ' + pts + ' '
    + X(x1).toFixed(1) + ',' + botY + '" fill="#34c19a" opacity="0.13"></polygon>'
    + '<polyline points="' + pts + '" fill="none" stroke="#34c19a" stroke-width="2"'
    + ' stroke-linejoin="round"></polyline>';
  if (ten && dayGroups) {
    /* each day's peak wind, labeled — the number people plan around */
    dayGroups.forEach(g => {
      const px = Math.max(padL + 18, Math.min(W - 18, X(g.peak.t)));
      svg += '<circle cx="' + X(g.peak.t).toFixed(1) + '" cy="' + Y(g.peak.mph).toFixed(1)
        + '" r="3" fill="var(--panel)" stroke="#34c19a" stroke-width="1.8"></circle>'
        + '<text class="tchart-pt" x="' + px.toFixed(1) + '" y="' + (Y(g.peak.mph) - 7).toFixed(1)
        + '" text-anchor="middle">' + g.peak.mph + '</text>';
    });
  } else {
    let pk = s[0];
    s.forEach(p => { if (p.mph > pk.mph) pk = p; });
    svg += '<circle cx="' + X(pk.t).toFixed(1) + '" cy="' + Y(pk.mph).toFixed(1)
      + '" r="3.4" fill="var(--panel)" stroke="#34c19a" stroke-width="2"></circle>'
      + '<text class="tchart-pt" x="' + X(pk.t).toFixed(1) + '" y="' + (Y(pk.mph) - 8).toFixed(1)
      + '" text-anchor="middle">' + pk.mph + ' ' + L.mph + '</text>';
  }
  svg += fishwxNowLine(X, now, x0, x1, padT, botY, W, padL, L);
  svg += '</svg></div>'
    + '<div class="fishwx-legend"><span class="fishwx-leg"><span class="fishwx-swatch"></span>'
    + L.windWord + '</span><span class="fishwx-leg"><span class="fishwx-swatch fishwx-swatch-gust"></span>'
    + L.gustWord + '</span></div>';
  return svg;
}
function fishwxWaveChart(place, L) {
  const s = place.wave_series;
  if (!s || s.length < 2) return '';
  const now = Date.now();
  const W = 720, H = 216, padL = 42, padR = 10, padT = 20, padB = 22;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const x0 = s[0].t, x1 = s[s.length - 1].t;
  let hi = 0, lo = Infinity;
  s.forEach(p => { if (p.ft > hi) hi = p.ft; if (p.ft < lo) lo = p.ft; });
  lo = Math.max(0, Math.floor(lo) - 1); hi = Math.ceil(hi) + 1;
  const X = t => padL + (t - x0) / (x1 - x0) * plotW;
  const Y = v => padT + (hi - v) / (hi - lo) * plotH;
  const botY = padT + plotH;
  const pts = s.map(p => X(p.t).toFixed(1) + ',' + Y(p.ft).toFixed(1)).join(' ');
  let svg = '<div class="fishwx-chart-t">' + L.waveChartT + '</div>'
    + '<div class="tchart-chart"><svg viewBox="0 0 ' + W + ' ' + H
    + '" role="img" aria-label="' + L.waveChartT + '">';
  svg += '<text class="tchart-axis" x="' + (padL - 5) + '" y="' + (Y(hi) + 4).toFixed(1)
    + '" text-anchor="end">' + hi + ' ' + L.ft + '</text>'
    + '<text class="tchart-axis" x="' + (padL - 5) + '" y="' + (Y(lo) + 4).toFixed(1)
    + '" text-anchor="end">' + lo + ' ' + L.ft + '</text>';
  s.forEach((p, i) => {
    if (i % 3 === 0) svg += '<text class="tchart-axis" x="' + X(p.t).toFixed(1)
      + '" y="' + (H - 6) + '" text-anchor="middle">' + fmtTime(new Date(p.t)) + '</text>';
    svg += '<circle cx="' + X(p.t).toFixed(1) + '" cy="' + Y(p.ft).toFixed(1)
      + '" r="3.2" fill="var(--panel)" stroke="#53c7de" stroke-width="2"></circle>'
      + '<text class="tchart-pt" x="' + X(p.t).toFixed(1) + '" y="' + (Y(p.ft) - 8).toFixed(1)
      + '" text-anchor="middle">' + num(p.ft, 1) + '</text>';
  });
  svg += '<polygon points="' + X(x0).toFixed(1) + ',' + botY + ' ' + pts + ' '
    + X(x1).toFixed(1) + ',' + botY + '" fill="#53c7de" opacity="0.13"></polygon>'
    + '<polyline points="' + pts + '" fill="none" stroke="#53c7de" stroke-width="2"'
    + ' stroke-linejoin="round"></polyline>';
  svg += fishwxNowLine(X, now, x0, x1, padT, botY, W, padL, L);
  svg += '</svg></div>';
  return svg;
}
function renderFishwx() {
  const body = $('fishwx-body');
  if (!body || !fishwxData) return;
  const es = fishwxLang() === 'es', L = FISH_L[fishwxLang()];
  const places = fishwxData.places || [];
  if (!places.length) {
    body.innerHTML = '<p class="fallback">⚠️ ' + L.fail + '</p>';
    return;
  }
  if (!fishwxPlace || !places.some(p => p.id === fishwxPlace)) {
    let saved = null;
    try { saved = localStorage.getItem('fishwx-place'); } catch (e) { /* private mode */ }
    fishwxPlace = places.some(p => p.id === saved) ? saved : places[0].id;
  }
  const place = places.find(p => p.id === fishwxPlace) || places[0];
  let html = '';
  if (places.length > 1) {
    html += '<div class="tchart-stations" role="group" aria-label="Place">'
      + places.map(p =>
        '<button type="button" class="go-trip-btn tchart-stn' + (p.id === place.id ? ' active' : '')
        + '" data-fishwx-place="' + p.id + '" aria-pressed="' + (p.id === place.id) + '">'
        + esc(p.label) + '</button>').join('') + '</div>'
      + '<div class="river-sub tchart-sub">' + esc(place.sub || '') + '</div>';
  } else if (place.sub) {
    html += '<div class="river-sub tchart-sub">' + esc(place.sub) + '</div>';
  }
  html += fishwxTiles(place, L, es);
  html += fishwxWindChart(place, L, es);
  html += fishwxWaveChart(place, L);
  if (place.zones && place.zones.length) {
    html += '<div class="fishwx-zones"><div class="fishwx-chart-t">' + L.outlook + '</div>'
      + place.zones.map(z => '<p class="fishwx-zone"><strong>' + esc(z.name)
        + ':</strong> ' + esc(z.text) + '</p>').join('') + '</div>';
  }
  body.innerHTML = html;
}
async function loadFishwx() {
  const body = $('fishwx-body');
  if (!body) return;
  try {
    const d = await getJSON('data/fishing.json');
    if (d && d.places && d.places.length) {
      fishwxData = d;
      setUpdated('fishwx-updated');
      renderFishwx();
    } else if (!fishwxData) {
      body.innerHTML = '<p class="fallback">⚠️ ' + FISH_L[fishwxLang()].fail + '</p>';
    }
  } catch (e) {
    if (!fishwxData) body.innerHTML = '<p class="fallback">⚠️ ' + FISH_L[fishwxLang()].fail + '</p>';
    /* else: keep the last good conditions on screen */
  }
}
function initFishwx() {
  const body = $('fishwx-body');
  if (!body) return;
  body.addEventListener('click', e => {
    const r = e.target && e.target.closest ? e.target.closest('[data-fishwx-range]') : null;
    if (r) {
      fishwxRange = r.getAttribute('data-fishwx-range') === '10d' ? '10d' : '24h';
      renderFishwx();
      return;
    }
    const b = e.target && e.target.closest ? e.target.closest('[data-fishwx-place]') : null;
    if (!b) return;
    fishwxPlace = b.getAttribute('data-fishwx-place');
    try { localStorage.setItem('fishwx-place', fishwxPlace); } catch (err) { /* private mode */ }
    renderFishwx();
  });
  loadFishwx();
  setInterval(loadFishwx, 30 * 60 * 1000);
  setInterval(() => { if (fishwxData) renderFishwx(); }, 60 * 1000);
}
initFishwx();

/* ---------- heritage & history: the county's cultural baseline ----------
   Travis-directed, 2026-11-26. Two data files, two owners:
   data/heritage.json is HAND-CURATED (same pattern as
   data/community-events.json — the fetcher never writes it); every item
   was verified from the source URL stored in its record.
   data/cultural-count.json is computed by the fetcher at publish time
   (fetcher/count_cultural.py): unique cultural events across the three
   event feeds, date >= the count date, plus the heritage item count.
   The card renders the list only. The counts stay on record in
   data/cultural-count.json for the CCCC baseline; they are NOT
   displayed on the card (Travis, 2026-11-26: no counter on it). */
const HERITAGE_L = {
  en: {
    failed: 'The heritage list could not load just now, try again in a bit.',
    src: 'Source'
  },
  es: {
    failed: 'La lista patrimonial no pudo cargar en este momento, inténtelo de nuevo en un rato.',
    src: 'Fuente'
  }
};
const HERITAGE_TYPES_ES = {
  'Museum': 'Museo',
  'Historic building': 'Edificio histórico',
  'Historic district': 'Distrito histórico',
  'Historic trail': 'Sendero histórico',
  'Historic cemeteries': 'Cementerios históricos',
  'Natural feature': 'Sitio natural'
};
let heritageData = null;
function heritageLang() { return homeLang() === 'es' ? 'es' : 'en'; }
function renderHeritage() {
  const body = $('heritage-body');
  if (!body) return;
  const L = HERITAGE_L[heritageLang()];
  const items = (heritageData && heritageData.items) || [];
  if (!items.length) {
    body.innerHTML = '<p class="status-note">' + L.failed + '</p>';
    return;
  }
  let html = '<ul class="heritage-list">';
  items.forEach(it => {
    const type = heritageLang() === 'es' && HERITAGE_TYPES_ES[it.type]
      ? HERITAGE_TYPES_ES[it.type] : it.type;
    html += '<li class="heritage-item">'
      + '<div class="heritage-name">' + esc(it.name) + '</div>'
      + '<div class="heritage-meta">' + esc(it.town) + ' · ' + esc(type) + '</div>'
      + '<p class="heritage-blurb">' + esc(it.blurb) + '</p>'
      + (it.url ? '<a class="heritage-src" href="' + esc(it.url) + '" target="_blank" rel="noopener">'
        + L.src + ': ' + esc(it.source || '') + '</a>' : '')
      + '</li>';
  });
  html += '</ul>';
  body.innerHTML = html;
}
async function loadHeritage() {
  try { heritageData = await getJSON('data/heritage.json'); }
  catch (e) { /* keep null: renderHeritage shows the honest failure note */ }
  renderHeritage();
}
loadHeritage();
setInterval(() => { if (heritageData) renderHeritage(); }, 60 * 1000);

/* ---------- see the station: ISS pass predictions ---------- */
/* X20 Round 9. The Sky card always knew where the station IS (a dot on
   the map, a lat/lon line) but never when to LOOK — and the look-up
   moment is the whole payoff: a bright, silent, Venus-bright streak
   crossing your own sky, the most shareable thing this page can offer
   and a reason to come back at a specific minute. So the page now does
   real orbital math in the browser: it fetches the station's published
   orbit (a two-line element set — NORAD data via the keyless, CORS-open
   tle.ivanstanojevic.me, with CelesTrak as fallback; cached 12 hours in
   the visitor's own browser) and propagates it with the satellite.js
   library (the same class of versioned CDN as Leaflet) to find every
   crossing over the visitor's home town (Round 3's pref, else
   St. Helens) in the next 48 hours. Each crossing is classified at its
   peak with real sun geometry — the observer's sun elevation plus an
   Earth-shadow test — so "visible" is earned, never assumed: daylight
   crossings and shadow crossings are labeled as what they are. Only
   crossings peaking at 20° or higher are listed — high enough to clear
   a forested county's treeline. Everything degrades honestly: no
   library or no orbit data means a plain fallback line and the live
   position above keeps working. $0, keyless. */
const PASS_TLE_KEY = 'ccl-iss-tle-v1';
const PASS_TLE_JSON = 'https://tle.ivanstanojevic.me/api/tle/25544';
const PASS_TLE_TEXT = 'https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE';
let passPasses = null;     // crossings computed for passObsName
let passObsName = '';      // town passPasses were computed for
let passStampText = '';    // 'Updated …' text for the iss-passes-updated span
let passState = 'loading'; // loading | ok | nolib | notle

function passSatLib() {
  try {
    return (typeof satellite !== 'undefined' && satellite && satellite.twoline2satrec)
      ? satellite : null;
  } catch (e) { return null; }
}
function passObserver() {
  try { if (typeof homeTown !== 'undefined' && homeTown) return homeTown; } catch (e) { /* fall through */ }
  return TOWNS[0];
}
function passCompass(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}
function passAway(ms) {
  const mins = Math.round(ms / 60000);
  if (mins < 1) return 'any minute now';
  if (mins < 60) return 'in ' + mins + ' min';
  const h = Math.floor(mins / 60), r = mins % 60;
  return 'in ' + h + (r ? 'h ' + String(r).padStart(2, '0') + 'm' : ' hr');
}
function passSunEci(date) {
  // Low-precision solar position (Astronomical Almanac) — a unit vector
  // in ECI coordinates; good to ~0.01°, far more than a visible/not call needs.
  const n = date.getTime() / 86400000 + 2440587.5 - 2451545.0; // days since J2000.0
  const L = (280.460 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * Math.PI / 180;
  const lam = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * Math.PI / 180;
  const eps = (23.439 - 0.0000004 * n) * Math.PI / 180;
  return { x: Math.cos(lam), y: Math.cos(eps) * Math.sin(lam), z: Math.sin(eps) * Math.sin(lam) };
}
function passSunlit(pos, sun) {
  // Sunlit unless the Earth itself blocks the sun: satellite on the
  // anti-sun side with a perpendicular miss distance under one Earth radius.
  const dot = pos.x * sun.x + pos.y * sun.y + pos.z * sun.z;
  if (dot >= 0) return true;
  const px = pos.x - dot * sun.x, py = pos.y - dot * sun.y, pz = pos.z - dot * sun.z;
  return Math.sqrt(px * px + py * py + pz * pz) >= 6371;
}
async function passFetchTle() {
  try {
    const c = JSON.parse(window.localStorage.getItem(PASS_TLE_KEY) || 'null');
    if (c && c.line1 && c.line2 && Date.now() - c.at < 12 * 3600e3) return c;
  } catch (e) { /* no cache — fetch below */ }
  const save = c => {
    try { window.localStorage.setItem(PASS_TLE_KEY, JSON.stringify(c)); } catch (e) { /* storage unavailable */ }
    return c;
  };
  try {
    const d = await getJSON(PASS_TLE_JSON);
    if (d && d.line1 && d.line2) return save({ line1: String(d.line1), line2: String(d.line2), at: Date.now() });
  } catch (e) { /* primary source down — try CelesTrak directly */ }
  try {
    const r = await fetch(PASS_TLE_TEXT);
    if (r && r.ok && r.text) {
      const lines = (await r.text()).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      const i = lines.findIndex(l => l.indexOf('1 25544') === 0);
      if (i >= 0 && lines[i + 1]) return save({ line1: lines[i], line2: lines[i + 1], at: Date.now() });
    }
  } catch (e) { /* both sources down */ }
  return null;
}
function passLook(sat, satrec, date, obsGd) {
  const pv = sat.propagate(satrec, date);
  // A decayed or mangled orbit can propagate to NaN — treat it as no reading.
  if (!pv || !pv.position || !isFinite(pv.position.x)) return null;
  const ecf = sat.eciToEcf(pv.position, sat.gstime(date));
  const la = sat.ecfToLookAngles(obsGd, ecf);
  return { el: sat.radiansToDegrees(la.elevation), az: sat.radiansToDegrees(la.azimuth) };
}
function passCompute(sat, tle, town) {
  const satrec = sat.twoline2satrec(tle.line1, tle.line2);
  const obsGd = {
    longitude: sat.degreesToRadians(town.lon),
    latitude: sat.degreesToRadians(town.lat),
    height: 0.05
  };
  const start = Date.now() - 10 * 60000;      // catch a crossing already overhead
  const end = Date.now() + 48 * 3600e3;
  const step = 20000;
  const passes = [];
  let cur = null, lastAz = 0;
  for (let t = start; t <= end; t += step) {
    const look = passLook(sat, satrec, new Date(t), obsGd);
    const el = look ? look.el : -90;
    if (look) lastAz = look.az;
    if (el > 10) {
      if (!cur) cur = { start: t, end: t, peakT: t, peakEl: el, peakAz: look.az, riseAz: look.az };
      else {
        cur.end = t;
        if (el > cur.peakEl) { cur.peakEl = el; cur.peakT = t; cur.peakAz = look.az; }
      }
    } else if (cur) { cur.setAz = lastAz; passes.push(cur); cur = null; }
  }
  if (cur) { cur.setAz = lastAz; passes.push(cur); }
  passes.forEach(p => {
    // Refine the peak on a 4-second grid around the coarse sample.
    for (let t = p.peakT - step; t <= p.peakT + step; t += 4000) {
      const look = passLook(sat, satrec, new Date(t), obsGd);
      if (look && look.el > p.peakEl) { p.peakEl = look.el; p.peakT = t; p.peakAz = look.az; }
    }
    // Classify at the peak with real sun geometry.
    const date = new Date(p.peakT);
    const pv = sat.propagate(satrec, date);
    const sun = passSunEci(date);
    const lit = pv && pv.position ? passSunlit(pv.position, sun) : false;
    const sunEcf = sat.eciToEcf(
      { x: sun.x * 1.496e8, y: sun.y * 1.496e8, z: sun.z * 1.496e8 }, sat.gstime(date));
    const sunEl = sat.radiansToDegrees(sat.ecfToLookAngles(obsGd, sunEcf).elevation);
    p.kind = !lit ? 'shadow' : (sunEl >= 0 ? 'daylight' : 'visible');
  });
  return passes.filter(p => p.peakEl >= 20);
}
function renderPasses() {
  const box = $('iss-passes');
  if (!box) return;
  const town = passObserver();
  const head = '<div class="iss-passes-head">🛰️ <strong>See the station from ' + esc(town.name)
    + '</strong> <span class="updated" id="iss-passes-updated">' + esc(passStampText) + '</span></div>';
  if (passState === 'nolib') {
    box.innerHTML = head + '<p class="fallback">Pass predictions need a small orbit library that '
      + 'couldn\'t load just now, the live position above still updates every few seconds.</p>';
    return;
  }
  if (passState === 'notle') {
    box.innerHTML = head + '<p class="fallback">The station\'s orbit data couldn\'t load just now, '
      + 'so pass times are unavailable, the live position above still updates.</p>';
    return;
  }
  if (!passPasses) {
    box.innerHTML = head + '<p class="loading">Working out when the station passes over the county…</p>';
    return;
  }
  const now = Date.now();
  const upcoming = passPasses.filter(p => p.end > now);
  let h = head;
  const vis = upcoming.find(p => p.kind === 'visible');
  if (vis) {
    let count = '';
    if (vis.start <= now) count = ', <strong>it\'s overhead right now, look up!</strong>';
    else if (vis.start - now < 3 * 3600e3) count = ', starts <strong>' + passAway(vis.start - now) + '</strong>';
    h += '<p class="iss-pass-hero"><strong>Next pass you can actually see: '
      + esc(fmtDayTime(new Date(vis.start))) + '</strong>' + count + '<br>'
      + 'Rises in the ' + passCompass(vis.riseAz) + ' at ' + fmtTime(new Date(vis.start))
      + ', climbs to <strong>' + Math.round(vis.peakEl) + '° up</strong> in the ' + passCompass(vis.peakAz)
      + ', and slips away in the ' + passCompass(vis.setAz) + ' by ' + fmtTime(new Date(vis.end)) + '.</p>';
  } else {
    h += '<p class="iss-pass-hero">No naked-eye passes from ' + esc(town.name)
      + ' in the next two days, the station still crosses overhead, just in daylight or in the '
      + 'Earth\'s shadow. The next crossings:</p>';
  }
  const rows = upcoming.slice(0, 3).map(p => {
    const label = p.kind === 'visible' ? '👀 Visible, look up'
      : p.kind === 'daylight' ? '☀️ Daylight at its peak, too bright to spot'
      : '🌑 In Earth\'s shadow at its peak';
    return '<li><span class="iss-pass-t">' + esc(fmtDayTime(new Date(p.start))) + ' – '
      + esc(fmtTime(new Date(p.end))) + '</span>'
      + '<span class="iss-pass-d">peaks ' + Math.round(p.peakEl) + '° · '
      + passCompass(p.riseAz) + ' → ' + passCompass(p.setAz) + '</span>'
      + '<span class="iss-pass-k">' + label + '</span></li>';
  }).join('');
  h += '<ul class="iss-pass-list">' + rows + '</ul>'
    + '<p class="card-note small">Crossings climbing at least 20°, high enough to clear the '
    + 'treeline. Figured in your browser from the station\'s published orbit (NORAD data via '
    + 'CelesTrak), for ' + esc(town.name) + '; times are good to about a minute. A visible pass '
    + 'looks like a bright star gliding across, no blinking, about as bright as Venus.</p>';
  box.innerHTML = h;
}
async function computePasses() {
  const sat = passSatLib();
  if (!sat) { passState = 'nolib'; renderPasses(); return; }
  const tle = await passFetchTle();
  if (!tle) {
    if (!passPasses) { passState = 'notle'; renderPasses(); }
    return;
  }
  try {
    const town = passObserver();
    passPasses = passCompute(sat, tle, town);
    passObsName = town.name;
    passState = 'ok';
    passStampText = 'Updated ' + fmtTime(new Date());
    FRESH['iss-passes-updated'] = Date.now();
    renderPasses();
  } catch (e) {
    if (!passPasses) { passState = 'notle'; renderPasses(); }
  }
}
function tickPasses() {
  if (passState !== 'ok' || !passPasses) return;
  if (passObserver().name !== passObsName) { computePasses(); return; }
  renderPasses();
}
function initPasses() {
  computePasses();
  setInterval(computePasses, 20 * 60 * 1000);
  setInterval(tickPasses, 30 * 1000);
}
initPasses();

/* ---------- catch the boat: the ferry leave-by planner ----------
   The countdown above answers "when does the next boat leave the dock?"
   — but the question at the kitchen table is "when do I have to walk out
   the door, and is the boat I want already out of reach?" That answer is
   the timetable plus a drive plus a dock cushion, and until now every
   visitor did that subtraction in their head — for the one trip where
   missing by two minutes costs a full hour, and exactly when the ferry
   matters most: when the commute verdict is sending US-30 drivers here
   as the bridge detour. Pick a direction and where you're leaving from
   (your home town from "Your town" if you've set one) and the
   planner answers in one line — leave by X, the Y boat, across by about
   Z — with the miss-it boat after it, an honest tight/no-more-boats
   state, and full deference to a posted closure alert, the countdown's
   own rule. Drive times are labeled typicals and the cushion is stated
   in the open on the card. */
const FP_KEY = 'ccl-ferry-plan-v1';
const FP_BUFFER = 10;   // minutes at the dock: parking, fares, loading
const FP_CROSS = 15;    // the crossing itself, roughly
const FP_DRIVE = {      // typical minutes to the Westport landing, US-30 / OR-47
  'Clatskanie': 12, 'Rainier': 32, 'Columbia City': 28, 'St. Helens': 32,
  'Warren': 35, 'Scappoose': 45, 'Vernonia': 55
};
let fpDir = 'or';       // 'or' = sail from Westport to Washington; 'wa' = sail from Puget Island home
let fpTownName = null;  // one of TOWNS — the Oregon-side starting point

function fpClock(mins) { return fmtClock(Math.floor(mins / 60) % 24, ((mins % 60) + 60) % 60); }
function fpSide() { return FERRY_SIDES.find(s => s.key === fpDir) || FERRY_SIDES[0]; }
function fpDrive() { return FP_DRIVE[fpTownName] != null ? FP_DRIVE[fpTownName] : 32; }
function fpLoadPref() {
  try {
    const v = JSON.parse(window.localStorage.getItem(FP_KEY) || 'null');
    if (v && (v.dir === 'or' || v.dir === 'wa')) fpDir = v.dir;
    if (v && TOWNS.some(t => t.name === v.town)) fpTownName = v.town;
  } catch (e) { /* storage blocked — the defaults below still apply */ }
  if (!fpTownName) fpTownName = (typeof homeTown !== 'undefined' && homeTown) ? homeTown.name : 'St. Helens';
}
function fpSavePref() {
  try { window.localStorage.setItem(FP_KEY, JSON.stringify({ dir: fpDir, town: fpTownName })); } catch (e) { /* non-fatal */ }
}
function fpRenderTowns() {
  const box = $('fp-towns');
  if (!box) return;
  box.hidden = fpDir !== 'or';
  if (fpDir !== 'or') { box.innerHTML = ''; return; }
  box.innerHTML = '<span class="fp-from">Leaving from:</span>' + TOWNS.map(t =>
    '<button class="fp-town-chip' + (t.name === fpTownName ? ' active' : '') + '" type="button" data-fp-town="' + esc(t.name) + '">' + esc(t.name) + '</button>').join('');
  box.querySelectorAll('.fp-town-chip').forEach(b => b.addEventListener('click', () => {
    fpTownName = b.dataset.fpTown;
    fpSavePref();
    renderFerryPlan(true);
  }));
}
let fpLastSig = null;
function renderFerryPlan(force) {
  const body = $('fp-body');
  if (!body) return;
  const now = ptNowParts();
  const nowMin = now.h * 60 + now.m;
  // Cheap change detection: a 5-second ticker re-renders only when the
  // minute, the direction, the town, or the closure-alert flag moved —
  // so a posted alert stops the planning within seconds, not at the
  // next half-minute, and an idle page does no DOM work at all.
  const sig = fpDir + '|' + fpTownName + '|' + nowMin + '|' + (ferryAlertActive ? 1 : 0);
  if (!force && sig === fpLastSig) return;
  fpLastSig = sig;
  document.querySelectorAll('.fp-dir-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.fpDir === fpDir);
    if (b.setAttribute) b.setAttribute('aria-pressed', b.dataset.fpDir === fpDir ? 'true' : 'false');
  });
  fpRenderTowns();
  if (ferryAlertActive) {
    body.innerHTML = '<div class="fp-verdict fp-alert">⛔ The county is reporting a ferry alert, read the closure notice above before planning around the boat. No leave-by math while sailings are in doubt.</div>';
    return;
  }
  const side = fpSide();
  const deps = [];
  for (let h = side.firstHour; h <= side.lastHour; h++) deps.push(h * 60 + side.minute);
  if (fpDir === 'or') {
    const drive = fpDrive();
    const legs = deps.map(dep => ({ dep, leaveBy: dep - drive - FP_BUFFER }))
      .filter(l => l.leaveBy >= nowMin);
    if (!legs.length) {
      body.innerHTML = '<div class="fp-verdict fp-done">No more boats you can still catch from ' + esc(fpTownName) + ' today.</div>'
        + '<p class="fp-next">First boat tomorrow: <strong>' + fpClock(deps[0]) + '</strong> from Westport, you\'d leave ' + esc(fpTownName) + ' by <strong>' + fpClock(deps[0] - drive - FP_BUFFER) + '</strong>.</p>';
      return;
    }
    const leg = legs[0];
    const minsLeft = leg.leaveBy - nowMin;
    const tight = minsLeft <= 15;
    let html = '<div class="fp-verdict' + (tight ? ' fp-tight' : '') + '">'
      + '<div class="fp-leave">Leave ' + esc(fpTownName) + ' by <span class="fp-time">' + fpClock(leg.leaveBy) + '</span> <span class="fp-away">(' + esc(fmtAway(minsLeft)) + ')</span></div>'
      + '<div class="fp-sub">Catch the <strong>' + fpClock(leg.dep) + '</strong> boat from Westport → across in about ' + FP_CROSS + ' minutes, docking at Puget Island around <strong>' + fpClock(leg.dep + FP_CROSS) + '</strong>.'
      + (tight ? ' That\'s tight, go now, and don\'t stop on the way.' : '') + '</div></div>';
    if (legs.length > 1) {
      html += '<p class="fp-next">Miss it? Next chance: leave by <strong>' + fpClock(legs[1].leaveBy) + '</strong> for the ' + fpClock(legs[1].dep) + ' boat.</p>';
    } else {
      html += '<p class="fp-next fp-last">That\'s the <strong>last boat today</strong>, miss it and the ferry is done until ' + fpClock(deps[0]) + ' tomorrow.</p>';
    }
    body.innerHTML = html;
  } else {
    const legs = deps.map(dep => ({ dep, dockBy: dep - FP_BUFFER }))
      .filter(l => l.dockBy >= nowMin);
    if (!legs.length) {
      body.innerHTML = '<div class="fp-verdict fp-done">No more boats from Puget Island today.</div>'
        + '<p class="fp-next">First boat tomorrow: <strong>' + fpClock(deps[0]) + '</strong>, be at the dock by <strong>' + fpClock(deps[0] - FP_BUFFER) + '</strong>.</p>';
      return;
    }
    const leg = legs[0];
    const minsLeft = leg.dockBy - nowMin;
    const tight = minsLeft <= 15;
    let html = '<div class="fp-verdict' + (tight ? ' fp-tight' : '') + '">'
      + '<div class="fp-leave">Be at the Puget Island dock by <span class="fp-time">' + fpClock(leg.dockBy) + '</span> <span class="fp-away">(' + esc(fmtAway(minsLeft)) + ')</span></div>'
      + '<div class="fp-sub">For the <strong>' + fpClock(leg.dep) + '</strong> boat to Westport, across in about ' + FP_CROSS + ' minutes, docking around <strong>' + fpClock(leg.dep + FP_CROSS) + '</strong>. Fares are cash only.'
      + (tight ? ' That\'s tight, head for the dock now.' : '') + '</div></div>';
    if (legs.length > 1) {
      html += '<p class="fp-next">Running late? Next boat: <strong>' + fpClock(legs[1].dep) + '</strong>, be at the dock by ' + fpClock(legs[1].dockBy) + '.</p>';
    } else {
      html += '<p class="fp-next fp-last">That\'s the <strong>last boat today</strong>, miss it and the ferry is done until ' + fpClock(deps[0]) + ' tomorrow.</p>';
    }
    body.innerHTML = html;
  }
}
function initFerryPlan() {
  const wrap = $('ferry-plan');
  if (!wrap || !$('fp-body')) return;
  fpLoadPref();
  wrap.querySelectorAll('.fp-dir-btn').forEach(b => b.addEventListener('click', () => {
    fpDir = b.dataset.fpDir;
    fpSavePref();
    renderFerryPlan(true);
  }));
  renderFerryPlan(true);
  setInterval(() => renderFerryPlan(false), 5 * 1000);
}
initFerryPlan();

/* ---------- the county almanac: daylight & the moon (X20 R11) ----------
   Twenty rounds in, the page could answer roads, river, ferry and sky —
   but never the oldest county question of all: how much light is left?
   At 46°N the day swings from about 8½ hours in December to nearly 16
   in June, and in November the sun is gone before the workday ends —
   yet nothing on the page said when it gets dark, how fast the days
   are shrinking, or what the moon is doing. The almanac computes all
   of it on this page from the sun's and moon's positions (the NOAA
   solar approximation and the moon's synodic age): no feed, no key,
   nothing that can go stale, good to a few minutes like every printed
   almanac. It follows the visitor's home town (the Round 3 pref). */
const ALM_SYNODIC = 29.530588853;
const ALM_NEW_MOON = Date.UTC(2000, 0, 6, 18, 14); // a known new moon

function almPtDate(offsetDays) {
  const d = new Date(Date.now() + (offsetDays || 0) * 86400000);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: 'numeric', day: 'numeric'
  }).formatToParts(d);
  const get = t => parseInt((parts.find(p => p.type === t) || {}).value, 10);
  return { y: get('year'), m: get('month') - 1, d: get('day') };
}

// NOAA solar approximation: the instant of a sun event on a Pacific
// calendar date, or null if the sun never crosses that zenith that day.
function almSunEvent(date, lat, lon, zenith, isRise) {
  const rad = Math.PI / 180;
  const N = Math.round((Date.UTC(date.y, date.m, date.d) - Date.UTC(date.y, 0, 0)) / 86400000);
  const lngHour = lon / 15;
  const t = isRise ? N + ((6 - lngHour) / 24) : N + ((18 - lngHour) / 24);
  const M = (0.9856 * t) - 3.289;
  let L = M + 1.916 * Math.sin(M * rad) + 0.020 * Math.sin(2 * M * rad) + 282.634;
  L = ((L % 360) + 360) % 360;
  let RA = Math.atan(0.91764 * Math.tan(L * rad)) / rad;
  RA = ((RA % 360) + 360) % 360;
  RA += Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90;
  RA /= 15;
  const sinDec = 0.39782 * Math.sin(L * rad);
  const cosDec = Math.cos(Math.asin(sinDec));
  const cosH = (Math.cos(zenith * rad) - sinDec * Math.sin(lat * rad)) / (cosDec * Math.cos(lat * rad));
  if (cosH > 1 || cosH < -1) return null;
  let H = Math.acos(cosH) / rad;
  if (isRise) H = 360 - H;
  H /= 15;
  let UT = H + RA - 0.06571 * t - 6.622 - lngHour;
  UT = ((UT % 24) + 24) % 24;
  // A 4:54 PM PST sunset is 00:54 UTC the *next* day — pin the raw
  // instant within ±12 hours of Pacific noon so the date stays true.
  const anchor = Date.UTC(date.y, date.m, date.d, 20);
  let ms = Date.UTC(date.y, date.m, date.d) + UT * 3600000;
  while (ms < anchor - 12 * 3600000) ms += 86400000;
  while (ms > anchor + 12 * 3600000) ms -= 86400000;
  return new Date(ms);
}

function almDay(date, town) {
  const rise = almSunEvent(date, town.lat, town.lon, 90.833, true);
  const set = almSunEvent(date, town.lat, town.lon, 90.833, false);
  const dawn = almSunEvent(date, town.lat, town.lon, 96, true);
  const dusk = almSunEvent(date, town.lat, town.lon, 96, false);
  return { rise, set, dawn, dusk, lenMs: (rise && set) ? set.getTime() - rise.getTime() : null };
}

function almClock(date) {
  if (!date || isNaN(date)) return '—';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', hour12: false, hour: '2-digit', minute: '2-digit'
  }).formatToParts(date);
  const get = t => parseInt((parts.find(p => p.type === t) || {}).value, 10);
  return fmtClock(get('hour') % 24, get('minute'));
}

function almDur(ms) {
  const mins = Math.max(0, Math.round(ms / 60000));
  if (mins < 60) return mins + ' min';
  return Math.floor(mins / 60) + 'h ' + String(mins % 60).padStart(2, '0') + 'm';
}

function almMoon(now) {
  let age = ((now.getTime() - ALM_NEW_MOON) / 86400000) % ALM_SYNODIC;
  if (age < 0) age += ALM_SYNODIC;
  const theta = 2 * Math.PI * age / ALM_SYNODIC;
  const names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous',
    'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  return {
    age, theta,
    illum: (1 - Math.cos(theta)) / 2,
    name: names[Math.floor((age / ALM_SYNODIC) * 8 + 0.5) % 8],
    waxing: age < ALM_SYNODIC / 2,
    toNew: (ALM_SYNODIC - age) % ALM_SYNODIC,
    toFull: (ALM_SYNODIC / 2 - age + ALM_SYNODIC) % ALM_SYNODIC
  };
}

function almMoonSvg(moon) {
  // The lit limb is a semicircle on the waxing (right) or waning (left)
  // side; the terminator is a half-ellipse r·|cos θ| wide whose bulge
  // flips at the quarters — crescent, quarter and gibbous all fall out
  // of the same two arcs.
  const r = 25, cx = 30, cy = 30;
  const rx = Math.max(0.01, r * Math.abs(Math.cos(moon.theta)));
  const limbSweep = moon.waxing ? 1 : 0;
  const termSweep = (moon.waxing !== (Math.cos(moon.theta) > 0)) ? 1 : 0;
  const d = 'M ' + cx + ' ' + (cy - r)
    + ' A ' + r + ' ' + r + ' 0 0 ' + limbSweep + ' ' + cx + ' ' + (cy + r)
    + ' A ' + rx.toFixed(2) + ' ' + r + ' 0 0 ' + termSweep + ' ' + cx + ' ' + (cy - r) + ' Z';
  return '<svg class="alm-moon" viewBox="0 0 60 60" width="52" height="52" role="img" aria-label="' + esc(moon.name) + '">'
    + '<circle cx="30" cy="30" r="25" class="alm-moon-dark"/><path d="' + d + '" class="alm-moon-lit"/></svg>';
}

function almArcSvg(day, tmrwDawn, ydayDusk, now) {
  // The sun's path: a solid arc above the horizon from first light to
  // last light, a dashed one below it for the night. The marker rides
  // whichever arc the sun is actually on.
  let mx, my, cls;
  if (now >= day.dawn && now <= day.dusk) {
    const a = Math.PI * ((now - day.dawn) / (day.dusk - day.dawn));
    mx = 170 - 148 * Math.cos(a); my = 102 - 86 * Math.sin(a); cls = 'alm-sun';
  } else {
    const start = now < day.dawn ? ydayDusk : day.dusk;
    const end = now < day.dawn ? day.dawn : tmrwDawn;
    const p = (end > start) ? Math.min(1, Math.max(0, (now - start) / (end - start))) : 0;
    const a = Math.PI * p;
    mx = 170 + 148 * Math.cos(a); my = 102 + 32 * Math.sin(a); cls = 'alm-sun alm-sun-down';
  }
  return '<svg class="alm-arc" viewBox="0 0 340 146" role="img" aria-label="The sun\'s path across today\'s sky">'
    + '<path d="M 22 102 A 148 86 0 0 1 318 102" class="alm-arc-day"/>'
    + '<path d="M 22 102 A 148 32 0 0 0 318 102" class="alm-arc-night"/>'
    + '<line x1="8" y1="102" x2="332" y2="102" class="alm-horizon"/>'
    + '<circle cx="' + mx.toFixed(1) + '" cy="' + my.toFixed(1) + '" r="8" class="' + cls + '"/>'
    + '<text x="22" y="122" class="alm-arc-lab">↑ ' + almClock(day.rise) + '</text>'
    + '<text x="318" y="122" text-anchor="end" class="alm-arc-lab">' + almClock(day.set) + ' ↓</text>'
    + '<text x="170" y="140" text-anchor="middle" class="alm-arc-lab">the sun\'s path today</text>'
    + '</svg>';
}

function renderAlmanac() {
  const body = $('almanac-body');
  if (!body) return;
  const town = homeTown || TOWNS[0];
  const now = new Date();
  const today = almDay(almPtDate(0), town);
  if (!today.rise || !today.set || !today.dawn || !today.dusk) {
    body.innerHTML = '<p class="fallback">⚠️ The almanac could not compute today\'s light, the rest of the page is unaffected.</p>';
    return;
  }
  const yest = almDay(almPtDate(-1), town);
  const tmrw = almDay(almPtDate(1), town);
  const moon = almMoon(now);
  const stamp = $('almanac-updated');
  if (stamp) stamp.textContent = 'Computed ' + fmtTime(now);
  FRESH['almanac-updated'] = Date.now();

  let head, sub;
  if (now < today.dawn) {
    head = '🌌 Night over ' + esc(town.name);
    sub = 'First light ' + almClock(today.dawn) + ' · sunrise <strong>' + almClock(today.rise) + '</strong> (' + almDur(today.rise - now) + ' away)';
  } else if (now < today.rise) {
    head = '🌅 First light, sunrise ' + almClock(today.rise);
    sub = 'The sun clears the horizon in <strong>' + almDur(today.rise - now) + '</strong> over ' + esc(town.name) + '.';
  } else if (now < today.set) {
    head = '☀️ Sun sets ' + almClock(today.set) + ', <span class="alm-away">' + almDur(today.set - now) + ' of light left</span>';
    sub = 'Fully dark by <strong>' + almClock(today.dusk) + '</strong> over ' + esc(town.name) + '.';
    if ((now - today.rise) <= 3600000) sub += ' It\'s <strong>morning golden hour</strong>, the best light of the day is on now.';
    else if ((today.set - now) <= 3600000) sub += ' It\'s <strong>golden hour</strong>, the best light of the day is on now.';
  } else if (now < today.dusk) {
    head = '🌇 The sun is down over ' + esc(town.name);
    sub = 'Last light is fading, fully dark by <strong>' + almClock(today.dusk) + '</strong> (' + almDur(today.dusk - now) + ').';
  } else {
    head = '🌌 Dark over ' + esc(town.name);
    sub = 'Sunrise tomorrow <strong>' + almClock(tmrw.rise) + '</strong> (' + almDur(tmrw.rise - now) + ' away) · first light ' + almClock(tmrw.dawn) + '.';
  }

  const deltaMin = (today.lenMs != null && yest.lenMs != null) ? Math.round((today.lenMs - yest.lenMs) / 60000) : 0;
  const deltaTxt = deltaMin === 0 ? 'about the same as yesterday'
    : Math.abs(deltaMin) + ' min ' + (deltaMin > 0 ? 'longer' : 'shorter') + ' than yesterday';
  const moonNext = moon.toFull < moon.toNew
    ? 'full moon in ' + Math.round(moon.toFull) + ' days (' + fmtDay(new Date(now.getTime() + moon.toFull * 86400000)) + ')'
    : 'new moon in ' + Math.round(moon.toNew) + ' days (' + fmtDay(new Date(now.getTime() + moon.toNew * 86400000)) + ')';
  const noon = new Date((today.rise.getTime() + today.set.getTime()) / 2);

  body.innerHTML = '<div class="alm-verdict"><div class="alm-head">' + head + '</div><div class="alm-sub">' + sub + '</div></div>'
    + almArcSvg(today, tmrw.dawn, yest.dusk, now)
    + '<div class="alm-facts">'
    + '<div class="alm-fact"><div class="alm-k">🌅 Sunrise</div><div class="alm-v">' + almClock(today.rise) + '</div><div class="alm-s">first light ' + almClock(today.dawn) + '</div></div>'
    + '<div class="alm-fact"><div class="alm-k">🌇 Sunset</div><div class="alm-v">' + almClock(today.set) + '</div><div class="alm-s">fully dark by ' + almClock(today.dusk) + '</div></div>'
    + '<div class="alm-fact"><div class="alm-k">📏 Day length</div><div class="alm-v">' + almDur(today.lenMs) + '</div><div class="alm-s">' + deltaTxt + '</div></div>'
    + '<div class="alm-fact"><div class="alm-k">✨ Golden hour</div><div class="alm-v">' + almClock(new Date(today.set.getTime() - 3600000)) + ' – ' + almClock(today.set) + '</div><div class="alm-s">the hour before sunset</div></div>'
    + '<div class="alm-fact alm-moon-fact">' + almMoonSvg(moon) + '<div><div class="alm-k">🌙 The moon</div><div class="alm-v">' + esc(moon.name) + '</div><div class="alm-s">' + Math.round(moon.illum * 100) + '% lit · ' + moonNext + '</div></div></div>'
    + '<div class="alm-fact"><div class="alm-k">🏘️ Computed for</div><div class="alm-v">' + esc(town.name) + '</div><div class="alm-s">the sun tops out at ' + almClock(noon) + '</div></div>'
    + '</div>';
}

function initAlmanac() {
  if (!$('almanac-body')) return;
  renderAlmanac();
  setInterval(renderAlmanac, 60 * 1000);
}
initAlmanac();

/* ---------- the county wall: the page becomes the screen that's already on ----------
   Twenty-one changes in, every one still assumed a person holding a phone
   and scrolling. But county information also lives ambiently — the tablet
   propped in the kitchen, the spare monitor at the shop counter, the TV at
   the senior center. Wall display turns this page into that screen: one tap
   and the county's answers go big and rotate on their own — clock and
   forecast, the drive, the river and tide, the next boat, daylight, the
   next event — each scene rebuilt at show time from the same rendered panel
   state the County Briefing reads, so the wall never claims anything the
   page isn't showing. Alert gravity: while a weather *warning* is active
   the alert leads the rotation and comes back after every other scene —
   an ambient screen must never bury a warning between the ferry and the
   moon. Fullscreen and a screen wake lock are requested where the browser
   offers them and skipped silently where it doesn't. */
let wallOpen = false, wallIdx = 0, wallTimer = null;
let wallShownAt = 0, wallRenderedAt = 0, wallWake = null;
const WALL_ROTATE_MS = 14000, WALL_REFRESH_MS = 9000;

function wallTxt(el) { return el ? briefingClean(el.textContent) : ''; }

function wallAlertScenes() {
  const ab = $('alerts-body');
  if (!ab || ab.querySelector('.no-alerts')) return { scenes: [], severe: false };
  const out = [];
  let severe = false;
  ab.querySelectorAll('.alert-item').forEach(it => {
    const h = it.querySelector('h3');
    const name = wallTxt(h);
    if (!name) return;
    const isSev = ((it.className || '').indexOf('severe') >= 0) || /warning/i.test(name);
    if (isSev) severe = true;
    out.push({ kind: 'alert', severe: isSev, kicker: '⚠️ Weather alert, in effect for Columbia County',
      head: name, sub: 'The full details are on this page’s weather panel, and on the radio. Take it seriously before you travel.',
      src: 'National Weather Service' });
  });
  return { scenes: out, severe };
}

function wallNowScene() {
  const now = new Date();
  const time = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' }).format(now);
  const day = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'long', month: 'long', day: 'numeric' }).format(now);
  let sub = day;
  const fb = $('forecast-body');
  if (fb) {
    const per = fb.querySelector('.period');
    if (per) {
      const temp = wallTxt(per.querySelector('.temp'));
      const paras = per.querySelectorAll('p');
      const short = paras.length ? wallTxt(paras[0]) : '';
      if (temp || short) sub += ' · ' + currentTown.name + (temp ? ' ' + temp : '') + (short ? ', ' + short : '');
    }
  }
  return { kind: 'now', kicker: '🌲 Columbia County Live', head: time, sub: sub, src: 'National Weather Service forecast' };
}

function wallRiverScene() {
  const rv = wallTxt($('glance-river-val'));
  if (!rv || briefingPending(rv)) return null;
  let sub = '';
  const tb = $('tides-body');
  if (tb) {
    const st = tb.querySelector('.tide-station');
    const line = st ? wallTxt(st.querySelector('.tide-line')) : '';
    if (line && !briefingPending(line)) sub = 'The tide at St. Helens: ' + line;
  }
  return { kind: 'river', kicker: '🌊 The Columbia at Port Westward', head: rv, sub: sub, src: 'USGS gauges · NOAA tide predictions' };
}

function wallFerryScene() {
  const fn = $('ferry-next');
  const head = fn ? wallTxt(fn.querySelector('.ferry-next-head')) : '';
  if (!head || briefingPending(head)) return null;
  return { kind: 'ferry', kicker: '⛴️ The Oscar B ferry', head: head,
    sub: 'Westport, Oregon ↔ Puget Island, Washington, the last ferry on the Lower Columbia', src: 'Wahkiakum County ferry schedule' };
}

function wallLightScene() {
  const ab = $('almanac-body');
  if (!ab) return null;
  const head = wallTxt(ab.querySelector('.alm-head'));
  if (!head) return null;
  return { kind: 'light', kicker: '🌅 Daylight, the county almanac', head: head,
    sub: wallTxt(ab.querySelector('.alm-sub')), src: 'Computed on this page, no feed, never stale' };
}

function wallEventScene() {
  if (!eventsCache || !(eventsCache.events || []).length) return null;
  const today = todayStrPT();
  const up = eventsCache.events.filter(ev => ev.date >= today).slice()
    .sort((a, b) => (a.date === b.date)
      ? parseTimeToMinutes(a.time) - parseTimeToMinutes(b.time)
      : (a.date < b.date ? -1 : 1));
  if (!up.length) return null;
  const ev = up[0];
  const when = (ev.date === today ? 'Today' : fmtDay(new Date(ev.date + 'T12:00:00'))) + (ev.time ? ' · ' + ev.time : '');
  return { kind: 'event', kicker: '📅 Next up around the county', head: ev.title,
    sub: when + (ev.source ? ' · ' + ev.source : ''), src: 'City & county calendars' };
}

function wallBuildScenes() {
  const a = wallAlertScenes();
  const base = [];
  [wallNowScene(), wallRiverScene(), wallFerryScene(), wallLightScene(), wallEventScene()]
    .forEach(s => { if (s) base.push(s); });
  if (!a.scenes.length) return base;
  if (!a.severe) {
    // Alerts but no warning: the alerts ride right behind the clock.
    return [base[0]].concat(a.scenes, base.slice(1));
  }
  // A warning is active: it leads, and returns after every other scene.
  const out = [];
  let ai = 0;
  base.forEach((s, i) => {
    if (i % 2 === 0) { out.push(a.scenes[ai % a.scenes.length]); ai++; }
    out.push(s);
  });
  return out;
}

function renderWall() {
  const sc = $('wall-scene');
  if (!sc) return;
  const scenes = wallBuildScenes();
  wallRenderedAt = Date.now();
  if (!scenes.length) {
    sc.className = 'wall-scene';
    sc.innerHTML = '<div class="wall-kicker">🌲 Columbia County Live</div>'
      + '<div class="wall-head">Gathering the county’s answers…</div>';
    return;
  }
  if (wallIdx >= scenes.length) wallIdx = 0;
  const s = scenes[wallIdx];
  sc.className = 'wall-scene wall-kind-' + s.kind + (s.kind === 'alert' ? (s.severe ? ' wall-severe' : ' wall-warn') : '');
  sc.innerHTML = '<div class="wall-kicker">' + esc(s.kicker) + '</div>'
    + '<div class="wall-head">' + esc(s.head) + '</div>'
    + (s.sub ? '<div class="wall-sub">' + esc(s.sub) + '</div>' : '');
  sc.classList.remove('wall-in');
  void sc.offsetWidth; // restart the fade on the new scene
  sc.classList.add('wall-in');
  const dots = $('wall-dots');
  if (dots) dots.innerHTML = scenes.map((x, i) => '<i class="wall-dot' + (i === wallIdx ? ' on' : '') + '"></i>').join('');
  const src = $('wall-src');
  if (src) src.textContent = s.src || '';
}

function wallAdvance() {
  wallIdx++;
  wallShownAt = Date.now();
  renderWall();
}

function wallTick() {
  if (!wallOpen) return;
  if (typeof document !== 'undefined' && document.hidden) { wallShownAt = Date.now(); return; }
  const now = Date.now();
  if (now - wallShownAt >= WALL_ROTATE_MS) { wallIdx++; wallShownAt = now; renderWall(); }
  else if (now - wallRenderedAt >= WALL_REFRESH_MS) { renderWall(); }
}

function openWall() {
  const ov = $('wall-overlay');
  if (!ov || wallOpen) return;
  wallOpen = true;
  wallIdx = 0;
  wallShownAt = Date.now();
  ov.hidden = false;
  renderWall();
  wallTimer = setInterval(wallTick, 1000);
  try {
    const de = document.documentElement;
    if (de && de.requestFullscreen) { const p = de.requestFullscreen(); if (p && p.catch) p.catch(() => {}); }
  } catch (e) { /* fullscreen is a nicety, never a requirement */ }
  try {
    if (navigator.wakeLock && navigator.wakeLock.request) {
      navigator.wakeLock.request('screen').then(w => {
        // The request resolves when it resolves — if the wall has already
        // closed, hand the lock straight back instead of holding it.
        if (wallOpen) { wallWake = w; }
        else if (w && w.release) w.release();
      }).catch(() => {});
    }
  } catch (e) { /* same — the wall works without it */ }
}

function closeWall() {
  if (!wallOpen) return;
  wallOpen = false;
  if (wallTimer) { clearInterval(wallTimer); wallTimer = null; }
  const ov = $('wall-overlay');
  if (ov) ov.hidden = true;
  try { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen(); } catch (e) {}
  try { if (wallWake && wallWake.release) wallWake.release(); } catch (e) {}
  wallWake = null;
}

function initWall() {
  const btn = $('wall-btn'), ov = $('wall-overlay');
  if (!btn || !ov) return;
  btn.addEventListener('click', openWall);
  const exit = $('wall-exit');
  if (exit) exit.addEventListener('click', e => {
    if (e && e.stopPropagation) e.stopPropagation();
    closeWall();
  });
  ov.addEventListener('click', () => { if (wallOpen) wallAdvance(); });
  if (document.addEventListener) document.addEventListener('keydown', e => {
    if (!wallOpen) return;
    if (e.key === 'Escape') closeWall();
    else if (e.key === 'ArrowRight' || e.key === ' ') {
      if (e.preventDefault) e.preventDefault();
      wallAdvance();
    }
  });
}
initWall();

/* ---------- the county watch (within-visit alerting) ----------
   Every other feature on this page is pull: it answers when you visit.
   The watch is the page keeping an eye out between glances. While the
   page is open (tab, home-screen app, or wall), it polls the same three
   safety signals the panels use — NWS alerts, the bridge snapshot, the
   ferry snapshot — every two minutes, against a baseline taken when the
   watch started (so it never alarms for what was already posted). A
   genuinely new warning, a bridge status flip, or a ferry alert fires a
   device notification where the browser offers one, a spoken line if the
   visitor opted in, and a permanent line in the on-page log. Clearances
   are logged, never announced. Failed polls skip their signal and keep
   the older baseline — the R1 per-signal rule. The only state is the
   on/off + voice choice in localStorage. */
const WATCH_KEY = 'ccl-watch-v1';
const WATCH_POLL_MS = 2 * 60 * 1000;
let watchTimer = null;
let watchBase = null;      // { alerts: {id:name}, bStatus, bAlerts, ferry } — null field = signal not yet read
let watchStartedAt = 0;
let watchLastCheck = 0;

function watchLoadPref() {
  try { return JSON.parse(localStorage.getItem(WATCH_KEY)) || {}; } catch (e) { return {}; }
}
function watchSavePref(p) {
  try { localStorage.setItem(WATCH_KEY, JSON.stringify(p)); } catch (e) { /* private mode: session-only */ }
}
function watchVoiceOn() {
  const box = $('watch-voice');
  if (box) return !!box.checked;
  return !!watchLoadPref().voice;
}
function watchAlertMap(d) {
  const m = {};
  (d.features || []).forEach(f => {
    const p = f.properties || {};
    const id = f.id || p.id || ((p.event || 'Alert') + '|' + (p.headline || ''));
    m[id] = p.event || 'Weather alert';
  });
  return m;
}
const watchLines = [];
function watchLog(html, cls) {
  watchLines.unshift('<li' + (cls ? ' class="' + cls + '"' : '') + '><span class="watch-log-time">'
    + esc(fmtTime(new Date())) + '</span> ' + html + '</li>');
  if (watchLines.length > 6) watchLines.length = 6;
  const log = $('watch-log');
  if (log) log.innerHTML = watchLines.join('');
}
function watchNotify(title, text) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body: text, tag: 'ccl-watch' });
    }
  } catch (e) { /* notifications are a bonus channel, never a blocker */ }
}
function watchSpeak(text) {
  try {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    u.rate = 1.02;
    window.speechSynthesis.speak(u);
  } catch (e) { /* silent if the voice engine refuses */ }
}
function watchFire(title, text, speak) {
  watchLog('<strong>' + esc(title) + ':</strong> ' + esc(text), 'watch-hit');
  watchNotify(title, text);
  if (speak && watchVoiceOn()) watchSpeak(title + '. ' + text);
  const card = $('watch-card');
  if (card) { card.classList.remove('watch-flash'); card.classList.add('watch-flash'); }
}
function watchRenderState() {
  const state = $('watch-state'), status = $('watch-status'), btn = $('watch-btn');
  if (!state || !status || !btn) return;
  const watching = !!watchTimer;
  state.textContent = watching ? 'Watching' : 'Not watching';
  btn.textContent = watching ? '⏹ Stop watching' : '🔔 Start watching';
  let notifLine;
  if (!('Notification' in window)) notifLine = 'This browser doesn\'t offer notifications to web pages, so the watch reports in the log' + (watchVoiceOn() ? ' and out loud' : '') + ' only.';
  else if (Notification.permission === 'granted') notifLine = 'Device notifications are on for this page.';
  else if (Notification.permission === 'denied') notifLine = 'Device notifications are blocked for this page in the browser, the log' + (watchVoiceOn() ? ' and the voice' : '') + ' still report everything.';
  else notifLine = 'Device notifications haven\'t been allowed yet, starting the watch will ask.';
  if (watching) {
    status.innerHTML = '<p class="watch-live-line"><span class="pulse-dot" aria-hidden="true"></span> Watching since '
      + esc(fmtTime(new Date(watchStartedAt))) + ', checking every 2 minutes'
      + (watchLastCheck ? ', last check ' + esc(fmtTime(new Date(watchLastCheck))) : '') + '. '
      + esc(notifLine) + '</p>';
  } else {
    status.innerHTML = '<p>The watch is off. Start it and this page will keep an eye on warnings, the bridge, and the ferry while it stays open. ' + esc(notifLine) + '</p>';
  }
}
async function watchPoll(first) {
  if (!watchTimer && !first) return;             // stopped between ticks
  if (first && !watchTimer) return;              // start was cancelled before the poll landed
  const cur = { alerts: null, bStatus: null, bAlerts: null, ferry: null };
  try { cur.alerts = watchAlertMap(await getJSON(NWS_ALERTS_URL, { 'Accept': 'application/geo+json' })); } catch (e) { /* keep old baseline */ }
  try {
    const snap = await getSnapshot('roads.json');
    const b = (snap && snap.bridge) || {};
    cur.bStatus = b.status || '';
    cur.bAlerts = JSON.stringify(b.alerts || []);
  } catch (e) { /* keep old baseline */ }
  try {
    const snap = await getSnapshot('ferry.json');
    cur.ferry = snap && snap.alert ? String(snap.alert) : '';
  } catch (e) { /* keep old baseline */ }
  watchLastCheck = Date.now();
  if (first || !watchBase) {
    watchBase = { alerts: cur.alerts || {}, bStatus: cur.bStatus, bAlerts: cur.bAlerts, ferry: cur.ferry };
    const names = Object.keys(watchBase.alerts).map(id => watchBase.alerts[id]);
    if (names.length) {
      watchLog('Watch started. Already posted, so you won\'t be re-alerted for ' + (names.length === 1 ? 'it' : 'them') + ': ' + esc(names.join(', ')) + '.', 'watch-note');
    } else {
      watchLog('Watch started. No alerts posted right now, the next one that posts will be announced here.', 'watch-note');
    }
    watchRenderState();
    return;
  }
  if (cur.alerts) {
    Object.keys(cur.alerts).forEach(id => {
      if (!(id in watchBase.alerts)) {
        const name = cur.alerts[id];
        const isWarn = /warning/i.test(name);
        watchFire(isWarn ? 'New weather warning' : 'New weather alert',
          name + ', see Weather Alerts on this page for the official wording.', isWarn);
      }
    });
    Object.keys(watchBase.alerts).forEach(id => {
      if (!(id in cur.alerts)) watchLog('✅ Cleared: ' + esc(watchBase.alerts[id]) + '.', 'watch-note');
    });
    watchBase.alerts = cur.alerts;
  }
  if (cur.bStatus !== null && watchBase.bStatus !== null
      && (cur.bStatus !== watchBase.bStatus || cur.bAlerts !== watchBase.bAlerts)) {
    const problem = cur.bStatus !== 'clear' || cur.bAlerts !== '[]';
    if (problem) watchFire('Lewis & Clark Bridge', 'The bridge status just changed, check Roads & the Bridge on this page before you head out.', true);
    else watchLog('✅ The bridge is clear again.', 'watch-note');
    watchBase.bStatus = cur.bStatus;
    watchBase.bAlerts = cur.bAlerts;
  }
  if (cur.ferry !== null && watchBase.ferry !== null && cur.ferry !== watchBase.ferry) {
    if (cur.ferry) watchFire('Oscar B ferry alert', cur.ferry, true);
    else watchLog('✅ The ferry alert has cleared.', 'watch-note');
    watchBase.ferry = cur.ferry;
  }
  watchRenderState();
}
function watchStart() {
  if (watchTimer) return;
  watchStartedAt = Date.now();
  watchBase = null;
  watchTimer = setInterval(() => watchPoll(false), WATCH_POLL_MS);
  watchRenderState();
  watchPoll(true);
}
function watchStop() {
  if (watchTimer) { clearInterval(watchTimer); watchTimer = null; }
  watchLog('Watch stopped. The page is back to answering only when you look.', 'watch-note');
  watchRenderState();
}
function initWatch() {
  const btn = $('watch-btn'), box = $('watch-voice');
  if (!btn || !$('watch-card')) return;
  const pref = watchLoadPref();
  if (box) {
    box.checked = !!pref.voice;
    const syncVoice = () => { const p = watchLoadPref(); p.voice = !!box.checked; watchSavePref(p); watchRenderState(); };
    box.addEventListener('change', syncVoice);
    box.addEventListener('click', syncVoice);
  }
  btn.addEventListener('click', () => {
    if (watchTimer) {
      const p = watchLoadPref(); p.on = false; watchSavePref(p);
      watchStop();
      return;
    }
    const p = watchLoadPref(); p.on = true; watchSavePref(p);
    if ('Notification' in window && Notification.permission === 'default') {
      try { const r = Notification.requestPermission(); if (r && r.then) r.then(() => watchRenderState()); } catch (e) { /* older callback form unsupported here */ }
    }
    watchStart();
  });
  watchRenderState();
  if (pref.on) watchStart();   // an installed app or kept-open tab resumes its watch, on a fresh baseline
}
initWatch();

/* ---------- finder (X20 R14): one search across the whole page ----------
   Twenty-three rounds made the page deep; this makes the depth findable.
   Indexes every card (plain-language keywords), all seven towns (jump +
   switch the forecast), and every event on the calendars (jump + flash the
   exact row). The index is built client-side. */
const FINDER_SECTIONS = [
  { id: 'map',           title: 'Live map',                  sub: 'Radar, planes, ships, fires, the ISS, on one map', keys: 'map radar layers explore' },
  { id: 'roads-card',    title: 'US-30, the Bridge & Roads', sub: 'Bridge status, work zones and corridor alerts', keys: 'bridge road highway us-30 commute drive driving closure closed traffic longview detour cornelius pass' },
  { id: 'cameras-card',  title: 'Road cameras',              sub: 'My Route cameras and the county camera grid', keys: 'camera cameras cam photos stills us-30 cornelius pass i-5 interstate st johns rainier millard' },
  { id: 'drive-card',    title: 'Your Commute, drive times', sub: 'How long the drive takes, from your town to St. Johns, Portland or Longview', keys: 'commute drive time minutes how long portland st johns longview traffic trip' },
  { id: 'ships-card',    title: 'Columbia River Traffic',    sub: 'Ships under way on the river right now', keys: 'ship ships vessel ais river traffic boat freighter' },
  { id: 'ferry-card',    title: 'Oscar B Ferry',             sub: 'Next-boat countdown and the leave-by planner', keys: 'ferry boat oscar westport cathlamet puget island sailing crossing leave' },
  { id: 'ferry-mini-card', title: 'Oscar B Ferry: At a Glance', sub: 'Where the boat is, the next sailings and the last boat', keys: 'ferry boat oscar westport cathlamet puget island next last schedule glance where' },
  { id: 'events-card',   title: 'Events: Next Two Weeks',   sub: 'City and county calendars, with add-to-calendar', keys: 'events calendar meeting meetings library storytime tonight weekend happening' },
  { id: 'alerts-card',   title: 'Weather Alerts',            sub: 'National Weather Service warnings and watches', keys: 'alert alerts warning warnings watch storm flood weather severe' },
  { id: 'forecast-card', title: 'Forecast',                  sub: 'Town forecasts from the National Weather Service', keys: 'forecast weather rain snow temperature wind weekend' },
  { id: 'forecast-week-card', title: 'Forecast, the week',  sub: 'The seven-day forecast pills', keys: 'forecast week seven day pills outlook weather' },
  { id: 'aircraft-card', title: 'Aircraft Overhead',         sub: 'Planes over the county right now, from community ADS-B receivers', keys: 'plane planes aircraft flight flights overhead adsb low local ground traffic' },
  { id: 'sky-card',      title: 'In the Sky Right Now',      sub: 'The ISS, and when to see the station pass', keys: 'iss station satellite sky look up passes pass' },
  { id: 'rivers-card',   title: 'River Levels',              sub: 'USGS gauges on the Columbia and Nehalem', keys: 'river rivers level levels gauge gauges flood height columbia nehalem' },
  { id: 'fishwx-card',   title: 'Fishing Conditions',        sub: 'Wind, waves and tide for the river and the Columbia River Bar', keys: 'fishing wind waves gusts buoy bar tide conditions surf swell' },
  { id: 'quakes-card',   title: 'Earthquakes, last 30 days', sub: 'USGS earthquakes near the county', keys: 'earthquake earthquakes quake quakes tremor seismic shook' },
  { id: 'fires-card',    title: 'Wildfires',                 sub: 'Interagency wildfire incidents', keys: 'fire fires wildfire wildfires smoke burn burning' },
  { id: 'air-card',      title: 'Air & Smoke',               sub: 'Air Quality Index, fine particles, and the day\u2019s smoke outlook', keys: 'air quality aqi smoke breathe breathing pm25 lungs asthma dust wood stove' },
  { id: 'almanac-card',  title: 'The County Almanac',        sub: 'Sunrise, sunset, daylight left, and the moon', keys: 'sunset sunrise dark daylight day length moon golden hour light' },
  { id: 'today-wx-card', title: 'Forecast, the week',       sub: 'The seven-day forecast pills, on Today', keys: 'forecast week seven day pills outlook weather tonight tomorrow plan morning evening ahead' },
  { id: 'go-card',       title: 'Heading out?: Trip Check', sub: 'A go / no-go verdict for the drive or the ferry', keys: 'trip check before you go leave leaving go no-go ready set out outing commute drive ferry boat ramp fishing launch departure verdict should i go' },
  { id: 'briefing-card', title: 'The County Briefing',       sub: 'Today in one copyable note, or hear it read aloud', keys: 'briefing summary copy share text listen hear read aloud voice' },
  { id: 'watch-card',    title: 'The County Watch',          sub: 'Get told when a warning posts or the bridge closes', keys: 'notify notification notifications alarm alert me tell me watch monitor' },
  { id: 'since-card',    title: 'Since you were away',       sub: 'What changed since your last visit', keys: 'changed new since missed away difference' },
  { id: 'home-card',     title: 'Your town',                   sub: 'Your town at a glance, forecast, river, and its next events', keys: 'my town home town personalize personalise settings set town' },
  { id: 'freshness-card', title: 'How fresh is this page?',  sub: 'Every source, its age, in the open', keys: 'fresh freshness stale updated sources trust age old' },
  { id: 'share-card',    title: 'Keep it handy / Wall display', sub: 'Home-screen install, sharing, and the big-screen wall', keys: 'install home screen app share wall display tv screen handy keep' },
  { id: 'share-card',    title: 'Print the county sheet',    sub: 'One paper page with today\u2019s answers, fridge, bulletin board, shop counter', keys: 'print printed paper fridge bulletin board poster sheet hard copy post pin up' }
];
let finderHits = [];
let finderActive = -1;
let finderFlashTimer = null;

function finderNorm(s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); }
function finderScore(hit, words) {
  const title = finderNorm(hit.title);
  const titleWords = title.split(/[^a-z0-9]+/);
  const hay = title + ' ' + finderNorm(hit.sub) + ' ' + finderNorm(hit.keys);
  let total = 0;
  for (const w of words) {
    let s = 0;
    if (titleWords.some(tw => tw === w)) s = 5;
    else if (titleWords.some(tw => tw.indexOf(w) === 0)) s = 4;
    else if (title.indexOf(w) !== -1) s = 3;
    else if (finderNorm(hit.keys).indexOf(w) !== -1) s = 2;
    else if (hay.indexOf(w) !== -1) s = 1;
    if (!s) return 0;
    total += s;
  }
  return total;
}
function finderSearch(q) {
  const words = finderNorm(q).split(' ').filter(Boolean);
  if (!words.length) return [];
  const hits = [];
  FINDER_SECTIONS.forEach((s, i) => {
    const el = $(s.id);
    if (!el || el.hidden) return;               // can't jump to what isn't on the page
    const sc = finderScore({ title: s.title, sub: s.sub, keys: s.keys }, words);
    if (sc) hits.push({ kind: 'section', title: s.title, sub: s.sub, target: s.id, score: sc, ord: i });
  });
  TOWNS.forEach((t, i) => {
    const sc = finderScore({ title: t.name, sub: '', keys: 'town forecast weather' }, words);
    if (sc) hits.push({ kind: 'town', title: t.name, sub: 'Jump to the forecast, switched to ' + t.name, town: t, score: sc, ord: 100 + i });
  });
  if (eventsCache && (eventsCache.events || []).length) {
    eventsCache.events.forEach((ev, i) => {
      if (eventDayDiff(ev.date) < 0) return;     // past events aren't findable promises
      const sc = finderScore({ title: ev.title, sub: ev.source || '', keys: 'event' }, words);
      if (sc) hits.push({
        kind: 'event', title: ev.title,
        sub: fmtDay(new Date(ev.date + 'T12:00:00')) + (ev.time ? ' · ' + ev.time : '') + (ev.source ? ' · ' + ev.source : ''),
        eventTitle: ev.title, score: sc, ord: 200 + i
      });
    });
  }
  const rank = { section: 0, town: 1, event: 2 };
  hits.sort((a, b) => (b.score - a.score) || (rank[a.kind] - rank[b.kind]) || (a.ord - b.ord));
  return hits.slice(0, 8);
}
function finderFlashEl(el, rowClass) {
  if (!el) return;
  document.querySelectorAll('.finder-flash,.finder-flash-row').forEach(x => {
    x.classList.remove('finder-flash'); x.classList.remove('finder-flash-row');
  });
  if (finderFlashTimer) clearTimeout(finderFlashTimer);
  const cls = rowClass ? 'finder-flash-row' : 'finder-flash';
  el.classList.add(cls);
  finderFlashTimer = setTimeout(() => el.classList.remove(cls), 2700);
}
function finderJump(el) {
  if (!el) return;
  cclReveal(el); // Redesign 2026-11-04: switch to the view holding the target first
  try { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  catch (e) { el.scrollIntoView(); }
  finderFlashEl(el, false);
}
function finderGo(hit) {
  const box = $('finder-results');
  box.hidden = true; box.innerHTML = ''; finderHits = []; finderActive = -1;
  if (hit.kind === 'section') {
    finderJump($(hit.target));
  } else if (hit.kind === 'town') {
    loadForecast(hit.town);
    finderJump($('forecast-card'));
  } else if (hit.kind === 'event') {
    if (typeof cevResetView === 'function') cevResetView();
    finderJump($('events-card'));
    setTimeout(() => {
      const cards = $('events-body').querySelectorAll('.cev-card');
      for (const r of cards) {
        const t = r.querySelector('.cev-title');
        if (t && finderNorm(t.textContent) === finderNorm(hit.eventTitle)) { finderFlashEl(r, true); break; }
      }
    }, 500);
  }
}
function renderFinder(q) {
  const box = $('finder-results');
  finderHits = finderSearch(q);
  finderActive = finderHits.length ? 0 : -1;
  if (!finderNorm(q)) { box.hidden = true; box.innerHTML = ''; return; }
  if (!finderHits.length) {
    box.innerHTML = '<p class="finder-empty">Nothing on this page matches &ldquo;' + esc(q) + '&rdquo;. '
      + 'Try a shorter word, &ldquo;ferry&rdquo;, &ldquo;river&rdquo;, &ldquo;rain&rdquo;, or an event name from the calendars below.</p>';
    box.hidden = false;
    return;
  }
  box.innerHTML = finderHits.map((h, i) =>
    '<button type="button" class="finder-result' + (i === finderActive ? ' active' : '') + '" data-finder-idx="' + i + '">'
    + '<span class="finder-kind kind-' + h.kind + '">' + (h.kind === 'section' ? 'Section' : h.kind === 'town' ? 'Town' : 'Event') + '</span>'
    + '<span class="finder-result-main"><span class="finder-result-title">' + esc(h.title) + '</span>'
    + '<span class="finder-result-sub">' + esc(h.sub) + '</span></span></button>'
  ).join('');
  box.hidden = false;
}
function initFinder() {
  const input = $('finder-input');
  const box = $('finder-results');
  if (!input || !box) return;
  let deb = null;
  input.addEventListener('input', () => {
    clearTimeout(deb);
    deb = setTimeout(() => renderFinder(input.value), 120);
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!finderHits.length) return;
      e.preventDefault();
      finderActive = (finderActive + (e.key === 'ArrowDown' ? 1 : -1) + finderHits.length) % finderHits.length;
      box.querySelectorAll('.finder-result').forEach((b, i) => b.classList.toggle('active', i === finderActive));
    } else if (e.key === 'Enter') {
      if (finderActive >= 0 && finderHits[finderActive]) { e.preventDefault(); finderGo(finderHits[finderActive]); }
    } else if (e.key === 'Escape') {
      input.value = ''; renderFinder(''); input.blur();
    }
  });
  box.addEventListener('click', e => {
    const b = e.target.closest('.finder-result');
    if (!b) return;
    const hit = finderHits[parseInt(b.dataset.finderIdx, 10)];
    if (hit) finderGo(hit);
  });
  /* Deliberately NO global key handler of our own: the wall display owns the
     document-level Esc key, and a second global listener is exactly the kind
     of collision that breaks another mode's exit. The finder lives at the
     top of the page; it does not need to ambush keystrokes to be found. */
}
initFinder();

/* ---------- X20 R15: air & smoke ----------
   Twenty-four shipped changes covered the roads, the river, the sky,
   the light, and the calendar — but never the medium everyone in the
   county breathes ~20,000 times a day. In a river valley that traps
   wood-stove smoke under winter inversions and collects wildfire
   smoke all summer, "how's the air?" is a daily health question —
   should the kids play outside, should grandpa walk, is that haze
   smoke or fog — and the page had no answer for it at all. The
   Wildfires card reports incidents; smoke is what arrives from fires
   a hundred miles away on a day the incident map reads zero.
   Open-Meteo's air-quality API (Copernicus CAMS atmosphere model)
   publishes a US AQI estimate for any point on Earth — free,
   keyless, CORS-open, verified live before building — so the card
   loads browser-direct like NWS and USGS. It follows the town on the
   Forecast card (the page's working town), re-checking every minute
   whether that town changed. The honesty rules are printed on the
   card itself: this is a modeled estimate, not a sensor — there is
   no official AQI monitor in the county — and the official word
   lives at AirNow, one tap away. Health lines are the EPA's
   standard category guidance in plain words; the card never guesses
   at a cause for the number. */
const AIR_CATS = [
  { max: 50,       name: 'Good',                           color: '#34d399',
    advice: 'The air is clean, get outside and enjoy it.' },
  { max: 100,      name: 'Moderate',                       color: '#ffd23f',
    advice: 'Fine for nearly everyone. If smoke or dust usually bothers you, ease off a little on long, hard outdoor work.' },
  { max: 150,      name: 'Unhealthy for Sensitive Groups', color: '#ff8c42',
    advice: 'Touchy for sensitive lungs, kids, grandparents, and anyone with asthma or heart or lung trouble should keep heavy outdoor effort short, or move it inside.' },
  { max: 200,      name: 'Unhealthy',                      color: '#f87171',
    advice: 'Not good for anyone, really. Keep outdoor exertion lighter and shorter; sensitive folks should stay in and keep the windows shut.' },
  { max: 300,      name: 'Very Unhealthy',                 color: '#c084fc',
    advice: 'Health-alert air. Stay inside if you can, run an air cleaner if you have one, and keep the windows closed.' },
  { max: Infinity, name: 'Hazardous',                      color: '#fb7185',
    advice: 'Stay indoors and seal the house up, and check on your neighbors. This is emergency-level air.' }
];
let airData = null;   // { town, cur: { aqi, pm25, pm10 }, hours: [{ t, aqi }] }
let airTownName = '';
function airCat(aqi) {
  for (const c of AIR_CATS) if (aqi <= c.max) return c;
  return AIR_CATS[AIR_CATS.length - 1];
}
function airUrl(town) {
  return 'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' + town.lat
    + '&longitude=' + town.lon + '&current=us_aqi,pm2_5,pm10'
    + '&hourly=us_aqi&forecast_days=2&timezone=America%2FLos_Angeles';
}
function airInstant(tstr) {
  // Open-Meteo's hourly stamps are Pacific wall-clock ("2026-11-03T21:00")
  // because the request names the timezone. Same two-pass offset
  // conversion the tides and calendar modules use.
  const m = String(tstr || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return NaN;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let utc = wall - evcalPtOffsetMs(wall + 8 * 3600e3);
  utc = wall - evcalPtOffsetMs(utc);
  return utc;
}
function airDayStr(ms) {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles',
    year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; });
  return p.year + '-' + p.month + '-' + p.day;
}
async function loadAir() {
  const body = $('air-body');
  if (!body) return;
  const town = currentTown;
  try {
    const d = await getJSON(airUrl(town));
    const cur = d && d.current;
    if (!cur || cur.us_aqi == null) throw new Error('no current AQI in response');
    const times = (d.hourly && d.hourly.time) || [];
    const aqis = (d.hourly && d.hourly.us_aqi) || [];
    const hours = [];
    for (let i = 0; i < times.length; i++) {
      const t = airInstant(times[i]);
      if (!isNaN(t) && aqis[i] != null) hours.push({ t, aqi: Math.round(aqis[i]) });
    }
    airData = { town: town.name,
      cur: { aqi: Math.round(cur.us_aqi), pm25: cur.pm2_5, pm10: cur.pm10 }, hours };
    airTownName = town.name;
    setUpdated('air-updated');
  } catch (e) { /* keep the last good reading; if there is none, renderAir shows the honest fallback */ }
  renderAir();
}
function renderAir() {
  const body = $('air-body');
  if (!body) return;
  if (!airData) {
    body.innerHTML = '<p class="fallback">The air-quality model couldn\'t be reached just now, '
      + 'official readings and the smoke outlook live at '
      + '<a href="https://www.airnow.gov/" target="_blank" rel="noopener">AirNow</a>.</p>';
    return;
  }
  const aqi = airData.cur.aqi;
  const cat = airCat(aqi);
  const now = Date.now();
  const today = todayStrPT();
  const nowEdge = now + 30 * 60000; // the current hour counts as "now", not "later"
  const past = airData.hours.filter(h => airDayStr(h.t) === today && h.t <= nowEdge);
  const rest = airData.hours.filter(h => airDayStr(h.t) === today && h.t > nowEdge);
  const peakOf = list => list.reduce((m, h) => (m && m.aqi >= h.aqi ? m : h), null);
  const bits = [];
  const peakPast = peakOf(past);
  if (peakPast && peakPast.aqi > aqi + 5) {
    bits.push('Today\'s high so far was AQI ' + peakPast.aqi + ' around '
      + fmtTime(new Date(peakPast.t)) + '.');
  }
  const peakRest = peakOf(rest);
  if (peakRest && peakRest.aqi > aqi + 5) {
    bits.push('The model expects it to build to AQI ' + peakRest.aqi + ' around '
      + fmtTime(new Date(peakRest.t)) + ' before it eases.');
  } else if (rest.length) {
    const last = rest[rest.length - 1];
    if (last.aqi < aqi - 5) {
      bits.push('The model has it easing through the day, down to AQI ' + last.aqi
        + ' by ' + fmtTime(new Date(last.t)) + '.');
    } else {
      bits.push('The model has it holding about steady for the rest of today.');
    }
  }
  const bounds = [50, 100, 150, 200, 300];
  const segs = AIR_CATS.slice(0, 5).map((c, i) => {
    const w = ((bounds[i] - (i ? bounds[i - 1] : 0)) / 300) * 100;
    return '<span class="air-seg" style="width:' + w.toFixed(2) + '%;background:' + c.color + '"></span>';
  }).join('');
  const markerPct = Math.min(aqi, 300) / 300 * 100;
  const readings = [];
  if (airData.cur.pm25 != null) {
    readings.push('<span>PM2.5 to the fine particles in smoke: <strong>'
      + num(airData.cur.pm25, 1) + ' µg/m³</strong></span>');
  }
  if (airData.cur.pm10 != null) {
    readings.push('<span>PM10, the coarser dust-sized particles: <strong>'
      + num(airData.cur.pm10, 1) + ' µg/m³</strong></span>');
  }
  body.innerHTML =
    '<div class="air-verdict" style="border-left-color:' + cat.color + '">'
    + '<div class="air-big" style="color:' + cat.color + '">' + aqi + '</div>'
    + '<div class="air-cat"><div class="air-cat-name">' + esc(cat.name) + '</div>'
    + '<div class="air-cat-sub">US Air Quality Index · modeled for ' + esc(airData.town) + '</div></div></div>'
    + '<p class="air-advice">' + esc(cat.advice) + '</p>'
    + '<div class="air-scale">' + segs
    + '<span class="air-marker" style="left:' + markerPct.toFixed(1) + '%"></span></div>'
    + '<div class="air-scale-labels"><span>0</span><span>50</span><span>100</span><span>150</span><span>200</span><span>300+</span></div>'
    + (bits.length ? '<p class="air-day">' + bits.join(' ') + '</p>' : '')
    + (readings.length ? '<div class="air-readings">' + readings.join('') + '</div>' : '');
}
function tickAir() {
  // The card follows the Forecast card's town: if the visitor (or the
  // home-town tuning, or the finder) switched towns, breathe for the
  // new one. Otherwise just re-render so the day lines stay honest
  // as the hours roll past.
  if (currentTown && currentTown.name !== airTownName) { loadAir(); return; }
  if (airData) renderAir();
}
function initAir() {
  loadAir();
  setInterval(loadAir, 30 * 60 * 1000);
  setInterval(tickAir, 60 * 1000);
}
initAir();

/* ================= X20 Round 16 — "En español": the page learns Spanish =====
   Twenty-five shipped changes, and every one of them spoke only English —
   yet a real share of this county reads its phone in Spanish, and for them
   the page's front door was closed: not the data (alerts and listings are
   English at their official sources, and the page has never pretended
   otherwise), but the page itself — its headings, buttons, and notes.
   This module translates the page's own chrome: a 🌎 pill beside the hero
   clock swaps every static heading, button, and note (each marked
   data-i18n in index.html) to Spanish and back, in place, from the
   dictionary below; the English originals are captured from the DOM on
   first use, so switching back restores them exactly. The tab title and
   the finder's placeholder follow; <html lang> follows too, so screen
   readers pronounce the page correctly. The choice lives only in the
   visitor's browser (ccl-lang-v1), beside the home-town pref, and a
   returning Spanish reader finds the page already speaking Spanish.
   Honest scope, printed on the page in both languages: live readings,
   alerts, forecasts, and event listings keep arriving in English from
   their official sources — what translates is everything this page itself
   says. Dynamic labels a module rewrites as state changes (the watch
   button, the listen button mid-speech) may land back in English; the
   static chrome never does. No feed, no key, no library. */
const LANG_KEY = 'ccl-lang-v1';
const LANG_ES = {
  supcap: 'El puente Lewis & Clark, Rainier',
  suptitle: 'Impulsado por lectores como tú',
  supline: 'Columbia County Live es gratis para todos: el calendario de eventos, los niveles del río y las mareas, y las noticias locales, sin muro de pago. Si te resulta útil, aporta unos dólares para que siga funcionando.',
  suphook: 'Hazte Colaborador Mensual desde <strong>$1/mes</strong>: se renueva automáticamente, cancela cuando quieras.',
  supbtn: 'Apoya a Columbia County Live &rarr;',
  supfine: 'Columbia County Live lo gestiona Nomad Development Group, una empresa con fines de lucro, no una organización benéfica. Tu apoyo ayuda a que el sitio siga gratis para todos, y no es deducible de impuestos.',
  supboard_title: 'Colaboradores de la comunidad',
  supboard_intro: 'Vecinos que aportan para que Columbia County Live siga gratis para todos: aparecen aquí con su permiso.',
  supboard_empty: 'Los primeros colaboradores aparecerán aquí. Apoya el sitio y suma tu nombre.',
  supboard_verify: 'Los nombres se agregan después de comprobar la solicitud con un pago de apoyo real.',
  supboard_ask: '¿Quieres tu nombre en el tablero de Colaboradores de la comunidad?',
  supboard_body: 'Si ya apoyaste el sitio, dinos el nombre que quieres mostrar y el correo que usaste para tu pago de apoyo. Tu correo solo se usa para comprobar tu apoyo: nunca aparece en el tablero.',
  supboard_btn: 'Sumar mi nombre al tablero',
  supbadge_premium: 'Colaborador Premium',
  supbadge_monthly: 'Colaborador Mensual',
  supbadge_onetime: 'Colaborador',
  __title: 'Columbia County Live: Carreteras, ríos, clima y ferry para el condado de Columbia, Oregón',
  tabtoday: 'Hoy',
  helpview: 'Ayuda comunitaria',
  helph2: 'Ayuda comunitaria',
  helpintro: 'Comida gratuita, líneas de crisis, ayuda con el alquiler, las facturas de servicios y los pañales, apoyo para familias, veteranos y recuperación, la ayuda que este condado ya ofrece, reunida en un solo lugar. Todo aquí es gratuito, con una excepción honesta: el centro de salud cobra según los ingresos, y su anuncio lo dice. Toca cualquier número de teléfono para llamar. Cada anuncio se verificó contra el sitio web propio del servicio.',
  help911: 'En una emergencia, llama al 911.',
  helpsafe: 'Línea de crisis de SAFE, (503) 397-6161 · 24/7',
  ebth3: 'Tarjeta EBT de Oregon, la app ebtEDGE',
  ebtdesc: 'La app oficial para las tarjetas EBT Oregon Trail: revisa tus saldos de comida y efectivo, mira tus depósitos y cambia tu PIN. El DHS de Oregon señala solo a ebtEDGE, las demás apps de EBT no son oficiales, no les confíes tu tarjeta.',
  ebtplay: 'Descargarla en Google Play',
  ebtapple: 'Descargarla en el App Store',
  ebtweb: 'Sitio web de ebtEDGE',
  ebtphone: 'Saldo por teléfono, sin necesidad de smartphone',
  helpmh: 'Crisis de salud mental, (503) 782-4499 · 24/7',
  helpfoodh: 'Comida, despensas y comidas gratuitas',
  helpcrisish: 'Crisis y seguridad',
  helpmoneyh: 'Ayuda con dinero y vivienda',
  helpfamilyh: 'Familia y salud',
  helpvetsh: 'Veteranos, ayuda legal y recuperación',
  dwhelpfood: 'Comida gratuita',
  dwhelpcrisis: 'Crisis y seguridad',
  dwhelpmoney: 'Ayuda con dinero y vivienda',
  dwhelpfamily: 'Familia y salud',
  dwhelpvets: 'Veteranos, legal y recuperación',
  tabtravel: 'Viajes y directorio',
  taboutdoors: 'Aire libre',
  tabmore: 'Eventos y noticias',
  tabnewsh2: 'Noticias locales',
  tabnews: 'Noticias',
  newsh2: 'Buenas noticias del condado',
  newsnote: 'Historias locales de los medios del condado, de los medios locales. Toca una historia para leerla aquí.',
  dwnews: 'Noticias locales',
  newsentryh: 'Noticias locales',
  newsentrysub: 'Buenas noticias del condado: lee las historias aquí, en vista completa.',
  newsbackview: '‹ Volver',
  addeventh: 'Agrega un evento, es gratis',
  addeventsub: '¿Tienes un negocio o grupo local? Ponlo en el calendario del condado.',
  fseyebrow: 'Presentado por nuestros patrocinadores fundadores',
  fslogohere: 'Tu logo aquí',
  fs2eyebrow: 'Patrocinador fundador · 2026',
  fs2h3: 'Tu negocio aquí',
  fs2p: 'Patrocinador fundador, con su lugar e insignia permanentes en la página Hoy que todo visitante abre primero.',
  fs2cta: 'Reclama el lugar 2 &rarr;',
  fs3eyebrow: 'Patrocinador fundador · 2026',
  fs3h3: 'Tu negocio aquí',
  fs3p: 'Patrocinador fundador, con su lugar e insignia permanentes en la página Hoy que todo visitante abre primero.',
  fs3cta: 'Reclama el lugar 3 &rarr;',
  communityLabel: 'Socio comunitario',
  communityOffer: 'Tu tarjeta en la sección de socios y tu negocio en el directorio. $59 al mes o $599 al año.',
  sscta: 'Reclama este lugar &rarr;',
  sst1: 'Patrocinador de sección · Viajes · Lugar 1 de 4, Disponible',
  sst2: 'Patrocinador de sección · Viajes · Lugar 2 de 4, Disponible',
  sst3: 'Patrocinador de sección · Viajes · Lugar 3 de 4, Disponible',
  sst4: 'Patrocinador de sección · Viajes · Lugar 4 de 4, Disponible',
  sso1: 'Patrocinador de sección · Aire libre · Lugar 1 de 4, Disponible',
  sso2: 'Patrocinador de sección · Aire libre · Lugar 2 de 4, Disponible',
  sso3: 'Patrocinador de sección · Aire libre · Lugar 3 de 4, Disponible',
  sso4: 'Patrocinador de sección · Aire libre · Lugar 4 de 4, Disponible',
  ssm1: 'Patrocinador de sección · Eventos y noticias · Lugar 1 de 4, Disponible',
  ssm2: 'Patrocinador de sección · Eventos y noticias · Lugar 2 de 4, Disponible',
  ssm3: 'Patrocinador de sección · Eventos y noticias · Lugar 3 de 4, Disponible',
  ssm4: 'Patrocinador de sección · Eventos y noticias · Lugar 4 de 4, Disponible',
  sstb: 'Socio del Condado, tu nombre y logo entre el mapa, el puente y el ferri que todos revisan antes de manejar. $119/mes o $1,199/año. Incluye anuncio en el directorio y espacios en el boletín.',
  ssob: 'Socio del Condado, tu nombre y logo entre el clima, los ríos y la pesca que todos revisan antes de salir. $119/mes o $1,199/año. Incluye anuncio en el directorio y espacios en el boletín.',
  ssmb: 'Socio del Condado, tu nombre y logo entre los eventos, el directorio y el fin de semana que todos revisan antes de hacer planes. $119/mes o $1,199/año. Incluye anuncio en el directorio y espacios en el boletín.',
  driveh2: 'Tu viaje, ¿cuánto dura el manejo?',
  drivefrom: 'Desde',
  driveto: 'Hasta',
  drivenote: 'Tiempo típico, sin tráfico en vivo. El tiempo viene del servicio gratuito de rutas OSRM, recorriendo la ruta a las velocidades señaladas en condiciones normales, un cierre, una apertura del puente o un choque en la US-30 cambiarán el viaje real.',
  aircrafth2: 'Aviones sobre el condado',
  aircraftnote: 'Aviones: receptores ADS-B de la comunidad vía adsb.fi. Se actualiza automáticamente.',
  __finderPh: 'Busca lo que sea, prueba «ferry», «marea alta», «hora de cuentos», un pueblo…',
  tagline: 'Carreteras · Ríos · El clima · El ferry, Condado de Columbia, Oregón',
  clocklabel: 'Hora del Pacífico',
  herotitle: 'Todo lo que pasa en el condado, <em>en una sola mirada en vivo.</em>',
  heropromise: 'La US-30 y el puente Lewis &amp; Clark, los niveles del río Columbia, las alertas del clima, el ferry Oscar B y los eventos de esta semana, reunidos de fuentes públicas oficiales y actualizados todo el día.',
  striproads: '<span class="pulse-dot" aria-hidden="true"></span>Carreteras y puente',
  striprivers: 'Niveles del río',
  stripalerts: 'Alertas del clima',
  stripsky: 'El cielo y la estación espacial',
  stripferry: 'El ferry Oscar B',
  stripevents: 'Eventos',
  stickyriver: 'Río',
  stickyferry: 'Ferry',
  stickyevents: 'Eventos',
  stickybiz: 'Negocios',
  stickysky: 'Cielo',
  offlinenote: "📶 No tienes conexión, este teléfono muestra las últimas lecturas que recogió. Sus edades reales están en el <a href=\"#freshness-card\">tablero de frescura</a> más abajo; confirma con las fuentes oficiales antes de viajar.",
  glbridge: 'Puente',
  glbridgesub: 'Puente Lewis &amp; Clark',
  glalerts: 'Alertas del clima',
  glalertssub: 'Servicio Meteorológico Nacional',
  glriver: 'Río Columbia: Mareas',
  glriversub: 'Medidor de Port Westward · USGS',
  glevents: 'Próximo evento',
  finderhint: 'Una sola búsqueda en todas las tarjetas de esta página, los siete pueblos y los calendarios de eventos, toca un resultado y la página te lleva directo.',
  homeh2: 'Tu pueblo',
  sinceh2: 'Mientras no estabas',
  watchh2: 'La Vigilancia del Condado',
  watchnote: 'Todo lo demás en esta página espera a que vengas a mirar. La vigilancia no. Deja esta página abierta, en una pestaña, instalada en tu pantalla de inicio o en la pared, y revisa el Servicio Meteorológico Nacional, el puente y el ferry cada dos minutos. Si se publica una alerta nueva, el puente cierra o el ferry anuncia algo mientras no estás mirando, te avisa: una notificación en este dispositivo donde el navegador las ofrece, una línea en el registro de abajo y, si marcas la casilla, dice las alertas nuevas en voz alta.',
  watchbtn: 'Empezar a vigilar',
  watchlimits: 'Límites honestos: la vigilancia solo funciona mientras esta página está abierta en este dispositivo, cerrar la pestaña la detiene, y un teléfono puede pausar una pestaña en segundo plano. Es una ayuda, nunca un reemplazo del Servicio Meteorológico Nacional, la Radio Meteorológica de NOAA ni las alertas de emergencia del condado de Columbia.',
  briefh2: 'El Resumen del Condado',
  briefnote: 'Las respuestas de hoy en un solo lugar, armadas desde los paneles en vivo de esta página y marcadas con la hora en que se preparó. Cópialas como una nota para un mensaje familiar, el grupo del vecindario, donde se reúna el condado. ¿Vas a manejar? Toca <strong>🔊 Escuchar el resumen</strong> y tu teléfono te lo lee en voz alta, primero las alertas del clima.',
  briefcopy: 'Copiar el resumen',
  briefshare: 'Compartir como texto',
  brieflisten: 'Escuchar el resumen',
  planh2: 'Esta noche y mañana',
  plannote: 'La revisión de la noche, lo que hay que dejar listo antes de dormir: el clima de esta noche, el manejo de mañana por la mañana, las primeras salidas del Oscar B y lo que hay mañana. Armado de las mismas fuentes oficiales que el resto de esta página.',
  almanach2: 'El Almanaque del Condado',
  almanacnote: 'La salida y la puesta del sol, el crepúsculo y la luna se calculan en esta página desde las posiciones del sol y la luna, no hay ninguna fuente detrás que pueda quedarse vieja, y como todo almanaque impreso son buenos con unos minutos de margen. Las horas son para el pueblo nombrado en el panel; elige un pueblo de residencia arriba y el almanaque lo sigue.',
  mapnear: 'Cerca de mí',
  mapfull: 'Pantalla completa',
  legtown: '<i class="dot dot-town"></i> Pueblo',
  leggauge: '<i class="dot dot-gauge"></i> Medidor del río',
  legquake: '<i class="dot dot-quake"></i> Terremoto (30 días)',
  leglandmark: '<i class="dot dot-landmark"></i> Puente / ferry',
  legplane: '<i class="dot dot-plane"></i> Aviones',
  legship: '<i class="dot dot-ship"></i> Barco (AIS)',
  legfire: '<i class="dot dot-fire"></i> Incendio forestal',
  legnote: 'Usa el botón de capas (arriba a la derecha del mapa) para activar el radar, los aviones, los barcos, los incendios y la estación espacial.',
  legpublic: 'Una línea en el mapa significa que el elemento existe y fue mapeado. No significa que el camino sea público.',
  mapreporth2: 'Reporta un problema del mapa',
  mapreportp: 'Los caminos y las líneas de este mapa vienen de OpenStreetMap y de los registros del condado, y parte de eso está mal. Si un camino aparece en tu terreno y no debería estar ahí, un nombre está mal escrito, o un camino falta o no existe, dinos dónde y qué está mal. Lo revisaremos contra los registros del condado y lo corregiremos en la fuente.',
  mapreportfields: 'Di dónde está (el camino o el pueblo más cercano), qué está mal y qué debería ser. Tu nombre y una forma de contactarte son opcionales, solo ayudan a dar seguimiento.',
  mapreportguard: 'Cada reporte se revisa contra los registros del condado antes de que cambie algo. Un reporte no garantiza que un camino se elimine o se le cambie el nombre.',
  mapreportbtn: 'Enviar un reporte →',
  roadsh2: 'La US-30, el puente y las carreteras',
  incidentsh3: 'Incidentes en la carretera: ODOT TripCheck',
  myrouteh3: 'Mi ruta, las cámaras de tu viaje, en orden de manejo',
  routeaheadh2: 'Ruta por delante, el pronóstico del corredor',
  routeaheadnote: 'Las próximas horas en el corredor de la US-30, pueblo por pueblo, para que el hielo, la niebla o la nieve del camino aparezcan aquí antes que en el parabrisas. Pronóstico por hora del Servicio Meteorológico Nacional.',
  mthoodh2: 'Monte Hood, cámaras de la US-26',
  mthoodnote: 'Fuera del condado, se mantiene porque el viaje empieza aquí: las dos cámaras de la US-26 que muestran cómo está la montaña, Government Camp (MP 54) y Blue Box Pass (MP 64), el tramo alto camino a Bend. Imágenes en vivo de ODOT TripCheck, actualizadas cada 10 minutos.',
  camerash3: 'Cámaras de carretera',
  roadsnote: "Los datos de carreteras los recoge nuestro recolector de ODOT TripCheck y WSDOT cada pocos minutos y se muestran con su hora de captura, nunca fingen ser más frescos de lo que son. Detalle oficial completo: <a href=\"https://www.tripcheck.com/\" target=\"_blank\" rel=\"noopener\">TripCheck</a> · <a href=\"https://wsdot.com/traffic/\" target=\"_blank\" rel=\"noopener\">Tráfico de WSDOT</a>. ¿Viajas a Portland? Un cierre de la US-30 suele significar Cornelius Pass o el puente St. Johns, revisa antes de salir, no después.",
  shipsh2: 'Tráfico del río Columbia',
  shipsnote: 'Barcos ordenados por cuándo pasarán por tu pueblo de residencia, St. Helens hasta que elijas uno en «Hazlo tuyo» en la pestaña Hoy. Los tiempos estimados usan la velocidad actual reportada por cada barco, así que un barco que reduce la velocidad llega más tarde. Posiciones en vivo de AISStream, actualizadas más o menos cada cinco minutos.',
  ferryh2: 'El ferry Oscar B: Westport, OR ↔ Cathlamet, WA',
  ferryminih2: 'El ferry Oscar B, de un vistazo',
  ferryminnote: 'Dónde está el barco sale de su horario impreso: el cruce toma unos 12 minutos y el ferry no tiene rastreador en vivo.',
  ferryplanh3: 'No pierdas el barco, ¿a qué hora tienes que salir?',
  fpdiror: 'Hacia Washington',
  fpdirwa: 'De regreso a Oregón',
  fpnote: 'Los tiempos de manejo son típicos para la US-30 / OR-47 en condiciones normales, tu viaje variará, y el barco no espera. El plan añade 10 minutos de margen en el muelle para estacionar, pagar (solo efectivo) y cargar.',
  ferrynote: 'El último ferry del Bajo Columbia, operado por el condado de Wahkiakum. Navega con horario fijo, no hay rastreador en vivo, así que el horario de abajo <em>es</em> el estado, todos los días del año. La línea de alertas de arriba la lee nuestro recolector de la página oficial del ferry del condado.',
  ferrybox1h: 'Desde Puget Island (lado de WA)',
  ferrybox1p: 'Cada hora en punto, <strong>5:00 AM – 10:00 PM</strong>',
  ferrybox2h: 'Desde Westport (lado de OR)',
  ferrybox2p: 'Cada hora y cuarto, <strong>5:15 AM – 10:15 PM</strong>',
  ferrybox3h: 'Tarifas (solo efectivo)',
  ferrybox3p: 'Auto $6 · Motocicleta $4 · Bicicleta $3 · A pie $2',
  ferrybridge: '¿Puente cerrado? El ferry históricamente extiende su horario durante los cierres del puente Lewis &amp; Clark, confirma en la página del condado antes de contar con ello.',
  ferrylink: 'Página oficial del ferry: Condado de Wahkiakum →',
  eventsh2: 'Eventos: Próximas dos semanas',
  heritageh2: 'Patrimonio e Historia',
  heritagenote: 'Los lugares que guardan la historia del condado, museos, edificios históricos, cementerios pioneros y sitios emblemáticos, reunidos para el conteo cultural de la Coalición Cultural del Condado de Columbia.',
  heritagenote2: 'Cada entrada fue verificada con la fuente enlazada.',
  evall: 'Todos',
  evtoday: 'Hoy',
  evweekend: 'Este fin de semana',
  evweek: 'Próximos 7 días',
  evcalnote: '¿Vas a ir? Toca <strong>＋ Agregar</strong> en cualquier evento y llega a tu propio calendario, con la hora convertida y la página oficial adjunta, para que tu teléfono te lo recuerde el mismo día.',
  eventsnote: "Recogido por nuestro recolector de los calendarios oficiales de las ciudades. Fuentes oficiales: <a href=\"https://www.sthelensoregon.gov/calendar.aspx\" target=\"_blank\" rel=\"noopener\">St. Helens</a> · <a href=\"https://www.scappoose.gov/calendar.aspx\" target=\"_blank\" rel=\"noopener\">Scappoose</a> · <a href=\"https://www.columbiacountyor.gov/calendar\" target=\"_blank\" rel=\"noopener\">Condado de Columbia</a>",
  eventadd: '¿Tiene un negocio o grupo local? Agregue su evento →',
  alertsh2: 'Alertas del clima',
  alertslink: 'Servicio Meteorológico Nacional, oficina de Portland →',
  forecasth2: 'Pronóstico',
  skyh2: 'En el cielo ahora mismo',
  skyall: 'Todo el tráfico',
  skylow: 'Bajo y local',
  skyground: 'En tierra',
  skynote: 'Aviones: receptores ADS-B de la comunidad vía adsb.fi. Posición de la estación espacial: wheretheiss.at. Las horas de paso se calculan en esta página desde la órbita publicada de la estación. Todo se actualiza automáticamente.',
  riversh2: 'Niveles del río',
  riversnote: 'Las alertas de inundación, cuando se emiten, aparecen en Alertas del clima, arriba. Las lecturas son datos provisionales del USGS.',
  tidesh2: 'Mareas del río',
  tidesnote: 'El Columbia es un río de mareas en todo su paso por St. Helens, el océano sube por el canal dos veces al día. Para la rampa de botes, el muelle, la playa del río o una hora de pesca, aquí está el próximo cambio de marea en las dos estaciones de NOAA del condado.',
  tidesnote2: 'Las <em>predicciones</em> de marea de NOAA Tides &amp; Currents (estación 9439201 en St. Helens, estación 9439099 en Wauna), en pies sobre el nivel medio de la bajamar. El caudal del río empuja el agua real fuera de la predicción, un río alto corre más alto y más tarde, así que toma las horas como el plan, no como una promesa.',
  tcharth2: 'Gráfico de mareas',
  fishwxh2: 'Condiciones de pesca',
  fishwxnote: 'Antes de lanzar: el viento, las olas y la marea en un solo lugar, los números que deciden una hora de pesca, explicados con claridad. El Columbia es un río de mareas en todo su paso por St. Helens; el océano sube por el canal dos veces al día.',
  fishwxnote2: 'Pronósticos de viento y olas del Servicio Meteorológico Nacional, con el pronóstico de viento a 10 días de Open-Meteo; mediciones de boyas del Centro Nacional de Boyas de la NOAA; mareas de NOAA Tides & Currents; el nivel del río es del USGS. Un pronóstico es un plan, no una promesa, revise el reporte de la barra antes de cruzar.',
  tchartnote: 'La curva completa, no solo los cambios, la altura predicha por NOAA hora a hora, desde hoy y por dos días más, en las dos estaciones del río. Elige una estación y mira cómo se mueve el agua.',
  tchartnote2: 'Las <em>predicciones</em> de marea de NOAA Tides &amp; Currents (St. Helens 9439201, Wauna 9439099), en pies sobre el nivel medio de la bajamar. La etiqueta <strong>Marea real</strong> marca una pleamar entre las más altas de todo el año para esa estación. Son predicciones, no mediciones, un río alto corre más alto y más tarde que la curva.',
  fishh2: 'Conteos de peces, las presas',
  fishnote: 'Cada salmón que va hacia el alto Columbia pasa por la presa Bonneville, donde el Cuerpo de Ingenieros los cuenta en las escalas de peces. El día publicado más reciente suele ir uno o dos días detrás del calendario, los conteos se registran en video y se revisan antes de publicarse.',
  fishnote2: 'Conteos: Cuerpo de Ingenieros del Ejército de EE. UU., publicados por el Fish Passage Center y Columbia Basin Research (DART). Un cero es una respuesta real, no un vacío, significa que los contadores no vieron ninguno ese día.',
  trackerh2: 'Rastreador de salmones',
  methodh3: 'El plan del día, pesca con la corriente',
  methodnote: 'Con corriente fuerte es hora del plunking y del ancla; cuando la corriente muere, es hora del curricán (trolling). Elige tu método y el plan resalta tus horarios.',
  steelh2: 'Steelhead, los ríos pequeños',
  steelnote: '¿Es hoy un buen día para pescar steelhead? No hay conteos para estos arroyos a mitad de temporada, las trampas de los criaderos se cuentan, pero los números se publican después, así que esto juzga el día, no los peces: temporada, caudal, claridad del agua, frío y clima. Toca un río para ver el desglose completo.',
  steelhours: 'Regla general de Oregón: la pesca de steelhead es legal desde una hora antes del amanecer hasta una hora después del atardecer, el reglamento de cada río puede añadir excepciones, así que revisa el tuyo.',
  quakesh2: 'Terremotos, últimos 30 días',
  firesh2: 'Incendios forestales',
  firesnote: 'Datos oficiales de incidentes del Centro Nacional Interagencial de Incendios (WFIGS). Para avisos de evacuación, sigue siempre a la Oficina de Manejo de Emergencias del Condado de Columbia e InciWeb.',
  airh2: 'Aire y humo',
  airnote: 'La otra cosa invisible sobre el condado, lo que lleva el aire que respiras. Humo de estufas de leña en las noches quietas de invierno, humo de incendios en verano. Aquí está el Índice de Calidad del Aire para el pueblo de la tarjeta de Pronóstico de arriba, y hacia dónde dice el modelo que va.',
  airnote2: "Una estimación modelada del modelo atmosférico de Open-Meteo (Copernicus CAMS), no hay un monitor oficial de calidad del aire en el condado, así que léelo como una buena guía, no como un medidor en un poste. Lecturas y alertas oficiales: <a href=\"https://www.airnow.gov/\" target=\"_blank\" rel=\"noopener\">AirNow</a>.",
  schoolsh2: 'Escuelas: Cierres y retrasos',
  schoolsnote1: 'En las mañanas de tormenta, los distritos deciden temprano y publican primero en sus propios sitios; este tablero refleja su decisión para cada distrito del condado.',
  seemore: 'Ver más',
  schoolsnote: 'En las mañanas de tormenta, los distritos deciden temprano, St. Helens procura decidir antes de las 6:00 AM, y publican primero en sus propios sitios y aplicaciones. Esta tarjeta es un tablero de tormenta actualizado a mano: con clima tranquilo está en espera y muestra dónde publica cada distrito; en una mañana de tormenta lleva el reporte de ese día para cada distrito, verificado contra la publicación del propio distrito antes de subirlo aquí.',
  schoolsnote2: 'No existe ninguna fuente automática de cierres para estos distritos, así que este tablero se actualiza a mano en las mañanas de tormenta, y el sitio del propio distrito es siempre la última palabra para tu familia.',
  abouth2: 'Acerca de Columbia County Live',
  aboutp1: 'Columbia County Live es una sola mirada en vivo al condado de Columbia, Oregón, la US-30 y el puente Lewis &amp; Clark, los ríos Columbia y Nehalem, las alertas del clima, el ferry Oscar B y lo que hay en el condado, reunido de fuentes públicas oficiales y actualizado todo el día. Lo construye y lo opera <strong>Nomad Development Group</strong>, un pequeño estudio local, con datos públicos gratuitos y alojamiento gratuito, así es como una página como esta puede existir para un condado de 54,000 personas.',
  aboutp2: '<strong>Por qué es gratis, y qué se queda gratis.</strong> El centro de esta página son datos de seguridad pública: alertas del clima, niveles de los ríos, estado del puente y del ferry, condiciones de las carreteras. Ese centro es gratis, no lleva patrocinadores, y así se queda, nunca estará detrás de un muro de pago. Esa promesa es la razón de ser de esta página. La sección de Ayuda comunitaria mantiene esa misma promesa: la ayuda gratuita del condado, despensas de comida, líneas de crisis, ayuda con el alquiler y las facturas de servicios, apoyo para familias y veteranos, reunida en un solo lugar, gratis para todo el que la necesite.',
  aboutsupporth: 'Apoya este servicio, patrocinadores fundadores',
  aboutp3: 'Los patrocinios fundadores ya están completos. Solo existirán tres lugares de fundador, y los negocios locales que los ocupen son quienes financian esta página, su apoyo es lo que mantiene gratis para todos el centro de seguridad de arriba. A cambio, cada patrocinador fundador recibe un lugar con su nombre en esta página, una insignia permanente de &ldquo;Patrocinador fundador &middot; 2026&rdquo; y un lugar en el muro de Socios comunitarios de abajo. <strong>Oregon Trail Lanes</strong>, de St. Helens, <strong>Kneeland Brothers LLC</strong> y <strong>C&amp;M Renovations</strong>, de St. Helens, ocupan los tres lugares, gracias. Los tres lugares de fundador están llenos, y el patrocinio fundador cierra el 31 de enero de 2027; después de esa fecha, no habrá nuevos patrocinadores fundadores, nunca.',
  aboutbtn: 'Pregunta por el patrocinio',
  aboutnote: 'Ese botón abre un formulario corto de interés: el nombre de tu negocio u organización, un nombre de contacto, tu pueblo y lo que te interesa, un lugar de patrocinador fundador, anunciar un negocio u otra cosa. Te responderemos. Preguntar no cuesta nada y no compromete a nada.',
  freshh2: '¿Qué tan fresca es esta página?',
  freshspan: 'las edades se actualizan cada 30 s',
  freshnote: 'Cada número aquí nombra su fuente y su edad. Verde es fresco, ámbar está envejeciendo, rojo significa tratar el panel como viejo y revisar la fuente oficial. Si una fuente se queda callada, este tablero lo muestra en vez de esconderlo.',
  shareh2: 'Ten Columbia County Live a la mano',
  sharep: 'Gratis, sin anuncios, sin registro. Ponla en tu pantalla de inicio como una app, envíasela a un vecino que maneja por la US-30, o apoya una tableta en el mostrador y toca <strong>Pantalla en pared</strong>: las respuestas del condado, grandes y rotando, hechas para la pantalla que ya está encendida.',
  sharebtn: 'Compartir esta página',
  installbtn: 'Agregar a pantalla de inicio',
  wallbtn: 'Pantalla en pared',
  saverbtn: 'Protector de pantalla',
  saverh2: 'El protector de pantalla de la comunidad',
  saverp1: 'La pantalla en pared rota las respuestas del condado. El protector de pantalla es el cuarto más tranquilo: fotografías del condado, cambiando despacio, con el reloj y solo las respuestas que tú fijas, hecho para quedarse encendido en una tableta de cocina, un mostrador o el televisor de una sala de espera. Se actualiza solo desde las mismas fuentes en vivo que esta página, nunca pide nada, y se va con un solo toque.',
  saverstart: 'Iniciar el protector de pantalla',
  savertip: '¿Lo vas a poner en un televisor o en una pantalla de oficina? Abre esta página con <strong>?display=1</strong> al final de la dirección y el protector de pantalla inicia solo, guarda esa dirección en el navegador del televisor y aparecerá sin más.',
  saverpinsh: 'Tus respuestas en la pantalla',
  saverspinsp: 'Fija las respuestas que te importan con los botones de aquí abajo. El protector de pantalla muestra tus fijadas, lo bastante grandes para leerse desde el otro lado del cuarto. Las fijadas se guardan solo en este aparato, y puedes cambiarlas cuando quieras.',
  savershareh: 'Comparte tu foto del condado',
  saversharep: 'Las fotografías del protector de pantalla vienen del propio condado, y la tuya podría ser una de ellas. Envía una foto que hayas tomado en cualquier lugar del condado de Columbia y, una vez aprobada, se une al conjunto por el que pasan todos los protectores de pantalla, con tu nombre. Gratis, siempre.',
  saverways: 'Dos maneras fáciles, sin cuenta y sin iniciar sesión: envía tu foto por correo a travis@columbiacountylive.com con tu nombre y dónde la tomaste, o responde 3 preguntas rápidas en el formulario de fotos y luego envía la foto por correo. Eso es todo.',
  saveremailbtn: 'Envía tu foto por correo',
  saverformbtn: 'Usa el formulario rápido de fotos &rarr;',
  saverreview: 'Una puerta honesta: cada foto la mira una persona antes de unirse al conjunto, el lugar, la imagen y el permiso. Nada aparece automáticamente, y una foto que no es tuya para compartir nunca se publica.',
  dirh2: 'Servicios locales, los pequeños',
  dirintro: 'Niñeras, limpieza, manitas, cuidadores de mascotas, tutores, los negocios de una sola persona que mueven este condado, en una lista sencilla. Los locales con tienda están arriba como patrocinadores y negocios destacados; este estante es para los operadores más pequeños. Toca una categoría para acotar la lista.',
  dirall: 'Todos los servicios',
  dirchildcare: 'Cuidado infantil',
  dircleaning: 'Limpieza',
  dirhandyman: 'Manitas y reparaciones del hogar',
  dirremodel: 'Reparación y remodelación del hogar',
  dirpets: 'Cuidado de mascotas',
  diryard: 'Patio y jardín',
  dirtutoring: 'Tutorías',
  dirmoving: 'Mudanzas y fletes',
  dirother: 'Otros servicios locales',
  dirfun: 'Boliche y diversión familiar',
  dirbeauty: 'Salud y belleza',
  dirdining: 'Comida y bebida',
  dirshops: 'Tiendas y abarrotes',
  dirstay: 'Dónde hospedarse',
  dirauto: 'Autos y combustible',
  dirpro: 'Servicios y profesionales',
  dircomm: 'Comunidad y organizaciones',
  dirrec: 'Aire libre y recreación',
  dirtrades: 'Oficios y madera',
  dirfreehelp: 'Ayuda gratuita / apoyo comunitario',
  dirfounding: 'Negocio fundador',
  dirotldesc: 'Boliche, ligas y fiestas de cumpleaños sobre Columbia River Highway.',
  dirflcdesc: 'Cena comunitaria gratuita todos los martes en la iglesia First Lutheran, las puertas abren a las 5 y la cena se sirve a las 5:30. Todos son bienvenidos: solo tienes que venir, sin trámites ni preguntas. Organizado por Community Meals of Columbia County.',
  dirfh1desc: 'Despensa de alimentos gratuita para las personas del área de St. Helens que necesitan ayuda con alimentos. Abierta de lunes a jueves, de 9 AM a 1 PM, y el primer miércoles del mes por la tarde, de 5 a 7 PM.',
  dirfh2desc: 'Despensa de alimentos gratuita para el área de Scappoose. Abierta los martes y jueves, de 1 a 3 PM.',
  dirfh3desc: 'Despensa de alimentos gratuita en la iglesia Scappoose Foursquare. Abierta los miércoles a las 12 PM.',
  dirfh4desc: 'Ayuda alimentaria de emergencia para la comunidad de Rainier. Abierta los lunes y miércoles, de 10 AM a 4 PM, y el último sábado del mes, de 10 AM a 12 PM.',
  dirfh5desc: 'Cajas de alimentos de emergencia gratuitas, con comida fresca y no perecedera para tres a cinco días, para residentes del código postal 97016. Abierta lunes, martes y jueves, de 11 AM a 2:30 PM.',
  dirfh6desc: 'Despensa de alimentos gratuita para el área de Vernonia. Abierta los martes y jueves, de 10 AM a 2 PM.',
  dirfh7desc: 'Despensa de alimentos gratuita en el salón Natal Grange. Abierta el segundo miércoles de cada mes, de 12 a 3 PM.',
  dirfh8desc: 'Ayuda gratuita y confidencial para sobrevivientes de violencia doméstica, agresión sexual y acoso, incluido refugio de emergencia. La línea de crisis atiende las 24 horas. Oficina: (503) 397-7110.',
  dirfh9desc: 'Ayuda gratuita en crisis de salud mental, las 24 horas, por teléfono, en persona y con respuesta móvil. Los servicios de crisis son financiados por subvenciones y no cuestan nada. Oficina principal: (503) 397-5211.',
  dirfh10desc: 'Ayuda con prevención de desalojos, asistencia para el alquiler, depósitos y servicios para personas sin hogar. Los programas son limitados y dependen de los fondos. Abierto de lunes a viernes, de 8:30 AM a 5 PM (cerrado de 12:30 a 1:30 por el almuerzo).',
  dirfh11desc: 'Ayuda para pagar facturas atrasadas de electricidad y de gas de NW Natural cuando hay riesgo de corte tras un problema médico o un evento inesperado en los últimos 90 días. Pida el formulario de asistencia de crisis para servicios públicos.',
  dirfh12desc: 'Pañales gratuitos para familias que los necesitan, hasta 200 pañales por niño cada mes, hasta agotar existencias.',
  dirfh13desc: 'Alimentos saludables gratuitos, educación sobre nutrición y apoyo para la lactancia para mujeres embarazadas y en posparto, bebés y niños menores de 5 años que califiquen. Administrado por Columbia Health Services.',
  dirfh14desc: 'Aprendizaje temprano y desarrollo gratuitos para niños desde el nacimiento hasta los 5 años en familias de bajos ingresos. El centro de St. Helens atiende a St. Helens, Scappoose, Warren, Columbia City y Deer Island.',
  dirfh15desc: 'Atención médica de bajo costo, con tarifas según los ingresos, de Columbia Health Services. Abierto de lunes a viernes, de 8 AM a 4:30 PM (cerrado de 12:30 a 1:30 por el almuerzo). Llame para pedir una cita.',
  dirfh16desc: 'Ayuda gratuita para veteranos con reclamos ante VA, preguntas sobre beneficios y referencias. Abierto de lunes a viernes, de 8:30 AM a 5 PM (cerrado de 12:30 a 1:30 por el almuerzo). Ubicado en Community Action Team.',
  dirfh17desc: 'Ayuda legal gratuita para personas con dificultades económicas: vivienda, empleo, atención médica y seguridad frente a la violencia doméstica. La oficina satélite de St. Helens atiende a todo el condado de Columbia.',
  dirfh18desc: 'Apoyo gratuito para la recuperación, con reuniones en todo el condado de Columbia. La membresía de AA no tiene cuotas ni cargos. Llame a la línea de ayuda para conocer horarios y lugares de reunión.',
  dirfh19desc: 'Biblioteca pública gratuita: pida prestados libros y películas, use Libby para libros electrónicos y participe en programas gratuitos para niños y adultos. Abierta de lunes a miércoles de 10 AM a 7 PM, jueves de 2 a 7 PM, viernes de 10 AM a 5 PM y sábado de 10 AM a 2 PM.',
  dirfh20desc: 'Mercado gratuito en la Biblioteca Pública de Scappoose y Heritage Park: ofrezca cosas que ya no necesita y llévese lo que necesite, todo es gratis. Se realiza el tercer sábado de cada mes, de 11 AM a 2 PM.',
  dirfh21desc: 'Tienda comunitaria gratuita en el St. Helens Community Center en Gable: todo es gratis y no necesita donar para comprar. Abierta solo el viernes 20 y el sábado 21 de noviembre.',
  dirfh22desc: 'Distribución gratuita de frutas y verduras en la Biblioteca Pública de Scappoose, en la sala de reuniones de la biblioteca. Todos los miércoles, de 10 AM a 12 PM. Todos son bienvenidos, no es necesario registrarse.',
  dirfh23desc: 'Línea de ayuda, apoyo y crisis gratuita y confidencial entre jóvenes, para edades de 10 a 24 años, atendida por jóvenes voluntarios capacitados. Llama al 1-877-968-8491, envía teen2teen por texto al 839863, o chatea en línea en theyouthline.org.',
  dirfh24desc: 'Apoyo gratuito y confidencial para padres que enfrentan el estrés de la llegada de un bebé, incluida la depresión y la ansiedad posparto. Apoyo entre pares, recursos y grupos de apoyo dirigidos por facilitadores capacitados.',
  dirfh25desc: 'Una vecina de la comunidad tiene suministros médicos gratuitos para regalar: pañales para adultos, suministros para catéteres y otros artículos médicos. Primero intentó donarlos al centro de adultos mayores y no logró comunicarse. Escríbale a través de la publicación de Facebook para coordinar la recogida.',
  dirfh26desc: 'La tienda gratuita de este grupo de Rainier reparte ropa a adultos mayores y familias de bajos ingresos, y las donaciones la han llenado por completo. Ahora necesitan ganchos para ropa, estantes y percheros para poder exhibirlo todo. Son una organización 501(c)(3), así que los artículos donados incluyen recibo para impuestos.',
  dirfh27desc: 'La pequeña despensa de alimentos de la Iglesia Bautista Columbia River está casi vacía: una vecina que pasó a dejar comida encontró solo dos latas en los estantes. Se necesitan y se agradecen donaciones de alimentos no perecederos. La iglesia está en la esquina de Columbia Blvd y N Vernonia Rd en St. Helens.',
  dirinviteh: 'Tu servicio aquí',
  dirinvitep: '¿Limpias casas, cuidas niños, paseas perros, arreglas lo que se rompe? Sé uno de los primeros nombres del directorio, los anuncios son gratis.',
  dirlistcta: 'Anuncia tu servicio &rarr;',
  dirhonest: '<strong>Los anuncios son publicidad, no recomendaciones.</strong> No hemos verificado estos servicios, en especial para servicios dentro del hogar, pide referencias antes de contratar.',
  dircta: 'Anuncia tu servicio, es gratis &rarr;',
  dirmaphint: 'Toca un pin para ver el negocio en la lista de abajo.',
  diradd: '¿Tienes un negocio de una sola persona? Agrégate, es gratis &rarr;',
  dirctanote: 'Un formulario corto hecho solo para este estante. Cada anuncio lo lee una persona y se revisa antes de aparecer, nada se publica automáticamente y no hay ningún pago.',
  diraddrib: 'Anuncio gratis',
  diraddh: '¿Tienes un negocio local?',
  diraddp: 'Los anuncios de negocios son gratis hasta el 31 de enero de 2027. Solo es un formulario corto, y cada anuncio lo lee una persona antes de aparecer. Después, el anuncio está incluido con Socio Comunitario, $59/mes o $599/año.',
  diraddcta: 'Agrega tu negocio, gratis',
  displaybtn: 'Pantalla',
  displaylabel: 'Abrir el modo pantalla, el salvapantallas comunitario',
  footerbyline: '<strong>Columbia County Live</strong>, por <strong>Nomad Development Group</strong>',
  footercredits: 'Fuentes de datos y créditos de fotos',
  footercreditsmeta: 'Los datos públicos detrás de esta página y los fotógrafos detrás de sus fotos',
  footerdata: 'Datos: Servicio Meteorológico Nacional · Servicio Geológico de EE. UU. (USGS) · NOAA Tides &amp; Currents (mareas del río) · NOAA nowCOAST (radar) · NIFC WFIGS (incendios forestales) · colaboradores de adsb.fi (aviones, ODbL) · wheretheiss.at (posición de la EEI) · CelesTrak / NORAD (órbita de la EEI, para predicciones de paso) · Open-Meteo / Copernicus CAMS (modelo de calidad del aire) · Fish Passage Center y Columbia Basin Research DART (conteos de peces en las presas, datos del Cuerpo de Ingenieros del Ejército de EE. UU.) · colaboradores de OpenStreetMap. Los datos de captura (carreteras, cámaras, puente, alertas del ferry, eventos, tráfico del río) los recoge un pequeño programa recolector de los operadores oficiales, ODOT TripCheck, WSDOT, el condado de Wahkiakum y los calendarios de las ciudades y el condado, y se etiquetan con la hora en que se recogieron. El modelo de capas de rastreo en vivo está inspirado en God&rsquo;s Eye View (código abierto, de Bilawal Sidhu), cuyo DATA_SOURCES.md nos señaló varias de estas fuentes públicas.',
  footerdisc: 'Esta página reúne datos públicos por conveniencia. Antes de viajar con clima severo o agua alta, confirma las condiciones con las fuentes oficiales enlazadas arriba.',
  pinsh2: 'Tus fijadas',
  pinsclear: 'Desfijar todo',
  installh2: 'Pon Columbia County Live en tu pantalla de inicio',
  installp: 'Instalada, se abre en pantalla completa como una app, sin barra de direcciones, con su propio ícono y el condado a un toque. Gratis, y se sigue actualizando todo el día.',
  installcardbtn: 'Instalar la app',
  getappbtn: 'Obtén la app',
  getapptitle: 'Pon Columbia County Live en tu pantalla de inicio',
  getappinstall: 'Instalar ahora, un toque',
  gastep0fb: '<strong>Primero, estás dentro del navegador de Facebook, y ese no puede agregar apps a la pantalla de inicio.</strong> Toca los <strong>tres puntos</strong> en la esquina superior y elige <strong>Abrir en el navegador externo</strong> o <strong>Abrir en Chrome</strong>. Luego sigue los pasos de abajo.',
  gastep0ios: '<strong>Primero, abre esta página en Safari.</strong> Estás dentro del navegador de otra app, y agregar desde ahí parece que funcionó, pero el ícono nunca aparece, es una regla de Apple, no un error tuyo. Toca el ícono de compartir y elige <strong>Abrir en Safari</strong>, luego sigue los pasos de abajo.',
  gaiosh: 'En iPhone y iPad (en Safari)',
  gaios1: 'Toca el botón <strong>Compartir</strong>, el cuadrado con una flecha hacia arriba, en la parte inferior de la pantalla.',
  gaios2: 'Desplázate por la lista que aparece y toca <strong>Agregar a pantalla de inicio</strong>.',
  gaios3: 'Toca <strong>Agregar</strong> en la esquina superior. Listo, el condado queda a un toque.',
  gaandh: 'En Android',
  gaandchrome: '<strong>En Chrome:</strong>',
  gaand1: 'Toca <strong>⋮</strong> en la esquina superior derecha.',
  gaand2: 'Toca <strong>Instalar app</strong> (algunos teléfonos dicen <strong>Agregar a pantalla de inicio</strong>).',
  gaand3: 'Toca <strong>Instalar</strong> o <strong>Agregar</strong> para confirmar.',
  gaandsam: '<strong>En Samsung Internet:</strong> toca el menú (☰), luego <strong>Agregar página a</strong> → <strong>Pantalla de inicio</strong>.',
  gaandff: '<strong>En Firefox:</strong> toca <strong>⋮</strong>, luego <strong>Agregar a pantalla de inicio</strong>.',
  gadeskh: 'En una computadora',
  gadesk1: 'En Chrome o Edge, haz clic en el ícono de instalar al final de la barra de direcciones, o simplemente guarda esta página en favoritos (Ctrl/Cmd + D). Se actualiza sola todo el día.',
  gaother: '¿Otro teléfono o navegador? Mira las demás instrucciones',
  ganosee: '<strong>¿No ves el ícono?</strong> Revisa tu última página de inicio, los íconos nuevos suelen caer ahí. En iPhone también puedes deslizar hasta la Biblioteca de apps y buscar «Columbia».',
  signpostline: 'Eso es todo por Hoy, el resto del condado está a un toque:',
  signposttravel: 'Ferry y carreteras en Viajes',
  signpostoutdoors: 'Aire libre',
  signpostmore: 'Eventos y noticias',
  dwdrive: 'Tu viaje, tiempos de manejo',
  dwgo: '¿Vas a salir?',
  goh2: '¿Vas a salir?',
  godrive: 'Manejando',
  goferry: 'Tomar el ferry',
  evscrollh2: 'Eventos en el condado',
  newsscrollh2: 'Buenas noticias del condado',
  dwplan: 'Esta noche y mañana',
  dwschools: 'Escuelas, cierres y retrasos',
  dwbriefing: 'El Resumen del Condado',
  dwhome: 'Hazlo tuyo',
  dwmap: 'El mapa en vivo',
  dwroads: 'Carreteras y el puente',
  dwrouteahead: 'Ruta por delante',
  dwferry: 'El ferry Oscar B',
  dwships: 'Tráfico del río',
  dwaircraft: 'Aviones sobre el condado',
  dwmthood: 'Cámaras del Monte Hood',
  dwalerts: 'Alertas del clima',
  dwforecast: 'Pronóstico',
  dwsky: 'El cielo y la estación espacial',
  dwdark: 'Al anochecer',
  dwrivers: 'Niveles del río',
  dwtides: 'Mareas del río',
  dwfish: 'Conteos de peces',
  dwtracker: 'Rastreador de salmones',
  dwsteelhead: 'Steelhead',
  dwalmanac: 'El Almanaque',
  dwquakes: 'Terremotos',
  dwfires: 'Incendios forestales',
  dwair: 'Aire y humo',
  dwevents: 'Eventos',
  dwfeatured: 'Negocios destacados',
  dwservices: 'Negocios locales',
  dwwatch: 'La Vigilancia del Condado',
  dwsaver: 'Protector de pantalla de la comunidad',
  dwfresh: '¿Qué tan fresca es esta página?',
  dwabout: 'Acerca de',
  dwbecome: 'Hazte patrocinador',
  sisEyebrow: 'De Nomad Development Group, nuestro sitio hermano',
  sisTitle: 'Tillamook County Live',
  sisCopy: '¿Vas a la costa? La página en vivo del condado de Tillamook: condiciones de la barra, mareas, cámaras de carretera, eventos y noticias de los pueblos de playa, de Rockaway Beach a Pacific City.',
  sisCta: 'Visita Tillamook County Live &rarr;',
  sisFooter: 'También de Nomad: Tillamook County Live, la página en vivo de la costa: barra, mareas, eventos y más &rarr;',
  sisDrawerLink: 'También nuestro: Tillamook County Live &rarr;',
  webPromoHead: '¿Necesita un sitio web?',
  webPromoLink: 'Vea otros sitios creados por Nomad Development Group &rarr;',
  dwphototitle: 'Comparte tu foto del condado',
  dwphotoline: '¿Tienes una foto del condado que te encanta? Envíala, las buenas se unen al protector de pantalla de la comunidad, con tu nombre firmado como en una pintura.',
  langnote: "🌎 This page is showing its headings, buttons and notes in Spanish, tap the courthouse logo up top to open the menu, then tap <strong>English</strong> to switch back. Live readings, alerts and event listings keep arriving in English from their official sources."
};
let langCur = 'en';
let langEls = null;
const langOrig = {};
let langTitleOrig = null;
let langPhOrig = null;

function langCollect() {
  const out = [];
  (function walk(node) {
    if (!node || node.tag === '#text') return;
    if (node.dataset && node.dataset.i18n) out.push(node);
    const kids = node.children || [];
    for (let i = 0; i < kids.length; i++) walk(kids[i]);
  })(document.body);
  return out;
}
function langApply(lang) {
  if (!langEls) langEls = langCollect();
  const btn = $('lang-btn');
  if (lang === 'es') {
    langEls.forEach(el => {
      const k = el.dataset.i18n;
      if (!(k in langOrig)) langOrig[k] = el.innerHTML;
      if (LANG_ES[k] != null) el.innerHTML = LANG_ES[k];
    });
    if (langTitleOrig == null) langTitleOrig = document.title;
    if (LANG_ES.__title) document.title = LANG_ES.__title;
    const fi = $('finder-input');
    if (fi) {
      if (langPhOrig == null) langPhOrig = fi.placeholder || (fi.attrs && fi.attrs.placeholder) || '';
      if (LANG_ES.__finderPh) fi.placeholder = LANG_ES.__finderPh;
    }
    document.documentElement.lang = 'es';
    if (btn) btn.textContent = 'English';
    langCur = 'es';
  } else {
    langEls.forEach(el => {
      const k = el.dataset.i18n;
      if (k in langOrig) el.innerHTML = langOrig[k];
    });
    if (langTitleOrig != null) document.title = langTitleOrig;
    const fi = $('finder-input');
    if (fi && langPhOrig != null) fi.placeholder = langPhOrig;
    document.documentElement.lang = 'en';
    if (btn) btn.textContent = 'En español';
    langCur = 'en';
  }
  /* Item 2c: the per-view header headline/tagline are JS-set, so
     re-render them in the new language. */
  try { heroSetContent(heroViewCur); } catch (e) { /* hero not ready */ }
}
function langSet(lang) {
  langApply(lang);
  try { window.localStorage.setItem(LANG_KEY, lang); } catch (e) { /* private mode: choice is session-only */ }
}
function initLang() {
  let pref = null;
  try { pref = window.localStorage.getItem(LANG_KEY); } catch (e) { /* storage unavailable */ }
  if (pref === 'es') langApply('es');
  const btn = $('lang-btn');
  if (btn) btn.addEventListener('click', () => langSet(langCur === 'es' ? 'en' : 'es'));
}
initLang();

/* ---------- before you go: the trip check (X20 R17) ----------
   Twenty-six rounds answered questions; this one helps a visitor commit
   to leaving. Pick a trip (the drive / the ferry / the river) and a
   departure, and the card runs the page's own live sources — NWS alerts,
   the roads snapshot, the forecast for that hour, the ferry timetable
   math, the NOAA tide predictions, the USGS gauge, the computed daylight
   — as checks, then answers with ONE verdict and says why. The answer
   leaves the page two ways: copyable text, and a calendar file for the
   trip itself carrying the verdict. Every check can decline honestly
   ("couldn't check"), and an unchecked feed caps the verdict below
   "good to go" — the card never blesses a trip on data it didn't see.
   Choices persist in the visitor's browser only. */
const GO_KEY = "ccl-go-v1";
const GO_WHEN = [
  { key: "now", mins: 0 },
  { key: "m30", mins: 30 },
  { key: "h1", mins: 60 },
  { key: "h2", mins: 120 },
  { key: "tm7", mins: null }
];
const GO_TRIPS = {
  commute: "Driving",
  ferry: "Catching the ferry"
};
/* Drive destinations: the spots a corridor drive actually ends at — the
   bridge towns and Portland past the county towns the From list uses. */
const GO_DESTS = ["Portland", "Longview", "Kelso"].concat(TOWNS.map(t => t.name));
let goTrip = "commute";
let goWhenKey = "now";
let goTownName = null;
let goToName = "Portland";
let goData = null, goDataAt = 0, goDataTown = "";
let goRenderSeq = 0;
let goNotesOpen = false;

function goTown() {
  return TOWNS.find(t => t.name === goTownName) || currentTown || TOWNS[0];
}
function goTripPlain() { return GO_TRIPS[goTrip]; }
/* "from St. Helens" — the drive names its destination too once one is
   picked ("from St. Helens to Longview"); ferry and river trips start
   somewhere but don't name an end town, so they stay from-only. */
function goRoutePhrase() {
  let s = "from " + goTown().name;
  if (goTrip === "commute" && goToName && goToName !== goTown().name) s += " to " + goToName;
  return s;
}
function goLoadPref() {
  try {
    const v = JSON.parse(window.localStorage.getItem(GO_KEY) || "null");
    if (v) {
      if (GO_TRIPS[v.trip]) goTrip = v.trip;
      if (GO_WHEN.some(w => w.key === v.when)) goWhenKey = v.when;
      if (TOWNS.some(t => t.name === v.from)) goTownName = v.from;
      if (GO_DESTS.indexOf(v.to) >= 0) goToName = v.to;
    }
  } catch (e) { /* storage unavailable — defaults apply */ }
  if (!goTownName) goTownName = (currentTown || TOWNS[0]).name;
}
function goSavePref() {
  try {
    window.localStorage.setItem(GO_KEY, JSON.stringify({ trip: goTrip, when: goWhenKey, from: goTownName, to: goToName }));
  } catch (e) { /* private mode: session-only */ }
}
function goPtParts(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false
  }).formatToParts(date);
  const get = t => parseInt((parts.find(p => p.type === t) || {}).value, 10);
  return { y: get("year"), mo: get("month"), d: get("day"), h: get("hour") % 24, m: get("minute") };
}
function goDeparture() {
  const w = GO_WHEN.find(x => x.key === goWhenKey) || GO_WHEN[0];
  if (w.mins != null) return new Date(Date.now() + w.mins * 60000);
  // Tomorrow 7:00 AM Pacific: the PT calendar date 24h from now, at 07:00
  // wall clock, converted with the same two-pass offset as the tides.
  const tp = planPtDateStr(new Date(Date.now() + 864e5)).split("-").map(Number);
  const wall = Date.UTC(tp[0], tp[1] - 1, tp[2], 7, 0);
  let utc = wall - evcalPtOffsetMs(wall + 8 * 3600e3);
  utc = wall - evcalPtOffsetMs(utc);
  return new Date(utc);
}
function goWhenLabel(dep) {
  if (goWhenKey === "now") return "leaving now";
  if (goWhenKey === "tm7") return "leaving tomorrow · " + fmtDay(dep) + " · 7:00 AM";
  const w = GO_WHEN.find(x => x.key === goWhenKey) || GO_WHEN[0];
  return "leaving in " + (w.mins >= 60 ? (w.mins / 60) + " hr" : w.mins + " min") + " · " + fmtTime(dep);
}
async function goFetchSources() {
  const town = goTown();
  if (goData && goDataTown === town.name && Date.now() - goDataAt < 3 * 60000) return goData;
  const out = { alerts: null, roads: null, ferry: null, fc: null, river: null };
  const jobs = [
    getJSON(NWS_ALERTS_URL)
      .then(d => { out.alerts = (d.features || []).map(f => f.properties || {}); })
      .catch(() => { out.alerts = null; }),
    getSnapshot("roads.json").then(d => { out.roads = d; }).catch(() => { out.roads = null; }),
    getSnapshot("ferry.json").then(d => { out.ferry = d; }).catch(() => { out.ferry = null; }),
    (async () => {
      try {
        if (!forecastUrlCache[town.name]) {
          const pts = await getJSON("https://api.weather.gov/points/" + town.lat.toFixed(4) + "," + town.lon.toFixed(4));
          forecastUrlCache[town.name] = pts.properties.forecast;
        }
        const fc = await getJSON(forecastUrlCache[town.name]);
        out.fc = fc.properties.periods || [];
      } catch (e) { out.fc = null; }
    })(),
    getJSON("https://waterservices.usgs.gov/nwis/iv/?format=json&sites=14246900&parameterCd=00065&period=P1D")
      .then(d => { out.river = d; }).catch(() => { out.river = null; })
  ];
  await Promise.all(jobs);
  goData = out; goDataAt = Date.now(); goDataTown = town.name;
  return out;
}

/* ----- the checks: each returns { state: ok|warn|bad|na, icon, label, detail } ----- */
function goCheckAlerts(src) {
  if (!src.alerts) return { state: "na", icon: "❔", label: "Weather alerts, couldn't check",
    detail: "The alert feed didn't answer, so this card won't call the trip good. Check weather.gov before you go." };
  if (!src.alerts.length) return { state: "ok", icon: "✅", label: "No active weather alerts",
    detail: "Nothing posted for Columbia County right now." };
  const names = src.alerts.map(a => a.event || "Weather alert");
  const severe = src.alerts.some(a => /warning/i.test(a.event || "") && /severe|extreme/i.test(a.severity || ""));
  return { state: severe ? "bad" : "warn", block: "weather", icon: severe ? "⛔" : "⚠️",
    label: names.length + (names.length === 1 ? " weather alert" : " weather alerts") + " posted",
    detail: names.slice(0, 2).join(" · ") + (names.length > 2 ? " · +" + (names.length - 2) + " more" : "")
      + ", read the Weather Alerts card before you leave." };
}

/* v110: the corridor row's notes — the actual incidents behind the
   count, listed in the row itself behind See more (Travis, 2026-11-17:
   the verdict said "check the notes first" and the row said "see the
   roads card", and neither led anywhere). Corridor matching is
   geometric, from the coordinates the feed itself carries: an incident
   is on-route when it sits within ~4 miles of the straight line
   between the From and To towns and between them along it. Titles and
   impact wording run as ODOT published them; nothing is reworded into
   a claim the data doesn't make. Portland / Longview / Kelso are
   destination-only towns (not in TOWNS), so their endpoints live here. */
const GO_DEST_COORDS = {
  "Portland": { lat: 45.5152, lon: -122.6784 },
  "Longview": { lat: 46.1386, lon: -122.9540 },
  "Kelso": { lat: 46.1468, lon: -122.9085 }
};
function goDestPoint() {
  return TOWNS.find(t => t.name === goToName) || GO_DEST_COORDS[goToName] || null;
}
function goImpactRank(impact) {
  const s = (impact || "").toLowerCase();
  if (/clos|detour/.test(s)) return 0;
  if (/informational/.test(s)) return 3;
  if (/delay/.test(s) && !/minimum/.test(s)) return 1;
  return 2;
}
function goOnRoute(i, a, b) {
  if (!i || i.lat == null || i.lon == null || !a || !b) return false;
  const kx = 111.32 * Math.cos((a.lat + b.lat) / 2 * Math.PI / 180), ky = 110.57;
  const ax = a.lon * kx, ay = a.lat * ky, bx = b.lon * kx, by = b.lat * ky;
  const px = i.lon * kx, py = i.lat * ky;
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  if (!len2) return false;
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  if (t < -0.05 || t > 1.05) return false;
  t = Math.max(0, Math.min(1, t));
  const ex = ax + t * dx - px, ey = ay + t * dy - py;
  return ex * ex + ey * ey <= 36;
}
function goRoadNotes(r) {
  const a = goTrip === "commute" ? goTown() : null;
  const b = goTrip === "commute" ? goDestPoint() : null;
  const items = [];
  (r.incidents || []).forEach(i => {
    let desc = splitIncidentDesc(i.desc || "").text || "";
    if (desc === (i.title || "").trim()) desc = "";
    if (desc.length > 240) desc = desc.slice(0, 237).replace(/\s+\S*$/, "") + "…";
    const meta = [];
    if (i.place) meta.push(i.place); else if (i.route) meta.push(i.route);
    if (i.impact) meta.push(i.impact);
    items.push({ title: i.title || "ODOT incident", meta: meta.join(" · "), desc: desc,
      on: goOnRoute(i, a, b), rank: goImpactRank(i.impact) });
  });
  ((r.bridge || {}).work_zones || []).forEach(z => {
    items.push({ title: "🚧 Work zone: Lewis & Clark Bridge", meta: "SR 433 · Rainier ↔ Longview",
      desc: z.description || "", on: goToName === "Longview" || goToName === "Kelso", rank: 1 });
  });
  items.sort((x, y) => (y.on - x.on) || (x.rank - y.rank));
  return items;
}
function goNotesHtml(notes) {
  const item = n => "<div class=\"go-note\"><strong>" + esc(n.title) + "</strong>"
    + (n.meta ? "<span class=\"go-note-meta\">" + esc(n.meta) + "</span>" : "")
    + (n.desc ? "<span class=\"go-note-desc\">" + esc(n.desc) + "</span>" : "") + "</div>";
  const on = notes.filter(n => n.on), off = notes.filter(n => !n.on);
  let h = "<button class=\"go-more\" type=\"button\" aria-expanded=\"false\">"
    + "<svg class=\"go-chev\" viewBox=\"0 0 24 24\" width=\"17\" height=\"17\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M5 4.5 12 11l7-6.5\"/><path d=\"M5 12.5 12 19l7-6.5\"/></svg>"
    + "<span class=\"go-more-label\">" + alertToggleLabel(false) + "</span></button>"
    + "<div class=\"go-notes\" hidden>";
  if (on.length) h += "<div class=\"go-notes-head\">On your route</div>" + on.map(item).join("");
  if (off.length) h += "<div class=\"go-notes-head\">" + (on.length ? "Elsewhere in the county snapshot" : "In the county snapshot") + "</div>" + off.map(item).join("");
  return h + "</div>";
}
/* v110: wire the corridor row's See more, and make the warn verdict
   itself open the same list — the "check the notes first" promise and
   the control are one thing now. Open state survives re-renders. */
function goWireNotes(body, v) {
  const box = body.querySelector(".go-notes");
  const btn = body.querySelector(".go-more");
  if (!box || !btn) return;
  const vd = body.querySelector(".go-verdict");
  const setOpen = open => {
    box.hidden = !open;
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    btn.classList.toggle("open", open);
    const lbl = btn.querySelector(".go-more-label");
    if (lbl) lbl.textContent = alertToggleLabel(open);
    if (vd) vd.setAttribute("aria-expanded", open ? "true" : "false");
    goNotesOpen = open;
  };
  btn.addEventListener("click", () => setOpen(box.hidden));
  if (vd && v && v.cls === "go-warn") {
    vd.classList.add("go-verdict-tap");
    vd.setAttribute("role", "button");
    vd.setAttribute("tabindex", "0");
    vd.setAttribute("aria-expanded", goNotesOpen ? "true" : "false");
    const openIt = () => {
      if (!box.hidden) return;
      setOpen(true);
      const row = btn.closest(".go-row");
      if (row) row.scrollIntoView({ behavior: "smooth", block: "nearest" });
    };
    vd.addEventListener("click", openIt);
    vd.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openIt(); }
    });
  }
  if (goNotesOpen) setOpen(true);
}

function goCheckRoads(src, label) {
  const r = src.roads;
  if (!r) return { state: "na", icon: "❔", label: label + ", couldn't check",
    detail: "The road snapshot didn't load. Check TripCheck or WSDOT directly before you drive." };
  const b = r.bridge || {};
  const inc = (r.incidents || []).length, wz = (b.work_zones || []).length, al = (b.alerts || []).length;
  if (b.status === "alert" || al > 0) {
    const first = (b.alerts || [])[0] || {};
    /* v100: name the bridge and give the shortened reason — the raw
       headline wall used to sit here, and the verdict head named no
       bridge at all. */
    const why = bridgeWhy(first.title || first.desc || '');
    return { state: "bad", block: "bridge", icon: "⛔", label: label + ": Lewis & Clark Bridge alert",
      detail: "Lewis & Clark Bridge: " + (why || b.note || "An alert is posted.")
        + (al > 1 ? " · +" + (al - 1) + " more" : "")
        + " If US-30 is blocked: Cornelius Pass or the St. Johns Bridge are the usual detours." };
  }
  if (inc > 0 || wz > 0 || b.status === "work") {
    const bits = [];
    if (inc) bits.push(inc + " ODOT incident" + (inc === 1 ? "" : "s"));
    if (wz) bits.push(wz + " work zone" + (wz === 1 ? "" : "s"));
    if (b.status === "work") bits.push("bridge work scheduled");
    return { state: "warn", icon: "⚠️", label: label + ", mostly clear, with notes",
      detail: bits.join(" · ") + " in the county snapshot.",
      notes: goRoadNotes(r) };
  }
  if (b.status === "clear") {
    const snapNote = (r.fetched_at && !isNaN(new Date(r.fetched_at))) ? " (" + ago(new Date(r.fetched_at)) + ")" : "";
    return { state: "ok", icon: "✅", label: label + ", clear run",
      detail: "Bridge clear and no incidents on the latest snapshot" + snapNote + "." };
  }
  return { state: "na", icon: "❔", label: label + ", status unknown",
    detail: "The snapshot doesn't carry a bridge status this time. Check TripCheck before you drive." };
}

/* Vernonia <-> Scappoose (Travis, Dec 21, 2026): the Scappoose-Vernonia
   Highway is the direct link; if it is down the paved way around is long.
   It is a county road, so ODOT TripCheck may carry no report for it at
   all: no report is stated as no report, never as clear or snow-free.
   Snow/ice/closure/chain wording only ever comes from an incident
   record itself. Alternate ranking verified by map Dec 21, 2026:
   direct 25.8 mi/36 min; Banks/US-26/Cornelius Pass/US-30 48.8 mi/60 min
   (fastest paved alternate); Apiary Rd/Old Rainier/US-30 59.1 mi/77 min.
   Conditions can change that ranking. */
function goCheckVernoniaScappoose(src) {
  const label = "Vernonia to Scappoose";
  const alt = "If it is closed, the fastest paved way around is usually Banks, US-26, Cornelius Pass, then US-30 (about 49 miles, about an hour). Via Apiary Road and Rainier is longer (about 59 miles). Conditions can change that.";
  const r = src.roads;
  if (!r) return { state: "na", icon: "❔", label: label + ", couldn't check",
    detail: "The road snapshot didn't load, so snow or a closure on the Scappoose-Vernonia Highway can't be ruled out. Check TripCheck before you go. " + alt };
  const a = TOWNS.find(t => t.name === "Vernonia"), b = TOWNS.find(t => t.name === "Scappoose");
  const hits = (r.incidents || []).filter(i => {
    const text = ((i.title || "") + " " + (i.desc || "") + " " + (i.place || "")).toLowerCase();
    return /scappoose[- ]vernonia|vernonia[- ]scappoose/.test(text) || (!/^(US|OR|I)/.test(i.route || "") && goOnRoute(i, a, b));
  });
  const stamp = (r.fetched_at && !isNaN(new Date(r.fetched_at)))
    ? "ODOT TripCheck snapshot " + fmtTime(new Date(r.fetched_at)) + " (" + ago(new Date(r.fetched_at)) + "). " : "";
  if (!hits.length) return { state: "na", info: true, icon: "❔", label: label + ", no TripCheck report",
    detail: stamp + "No snow, ice, closure, or chain report for the Scappoose-Vernonia Highway in the snapshot. It is a county road and TripCheck may not report it, so no report does not mean clear. Direct is about 26 miles, about 36 minutes. " + alt };
  const winter = hits.filter(i => /snow|ice|icy|chain|traction|closed|closure/.test(((i.title || "") + " " + (i.desc || "") + " " + (i.impact || "")).toLowerCase()));
  const first = (winter[0] || hits[0]);
  const closed = /closed|closure/.test(((first.title || "") + " " + (first.impact || "")).toLowerCase());
  return { state: closed ? "bad" : "warn", block: closed ? "route" : undefined, icon: closed ? "⛔" : "⚠️",
    label: label + (winter.length ? ", winter report posted" : ", report posted"),
    detail: stamp + (first.title || "ODOT incident") + (first.place ? " · " + first.place : "")
      + (first.impact ? " · " + first.impact : "") + ". " + alt,
    notes: hits.map(i => ({ title: i.title || "ODOT incident",
      meta: [i.place, i.impact].filter(Boolean).join(" · "), desc: (i.desc || "").slice(0, 240), on: true, rank: goImpactRank(i.impact) })) };
}

function goCheckForecast(src, dep) {
  if (!src.fc) return { state: "na", icon: "❔", label: "Forecast for that hour, couldn't check",
    detail: "The forecast didn't load. Glance at the Forecast card before you go." };
  const p = src.fc.find(x => new Date(x.startTime).getTime() <= dep.getTime()
    && new Date(x.endTime).getTime() > dep.getTime());
  if (!p) return { state: "na", icon: "❔", label: "Forecast for that hour, not published yet",
    detail: "The Weather Service hasn't published a period covering that departure yet." };
  const sf = p.shortForecast || "";
  const rain = (p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value != null)
    ? " · rain " + p.probabilityOfPrecipitation.value + "%" : "";
  const detail = p.name + ": " + sf + " · " + p.temperature + "°" + (p.temperatureUnit || "F") + rain + ".";
  if (/(snow|ice|icy|frost|freez|hail|sleet)/i.test(sf))
    return { state: "warn", icon: "⚠️", label: "The forecast itself mentions winter trouble", detail: detail + " Leave extra margin, bridges and shaded stretches freeze first." };
  if (/(thunderstorm|heavy rain|downpour)/i.test(sf))
    return { state: "warn", icon: "⚠️", label: "Rough weather in the forecast for that hour", detail: detail };
  return { state: "ok", icon: "✅", label: "Forecast for when you leave", detail: detail };
}
function goCheckLight(dep, town, windowHrs) {
  const pp = goPtParts(dep);
  const day = almDay({ y: pp.y, m: pp.mo - 1, d: pp.d }, town);
  if (!day || !day.rise || !day.set) return { state: "na", icon: "❔", label: "Daylight, couldn't compute",
    detail: "The on-page sun math didn't produce times for that day." };
  const back = dep.getTime() + windowHrs * 3600e3;
  if (dep.getTime() < day.rise.getTime())
    return { state: "warn", icon: "🌑", label: "Dark at that hour",
      detail: "Sunrise isn't until " + almClock(day.rise) + ", lights on, and expect the trip to feel later than the clock says." };
  if (back <= day.set.getTime())
    return { state: "ok", icon: "☀️", label: "Daylight for the trip",
      detail: "Sunset is " + almClock(day.set) + ", out and back in the light." };
  return { state: "warn", icon: "🌆", label: "Dark before you're back",
    detail: "Sunset is " + almClock(day.set) + ", plan the return in the dark." };
}
function goCheckBoat(src, dep) {
  const town = goTown();
  const drive = FP_DRIVE[town.name] != null ? FP_DRIVE[town.name] : 32;
  const side = FERRY_SIDES.find(s => s.key === "or");
  if (!src.ferry) return { state: "na", icon: "❔", label: "Ferry, couldn't check for alerts",
    detail: "The ferry snapshot didn't load, so the closure check couldn't run. Glance at the county ferry page before you count on a boat." };
  if (src.ferry.status === "ok" && src.ferry.alert)
    return { state: "bad", block: "ferry", icon: "⛔", label: "A ferry closure alert is posted",
      detail: String(src.ferry.alert).slice(0, 200) + ", see the ferry card for the county's wording." };
  if (src.ferry.status !== "ok") return { state: "na", icon: "❔", label: "Ferry, alert check incomplete",
    detail: "The latest snapshot's ferry check didn't complete. The timetable math below still holds; confirm the alert line on the ferry card." };
  const pp = goPtParts(dep);
  const leaveMin = pp.h * 60 + pp.m;
  const arrival = leaveMin + drive + 10;
  let boat = null;
  for (let h = side.firstHour; h <= side.lastHour; h++) {
    if (h * 60 + side.minute >= arrival) { boat = { h: h, min: side.minute, isLast: h === side.lastHour }; break; }
  }
  if (!boat) return { state: "bad", block: "noboat", icon: "⛔", label: "No boat that day after you could reach the dock",
    detail: "From " + town.name + " (" + drive + " min drive + 10 at the dock), the last Westport sailing, "
      + fmtClock(side.lastHour, side.minute) + ", is out of reach leaving at that time. First boat next morning is "
      + fmtClock(side.firstHour, side.minute) + "; leave by " + fpClock(side.firstHour * 60 + side.minute - drive - 10) + "." };
  const leaveBy = boat.h * 60 + boat.min - drive - 10;
  const slack = leaveBy - leaveMin;
  const boatStr = fmtClock(boat.h, boat.min);
  const detail = "Leave " + town.name + " by " + fpClock(leaveBy) + ", " + drive
    + " min drive plus 10 min at the dock for parking, fares (cash only), and loading.";
  if (boat.isLast) return { state: "warn", icon: "⚠️", label: "Your boat is the last boat, " + boatStr + " from Westport",
    detail: detail + " Miss it and the next sailing is " + fmtClock(side.firstHour, side.minute) + " the next morning." };
  if (slack <= 10) return { state: "warn", icon: "⚠️", label: "Tight for the " + boatStr + " boat",
    detail: detail + " No stops on the way." };
  return { state: "ok", icon: "✅", label: "Your boat: the " + boatStr + " from Westport", detail: detail };
}
function goCheckTide(dep) {
  const town = goTown();
  const st = town.name === "Clatskanie" ? TIDE_STATIONS[1] : TIDE_STATIONS[0];
  const preds = (typeof tideData !== "undefined" && tideData[st.id]) || null;
  if (!preds || !preds.length) return { state: "na", icon: "❔", label: "Tide at " + st.label + ", not loaded yet",
    detail: "The NOAA predictions haven't arrived on the page yet. The River Tides card below has them when they land." };
  const start = dep.getTime(), end = start + 3 * 3600e3;
  const low = preds.find(p => p.type === "L" && p.t > start - 30 * 60000 && p.t < end);
  const next = preds.find(p => p.t > start);
  if (low) return { state: "warn", icon: "⚠️", label: "Low water inside your window, " + st.label,
    detail: "Low tide " + num(low.v, 1) + " ft at " + fmtTime(new Date(low.t))
      + ". Shallow at the ramp and the beach edges around then, time the launch either side of it." };
  if (next) return { state: "ok", icon: "✅",
    label: "Tide at " + st.label + ", " + (next.type === "H" ? "coming in" : "going out"),
    detail: (next.type === "H" ? "High tide " : "Low tide ") + num(next.v, 1) + " ft at " + fmtTime(new Date(next.t))
      + " (" + tideAway(next.t - start) + "), no low water inside your three hours." };
  return { state: "na", icon: "❔", label: "Tide at " + st.label + ", prediction window ran out",
    detail: "The prediction window doesn't cover that departure. Check the River Tides card." };
}
function goCheckRiver(src) {
  const ts = src.river && src.river.value && (src.river.value.timeSeries || [])[0];
  const vals = ts && ts.values && ts.values[0] && ts.values[0].value;
  if (!vals || !vals.length) return { state: "na", icon: "❔", label: "River level, couldn't check",
    detail: "The USGS gauge didn't answer. The River Levels card shows the last readings it got." };
  const latest = vals[vals.length - 1];
  const v = parseFloat(latest.value);
  if (isNaN(v)) return { state: "na", icon: "❔", label: "River level, couldn't check",
    detail: "The USGS gauge answered without a usable reading." };
  const target = new Date(latest.dateTime).getTime() - 6 * 3600e3;
  let old = vals[0];
  for (const x of vals) { if (new Date(x.dateTime).getTime() <= target) old = x; }
  const dv = v - parseFloat(old.value);
  const when = fmtTime(new Date(latest.dateTime));
  if (!isNaN(dv) && dv >= 0.5) return { state: "warn", icon: "⚠️", label: "Columbia rising fast at Port Westward",
    detail: num(v, 2) + " ft at " + when + ", up " + num(dv, 1) + " ft in about six hours. Moving water: extra care at the ramp and the dock." };
  const trend = isNaN(dv) ? "" : (dv > 0.05 ? " · up a touch" : dv < -0.05 ? " · easing down" : " · holding steady") + " over the last six hours";
  return { state: "ok", icon: "✅", label: "Columbia at Port Westward, " + num(v, 2) + " ft",
    detail: "Read at " + when + trend + "." };
}

/* ----- assembly, verdict, render ----- */
/* REDESIGN ITEM 2: check-row icons render as real icon images in the
   card; the emoji stays only inside the copied plain-text version. */
const GO_ICO = { "✅": "icon-check", "⚠️": "icon-alert", "⛔": "icon-block", "❔": "icon-unknown",
  "🌑": "icon-moon", "☀️": "icon-sunrise", "🌆": "icon-night" };
function goChecksFor(src, dep) {
  const town = goTown();
  if (goTrip === "ferry") return [goCheckAlerts(src), goCheckBoat(src, dep), goCheckRoads(src, "The road to the dock")];
  return [goCheckAlerts(src), goCheckRoads(src, "The corridor"), goCheckVernoniaScappoose(src), goCheckForecast(src, dep), goCheckLight(dep, town, 1)];
}
function goVerdict(rows) {
  const sev = { ok: 0, na: 1, warn: 1, bad: 2 };
  let worst = 0;
  rows.forEach(r => { if (!r.info) worst = Math.max(worst, sev[r.state] || 0); });
  if (worst === 2) {
    /* The headline names the blocker itself (Travis, 2026-11-12: "Not at
       that time" said nothing) — each bad check tags what kind it is. */
    const bad = rows.find(r => r.state === "bad");
    const heads = {
      bridge: "Delay on the Lewis & Clark Bridge",
      route: "Route not clear",
      weather: "Weather alert on the route",
      ferry: "Ferry not running",
      noboat: "No boat at that time"
    };
    return { cls: "go-bad", head: (bad && heads[bad.block]) || "Route not clear" };
  }
  if (worst === 1) return { cls: "go-warn", head: "Go, but check the notes first" };
  return { cls: "go-ok", head: "Good to go" };
}
async function renderGo(force) {
  const body = $("go-body");
  if (!body) return;
  if (force) goData = null;
  const seq = ++goRenderSeq;
  if (!body.querySelector(".go-verdict")) body.innerHTML = "<p class=\"loading\">Running the checks…</p>";
  const src = await goFetchSources();
  if (seq !== goRenderSeq) return;   // a newer render owns the card now
  const dep = goDeparture();
  const rows = goChecksFor(src, dep);
  const v = goVerdict(rows);
  const first = rows.find(r => r.state === "bad") || rows.find(r => r.state !== "ok" && !r.info);
  const sub = first ? first.label + "." : "Every check this page can run says go.";
  const vIco = v.cls === "go-bad" ? "icon-block" : v.cls === "go-warn" ? "icon-alert" : "icon-check";
  body.innerHTML = "<div class=\"go-verdict " + v.cls + "\"><div class=\"go-verdict-head\"><img class=\"verdict-ico\" src=\"img/icons/" + vIco + ".png\" alt=\"\" aria-hidden=\"true\">" + v.head + "</div>"
    + "<div class=\"go-verdict-sub\">" + esc(GO_TRIPS[goTrip] + " " + goRoutePhrase() + " · " + goWhenLabel(dep) + ", " + sub) + "</div></div>"
    + "<ul class=\"go-rows\">" + rows.map(r =>
        "<li class=\"go-row go-row-" + r.state + "\"><span class=\"go-row-ico\"><img class=\"go-ico\" src=\"img/icons/" + (GO_ICO[r.icon] || "icon-unknown") + ".png\" alt=\"\" aria-hidden=\"true\"></span>"
        + "<span class=\"go-row-main\"><strong>" + esc(r.label) + "</strong>"
        + "<span class=\"go-row-detail\">" + esc(r.detail) + "</span>"
        + (r.notes && r.notes.length ? goNotesHtml(r.notes) : "")
        + "</span></li>"
      ).join("") + "</ul>";
  goWireNotes(body, v);
  const stamp = $("go-updated");
  if (stamp) stamp.textContent = "Checked " + fmtTime(new Date());
}

function initGo() {
  if (!$("go-card")) return;
  goLoadPref();
  const fromSel = $("go-from");
  if (fromSel) {
    fromSel.value = goTownName;
    fromSel.addEventListener("change", () => { goTownName = fromSel.value; goSavePref(); renderGo(false); });
  }
  const toSel = $("go-to");
  const toField = $("go-to-field");
  const syncToField = () => { if (toField) toField.style.display = goTrip === "commute" ? "" : "none"; };
  if (toSel) {
    toSel.value = goToName;
    toSel.addEventListener("change", () => { goToName = toSel.value; goSavePref(); renderGo(false); });
  }
  syncToField();
  const whenSel = $("go-when");
  if (whenSel) {
    whenSel.value = goWhenKey;
    whenSel.addEventListener("change", () => { goWhenKey = whenSel.value; goSavePref(); renderGo(false); });
  }
  const tripsEl = $("go-trips");
  if (tripsEl) {
    const btns = tripsEl.querySelectorAll(".go-trip-btn");
    btns.forEach(b => {
      b.classList.toggle("active", b.dataset.goTrip === goTrip);
      if (b.setAttribute) b.setAttribute("aria-pressed", b.dataset.goTrip === goTrip ? "true" : "false");
    });
    btns.forEach(b => b.addEventListener("click", () => {
      goTrip = b.dataset.goTrip;
      btns.forEach(x => {
        x.classList.toggle("active", x === b);
        if (x.setAttribute) x.setAttribute("aria-pressed", x === b ? "true" : "false");
      });
      syncToField();
      goSavePref();
      renderGo(false);
    }));
  }
  setTimeout(() => renderGo(false), 1200);
  setInterval(() => renderGo(false), 60 * 1000);
}
initGo();

/* ---------- the GENERIC pin store (window.CCLPins) ----------
   One stored object for every kind of pin on the site:
     { cards:   [card ids, in pin order],
       answers: [screensaver answer ids, in pin order] }
   persisted at localStorage 'ccl-pins-v1' and exposed as
   window.CCLPins so every renderer — the pinned-cards zone at the
   top of Today and the community screensaver — reads and writes the
   SAME list. Changes broadcast a 'ccl-pins-changed' document event.
   Migration, one-way and read-only toward the older keys: a first
   load with no generic store seeds answers from the saver's
   prototype key (ccl-saver-pins-v1) if present, and seeds cards
   from the front-page system's original store (ccl-frontpage-v1).
   (Moved out of the screensaver module in the v5 pass: the pins
   zone at the top of Today loads earlier in this file than the
   saver does, and both must share the one store.) */
const CCL_PINS_KEY = 'ccl-pins-v1';
const CCL_ANSWER_IDS = ['bridge', 'tides', 'weather', 'events', 'ferry'];
const cclPinStore = { cards: [], answers: null };
function cclPinStoreSave() {
  try { window.localStorage.setItem(CCL_PINS_KEY, JSON.stringify(cclPinStore)); } catch (e) { /* session-only */ }
  try { document.dispatchEvent(new CustomEvent('ccl-pins-changed', { detail: { cards: cclPinStore.cards.slice(), answers: (cclPinStore.answers || []).slice() } })); } catch (e) { /* older browser — renderers poll instead */ }
}
(function cclPinStoreLoad() {
  let v = null;
  try { v = JSON.parse(window.localStorage.getItem(CCL_PINS_KEY) || 'null'); } catch (e) { /* unreadable */ }
  if (v && typeof v === 'object') {
    if (Array.isArray(v.cards)) cclPinStore.cards = v.cards.filter(x => typeof x === 'string');
    if (Array.isArray(v.answers)) cclPinStore.answers = v.answers.filter(id => CCL_ANSWER_IDS.indexOf(id) !== -1);
  }
  if (!cclPinStore.answers) {
    let legacy = null;
    try { legacy = JSON.parse(window.localStorage.getItem('ccl-saver-pins-v1') || 'null'); } catch (e) { /* none */ }
    cclPinStore.answers = Array.isArray(legacy)
      ? legacy.filter(id => CCL_ANSWER_IDS.indexOf(id) !== -1)
      : ['bridge', 'tides', 'weather', 'events'];
  }
  if (!cclPinStore.cards.length) {
    let fp = null;
    try { fp = JSON.parse(window.localStorage.getItem('ccl-frontpage-v1') || 'null'); } catch (e) { /* none */ }
    if (Array.isArray(fp)) cclPinStore.cards = fp.filter(x => typeof x === 'string');
  }
  // v85: the Bend run card became the Mt. Hood cameras card — a saved
  // pin for the old card carries over to the new one.
  cclPinStore.cards = cclPinStore.cards
    .map(id => (id === 'bend-card' ? 'mthood-card' : id))
    .filter((id, i, a) => a.indexOf(id) === i);
})();
window.CCLPins = {
  key: CCL_PINS_KEY,
  all: function () { return { cards: cclPinStore.cards.slice(), answers: cclPinStore.answers.slice() }; },
  has: function (kind, id) { const l = kind === 'cards' ? cclPinStore.cards : cclPinStore.answers; return l.indexOf(id) !== -1; },
  toggle: function (kind, id) {
    const l = kind === 'cards' ? cclPinStore.cards : cclPinStore.answers;
    const i = l.indexOf(id);
    if (i !== -1) l.splice(i, 1); else l.push(id);
    cclPinStoreSave();
    return l.slice();
  },
  _store: cclPinStore,
  _save: cclPinStoreSave
};

/* ---------- Your pins: pin any card to the top of Today (v5) ----------
   Travis's direction, unified in v5 onto the ONE generic store
   above (window.CCLPins, localStorage ccl-pins-v1 — the screensaver's
   answers live in the same object). Every content card in every view
   grows a 📌 Pin button in its head. A pinned card renders at the top
   of the Today view as a LIVE COPY — a mirror that re-renders as the
   original's readings change — in pin order, inside the "Your pins"
   zone (hidden while empty). The original NEVER moves: pins are
   shortcuts, not moves (this replaces the X20 front-page system,
   which physically moved the node and kept its own store;
   ccl-frontpage-v1 survives only as the store's one-way seed).
   Unpinning works from the original's button and from the copy's.
   Tapping a copy (anywhere but its unpin button) jumps to the real
   card in its home view. The map card is deliberately not pinnable:
   it is the page's anchor, and a Leaflet container does not need the
   adventure. */
const PIN_CARDS = ['since-card', 'home-card', 'go-card', 'schools-card', 'briefing-card',
  'roads-card', 'cameras-card', 'incidents-card', 'drive-card', 'routeahead-card', 'ferry-card', 'ferry-mini-card', 'ships-card', 'aircraft-card', 'mthood-card',
  'alerts-card', 'forecast-week-card', 'forecast-card', 'sky-card', 'rivers-card', 'fishwx-card',
  'fish-card', 'tracker-card', 'almanac-card',
  'quakes-card', 'fires-card', 'air-card',
  'events-card', 'freshness-card', 'watch-card', 'saver-card', 'about-card'];
const pinBtns = {};        // card id -> its pin button on the ORIGINAL card
const pinObservers = {};   // card id -> MutationObserver mirroring it into its copy
function pinLabel(on) {
  if (langCur === 'es') return on ? 'Fijada' : 'Fijar';
  return on ? 'Pinned' : 'Pin';
}
function pinPaint() {
  PIN_CARDS.forEach(id => {
    const b = pinBtns[id];
    if (!b) return;
    const on = window.CCLPins.has('cards', id);
    b.classList.toggle('active', on);
    b.textContent = pinLabel(on);
    b.title = on ? 'Unpin this card from the top of Today' : 'Pin this card to the top of Today';
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}
function pinMakeCopy(id) {
  const orig = $(id);
  if (!orig) return null;
  const copy = orig.cloneNode(true);
  copy.removeAttribute('id');
  copy.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
  copy.classList.add('pin-copy');
  copy.classList.remove('reveal');
  copy.classList.add('inview');
  copy.setAttribute('data-pin-copy', id);
  copy.setAttribute('aria-label', (orig.getAttribute('aria-label') || 'Card') + ', pinned copy');
  const tag = document.createElement('div');
  tag.className = 'pin-copy-tag';
  tag.textContent = langCur === 'es' ? 'Copia fijada, toca para abrir la tarjeta en vivo' : 'Pinned copy, tap to open the live card';
  copy.insertBefore(tag, copy.firstChild);
  /* v73: the forecast's 7-day pill strip lives OUTSIDE its card (the
     standalone block above it, since v71), so a plain card clone pins
     only the period list — Travis pinned the Forecast for the pills
     and got just the giant card. The forecast's copy therefore leads
     with a clone of that whole block (heading, place line, strip);
     the head handling below finds the block's .card-head first and
     gives it the copy's unpin button. The clone's block and head
     classes are renamed (pin-forecast-top, plain card-head) so the
     page-level wiring that looks up .forecast-top / .forecast-head —
     the original's pin button — can never land on a copy. Copies are
     rebuilt from the live DOM on every render, so a pin made before
     this fix gains the strip on its own: no re-pin, no store change. */
  /* Batch Nov 15 (item 11): the 7-day pill strip is its own pinnable
     unit now (forecast-week-card in PIN_CARDS), so the forecast-card
     copy no longer drags a clone of the strip along — the v73 special
     case is gone. (Round 3 supersedes the round-2 note that the
     strip's copy wears card styling: the copy is card-free like the
     strip itself, and its unpin chip rides the .strip-tools row.) */
  copy.querySelectorAll('.pin-btn').forEach(n => n.remove());
  const head = copy.querySelector('.card-head');
  const slot = id === 'forecast-week-card' ? (copy.querySelector('.strip-tools') || head) : head;
  if (slot) {
    if (slot === head) head.classList.add('has-pin');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pin-btn active';
    b.textContent = pinLabel(true);
    b.title = 'Unpin this card from the top of Today';
    b.setAttribute('aria-pressed', 'true');
    b.addEventListener('click', ev => {
      ev.preventDefault(); ev.stopPropagation();
      window.CCLPins.toggle('cards', id);
    });
    slot.appendChild(b);
  }
  copy.addEventListener('click', ev => {
    if (ev.target && ev.target.closest && ev.target.closest('.pin-btn')) return; // the unpin button handles itself
    ev.preventDefault(); ev.stopPropagation();
    cclRouteAnchor({ getAttribute: () => '#' + id });
  }, true);
  return copy;
}
/* REDESIGN FIX BATCH item 3p (Travis, 2026-11-20 22:25): UNPIN
   ANIMATION. Unpinning a pinned copy: the card slides off to the
   RIGHT and disappears while its space collapses; everything below
   slides UP to fill the gap and settles with a small spring bounce
   (overshoot easing), like the cards are floating/magnetic. Quick
   and smooth; prefers-reduced-motion keeps the instant rebuild. */
let pinAnimBusy = false;
function pinRenderZone() {
  const wrap = $('frontpage'), list = $('frontpage-list');
  if (!wrap || !list) return;
  const ids = window.CCLPins.all().cards.filter(id => PIN_CARDS.indexOf(id) !== -1 && $(id));
  const existing = Array.prototype.slice.call(list.querySelectorAll('[data-pin-copy]'));
  const removed = existing.filter(el => ids.indexOf(el.getAttribute('data-pin-copy')) === -1);
  let reduced = false;
  try { reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { /* keep false */ }
  if (removed.length && !reduced && !pinAnimBusy) {
    pinAnimBusy = true;
    const topsBefore = {};
    existing.forEach(el => { topsBefore[el.getAttribute('data-pin-copy')] = el.getBoundingClientRect().top + window.scrollY; });
    removed.forEach(el => {
      el.style.height = el.offsetHeight + 'px';
      el.classList.add('pin-leaving');
      requestAnimationFrame(() => requestAnimationFrame(() => {
        el.style.transform = 'translateX(106%)';
        el.style.opacity = '0';
        el.style.height = '0px';
        el.style.marginTop = '0px'; el.style.marginBottom = '0px';
        el.style.paddingTop = '0px'; el.style.paddingBottom = '0px';
      }));
    });
    setTimeout(() => { pinAnimBusy = false; pinRenderZoneNow(ids, topsBefore); }, 360);
    return;
  }
  pinRenderZoneNow(ids, null);
}
function pinRenderZoneNow(ids, topsBefore) {
  const wrap = $('frontpage'), list = $('frontpage-list');
  if (!wrap || !list) return;
  wrap.hidden = ids.length === 0;
  list.innerHTML = '';
  Object.keys(pinObservers).forEach(id => { pinObservers[id].disconnect(); delete pinObservers[id]; });
  ids.forEach(id => {
    const copy = pinMakeCopy(id);
    if (!copy) return;
    list.appendChild(copy);
    const orig = $(id);
    let t = null;
    const mo = new MutationObserver(() => {
      if (t) return;
      t = setTimeout(() => {
        t = null;
        const cur = list.querySelector('[data-pin-copy="' + id + '"]');
        if (!cur) return;
        const fresh = pinMakeCopy(id);
        if (fresh) cur.replaceWith(fresh);
      }, 400);
    });
    mo.observe(orig, { subtree: true, childList: true, characterData: true });
    pinObservers[id] = mo;
  });
  /* FLIP settle: surviving copies that moved up get inverted to
     their old spot, then played home with an overshoot ease — the
     little magnetic bounce as they land. */
  if (topsBefore) {
    /* the settle rides on the LIST, not the copies: a copy can be
       re-rendered by its live-update observer mid-bounce, and the
       class on the container survives that */
    list.classList.add('pin-settling');
    setTimeout(() => list.classList.remove('pin-settling'), 650);
    list.querySelectorAll('[data-pin-copy]').forEach(el => {
      const id = el.getAttribute('data-pin-copy');
      if (!(id in topsBefore)) return;
      const dy = topsBefore[id] - (el.getBoundingClientRect().top + window.scrollY);
      if (Math.abs(dy) < 2) return;
      el.style.transition = 'none';
      el.style.transform = 'translateY(' + dy + 'px)';
      requestAnimationFrame(() => requestAnimationFrame(() => {
        el.style.transition = 'transform .45s cubic-bezier(.25,.9,.30,1.30)';
        el.style.transform = '';
        setTimeout(() => { el.style.transition = ''; }, 500);
      }));
    });
  }
}
function initPins() {
  PIN_CARDS.forEach(id => {
    const card = $(id);
    if (!card) return;
    const head = card.querySelector('.card-head');
    if (!head) return;
    /* Round 3: the 7-day strip is not a card, so its pin is not a
       card-header button — it mounts in the small standalone chip row
       under the strip (.strip-tools) instead. */
    const slot = id === 'forecast-week-card' ? (card.querySelector('.strip-tools') || head) : head;
    if (slot === head) head.classList.add('has-pin');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pin-btn';
    b.dataset.pinFor = id;
    b.addEventListener('click', () => window.CCLPins.toggle('cards', id));
    slot.appendChild(b);
    pinBtns[id] = b;
  });
  const clear = $('frontpage-clear');
  if (clear) clear.addEventListener('click', () => {
    window.CCLPins.all().cards.slice().forEach(id => window.CCLPins.toggle('cards', id));
  });
  document.addEventListener('ccl-pins-changed', () => { pinPaint(); pinRenderZone(); });
  pinPaint();
  pinRenderZone();
}
initPins();

/* ---------- the county sheet: the page learns to print ----------
   X20 Round 19. Twenty-seven changes in, every way this page travels is
   a screen: the share bar, the Wall, the Watch, the spoken briefing, the
   briefing as paste-able text. But in a rural county a great deal of the
   day's information still moves on PAPER — the fridge door, the library
   and grange-hall bulletin boards, the shop counter, the senior center —
   and those are exactly the neighbors a phone-first page reaches worst.
   Printing the page itself was a multi-page mess of maps and photos.
   So the share bar grows a Print button, and the page carries a hidden,
   print-only County Sheet: a one-page document composed at print time
   from the same rendered panel state the County Briefing reads (alerts
   by name or an honest all-clear, the forecast, the commute verdict and
   bridge, the next boat, the river and its tides, daylight, the air,
   today's events), so the paper never claims anything the page isn't
   showing. Pending sources are omitted or stated plainly, and the sheet
   stamps its print time and says out loud that paper goes stale. Print
   CSS swaps the whole app for the sheet; a beforeprint listener means
   even Ctrl+P gets a freshly composed sheet, not the boot-time one. */
function psBlock(title, inner) {
  return '<div class="ps-block"><h3>' + title + '</h3>' + inner + '</div>';
}
function psRow(k, v) {
  return '<div class="ps-row"><span class="ps-k">' + k + '</span><span class="ps-v">' + v + '</span></div>';
}
function buildPrintSheet() {
  const now = new Date();
  let html = '<div class="ps-mast"><div class="ps-title">🌲 Columbia County Live</div>'
    + '<div class="ps-sub">Today&rsquo;s county sheet · ' + esc(fmtDay(now)) + ' · printed ' + esc(fmtTime(now)) + ' PT</div></div>';

  // Weather alerts — the same rendered state the text briefing reads
  const ab = $('alerts-body');
  if (ab) {
    if (ab.querySelector('.no-alerts')) {
      html += '<div class="ps-alert ok">✅ Weather: no active watches, warnings, or advisories for Columbia County.</div>';
    } else {
      const heads = ab.querySelectorAll('.alert-item h3');
      if (heads.length) {
        let items = '';
        heads.forEach(h => { items += '<div>• ' + esc(briefingClean(h.textContent)) + '</div>'; });
        html += '<div class="ps-alert warn">⚠️ WEATHER ALERTS IN EFFECT' + items + '</div>';
      } else if (ab.querySelector('.fallback')) {
        html += '<div class="ps-alert">⚠️ Weather alerts couldn&rsquo;t load just now, check weather.gov before heading out.</div>';
      }
    }
  }

  let blocks = '';
  // Forecast — the first two periods of the town the card is showing
  const fb = $('forecast-body');
  if (fb) {
    const pers = fb.querySelectorAll('.period');
    if (pers.length) {
      let rows = '';
      for (let i = 0; i < pers.length && i < 2; i++) {
        const per = pers[i];
        const name = briefingClean((per.querySelector('h4') || {}).textContent);
        const temp = briefingClean((per.querySelector('.temp') || {}).textContent);
        const paras = per.querySelectorAll('p');
        const short = paras.length ? briefingClean(paras[0].textContent) : '';
        if (name || temp) rows += psRow(esc(name), esc(temp + (short ? ', ' + short : '')));
      }
      if (rows) blocks += psBlock('🌦️ Forecast, ' + esc(currentTown.name), rows);
    }
  }
  // The drive — the bridge glance tile
  {
    let rows = '';
    const bv = briefingClean(($('glance-bridge-val') || {}).textContent);
    if (bv && !briefingPending(bv)) rows += psRow('Lewis &amp; Clark Bridge', esc(bv));
    if (rows) blocks += psBlock('🚗 The drive: US-30 &amp; the bridge', rows);
  }
  // The ferry — the next-boat headline (which itself defers to a closure alert)
  {
    const fn = $('ferry-next');
    if (fn) {
      const head = fn.querySelector('.ferry-next-head');
      if (head && !briefingPending(head.textContent)) {
        blocks += psBlock('⛴️ Oscar B ferry: Westport ⇄ Puget Island',
          '<div class="ps-big">' + esc(briefingClean(head.textContent)) + '</div>'
          + '<div class="ps-note">Boats leave Westport at :15 and Puget Island on the hour, 5 AM – 10 PM. Fares and the official word: the county ferry page, linked from the live site.</div>');
      }
    }
  }
  // The river — Port Westward glance line + each station's tide line
  {
    let rows = '';
    const rv = briefingClean(($('glance-river-val') || {}).textContent);
    if (rv && !briefingPending(rv)) rows += psRow('Columbia at Port Westward', esc(rv));
    const tb = $('tides-body');
    if (tb) {
      tb.querySelectorAll('.tide-station').forEach(st => {
        const nm = briefingClean((st.querySelector('.river-name') || {}).textContent);
        const ln = briefingClean((st.querySelector('.tide-line') || {}).textContent);
        if (nm && ln && !briefingPending(ln) && !/couldn|ran out/.test(ln)) rows += psRow(esc(nm) + ' tide', esc(ln));
      });
    }
    if (rows) blocks += psBlock('🌊 The river &amp; its tides', rows + '<div class="ps-note">Tides are NOAA predictions, river flow pushes real water off them.</div>');
  }
  // Daylight — the almanac's verdict, head + sub
  {
    const alb = $('almanac-body');
    if (alb) {
      const head = briefingClean((alb.querySelector('.alm-head') || {}).textContent);
      const sub = briefingClean((alb.querySelector('.alm-sub') || {}).textContent);
      if (head && !briefingPending(head)) {
        blocks += psBlock('🌅 Daylight', psRow(esc(head), esc(sub)));
      }
    }
  }
  // The air — only when the model reading is actually on the page
  if (typeof airData !== 'undefined' && airData && airData.cur && airData.cur.aqi != null) {
    const cat = airCat(airData.cur.aqi);
    blocks += psBlock('🌫️ Air &amp; smoke',
      psRow('Air Quality Index', '<strong>' + airData.cur.aqi + ', ' + esc(cat.name) + '</strong>')
      + '<div class="ps-note">Modeled estimate for ' + esc(airData.town || currentTown.name) + ' (Open-Meteo / Copernicus CAMS), there is no official AQI monitor in the county; AirNow has the official word.</div>');
  }
  if (blocks) html += '<div class="ps-grid">' + blocks + '</div>';

  // Today's events — the same snapshot the events card renders
  if (eventsCache && (eventsCache.events || []).length) {
    const todays = eventsCache.events.filter(ev => ev.date === todayStrPT() && !evsIsNonEvent(ev) && !evEnded(ev, ev.date))
      .slice().sort((a, b) => parseTimeToMinutes(a.time) - parseTimeToMinutes(b.time));
    let inner = '';
    if (todays.length) {
      todays.slice(0, 6).forEach(ev => {
        inner += psRow(esc(ev.time || 'All day'), esc(ev.title + (ev.source ? ' (' + ev.source + ')' : '')));
      });
      if (todays.length > 6) inner += '<div class="ps-note">…and ' + (todays.length - 6) + ' more, the full calendar is on the live page.</div>';
    } else {
      inner = '<div class="ps-note">Nothing on the city/county calendars today.</div>';
    }
    html += psBlock('📅 Today around the county (' + todays.length + (todays.length === 1 ? ' event' : ' events') + ')', inner);
  }

  html += '<div class="ps-foot">Paper doesn&rsquo;t update, this sheet is the county as the live page showed it at '
    + esc(fmtTime(now)) + ' PT. The live page updates all day: <strong>columbiacountylive.com</strong><br>'
    + 'Sources: National Weather Service · USGS · NOAA Tides &amp; Currents · ODOT/WSDOT &amp; Wahkiakum County snapshots · city &amp; county calendars · Open-Meteo/CAMS air model. '
    + 'Columbia County Live is free, no ads, no sign-up, by Nomad Development Group. Post this sheet where neighbors will see it.</div>';
  return html;
}
function renderPrintSheet() {
  const b = $('print-body');
  if (b) b.innerHTML = buildPrintSheet();
}
function initPrint() {
  if (!$('print-sheet')) return;
  renderPrintSheet();
  setInterval(renderPrintSheet, 30 * 1000); // the briefing's cadence — the sheet is never the boot-time draft
  const btn = $('print-btn');
  if (btn) btn.addEventListener('click', () => {
    renderPrintSheet();
    if (typeof window.print === 'function') window.print();
  });
  if (window.addEventListener) window.addEventListener('beforeprint', renderPrintSheet);
}
initPrint();

/* ================= X20 Round 20 — "After Dark": is tonight worth looking up? =====
   Twenty-eight shipped changes, and the page's sky story still ended at
   sunset. The Sky card says what's overhead *now*; the Almanac says how
   much light is left; the passes block says when the station crosses.
   Nothing weighed them together into the one evening decision a clear
   night in this county actually turns on: bundle up and go out — or
   don't bother. This card runs that gauntlet for tonight's dark window
   (civil dusk to civil dawn, from the Almanac's own math, for the
   visitor's home town or St. Helens): the Open-Meteo forecast model's
   cloud cover across those hours (keyless, CORS-open, browser-direct
   like the air card), NOAA SWPC's Kp forecast for the aurora (at 46°N
   the lights are earned, not routine: Kp 5+ and a dark northern
   horizon), the moon's wash from the Almanac, any naked-eye station
   pass the passes module already computed for tonight, and the annual
   meteor-shower calendar (published peak dates and nominal rates —
   astronomy, not a feed). The verdict follows the trip checker's
   honesty rule: clouds are the deciding check, so if they couldn't be
   checked the verdict caps below its best band and the row says why;
   every bonus source declines in its own row rather than dressing up.
   Refreshes every 30 minutes, re-renders every minute, follows the
   home town like the passes do. No key, no images. */
const DARK_KP_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json';
const DARK_SHOWERS = [
  { name: 'Quadrantids',    m: 1,  d: 3,  zhr: 60 },
  { name: 'Lyrids',         m: 4,  d: 22, zhr: 18 },
  { name: 'Eta Aquariids',  m: 5,  d: 5,  zhr: 50 },
  { name: 'Delta Aquariids', m: 7, d: 28, zhr: 20 },
  { name: 'Perseids',       m: 8,  d: 12, zhr: 100 },
  { name: 'Orionids',       m: 10, d: 21, zhr: 20 },
  { name: 'Leonids',        m: 11, d: 17, zhr: 15 },
  { name: 'Geminids',       m: 12, d: 13, zhr: 120 },
  { name: 'Ursids',         m: 12, d: 22, zhr: 10 }
];
let darkClouds = null;   // { town, hours: [{ t, cloud }] } — Open-Meteo forecast model
let darkKp = null;       // [{ t, kp, scale }] — NOAA SWPC 3-hour blocks, instants in UTC
let darkTownName = '';

function darkUrl(town) {
  return 'https://api.open-meteo.com/v1/forecast?latitude=' + town.lat
    + '&longitude=' + town.lon + '&hourly=cloud_cover'
    + '&past_days=1&forecast_days=2&timezone=America%2FLos_Angeles';
}
function darkKpInstant(tstr) {
  // SWPC stamps its blocks in UTC but leaves the Z off, and a bare ISO
  // stamp parses as *local* time — pin it to UTC or every block lands
  // a timezone away from the night it describes.
  let s = String(tstr || '').replace(' ', 'T');
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(s)) s += 'Z';
  return new Date(s).getTime();
}
function darkWindow(town, nowMs) {
  // Tonight's dark window: civil dusk to civil dawn around the night
  // that contains — or follows — now. Before dawn, the night in
  // progress (it began at yesterday's dusk); after dawn, the coming
  // one. Dates go through the Almanac's own almPtDate parts objects —
  // almDay does not take a Date, and handing it one yields NaN days.
  const day = almDay(almPtDate(0), town);
  if (!day || !day.dawn || !day.dusk) return null;
  if (nowMs < day.dawn.getTime()) {
    const y = almDay(almPtDate(-1), town);
    return (y && y.dusk) ? { start: y.dusk.getTime(), end: day.dawn.getTime() } : null;
  }
  const t = almDay(almPtDate(1), town);
  return (t && t.dawn) ? { start: day.dusk.getTime(), end: t.dawn.getTime() } : null;
}
function darkMeteor(win) {
  // The shower whose published peak falls nearest tonight, with the
  // signed distance in whole Pacific days (0 = peaks tonight).
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles',
    year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(win.start)).forEach(x => { p[x.type] = x.value; });
  const tonight = Date.UTC(+p.year, +p.month - 1, +p.day);
  let best = null;
  for (const s of DARK_SHOWERS) {
    for (const y of [+p.year - 1, +p.year, +p.year + 1]) {
      const diff = Math.round((Date.UTC(y, s.m - 1, s.d) - tonight) / 864e5);
      if (!best || Math.abs(diff) < Math.abs(best.diff)) {
        best = { name: s.name, zhr: s.zhr, diff, peakMs: Date.UTC(y, s.m - 1, s.d) };
      }
    }
  }
  return best;
}
async function loadDark() {
  const town = passObserver();
  try {
    const d = await getJSON(darkUrl(town));
    const times = (d && d.hourly && d.hourly.time) || [];
    const cov = (d && d.hourly && d.hourly.cloud_cover) || [];
    const hours = [];
    for (let i = 0; i < times.length; i++) {
      const t = airInstant(times[i]);
      if (!isNaN(t) && cov[i] != null) hours.push({ t, cloud: Math.round(cov[i]) });
    }
    if (!hours.length) throw new Error('no cloud hours in response');
    darkClouds = { town: town.name, hours };
    darkTownName = town.name;
    setUpdated('dark-updated');
  } catch (e) { /* keep the last good model run; if there is none, the cloud row declines */ }
  try {
    const d = await getJSON(DARK_KP_URL);
    if (!Array.isArray(d) || !d.length) throw new Error('no Kp blocks in response');
    const blocks = d.map(b => ({ t: darkKpInstant(b.time_tag), kp: +b.kp, scale: b.noaa_scale || null }))
      .filter(b => !isNaN(b.t) && !isNaN(b.kp));
    if (!blocks.length) throw new Error('no usable Kp blocks');
    darkKp = blocks;
  } catch (e) { /* the aurora row declines honestly; the verdict just loses a bonus */ }
  renderDark();
}
function renderDark() {
  const body = $('dark-body');
  if (!body) return;
  const town = passObserver();
  const now = Date.now();
  const win = darkWindow(town, now);
  const moon = almMoon(new Date(now));
  const moonPct = Math.round(moon.illum * 100);

  let cloudAvg = null, cloudPeak = null;
  if (darkClouds && win) {
    const inWin = darkClouds.hours.filter(h => h.t >= win.start - 1800e3 && h.t < win.end);
    if (inWin.length) {
      cloudAvg = Math.round(inWin.reduce((a, h) => a + h.cloud, 0) / inWin.length);
      cloudPeak = inWin.reduce((m, h) => Math.max(m, h.cloud), 0);
    }
  }
  let kpMax = null, kpScale = null;
  if (darkKp && win) {
    for (const b of darkKp) {
      if (b.t < win.end && b.t + 3 * 3600e3 > win.start && (kpMax == null || b.kp > kpMax)) {
        kpMax = b.kp; kpScale = b.scale;
      }
    }
  }
  let issVis = null, issKnown = false;
  try {
    if (typeof passPasses !== 'undefined' && passPasses) {
      issKnown = true;
      if (win) issVis = passPasses.find(p => p.kind === 'visible' && p.end > win.start && p.start < win.end) || null;
    }
  } catch (e) { issVis = null; issKnown = false; }
  const meteor = win ? darkMeteor(win) : null;
  const meteorHot = !!(meteor && Math.abs(meteor.diff) <= 2);
  const special = !!issVis || (kpMax != null && kpMax >= 5) || meteorHot;

  let lvl, head, sub;
  if (cloudAvg == null) {
    lvl = 'warn'; head = 'Can\u2019t call it yet';
    sub = 'The cloud forecast couldn\u2019t be checked just now, and clouds decide everything up there, '
      + 'so no verdict rather than a guess. What could be checked is itemized below.';
  } else if (cloudAvg <= 25 && (special || moon.illum <= 0.55)) {
    const draws = [];
    if (issVis) draws.push('a space-station pass you can actually see');
    if (kpMax != null && kpMax >= 5) draws.push('a real shot at the northern lights');
    if (meteorHot) draws.push('the ' + meteor.name + ' meteors at their peak');
    if (!draws.length) draws.push('a properly dark sky, the moon is only ' + moonPct + '% lit');
    lvl = 'ok'; head = 'Worth bundling up';
    sub = 'Clear dark hours over ' + esc(town.name) + ' tonight, with ' + draws.join(' and ') + '.';
  } else if (cloudAvg <= 55) {
    lvl = 'warn'; head = 'A maybe night';
    sub = cloudAvg <= 25
      ? 'Clear skies over ' + esc(town.name) + ', but the ' + esc(moon.name.toLowerCase()) + ' moon (' + moonPct
        + '% lit) washes out the faint stuff, bright planets, the big constellations, and a station pass if one crosses still show.'
      : 'About ' + cloudAvg + '% covered over ' + esc(town.name) + ' through the dark hours, the sky comes '
        + 'and goes. Worth a look out the window before you commit to a dark spot.';
  } else {
    lvl = 'bad'; head = 'Not tonight';
    sub = 'The model has ' + esc(town.name) + ' under about ' + cloudAvg + '% cloud through the dark hours.';
    if (issVis) sub += ' It\u2019s even hiding a visible station pass.';
    else if (kpMax != null && kpMax >= 5) sub += ' It\u2019s even hiding a Kp ' + kpMax.toFixed(1) + ' aurora chance.';
    else if (meteorHot) sub += ' It\u2019s even hiding the ' + meteor.name + ' meteors at their peak.';
  }

  const rows = [];
  if (win) {
    rows.push('<li><span class="dark-row-k">🌑 Dark hours</span><span class="dark-row-v">Fully dark from '
      + '<strong>' + almClock(new Date(win.start)) + '</strong> to <strong>' + almClock(new Date(win.end))
      + '</strong>, ' + almDur(win.end - win.start) + ' of it.</span></li>');
  }
  if (cloudAvg == null) {
    rows.push('<li><span class="dark-row-k">☁️ Clouds</span><span class="dark-row-v">Couldn\u2019t check, '
      + 'the cloud model didn\u2019t answer. There\u2019s no honest verdict without it.</span></li>');
  } else {
    rows.push('<li><span class="dark-row-k">☁️ Clouds</span><span class="dark-row-v">Cloud cover tonight: about '
      + '<strong>' + cloudAvg + '%</strong> on average across the dark hours'
      + (cloudPeak >= 90 && cloudAvg <= 55 ? ', with a fully covered stretch in there' : '') + '.</span></li>');
  }
  rows.push('<li><span class="dark-row-k">🌙 The moon</span><span class="dark-row-v">' + esc(moon.name) + ', '
    + '<strong>' + moonPct + '% lit</strong>, '
    + (moon.illum >= 0.75 ? 'bright enough to wash out faint stars and meteors.'
      : moon.illum <= 0.35 ? 'leaves the sky nice and dark for the faint stuff.'
      : 'some moonlight to contend with, but the sky still performs.') + '</span></li>');
  if (issVis) {
    rows.push('<li><span class="dark-row-k">🛰️ The station</span><span class="dark-row-v">A <strong>visible pass</strong> tonight: '
      + esc(fmtTime(new Date(issVis.start))) + ' – ' + esc(fmtTime(new Date(issVis.end))) + ', peaking '
      + Math.round(issVis.peakEl) + '° up in the ' + passCompass(issVis.peakAz) + ', look up.</span></li>');
  } else if (issKnown) {
    rows.push('<li><span class="dark-row-k">🛰️ The station</span><span class="dark-row-v">No visible station pass '
      + 'tonight, the Sky card above keeps the next one you can catch.</span></li>');
  } else {
    rows.push('<li><span class="dark-row-k">🛰️ The station</span><span class="dark-row-v">Pass times couldn\u2019t be '
      + 'worked out just now, the live position is on the Sky card above.</span></li>');
  }
  if (kpMax == null) {
    rows.push('<li><span class="dark-row-k">🌌 Northern lights</span><span class="dark-row-v">Couldn\u2019t check, '
      + 'NOAA\u2019s Kp forecast didn\u2019t answer just now.</span></li>');
  } else {
    const band = kpMax >= 7 ? 'a real chance of seeing them, maybe well up in the northern sky'
      : kpMax >= 5 ? 'possible low on the northern horizon, find a dark spot with a clear view north'
      : 'not expected this far south tonight (our latitude usually needs about Kp 5)';
    rows.push('<li><span class="dark-row-k">🌌 Northern lights</span><span class="dark-row-v">Kp up to '
      + '<strong>' + kpMax.toFixed(1) + '</strong> tonight' + (kpScale ? ' (' + esc(kpScale) + ' storm level)' : '')
      + ', ' + band + '.</span></li>');
  }
  if (meteor && (meteorHot || (meteor.diff > 2 && meteor.diff <= 10))) {
    const when = meteor.diff === 0 ? 'tonight' : meteor.diff === 1 ? 'tomorrow night'
      : meteor.diff === -1 ? 'last night, still strong tonight'
      : 'on ' + esc(fmtDay(new Date(meteor.peakMs + 12 * 3600e3)));
    rows.push('<li><span class="dark-row-k">☄️ Meteors</span><span class="dark-row-v">The <strong>' + esc(meteor.name)
      + '</strong> peak ' + when + ', up to about ' + meteor.zhr + ' an hour at the peak under dark skies'
      + (moon.illum >= 0.8 ? '; a bright moon will thin them out' : '') + '.</span></li>');
  }

  body.innerHTML =
    '<div class="dark-verdict dark-' + lvl + '"><div class="dark-verdict-head">' + head + '</div>'
    + '<div class="dark-verdict-sub">' + sub + '</div></div>'
    + '<ul class="dark-rows">' + rows.join('') + '</ul>';
}
function tickDark() {
  // Follow the home town like the station passes do: if the visitor
  // picked a different town, re-read the sky for the new one; otherwise
  // just re-render so the window and countdowns stay honest.
  if (passObserver().name !== darkTownName && darkTownName !== '') { loadDark(); return; }
  if (darkClouds || darkKp) renderDark();
}
function initDark() {
  if (!$('dark-body')) return;
  loadDark();
  setInterval(loadDark, 30 * 60 * 1000);
  setInterval(tickDark, 60 * 1000);
}
initDark();

/* ---------- view navigation (Redesign 2026-11-04) ----------
   Twenty rounds of features made the page a mile long; this module gives
   it rooms. Every card now lives in exactly one of four views — Today,
   Travel, Outdoors, Events & News — switched by the tab bar (bottom bar
   on phones, top bar on desktop). Nothing was removed: every loader above
   still runs at boot, and hidden views keep updating on their timers; a
   view is a lens, not a shutdown. Cross-view jumps route through
   cclReveal: the finder, the glance tiles, the sticky bar and the hero
   chips all name cards, and the page first switches to the view that
   holds the card, then scrolls and flashes as it always did. The Leaflet
   gotcha is handled here too: the map is built while its view may be
   hidden, so every switch to Travel calls invalidateSize(). Every open
   starts on Today at the top (see initViews). */
const VIEW_IDS = ['today', 'travel', 'outdoors', 'more', 'news', 'emergency', 'help'];
let cclViewCur = 'today';

function cclParentOf(el) { return el ? (el.parentNode || el.parent || null) : null; }
function cclViewOf(el) {
  let n = el;
  while (n && n.tag !== '#document') {
    if (n.classList && n.classList.contains('view')) return n;
    n = cclParentOf(n);
  }
  return null;
}
/* ---------- REDESIGN ITEM 2c: per-view header card + view slide
   transition (Travis, 2026-11-20). The header card changes with the
   view: logo button + wordmark always stay; Travel / Outdoors /
   Events & News get their section name, a local tagline, and their
   own photo. Today keeps its headline, finder, and status spots;
   Travel keeps the finder too. On a tab switch the outgoing view
   slides off to the left and the incoming view slides in from the
   right, one coordinated motion, while the header card exits left
   and its new self enters from the top-right. Emergency / Help have
   no card treatment of their own — the card keeps whatever the last
   tab view set. ---------- */
const HERO_VIEWS = {
  travel: { img: 'img/hero-travel.jpg', name: 'Travel & Directory',
    tag: 'Get around like a local, the bridge, the ferry, Highway 30 and every road home, checked live.',
    esName: 'Viajes y directorio', esTag: 'Muévete como un local: el puente, el ferry, la autopista 30 y cada camino a casa, verificado en vivo.' },
  outdoors: { img: 'img/hero-outdoors.jpg', name: 'Outdoors',
    tag: 'Rivers, tides, trails and sky over the county, what\u2019s biting, what\u2019s flowing, and when to go.',
    esName: 'Al aire libre', esTag: 'Ríos, mareas, senderos y el cielo del condado: qué pica, qué fluye y cuándo salir.' },
  news: { img: 'img/founding-paint.jpg', name: 'News',
    tag: 'Good news from around the county, the stories your neighbors are talking about, from the county\u2019s own newsrooms.',
    esName: 'Noticias', esTag: 'Buenas noticias del condado: las historias de las que hablan tus vecinos, de los medios locales del condado.' },
  more: { img: 'img/hero-events.jpg', name: 'Events & News',
    tag: 'Markets, bazaars, giveaways and get-togethers, everything going on around the county.',
    esName: 'Eventos y noticias', esTag: 'Mercados, bazares, regalos y reuniones: todo lo que pasa en el condado.' }
};
let heroViewCur = 'today';
let viewAnimBusy = false;
let viewAnimToken = 0;
function heroReducedMotion() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  catch (e) { return false; }
}
function heroSetContent(view) {
  const hero = document.querySelector('header.hero');
  if (!hero) return;
  const img = hero.querySelector('.hero-img');
  const titleToday = $('hero-title-today'), vhead = $('hero-view-head');
  const finder = $('finder-card'), spots = hero.querySelector('.hero-status');
  const cfg = HERO_VIEWS[view] || null;
  const es = (typeof langCur !== 'undefined' && langCur === 'es');
  hero.setAttribute('data-view', cfg ? view : 'today');
  if (!cfg) {
    if (img && img.getAttribute('src') !== 'img/hero-vernonia.jpg') img.src = 'img/hero-vernonia.jpg';
    if (titleToday) titleToday.hidden = false;
    if (vhead) vhead.hidden = true;
    if (finder) finder.hidden = false;
    if (spots) spots.hidden = false;
  } else {
    /* Item 5 (Travis, 2026-11-21): the News hero IS the marble paint —
       in dark mode it wears the green hue twin, like every other
       marble surface (style.css item 5b). */
    var heroSrc = cfg.img;
    if (view === 'news' && document.documentElement.getAttribute('data-theme') === 'dark') heroSrc = 'img/founding-paint-green.jpg';
    if (img && img.getAttribute('src') !== heroSrc) img.src = heroSrc;
    if (titleToday) titleToday.hidden = true;
    if (vhead) vhead.hidden = false;
    const nm = $('hero-view-name'), tg = $('hero-view-tag');
    if (nm) nm.textContent = es ? cfg.esName : cfg.name;
    if (tg) tg.textContent = es ? cfg.esTag : cfg.tag;
    if (finder) finder.hidden = view !== 'travel';
    if (spots) spots.hidden = true;
  }
  heroViewCur = cfg ? view : 'today';
}
/* Item 2t (Travis, 2026-11-20): tab order is Today, Events,
   Travel, Outdoors — and the slide animation follows that order:
   moving to a later tab slides forward (out left, in from the
   right, header from the top-right); moving to an earlier tab
   reverses (out right, in from the left, header from the
   top-left). */
const TAB_ORDER = ['today', 'more', 'travel', 'outdoors'];
function tabDirOf(prev, name) {
  const a = TAB_ORDER.indexOf(prev), b = TAB_ORDER.indexOf(name);
  if (a === -1 || b === -1 || a === b) return 1;
  return b > a ? 1 : -1;
}
function heroApplyView(name, animated, dir) {
  if (name !== 'today' && !HERO_VIEWS[name]) return; /* emergency/help: card untouched */
  const target = HERO_VIEWS[name] ? name : 'today';
  const hero = document.querySelector('header.hero');
  if (!hero || !animated || heroViewCur === target) { heroSetContent(target); return; }
  const rev = dir === -1;
  const h0 = hero.offsetHeight;
  /* Item 4i (Travis, 2026-11-20 22:59): the height is LOCKED at h0
     for the whole swap and released in one step at the end. The old
     code CSS-transitioned height to the new natural height, which
     re-laid-out the entire page on every frame — the view-switch
     jank. .hero has overflow:hidden, so taller content clips
     briefly instead of spilling. Timings match style.css 4i. */
  hero.style.height = h0 + 'px';
  hero.classList.add('hero-exit');
  if (rev) hero.classList.add('rev');
  setTimeout(() => {
    heroSetContent(target);
    hero.classList.remove('hero-exit');
    hero.classList.add('hero-enter');
    void hero.offsetWidth;
    hero.classList.add('hero-enter-go');
    setTimeout(() => {
      hero.classList.remove('hero-enter', 'hero-enter-go', 'rev');
      hero.style.height = '';
    }, 520);
  }, 320);
}
function animateViewSwap(prev, name, token, dir) {
  const out = $('view-' + prev), inn = $('view-' + name);
  if (!out || !inn) { viewAnimBusy = false; return; }
  const rev = dir === -1;
  /* Item 4i: body.view-anim suspends card backdrop-filter while the
     views move (style.css 4i); timings .32s out / .52s in. */
  document.body.classList.add('view-anim');
  setTimeout(cclFinishViewSwap, 1600); /* ccl-v145 backstop: never strand the incoming view at opacity:0 */
  out.classList.add('view-leaving');
  if (rev) out.classList.add('rev');
  setTimeout(() => {
    if (token !== viewAnimToken) { out.classList.remove('view-leaving', 'rev'); document.body.classList.remove('view-anim'); return; }
    out.classList.remove('view-leaving', 'rev');
    out.hidden = true;
    out.classList.remove('view-active');
    inn.hidden = false;
    /* Item 4v: content-visibility skip while the view slides — the
       browser rasters only what the slide can show, not 7000px. */
    inn.classList.add('view-active', 'view-entering', 'cv-skip');
    if (rev) inn.classList.add('rev');
    void inn.offsetWidth;
    inn.classList.add('view-enter-go');
    setTimeout(() => {
      inn.classList.remove('view-entering', 'view-enter-go', 'rev', 'cv-skip');
      document.body.classList.remove('view-anim');
      if (token === viewAnimToken) viewAnimBusy = false;
    }, 520);
  }, 320);
}
/* ccl-v145 (2026-11-21): finish-the-swap guarantee, ported from
   TCL v32. The animated view swap above and the hero swap both park
   content at opacity:0 (.view-entering, .hero-enter) and rely on
   chained setTimeout phases to bring it back. When a phone stalls
   those timers (page freeze, backgrounding, a heavily throttled
   low-battery browser), the hero and the incoming view stay
   invisible while the fixed tab bar — which no animation touches —
   paints fine: a white screen with working pills (the bug Travis
   hit on Tillamook's Events & News, 2026-11-21). This finisher
   completes any in-flight swap to its exact end state; it runs when
   the page becomes visible again and as a 1600ms backstop on every
   animated swap. No swap in flight: no-op. */
function cclSwapInFlight() {
  return !!(viewAnimBusy || document.querySelector('.view-entering, .view-leaving, .hero-exit, .hero-enter'));
}
function cclFinishViewSwap() {
  if (!cclSwapInFlight()) return;
  viewAnimToken++;
  VIEW_IDS.forEach(v => {
    const sec = $('view-' + v);
    if (!sec) return;
    const on = v === cclViewCur;
    sec.hidden = !on;
    sec.classList.toggle('view-active', on);
    sec.classList.remove('view-leaving', 'view-entering', 'view-enter-go', 'rev', 'cv-skip');
  });
  document.body.classList.remove('view-anim');
  viewAnimBusy = false;
  const hero = document.querySelector('header.hero');
  if (hero) {
    hero.classList.remove('hero-exit', 'hero-enter', 'hero-enter-go', 'rev');
    hero.style.height = '';
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) cclFinishViewSwap(); });
window.addEventListener('pageshow', cclFinishViewSwap);
window.addEventListener('focus', cclFinishViewSwap);
function cclShowView(name) {
  if (VIEW_IDS.indexOf(name) === -1) name = 'today';
  const prevView = cclViewCur;
  cclViewCur = name;
  const wantAnim = !!(prevView && prevView !== name && !viewAnimBusy && !heroReducedMotion()
    && $('view-' + prevView) && $('view-' + name));
  const slideDir = tabDirOf(prevView, name);
  if (wantAnim) {
    viewAnimBusy = true;
    animateViewSwap(prevView, name, ++viewAnimToken, slideDir);
  } else {
    viewAnimToken++;
    VIEW_IDS.forEach(v => {
      const sec = $('view-' + v);
      if (!sec) return;
      const on = v === name;
      sec.hidden = !on;
      sec.classList.toggle('view-active', on);
      sec.classList.remove('view-leaving', 'view-entering', 'view-enter-go', 'rev');
    });
    viewAnimBusy = false;
  }
  try { heroApplyView(name, wantAnim, slideDir); } catch (e) { /* hero swap is cosmetic */ }
  document.querySelectorAll('.tab-btn').forEach(b => {
    const on = !!(b.dataset && b.dataset.viewBtn === (name === 'news' ? 'more' : name));
    b.classList.toggle('active', on);
    if (b.setAttribute) b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  /* Item 4v: when a switch animates, the per-view refresh hooks wait
     until it lands — running them at 60ms forced layout (Leaflet
     invalidateSize, label fitting) in the middle of the slide. */
  const hookDelay = wantAnim ? 880 : 60;
  if (name === 'travel' && typeof map !== 'undefined' && map && map.invalidateSize) {
    setTimeout(() => { try { map.invalidateSize(); } catch (e) { /* map still booting */ } }, hookDelay);
  }
  if (name === 'emergency') {
    setTimeout(() => { try { initEmergency(); } catch (e) { /* emergency module still booting */ } }, hookDelay);
  }
  if (name === 'outdoors') {
    /* The heat strip renders inside this (usually hidden) view, where
       its labels can't be measured — re-run the fit check now that
       the view has layout. */
    setTimeout(() => { try { fitHeatLabels(); } catch (e) { /* strip not rendered yet */ } }, hookDelay);
  }
}
/* REDESIGN ITEM 4m/4u — TAB BAR (Travis, 2026-11-20 23:08 + 23:34).
   The 4m visual-viewport anchor that lived here is REMOVED (23:34):
   on Travis's real phone its translateY compensation fought Chrome's
   own dynamic-toolbar compensation — the bar got double-translated
   (sinking below the screen, popping back, riding high at the top).
   The bar is now the plainest mechanism possible and NOTHING in JS
   touches it: a direct child of <body>, position:fixed, bottom:0,
   safe-area padding, no transform, no transition, no will-change
   (guarded in style.css 4u). The headless probe could never see the
   bug because headless has no dynamic toolbar; the fix is structural
   — every mechanism that can move the bar is gone. */
function cclReveal(el) {
  if (!el) return;
  const v = cclViewOf(el);
  if (v && v.id && v.id !== 'view-' + cclViewCur) cclShowView(v.id.replace('view-', ''));
}
function cclRouteAnchor(a) {
  const href = a && a.getAttribute ? a.getAttribute('href') : (a && a.attrs ? a.attrs.href : null);
  if (!href || href.charAt(0) !== '#' || href.length < 2) return;
  const target = $(href.slice(1));
  if (!target) return;
  cclReveal(target);
  setTimeout(() => {
    try { target.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    catch (e) { try { target.scrollIntoView(); } catch (e2) { /* older browser */ } }
    finderFlashEl(target, false);
  }, 30);
}
function initViews() {
  /* Always open on Today, at the top (Travis, 2026-11-16): the app used
     to restore the last view from localStorage ('ccl-view-v1'); that
     restore is gone — the key is no longer read or written, and any
     stale saved value is cleared here. Other saved preferences (theme,
     language, pins, town) are untouched. The browser's own scroll
     restoration is switched off as well, so a reopen or reload cannot
     land mid-page either. */
  try { window.localStorage.removeItem('ccl-view-v1'); } catch (e) { /* storage unavailable */ }
  try { if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual'; } catch (e) { /* older browser */ }
  const start = 'today';
  document.querySelectorAll('.tab-btn').forEach(b => {
    b.addEventListener('click', () => {
      cclShowView(b.dataset ? b.dataset.viewBtn : null);
      if (window.scrollTo) { try { window.scrollTo(0, 0); } catch (e) { /* noop */ } }
    });
  });
  // Route every in-page card anchor (glance tiles, sticky bar, hero chips,
  // the offline note) through the views, so a tap lands in the right room.
  try {
    document.querySelectorAll('a').forEach(a => {
      const href = a.getAttribute ? a.getAttribute('href') : null;
      if (href && href.charAt(0) === '#' && href.length > 1) {
        a.addEventListener('click', ev => { if (ev && ev.preventDefault) ev.preventDefault(); cclRouteAnchor(a); });
      }
    });
  } catch (e) { /* anchors keep their default jump as a fallback */ }
  cclShowView(start);
  if (window.scrollTo) { try { window.scrollTo(0, 0); } catch (e) { /* noop */ } }
  window.addEventListener('load', () => { if (window.scrollTo) { try { window.scrollTo(0, 0); } catch (e) { /* noop */ } } });
}
initViews();

/* ---------- the drawer (v5): the logo opens a slide-out menu ----------
   Travis's clean-hero trade: the hero's six quick-nav chips retired,
   and every jump they carried — plus every other section on the page —
   now lives here. The courthouse logo in the masthead is the button
   (hamburger badge on the mark). The drawer slides in from the RIGHT
   over a dimmed backdrop, frosted glass in both themes, and closes on
   the backdrop, on Esc, on its ✕, or on any selection. Section links
   are plain in-page anchors, so initViews' router already switches
   the view and scrolls them home; this module only adds the closing.
   The drawer's own chrome strings ride the same data-i18n / LANG_ES
   system as the rest of the page. */
function initDrawer() {
  const drawer = $('drawer'), backdrop = $('drawer-backdrop'),
        openBtn = $('menu-btn'), closeBtn = $('drawer-close');
  if (!drawer || !openBtn) return;
  let hideTimer;
  function openDrawer() {
    clearTimeout(hideTimer);
    drawer.hidden = false;
    drawer.inert = false;
    if (backdrop) backdrop.hidden = false;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (drawer.inert) return;
      drawer.classList.add('open');
      if (backdrop) backdrop.classList.add('open');
    }));
    document.body.classList.add('drawer-on');
    openBtn.setAttribute('aria-expanded', 'true');
    if (closeBtn) closeBtn.focus();
  }
  function closeDrawer() {
    if (drawer.hidden || drawer.inert) return;
    drawer.inert = true;
    drawer.classList.remove('open');
    if (backdrop) backdrop.classList.remove('open');
    document.body.classList.remove('drawer-on');
    openBtn.setAttribute('aria-expanded', 'false');
    hideTimer = setTimeout(() => {
      drawer.hidden = true;
      if (backdrop) backdrop.hidden = true;
    }, 320);
    openBtn.focus({ preventScroll: true });
  }
  // Keep keyboard navigation inside the modal while it is open.
  drawer.addEventListener('keydown', ev => {
    if (ev.key !== 'Tab') return;
    const items = Array.from(drawer.querySelectorAll('button:enabled, a[href]'))
      .filter(el => el.tabIndex >= 0 && el.getClientRects().length);
    const first = items[0], last = items[items.length - 1];
    if (ev.shiftKey ? document.activeElement === first : document.activeElement === last) {
      ev.preventDefault();
      (ev.shiftKey ? last : first).focus();
    }
  });
  openBtn.addEventListener('click', openDrawer);
  if (closeBtn) closeBtn.addEventListener('click', closeDrawer);
  if (backdrop) backdrop.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') closeDrawer();
  });
  drawer.querySelectorAll('.drawer-link, .drawer-action[href^="#"]').forEach(a =>
    a.addEventListener('click', () => closeDrawer()));
  drawer.querySelectorAll('[data-drawer-view]').forEach(b =>
    b.addEventListener('click', () => {
      closeDrawer();
      cclShowView(b.dataset ? b.dataset.drawerView : null);
      if (window.scrollTo) { try { window.scrollTo(0, 0); } catch (e) { /* noop */ } }
    }));
  /* Refinements round (Travis, Nov 11): the Display control lives in
     the drawer now, one of the three utility pill buttons, and it
     carries the screensaver start (the old drawer-saver-btn row and
     the floating masthead Display pill are both retired). Same
     behavior as the old drawer entry: close the drawer, then open
     the saver — the tap is the gesture chain that lets the saver
     ask for fullscreen. */
  const dispBtn = $('drawer-display-btn');
  if (dispBtn) dispBtn.addEventListener('click', () => {
    closeDrawer();
    if (window.CCLOpenSaver) window.CCLOpenSaver();
    else { const sb = $('saver-start-btn'); if (sb) sb.click(); }
  });
}
initDrawer();

/* ---------- reveal-on-first-sight (Redesign 2026-11-04) ----------
   Cards rise and fade in the first time they scroll into view — motion
   that helps the eye land, nothing more. The hidden start state is added
   by this script only when IntersectionObserver exists, so with JS off
   or an old browser every card is simply visible: content is never gated
   on animation. Reduced-motion readers get no reveal at all. */
function initReveal() {
  let reduced = false;
  try { reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { /* assume motion ok */ }
  if (reduced) return;
  if (typeof IntersectionObserver === 'undefined') return;
  const els = [];
  document.querySelectorAll('.view .card').forEach(el => els.push(el));
  document.querySelectorAll('.glance').forEach(el => els.push(el));
  document.querySelectorAll('.finder').forEach(el => els.push(el));
  if (!els.length) return;
  const io = new IntersectionObserver(entries => {
    entries.forEach(en => {
      if (en.isIntersecting) { en.target.classList.add('inview'); io.unobserve(en.target); }
    });
  }, { rootMargin: '0px 0px -6% 0px', threshold: 0.04 });
  /* v4 load pass (Travis: first open "loaded in really slowly and
     looked kind of weird"): a card already on screen at setup never
     gets the hidden start state, so first paint reads finished
     instead of assembling itself. Only below-the-fold cards fade. */
  const vh = window.innerHeight || 0;
  els.forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.top < vh && r.bottom > 0) return;
    el.classList.add('reveal'); io.observe(el);
  });
}
initReveal();

/* Fish boot LAST on purpose: the counts read homeTown and the
   quadrant reads the tides module's helpers, both declared further
   down than the main go-section — calling them there hits TDZ errors. */
loadFish();
loadCurrents();
loadSteelhead();

/* ---------- WS-1 2026-11-04: schools board + founding-sponsor interest ----------
   Two Phase-1 additions from the 2026-11-04 audit (2.2 + 3.4):

   (a) SCHOOLS — closures & delays. There is no automated closure feed
   for the county's districts anywhere (the business plan named this the
   likeliest resident request), so the board is CURATED: the statuses
   live in data/schools.json, one entry per district serving the county
   (St. Helens, Scappoose, Rainier, Clatskanie, Vernonia, NWRESD), each
   open / closed / delayed / no_report with a free-text note, a report
   date and an updated_at stamp. In quiet weather every district reads
   "No report yet" and the card says plainly that it is standing by —
   dormant-ready, never dressed up as live data. On a storm morning the
   file is flipped by hand against each district's own posting and the
   code paths publish it in minutes; the full routine is written down in
   files/school-closures-routine.md in the goal workspace. The static
   list in index.html mirrors the dormant state, so the card is honest
   even before (or without) the fetch. Status labels are this page's own
   chrome, so they render in Spanish too — and langSet is wrapped below
   so the toggle re-renders them live.

   (b) ABOUT / SUPPORT — the Phase-2 interest surface. Nothing is for
   sale; the section states what CCL is, why it is free, and the promise
   that the public-safety core stays free and unsponsored, and captures
   founding-sponsor interest only. The capture target is ONE config
   value: paste a Google Form URL into SPONSOR_FORM_URL and the button
   becomes the form (new tab); while it is empty the button is a plainly
   labeled mailto to the studio inbox. Form creation is parked on
   Travis's Google sign-in — instructions in the goal docs. */
const SPONSOR_FORM_URL = 'https://forms.gle/D4poEqfu1ogoMr4r6'; // LIVE 2026-11-05: founding-sponsor Google Form (created in Travis's Google account; full URL https://docs.google.com/forms/d/e/1FAIpQLSe21yqkUMx6OAdoTdoj6_V9rwdYhIvnOFIygaiOD7ciuJCfbg/viewform); '' would fall back to the interim mailto capture
const SPONSOR_EMAIL = 'travis@columbiacountylive.com';
function initSponsorLink() {
  const a = $('sponsor-interest-link');
  if (!a || !SPONSOR_FORM_URL) return; // mailto in the HTML is the interim capture
  a.href = SPONSOR_FORM_URL;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = langCur === 'es' ? 'Pregunta por el patrocinio' : 'Ask about sponsoring';
}
initSponsorLink();

/* ---------- v95: SECTION SPONSORS (Slot B) — the Partner tier inside
   (repriced Dec. 17, 2026 to County Partner; the tier now
   includes a Featured directory listing)
   the views (Travis, 2026-11-16). Four spots woven through each of
   Travel, Outdoors and Events & News (12 total), spread between the
   content cards the way the founding house cells weave through Today.
   No free month on any tier — the founding 30-day pilot was
   dropped 2026-11-25 (Travis decision); offers already made keep
   their terms. The cards themselves are static HTML in index.html (honest
   open-invite state, no JS needed); this table is the inventory of
   record. When a spot sells: set `business` here, and swap that
   article's invite contents for a taken cell (logo box, name, line,
   link) exactly like the founding panel cells, keeping the
   data-section-sponsor / data-spot attributes so the spot stays
   findable. Claim route: sponsor.html#partners. */
const SECTION_SPONSORS = [
  { section: 'travel', spot: 1, after: 'drive-card', business: null },
  { section: 'travel', spot: 2, after: 'roads-card', business: null },
  { section: 'travel', spot: 3, after: 'routeahead-card', business: null },
  { section: 'travel', spot: 4, after: 'mthood-card', business: null },
  { section: 'outdoors', spot: 1, after: 'forecast-card', business: null },
  { section: 'outdoors', spot: 2, after: 'tidechart-card', business: null },
  { section: 'outdoors', spot: 3, after: 'tracker-card', business: null },
  { section: 'outdoors', spot: 4, after: 'air-card', business: null },
  { section: 'more', spot: 1, after: 'events-card', business: null },
  { section: 'more', spot: 2, after: 'freshness-card', business: null },
  { section: 'more', spot: 3, after: 'share-card', business: null },
  { section: 'more', spot: 4, after: 'about-card', business: null }
];

// Use the same nodes at every width so links, translations and dialog handlers survive resizing.
(function arrangeSectionSponsors() {
  const phone = window.matchMedia('(max-width: 760px)');
  for (const section of ['travel', 'outdoors', 'more']) {
    const view = document.getElementById('view-' + section);
    if (!view) continue;
    const slots = SECTION_SPONSORS.filter(s => s.section === section).map(s => ({
      card: view.querySelector('[data-section-sponsor="' + section + '"][data-spot="' + s.spot + '"]'),
      anchor: view.querySelector('#' + s.after)
    }));
    if (section === 'more') {
      slots.unshift({card: view.querySelector('#featured-local'), anchor: view.querySelector('#tab-news-card')});
    }
    const grid = document.createElement('div');
    grid.className = 'section-partners';
    function layout() {
      if (phone.matches) {
        for (const {card, anchor} of slots) {
          if (card && anchor && anchor.nextElementSibling !== card) anchor.after(card);
        }
        if (!grid.childElementCount) grid.remove();
      } else {
        view.querySelector(':scope > :not(.rail-zone)').before(grid);
        for (const {card} of slots) if (card) grid.appendChild(card);
      }
    }
    layout();
    if (phone.addEventListener) phone.addEventListener('change', layout);
    else phone.addListener(layout);
  }
})();


/* EVENT SUBMISSIONS — the "Submit an Event" Google Form (v47). Same
   swap pattern as SPONSOR_FORM_URL / PHOTO_FORM_URL: the constant is
   the single source of truth, the Events card link in index.html
   carries the same URL statically (honest without JS), and this init
   re-points it from the constant so the two can never drift apart.
   Submissions land in the form inbox and pass a human review before
   anything is added to the events list — the review gate is the
   feature's load-bearing wall, same as photo submissions. */
const EVENT_FORM_URL = 'https://forms.gle/dWzcBcnf79Qq5XQQA'; // LIVE 2026-11-09: Submit an Event Google Form (created in Travis's Google account; full URL https://docs.google.com/forms/d/e/1FAIpQLScsLe440Ew7k2h_56UG_cxh9ySmn6BfNYABc_A7ermx_F118Q/viewform)
function initEventLink() {
  const a = $('event-submit-link');
  if (!a || !EVENT_FORM_URL) return;
  a.href = EVENT_FORM_URL;
  a.target = '_blank';
  a.rel = 'noopener';
}
initEventLink();

/* LOCAL SERVICES INTAKE — the "Add Your Local Service" Google Form
   (v49, 2026-11-09; form live, wired and published).
   The little-guys shelf gets its OWN form — the founding/storefront
   form (SPONSOR_FORM_URL) stays separate so storefront prospecting
   records never mix with one-person services. Same swap pattern as
   EVENT_FORM_URL: SERVICE_FORM_URL is the single source of truth,
   every .svc-form-link anchor in the services card (the top
   "Add yourself" button, the invite row, the bottom CTA) carries the
   general form URL statically as the honest no-JS fallback, and this
   init re-points all of them from the constant once the dedicated
   form is live. The shelf is FREE — no payment step, no pricing in
   this flow (Travis delegated the call 2026-11-09: free community
   shelf). Submissions pass the same human review gate as everything
   else; nothing posts automatically. */
const SERVICE_FORM_URL = 'https://forms.gle/9XMavZPhuDhNAzKM9'; // LIVE 2026-11-09: "Columbia County Live — Add Your Local Service" (form 1Dutw3SwHmW4Nh2qo975PqEhMV_1mvtDi43zLVc73ErQ)
function initServiceLinks() {
  if (!SERVICE_FORM_URL) return; // static hrefs (general form) are the interim capture
  document.querySelectorAll('.svc-form-link').forEach(a => {
    a.href = SERVICE_FORM_URL;
    a.target = '_blank';
    a.rel = 'noopener';
  });
}
initServiceLinks();

/* MAP PROBLEM REPORTS — the "Report a map problem" card directly
   under the Travel map (v112, 2026-11-17; Travis directed the build
   the day the Price Rd / Don Campbell complaint landed). Same swap
   pattern as EVENT_FORM_URL / SERVICE_FORM_URL: the constant is the
   single source of truth and the card link in index.html carries the
   interim capture statically. LIVE STATE (2026-11-17): the dedicated Google Form exists and MAP_FORM_URL below points at it, so initMapReportLink swaps #map-report-link to the form; the static mailto in index.html remains only as the fallback capture if the constant is ever emptied. Form responses are read back through the google_forms connector. Every report passes a human check
   against county records before anything changes — the guardrail
   line printed on the card says exactly that to the reporter. */
const MAP_FORM_URL = 'https://docs.google.com/forms/d/e/1FAIpQLScEPTIw6mVJfTUUJIFEWiahVobvSlCwm-T3so0yzRzWjm7xUw/viewform'; // LIVE 2026-11-17: dedicated Report a Map Problem Google Form, created in Travis's Google account via the google_forms connector; an empty constant would fall back to the interim mailto capture
function initMapReportLink() {
  const a = $('map-report-link');
  if (!a || !MAP_FORM_URL) return; // mailto in the HTML is the interim capture
  a.href = MAP_FORM_URL;
  a.target = '_blank';
  a.rel = 'noopener';
}
initMapReportLink();

const SCHOOL_STATUS = {
  open:      { en: 'Open',          es: 'Abierto',       cls: 'school-open' },
  closed:    { en: 'Closed',        es: 'Cerrado',       cls: 'school-closed' },
  delayed:   { en: 'Delayed',       es: 'Con retraso',   cls: 'school-delayed' },
  no_report: { en: 'No report yet', es: 'Sin reporte aún', cls: 'school-none' }
};
const SCHOOL_TXT = {
  en: {
    dormant: 'No closure or delay report is posted for today, this board is standing by for the next storm morning. Regular school days need no report.',
    winter: 'Schools are on winter break, no classes Dec. 21 to Jan. 1. This board returns when classes do.',
    winterStamp: 'Winter break, no classes Dec. 21 to Jan. 1',
    winterStatus: 'Winter break',
    reportFor: 'Storm report for ',
    updated: ' · checked against the districts’ own postings',
    standingBy: 'Standing by, no storm report posted',
    site: 'Official site →'
  },
  es: {
    dormant: 'Hoy no hay ningún reporte de cierre o retraso publicado, este tablero está en espera hasta la próxima mañana de tormenta. Los días normales de clases no necesitan reporte.',
    winter: 'Las escuelas están en vacaciones de invierno, sin clases del 21 de diciembre al 1 de enero. Este tablero vuelve cuando vuelvan las clases.',
    winterStamp: 'Vacaciones de invierno, sin clases del 21 de dic. al 1 de ene.',
    winterStatus: 'Vacaciones de invierno',
    reportFor: 'Reporte de tormenta para el ',
    updated: ' · verificado contra las publicaciones de los propios distritos',
    standingBy: 'En espera, sin reporte de tormenta',
    site: 'Sitio oficial →'
  }
};
let schoolsSnapCache = null;
function renderSchools() {
  const body = $('schools-body');
  if (!body || !schoolsSnapCache) return;
  const L = SCHOOL_TXT[langCur === 'es' ? 'es' : 'en'];
  const districts = schoolsSnapCache.districts || [];
  const anyReport = districts.some(d => d && d.status && d.status !== 'no_report');
  const winter = districts.some(d => d && /winter break/i.test(d.note || ''));
  let html = '';
  if (winter) {
    html += '<p class="schools-dormant">' + esc(L.winter) + '</p>';
  } else if (anyReport) {
    const when = schoolsSnapCache.report_date
      ? fmtDay(new Date(schoolsSnapCache.report_date + 'T12:00:00')) : '';
    html += '<p class="schools-report"><img class="mini-ico" src="img/icons/icon-weather.png" alt="" aria-hidden="true"> <strong>' + esc(L.reportFor + when) + '</strong>'
      + (schoolsSnapCache.updated_at
          ? ' · ' + esc(fmtDayTime(new Date(schoolsSnapCache.updated_at))) : '')
      + esc(L.updated) + '.</p>';
  } else {
    html += '<p class="schools-dormant">' + esc(L.dormant) + '</p>';
  }
  html += '<ul class="schools-list">' + districts.map(d => {
    const st = SCHOOL_STATUS[d.status] || SCHOOL_STATUS.no_report;
    const isWinter = winter && d.status === 'closed';
    const stLabel = isWinter ? L.winterStatus : (langCur === 'es' ? st.es : st.en);
    const stCls = isWinter ? 'school-winter' : st.cls;
    return '<li class="school-row"><span class="school-main">'
      + '<span class="school-name">' + esc(d.name) + '</span>'
      + (d.sub ? '<span class="school-sub">' + esc(d.sub) + '</span>' : '')
      + '<span class="school-status ' + stCls + '"><span class="school-dot" aria-hidden="true"></span>' + esc(stLabel) + '</span>'
      + '</span>'
      + (d.url ? '<a class="school-link" href="' + esc(d.url) + '" target="_blank" rel="noopener">'
          + esc(d.link_label ? (langCur === 'es' ? L.site : d.link_label + ' →') : L.site) + '</a>' : '')
      + (d.note && !isWinter ? '<span class="school-note">' + esc(d.note) + '</span>' : '')
      + '</li>';
  }).join('') + '</ul>';
  body.innerHTML = html;
  const stamp = $('schools-updated');
  if (stamp) {
    stamp.textContent = winter ? L.winterStamp
      : anyReport && schoolsSnapCache.updated_at
      ? 'Storm report · updated ' + fmtDayTime(new Date(schoolsSnapCache.updated_at))
      : L.standingBy;
  }
}
async function loadSchools() {
  if (!$('schools-body')) return;
  try {
    schoolsSnapCache = await getSnapshot('schools.json');
    renderSchools();
  } catch (e) {
    // The static dormant list in the HTML stays on the page — it is the
    // honest fallback, and the district links on it are the final word.
    const stamp = $('schools-updated');
    if (stamp) stamp.textContent = SCHOOL_TXT[langCur === 'es' ? 'es' : 'en'].standingBy;
  }
}
loadSchools();
setInterval(loadSchools, 30 * 60 * 1000);

/* The language toggle re-renders this module's dynamic strings too —
   the schools board's statuses are rendered by JS, so the static-chrome
   dictionary alone would leave them in English. (Same pattern as the
   fish pick card's re-render inside langSet; appended as a wrap so the
   original toggle code is untouched.) */
const langSetSchoolsPrev = langSet;
langSet = function (lang) {
  langSetSchoolsPrev(lang);
  renderSchools();
};

/* The river glance tile composes its tide-first text in JS, so
   re-compose it when the language flips (same wrap pattern). */
const langSetGlancePrev = langSet;
langSet = function (lang) {
  langSetGlancePrev(lang);
  updateGlanceRiver();
};

/* The Your town card composes its status line, events note and See
   events button in JS, so refresh them when the language flips (same
   wrap pattern). The boot-time call covers a stored Spanish pref:
   initHome rendered the card before initLang applied the pref. */
const langSetHomePrev = langSet;
langSet = function (lang) {
  langSetHomePrev(lang);
  homeLangRefresh();
};
homeLangRefresh();

/* v76: the incident cards' See more / See less toggle labels are baked
   at render time — refresh them in place on a language flip (same wrap
   pattern), keeping each card's open state. */
const langSetIncidentsPrev = langSet;
langSet = function (lang) {
  langSetIncidentsPrev(lang);
  document.querySelectorAll('#incidents-body .alert-card').forEach(card => {
    const lbl = card.querySelector('.alert-toggle-label');
    if (lbl) lbl.textContent = alertToggleLabel(card.classList.contains('open'));
  });
};

/* v79: the footer's data sources & photo credits ride the same See
   more / See less pull-down as the incident cards (Travis: the footer
   credit wall looked bad) — the card is static HTML, so wire it once
   here and refresh its toggle label on a language flip (same wrap
   pattern). The safety disclaimer stays OUTSIDE the pull-down,
   visible at all times. */
(function initCreditsCard() {
  const card = document.getElementById('credits-card');
  if (!card) return;
  wireAlertCards(card);
  const lbl = card.querySelector('.alert-toggle-label');
  if (lbl) lbl.textContent = alertToggleLabel(false);
})();
const langSetCreditsPrev = langSet;
langSet = function (lang) {
  langSetCreditsPrev(lang);
  const card = document.getElementById('credits-card');
  if (card) {
    const lbl = card.querySelector('.alert-toggle-label');
    if (lbl) lbl.textContent = alertToggleLabel(card.classList.contains('open'));
  }
};

/* ---------- Redesign prototype 2026-11-05: theme toggle wiring ----------
   The theme itself is set before paint by the inline script in
   index.html (saved choice > OS prefers-color-scheme). This wires the
   toggle button: it used to float in the masthead beside the clock;
   in the refinements round (Travis, Nov 11) it moved into the pullout
   drawer as one of the three utility pill buttons
   (drawer-theme-btn). Icon + label flip, aria-pressed, theme-color
   meta, and persisting the choice in localStorage. The label names
   the mode you switch TO ("Dark" while light, "Light" while dark),
   matching the aria-label. */
(function initThemeToggle() {
  var btn = document.getElementById('drawer-theme-btn'); if (!btn) return;
  var label = document.getElementById('drawer-theme-label');
  var meta = document.querySelector('meta[name="theme-color"]');
  function paint() {
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    if (label) label.textContent = dark ? 'Light' : 'Dark';
    btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
    btn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
    if (meta) meta.setAttribute('content', dark ? '#2e3036' : '#f2f3f5');
  }
  btn.addEventListener('click', function () {
    var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('ccl-theme', next); } catch (e) {}
    paint();
    /* Item 5: if the News hero (the marble paint) is on screen, swap
       its orange/green twin with the theme. */
    if (typeof heroSetContent === 'function' && typeof heroViewCur !== 'undefined' && heroViewCur === 'news') heroSetContent('news');
  });
  paint();
})();

/* ---------- v3 (2026-11-05): the glance strip ----------
   The four glance answers flow in ONE continuous full-width stream,
   right-to-left, seamlessly looped — the marquee technique from
   Travis's own portfolio sites (a flex track at width:max-content,
   content duplicated, animated to translateX(-50%)). The four items
   in the markup are canonical: the glance module still writes into
   the same .glance-val IDs on those same items (data wiring
   untouched). This script clones the set until the track holds two
   identical halves wide enough for any viewport, strips the clones'
   IDs, marks them aria-hidden + untabbable, routes their clicks
   through the same view router, and keeps every clone in sync with
   its canonical item via MutationObserver (values, subs and the
   ok/warn/bad status classes all copy over). Motion is pure CSS;
   hover / focus pauses it. prefers-reduced-motion: no clones, no
   animation — a static full-width strip, horizontally scrollable. */
(function initStrip() {
  var section = document.getElementById('glance-card'); if (!section) return;
  var track = document.getElementById('strip-track'); if (!track) return;
  var items = Array.prototype.slice.call(track.querySelectorAll('.strip-item'));
  if (!items.length) return;
  /* Dec 24: Travis approved re-enabling the slow right-to-left
     auto-scroll. Only prefers-reduced-motion keeps the static
     snap-scroller (the Dec 21 retired state). */
  var reducedMotion = false;
  try { reducedMotion = !!(window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}
  if (reducedMotion) {
    section.classList.add('reduced');
    return;
  }

  /* v4 smoothness: clone only as much loop as the screen needs — two
     identical halves, each at least one viewport wide (capped at 4
     sets). v3's fixed 3 sets per half built a ~10,000px-wide track on
     desktop; oversized composited layers are a classic phone-jank
     source. Measured before fonts settle this can only undershoot,
     and the ceil() rounds up, so the loop stays seamless. */
  var setW = 0;
  items.forEach(function (el) { setW += el.offsetWidth || 0; });
  var SETS_PER_HALF = 3;
  if (setW > 0) {
    SETS_PER_HALF = Math.min(4, Math.max(1,
      Math.ceil(Math.max(window.innerWidth || 0, setW) / setW)));
  }
  var clones = items.map(function () { return []; });
  function makeClone(src, j) {
    var c = src.cloneNode(true);
    c.removeAttribute('id');
    c.querySelectorAll('[id]').forEach(function (n) { n.removeAttribute('id'); });
    c.setAttribute('aria-hidden', 'true');
    c.setAttribute('tabindex', '-1');
    c.classList.add('strip-clone');
    c.addEventListener('click', function (ev) {
      if (typeof cclRouteAnchor === 'function') { ev.preventDefault(); cclRouteAnchor(c); }
    });
    clones[j].push(c);
    return c;
  }
  for (var half = 0; half < 2; half++) {
    for (var s = 0; s < SETS_PER_HALF; s++) {
      if (half === 0 && s === 0) continue; /* the canonical set is already in the track */
      items.forEach(function (src, j) { track.appendChild(makeClone(src, j)); });
    }
  }
  /* v10 smoothness — the diagnosis, acted on. Two defects in the
     v3/v4 mechanics made the stream glitch on a real desktop:
     (a) SYNC REBUILT THE CLONES: v4's sync replaced each clone's
     ENTIRE innerHTML on every change — re-creating the icon <img>
     and re-parsing the subtree inside the animating layer, forcing
     the browser to re-raster the multi-thousand-pixel track in the
     middle of the scroll. The sync below copies only what can
     actually change — the value's text + status class, the sub's
     text — into the clone's EXISTING nodes. A few text writes, no
     new nodes, no re-parse.
     (b) SLOT WIDTHS DRIFTED: whenever a value's text changed length
     (a tide string rolling over, a longer event title), its slot —
     and with it the whole track — resized mid-loop, shifting the
     velocity and the seam. So after the first real readings land,
     each slot's width is measured (with the value sized at its
     full text width, capped at the CSS 36ch ceiling — no future
     value can ever need more room than that) and pinned on the
     canonical item AND every clone: the two halves stay
     pixel-identical and later text changes truncate inside the
     slot instead of resizing it. A longer SUB can still ask for
     room at most once per slot: the grow path widens every copy of
     that slot by the same amount, halves still identical. Locks
     re-run on language flips (ES strings run longer) and on
     viewport resizes, and a grow never fires while the strip is
     hovered or focused — the animation is paused then, so nothing
     can jump under a reading user. */
  var slotW = items.map(function () { return 0; });
  var locked = false;
  function applyWidths() {
    items.forEach(function (src, j) {
      if (!slotW[j]) return;
      src.style.width = slotW[j] + 'px';
      clones[j].forEach(function (c) { c.style.width = slotW[j] + 'px'; });
    });
  }
  /* v35: slot widths are DERIVED FROM THE CONTENT, never read off
     the item box. Chromium's intrinsic-width pass over this flex
     strip is unreliable — a pristine item can measure at barely
     half its true width (label/sub row contributing zero) until a
     width has been applied and cleared once, so any box measurement
     can poison the lock with a too-narrow slot and crushed text.
     Text measured with a ruler span in the element's own computed
     font is stable in every layout state. */
  function rulerW(el, capCh) {
    if (!el) return 0;
    var cs = window.getComputedStyle(el);
    var ruler = document.createElement('span');
    /* batch Nov 15 (item 12): the ruler rides position:fixed at the
       viewport origin instead of absolute at the end of <body>. An
       absolutely-positioned ruler sits at the very bottom of the page
       while it is attached, and the lock loop's forced layouts with it
       there perturbed the scrollable overflow — parked at the bottom
       of a long view, the browser clamped the scroll up by the ruler's
       height (~57px) on the next pass: the Outdoors bottom pop. A
       fixed ruler never contributes to the document's overflow, and
       the measurement (same font, same text) is identical. */
    ruler.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;white-space:nowrap;' +
      'font-family:' + cs.fontFamily + ';font-size:' + cs.fontSize +
      ';font-weight:' + cs.fontWeight + ';letter-spacing:' + cs.letterSpacing +
      ';text-transform:' + cs.textTransform;
    ruler.textContent = '0000000000';
    document.body.appendChild(ruler);
    var chPx = ruler.offsetWidth / 10;
    ruler.textContent = el.textContent;
    var w = ruler.offsetWidth;
    document.body.removeChild(ruler);
    if (capCh) w = Math.min(w, chPx * capCh);
    return w;
  }
  function measureSlot(src) {
    var cs = window.getComputedStyle(src);
    var pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) +
              (parseFloat(cs.borderRightWidth) || 0);
    var ico = src.querySelector('.gl-ico');
    var icoW = ico ? (ico.offsetWidth ||
      parseFloat(window.getComputedStyle(ico).width) || 0) : 0;
    var gap = parseFloat(cs.columnGap) || 13;
    var top = src.querySelector('.strip-top');
    var topGap = top ? (parseFloat(window.getComputedStyle(top).columnGap) || 7) * 2 : 0;
    var topW = rulerW(src.querySelector('.glance-label')) +
               rulerW(src.querySelector('.strip-sep')) +
               rulerW(src.querySelector('.glance-sub')) + topGap;
    var valW = rulerW(src.querySelector('.glance-val'), 36);
    return Math.ceil(pad + icoW + gap + Math.max(topW, valW)) + 2;
  }
  function lockWidths() {
    if (document.fonts && document.fonts.status !== 'loaded') return;
    var ready = items.every(function (src) {
      var v = src.querySelector('.glance-val');
      return v && v.textContent.trim() && !/checking/i.test(v.textContent);
    });
    if (!ready) return;
    /* first pass locks; every later pass is a grow-only validation —
       slots can only ever widen toward the true content width,
       never shrink, and never while a reader is hovering/focused */
    var paused = locked && (section.matches(':hover') ||
      section.contains(document.activeElement));
    var grew = false;
    items.forEach(function (src, j) {
      var w = measureSlot(src);
      if (w > slotW[j]) {
        if (paused) return;
        slotW[j] = w; grew = true;
      }
    });
    if (grew) applyWidths();
    locked = true;
  }
  function lockLoop(maxMs) {
    var iv = setInterval(lockWidths, 800);
    setTimeout(function () { clearInterval(iv); }, maxMs || 30000);
    lockWidths();
  }
  function relock() {
    slotW = items.map(function () { return 0; });
    locked = false;
    items.forEach(function (src) { src.style.width = ''; });
    clones.forEach(function (list) {
      list.forEach(function (c) { c.style.width = ''; });
    });
    lockLoop(10000);
  }
  function maybeGrow(j) {
    if (!locked) return;
    if (section.matches(':hover') || section.contains(document.activeElement)) return;
    var need = measureSlot(items[j]);
    if (need > slotW[j]) { slotW[j] = need; applyWidths(); }
  }
  lockLoop(90000);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(lockWidths);
  window.addEventListener('ccl-lang-changed', relock);
  var rzT = null;
  window.addEventListener('resize', function () {
    if (rzT) clearTimeout(rzT);
    rzT = setTimeout(relock, 700);
  });

  items.forEach(function (src, j) {
    if (!window.MutationObserver || !clones[j].length) return;
    /* signature-coalesced like v4 (data polls rewrite nodes more
       often than readings change), but the write itself is now
       targeted — see (a) above. The signature re-queries the live
       nodes each time, so it stays correct even if a module
       rebuilds an item's children. */
    var lastSig = null, queued = false;
    function signature() {
      var v = src.querySelector('.glance-val');
      var s = src.querySelector('.glance-sub');
      return (v ? v.textContent + '\u0001' + v.className : '') + '|' +
             (s ? s.textContent : '');
    }
    function sync() {
      queued = false;
      var sig = signature();
      if (sig === lastSig) return;
      lastSig = sig;
      var v = src.querySelector('.glance-val');
      var s = src.querySelector('.glance-sub');
      var itemCls = src.className + ' strip-clone';
      clones[j].forEach(function (c) {
        var cv = c.querySelector('.glance-val');
        var cs2 = c.querySelector('.glance-sub');
        if (cv && v) {
          if (cv.textContent !== v.textContent) cv.textContent = v.textContent;
          if (cv.className !== v.className) cv.className = v.className;
        }
        if (cs2 && s && cs2.textContent !== s.textContent) cs2.textContent = s.textContent;
        if (c.className !== itemCls) c.className = itemCls;
      });
      maybeGrow(j);
    }
    new MutationObserver(function () {
      if (!queued) { queued = true; requestAnimationFrame(sync); }
    }).observe(src, {
      subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: ['class']
    });
  });
})();
/* ---------- Redesign prototype 2026-11-05: Featured Event slot ----------
   Research slot D: while unsold, the pinned Featured Event slot carries
   a real free community event from the site's own event snapshots (never
   a government meeting — the first community event dated today or
   later (Pacific) in the Facebook snapshot, falling back to the city calendars). If nothing qualifies,
   the slot stays hidden rather than showing a placeholder. */
(function initFeaturedEvent() {
  var slot = document.getElementById('featured-event-slot'); if (!slot) return;
  var body = document.getElementById('featured-event-body');
  function pick(events) {
    if (!events || !events.length) return null;
    var today = todayStrPT();
    for (var i = 0; i < events.length; i++) {
      if (!events[i].date || events[i].date < today) continue;
      var t = (events[i].title || '');
      if (/meeting|session|commission|hearing|council/i.test(t)) continue;
      return events[i];
    }
    return null;
  }
  function render(ev) {
    if (!ev) return;
    var when = ev.date || '';
    try {
      var d = new Date(ev.date + 'T12:00:00');
      if (!isNaN(d)) when = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    } catch (e) {}
    var meta = [when, ev.time || '', ev.source ? 'via ' + ev.source : ''].filter(Boolean).join(' · ');
    body.innerHTML = '';
    var a = document.createElement('a');
    a.href = ev.url || '#events-card'; a.textContent = ev.title || 'Community event';
    if (ev.url) { a.target = '_blank'; a.rel = 'noopener'; }
    body.appendChild(a);
    body.appendChild(document.createTextNode(', ' + meta + '. Free community pick while this slot is unsold.'));
    slot.hidden = false;
  }
  function load(url) {
    return fetch(url).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }
  load('data/fb-events.json').then(function (fb) {
    var ev = pick(fb && fb.events);
    if (ev) { render(ev); return; }
    load('data/events.json').then(function (cal) { render(pick(cal && cal.events)); });
  });
})();

/* ---------- v3 (2026-11-05): calm per-view photo background ----------
   No timers, no cycling (Travis: the constantly changing background
   was "too much"). Each view owns ONE strong photo per theme — the
   layer whose data-bg-view matches the visible view is "on"; the day
   and dusk stacks are still shown/hidden by the theme in CSS. The
   photo changes only when the visitor changes view or theme, with a
   single short crossfade (the portfolio pattern: imagery swaps on
   user action, e.g. the detailing demo's service figure). View
   switching toggles the sections' hidden attribute (cclShowView), so
   a MutationObserver on that attribute drives the swap; since v4 the
   non-Today layers' photos are attached lazily (see ensure() below)
   so first paint downloads one background per theme, not eight. */
(function () {
  var layers = Array.prototype.slice.call(document.querySelectorAll('.page-bg .bg-layer[data-bg-view]'));
  if (!layers.length) return;
  var views = Array.prototype.slice.call(document.querySelectorAll('.view[data-view]'));
  function current() {
    for (var i = 0; i < views.length; i++) {
      if (!views[i].hidden) return views[i].getAttribute('data-view');
    }
    return 'today';
  }
  /* v4 load pass: only Today's two layers carry an inline photo.
     Every other layer's URL waits in data-bg-src and is attached
     here — the moment its view opens, or at idle after first paint,
     whichever comes first — so the initial download is the hero plus
     ONE background per theme instead of eight photographs. */
  function ensure(l) {
    var s = l.getAttribute('data-bg-src');
    if (s && !l.style.backgroundImage) {
      l.style.backgroundImage = 'url("' + s + '")';
      l.removeAttribute('data-bg-src');
    }
  }
  function apply() {
    var name = current();
    layers.forEach(function (l) {
      var on = l.getAttribute('data-bg-view') === name;
      if (on) ensure(l);
      l.classList.toggle('on', on);
    });
  }
  apply();
  function warmRest() { layers.forEach(ensure); }
  if (window.requestIdleCallback) requestIdleCallback(warmRest, { timeout: 2500 });
  else window.addEventListener('load', function () { setTimeout(warmRest, 400); });
  if (window.MutationObserver) {
    var mo = new MutationObserver(apply);
    views.forEach(function (v) { mo.observe(v, { attributes: true, attributeFilter: ['hidden', 'class'] }); });
  }
})();

/* ---------- Community Screensaver (Redesign prototype, 2026-11-05) ----------
   Travis's direction: an ambient display people can leave running — a
   phone, a kitchen tablet, or a TV in a county office or waiting room.
   County photographs fill the screen and crossfade SLOWLY through the
   community pool (this mode is the one place photo cycling belongs;
   the main site's backgrounds stay calm, per v3/v4). Over the photo:
   a large clock + date, and the live answers the visitor PINNED, in
   across-the-room type over a directional scrim.

   Unattended by design: the overlay lives in this same page, so every
   data timer the page already runs keeps the answers fresh behind it;
   the mode itself never opens a dialog, never asks a permission,
   never pops anything. Exit is any tap / click / keypress.

   Pins: every answer (the four glance answers — bridge / tides /
   weather / next event — plus the ferry) has a pin chip in the
   Community Screensaver card on Events & News. (v8: the small 📌
   toggles that used to ride the scrolling strip are REMOVED —
   Travis found the amber pin discs on the marquee items ugly; the
   card's chips are the one answer-pin control now.) Pins live in the
   GENERIC pin store (window.CCLPins, localStorage ccl-pins-v1) —
   one stored object, { cards: [...], answers: [...] } — because
   pins are a site-wide concept, not a screensaver one: Travis has
   directed that pinned CARDS will also render at the top of the
   Today view (the base site's front-page system already moves
   pinned cards there; the next pass unifies its toggles onto this
   store and reads store.cards). This module owns the answers half.
   Card heads carry the unified card pins (v5) — never saver pins —
   and the saver card's chips carry the answer pins, so the two halves
   of the one store never collide on the same control.

   Photo pool: data/community-photos.json — { src, credit, location }
   per entry, each shown with its credit line. Seeded with verified
   site photographs marked "starter". COMMUNITY SUBMISSIONS NEVER
   WRITE TO THAT FILE: they go to the photo form (PHOTO_FORM_URL
   below — the live Google Form, swapped in on 2026-11-05,
   mirroring how SPONSOR_FORM_URL was swapped in at v20), land
   in the form inbox, pass a human review, and only then get added to
   the JSON by hand. The review gate is the feature's load-bearing
   wall, not a detail. */
const PHOTO_FORM_URL = 'https://forms.gle/e1GU1qnuBKCM9KBk9'; // LIVE 2026-11-05 — the real photo Google Form (name / where taken / photo upload / rights checkbox, mirroring the sponsor form)
(function initSaver() {
  var overlay = document.getElementById('saver-overlay');
  if (!overlay) return;
  var PHOTO_MS = 16000;      // dwell per photo — a slow ambient cycle
  var QUIET = [
    { en: 'Presented by Oregon Trail Lanes · Founding Sponsor',
      es: 'Presentado por Oregon Trail Lanes · Patrocinador Fundador' },
    { en: 'These photographs come from the county itself, share yours from the Events & News tab',
      es: 'Estas fotografías vienen del propio condado, comparte la tuya desde la pestaña Eventos y noticias' },
    null /* a beat of nothing — the quiet line rests every third photo */
  ];
  /* v6: the quiet line is a rotation marched by the PHOTOS, not a
     lookup and not a timer — quietIdx advances exactly once per photo
     change (showPhoto's timed advance), so the sponsor line, the
     photo invitation and the blank beat take turns in step with the
     pictures. Future sponsors slot into QUIET and join the march. */
  var quietIdx = 0;
  var FALLBACK_POOL = [
    { src: 'img/bg/bg-day-1.jpg',  credit: 'Gary Halvorson, Oregon State Archives', location: 'Lewis & Clark Bridge: Rainier' },
    { src: 'img/bg/bg-day-6.jpg',  credit: 'Kingofthedead', location: 'The dock at Rainier, on the Columbia' },
    { src: 'img/bg/bg-day-4.jpg',  credit: 'SounderBruce', location: 'The Oscar B ferry, leaving Puget Island' },
    { src: 'img/bg/bg-day-3.jpg',  credit: 'Quintin Soloviev', location: 'River traffic passing under the Lewis & Clark Bridge' },
    { src: 'img/bg/bg-dusk-2.jpg', credit: 'Joe Mabel', location: 'Mouth of the Columbia, from Astoria Column' },
    { src: 'img/bg/bg-dusk-3.jpg', credit: 'Rennett Stowe', location: 'Fishing boat at sunset, lower Columbia' },
    { src: 'img/bg/bg-dusk-4.jpg', credit: 'Marshalllee84', location: 'Mt. St. Helens at sunset' },
    { src: 'img/bg/bg-dusk-5.jpg', credit: 'USFWS Pacific', location: 'Sunset on the Columbia at Kelley Point' }
  ];

  /* ----- the answers the screensaver can show ----- */
  function tileOf(valId) {
    var v = document.getElementById(valId);
    return v ? v.closest('.glance-tile') : null;
  }
  function tileLabel(valId, fallback) {
    var t = tileOf(valId);
    var l = t ? t.querySelector('.glance-label') : null;
    var s = l ? l.textContent.trim() : '';
    return s || fallback[langCur === 'es' ? 'es' : 'en'];
  }
  function tileSub(valId) {
    var t = tileOf(valId);
    var s = t ? t.querySelector('.glance-sub') : null;
    return s ? s.textContent.trim() : '';
  }
  function cleanVal(id) {
    var el = document.getElementById(id);
    var v = el ? el.textContent.trim() : '';
    if (!v || /checking|loading|gathering|cargando|buscando/i.test(v)) return '';
    return v;
  }
  var ANSWERS = [
    { id: 'bridge', icon: 'img/icons/icon-bridge.png',
      label: function () { return tileLabel('glance-bridge-val', { en: 'Bridge', es: 'Puente' }); },
      val: function () { return cleanVal('glance-bridge-val'); },
      sub: function () { return tileSub('glance-bridge-val'); } },
    { id: 'tides', icon: 'img/icons/icon-river.png',
      label: function () { return tileLabel('glance-river-val', { en: 'Columbia River: Tides', es: 'Río Columbia: Mareas' }); },
      val: function () { return cleanVal('glance-river-val'); },
      sub: function () { return tileSub('glance-river-val'); } },
    { id: 'weather', icon: 'img/icons/icon-alert.png',
      label: function () { return tileLabel('glance-alerts-val', { en: 'Weather alerts', es: 'Alertas del tiempo' }); },
      val: function () { return cleanVal('glance-alerts-val'); },
      sub: function () { return tileSub('glance-alerts-val'); } },
    { id: 'events', icon: 'img/icons/icon-event-pin.png',
      label: function () { return tileLabel('glance-events-val', { en: 'Next event', es: 'Próximo evento' }); },
      val: function () { return cleanVal('glance-events-val'); },
      sub: function () { return tileSub('glance-events-val'); } },
    { id: 'ferry', icon: 'img/icons/icon-ferry.png',
      label: function () { return langCur === 'es' ? 'Próximo ferry' : 'Next ferry'; },
      val: function () {
        var fn = document.getElementById('ferry-next');
        var h = fn ? fn.querySelector('.ferry-next-head') : null;
        var v = h ? h.textContent.trim() : '';
        if (!v || /loading|working out|cargando/i.test(v)) return '';
        return v;
      },
      sub: function () { return 'Westport, OR ↔ Puget Island, WA'; } }
  ];
  var ANSWER_IDS = ANSWERS.map(function (a) { return a.id; });

  /* ----- pins: the GENERIC pin store -----
     The store itself moved OUT of this module in the v5 pass (it now
     lives above the pins module, earlier in this file, as
     window.CCLPins over localStorage 'ccl-pins-v1' — one object,
     { cards, answers }, shared with the Your-pins zone at the top of
     Today). This saver owns only the answers half; the shim below
     keeps the module's original local names wired to the one store. */
  var pinStore = window.CCLPins._store;
  var pins = pinStore.answers;   // the saver's live view of the answers half
  function savePins() { pinStore.answers = pins; window.CCLPins._save(); }
  function isPinned(id) { return pins.indexOf(id) !== -1; }
  function togglePin(id) {
    if (isPinned(id)) pins = pins.filter(function (x) { return x !== id; });
    else pins.push(id);
    savePins();
    paintPins();
    if (saverOpen) renderSaverAnswers();
  }

  /* pin chips in the screensaver card */
  function paintPins() {
    var wrap = document.getElementById('saver-pins');
    if (wrap) {
      wrap.innerHTML = ANSWERS.map(function (a) {
        var on = isPinned(a.id);
        return '<button type="button" class="saver-chip' + (on ? ' on' : '')
          + '" data-saver-chip="' + a.id + '" aria-pressed="' + (on ? 'true' : 'false') + '">'
          + '<img src="' + a.icon + '" alt="" aria-hidden="true">'
          + '<span>' + esc(a.label()) + '</span>'
          + '<span class="saver-chip-state">' + (on
            ? (langCur === 'es' ? 'Fijada' : 'Pinned')
            : (langCur === 'es' ? 'Fijar' : 'Pin')) + '</span></button>';
      }).join('');
    }
  }
  var chipsWrap = document.getElementById('saver-pins');
  if (chipsWrap) chipsWrap.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-saver-chip]');
    if (b) togglePin(b.getAttribute('data-saver-chip'));
  });

  /* v8: NO pin toggles on the glance strip items. The strip used to
     grow a small 📌 button inside each canonical tile (its marquee
     clones hid their copies); Travis, reviewing the preview on his
     phone, called the amber pin disc riding each scrolling item
     ugly and unnecessary. The buttons are gone — originals and
     clones alike carry only icon + label + value — and answer
     pinning lives solely in the chips above (the screensaver card
     on Events & News), writing the same store, feeding the same
     saver stream. */

  /* ----- the photo pool ----- */
  var pool = FALLBACK_POOL, poolIdx = 0, frontIsA = true, fadeToken = 0;
  function escHtml(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function setCaption(p) {
    var credit = document.getElementById('saver-credit');
    if (credit) credit.innerHTML = p.credit
      ? '<span class="saver-credit-name">' + escHtml(p.credit) + '</span>' +
        (p.location ? '<span class="saver-credit-loc">' + escHtml(p.location) + '</span>' : '')
      : '';
    var q = QUIET[quietIdx % QUIET.length];
    var qEl = document.getElementById('saver-quiet');
    if (qEl) qEl.textContent = q ? q[langCur === 'es' ? 'es' : 'en'] : '';
  }
  function showPhoto(idx, instant) {
    if (!pool.length) return;
    /* a real advance (the 16-second tick) — and ONLY that — moves the
       quiet sponsor rotation to its next entry; opens, language flips
       and pool repaints are instant and keep the current entry */
    if (!instant) quietIdx++;
    poolIdx = ((idx % pool.length) + pool.length) % pool.length;
    var p = pool[poolIdx];
    var front = document.getElementById(frontIsA ? 'saver-photo-a' : 'saver-photo-b');
    var back = document.getElementById(frontIsA ? 'saver-photo-b' : 'saver-photo-a');
    fadeToken++;
    if (instant || !back) {
      if (front) { front.style.backgroundImage = 'url("' + p.src + '")'; front.classList.add('is-on'); }
      setCaption(p);
    } else {
      back.style.backgroundImage = 'url("' + p.src + '")';
      back.classList.add('is-on');
      front.classList.remove('is-on');
      frontIsA = !frontIsA;
      /* the credit names the photo you can SEE — it swaps when the
         fade lands, not when it starts */
      var tk = fadeToken;
      setTimeout(function () { if (tk === fadeToken && saverOpen) setCaption(p); }, 2900);
    }
    var next = new Image();
    next.src = pool[(poolIdx + 1) % pool.length].src;
  }
  fetch('data/community-photos.json').then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (d && Array.isArray(d.photos) && d.photos.length) {
        pool = d.photos.filter(function (p) { return p && p.src; });
        if (saverOpen) showPhoto(poolIdx, true);
      }
    }).catch(function () { /* the fallback pool carries the mode */ });

  /* ----- rendering ----- */
  function renderSaverClock() {
    var c = document.getElementById('saver-clock');
    var d = document.getElementById('saver-date');
    var now = new Date();
    var loc = langCur === 'es' ? 'es-US' : 'en-US';
    if (c) c.textContent = new Intl.DateTimeFormat(loc, {
      timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' }).format(now);
    if (d) d.textContent = new Intl.DateTimeFormat(loc, {
      timeZone: 'America/Los_Angeles', weekday: 'long', month: 'long', day: 'numeric' }).format(now);
  }
  /* v6: the pinned answers SCROLL — a slow, continuous right-to-left
     stream across the bottom of the display, built with the main
     glance strip's own technique (a max-content track holding two
     identical sets, animated transform-only to -50%). Same glass
     tiles, same across-the-room type. Exactly one pin — or a visitor
     who asked for reduced motion — gets a static centered row
     instead. The 5-second refresh patches values in place when the
     pin set is unchanged, so the stream never restarts under the
     reader; a changed pin set or language rebuilds it. */
  function saverTile(a) {
    var v = a.val();
    return '<div class="saver-answer">'
      + '<div class="saver-answer-label"><img src="' + a.icon + '" alt="" aria-hidden="true"> ' + esc(a.label()) + '</div>'
      + '<div class="saver-answer-val' + (v && v.length > 56 ? ' xlong' : v && v.length > 24 ? ' long' : '') + '">' + esc(v || '—') + '</div>'
      + (a.sub() ? '<div class="saver-answer-sub">' + esc(a.sub()) + '</div>' : '')
      + '</div>';
  }
  function patchSaverTile(tile, a) {
    var v = a.val();
    var valEl = tile.querySelector('.saver-answer-val');
    if (valEl) {
      valEl.textContent = v || '—';
      valEl.className = 'saver-answer-val' + (v && v.length > 56 ? ' xlong' : v && v.length > 24 ? ' long' : '');
    }
    var s = a.sub();
    var subEl = tile.querySelector('.saver-answer-sub');
    if (subEl && s) subEl.textContent = s;
    else if (subEl && !s) subEl.remove();
    else if (!subEl && s) {
      var d = document.createElement('div');
      d.className = 'saver-answer-sub';
      d.textContent = s;
      tile.appendChild(d);
    }
  }
  /* v98: Screensaver Sponsor slots (Travis, 2026-11-16) — three paid
     invite tiles woven into the scrolling stream, Community Partner, claim route
     sponsor.html#partners (the County Partner route). They sit in the
     gaps AFTER pinned answers, spread as evenly as the pin count
     allows and numbered in scroll order; the gap choice is cyclic, so
     no two sponsor tiles ever sit back to back — not even across the
     loop seam. With only 2 pins, two slots ride (a third could not
     avoid a seam neighbour); the default pin set shows all three.
     The static / reduced-motion row stays sponsor-free: the scroll
     is the product being sold. */
  var SAVER_SPOTS = 3;
  function saverSponsorTile(spot) {
    var es = langCur === 'es';
    return '<a class="saver-answer saver-sponsor" href="sponsor.html#partners" data-saver-sponsor="' + spot + '"'
      + ' aria-label="' + (es ? 'Patrocinador del protector de pantalla · Lugar ' + spot + ' de 3: Disponible'
                              : 'Screensaver Sponsor · Spot ' + spot + ' of 3: Open') + '">'
      + '<div class="saver-answer-label"><img src="img/icons/icon-sponsor.png" alt="" aria-hidden="true"> '
      + (es ? 'Patrocinador del protector de pantalla · Lugar ' + spot + ' de 3'
            : 'Screensaver Sponsor · Spot ' + spot + ' of 3') + '</div>'
      + '<div class="saver-answer-val">' + (es ? 'Tu negocio aquí' : 'Your business here') + '</div>'
      + '<div class="saver-answer-sub">' + (es
          ? 'Socio Comunitario, tu nombre y logo pasando entre las respuestas, en televisores, tabletas y salas de espera de todo el condado. $59/mes o $599/año.'
          : 'Community Partner, your name and logo scrolling between the answers, on TVs, tablets and waiting-room screens all over the county. $59/mo or $599/yr, cancel anytime on monthly.') + '</div>'
      + '<span class="saver-sponsor-cta">' + (es ? 'Reclama este lugar &rarr;' : 'Claim this spot &rarr;') + '</span>'
      + '</a>';
  }
  function saverScrollEntries(shown) {
    var n = shown.length;
    var spots = Math.min(SAVER_SPOTS, n);
    var chosen = [];
    for (var k = 0; k < spots; k++) {
      var g = Math.round((k + 0.5) * n / spots) % n;
      var guard = 0;
      while (chosen.indexOf(g) >= 0 && guard < n) { g = (g + 1) % n; guard++; }
      chosen.push(g);
    }
    chosen.sort(function (x, y) { return x - y; });
    var gaps = {};
    chosen.forEach(function (g, idx) { gaps[g] = idx + 1; });
    var entries = [];
    shown.forEach(function (a, i) {
      entries.push({ a: a });
      if (gaps[i]) entries.push({ s: gaps[i] });
    });
    return entries;
  }
  function renderSaverAnswers() {
    var wrap = document.getElementById('saver-answers');
    if (!wrap) return;
    var shown = ANSWERS.filter(function (a) { return isPinned(a.id); });
    if (!shown.length) {
      wrap.dataset.sig = '';
      wrap.classList.remove('scrolling');
      wrap.classList.add('is-static');
      wrap.innerHTML = '<div class="saver-answer saver-answer-none"><div class="saver-answer-val">'
        + (langCur === 'es' ? 'Sin respuestas fijadas' : 'No answers pinned') + '</div>'
        + '<div class="saver-answer-sub">'
        + (langCur === 'es' ? 'Fija las tuyas desde la pestaña Eventos y noticias' : 'Pin yours from the Events &amp; News tab') + '</div></div>';
      return;
    }
    var sig = shown.map(function (a) { return a.id; }).join(',') + '|' + langCur;
    var reduced = false;
    try { reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { /* assume motion ok */ }
    if (shown.length < 2 || reduced) {
      if (wrap.dataset.sig === sig && wrap.classList.contains('is-static')) {
        var tiles = wrap.querySelectorAll('.saver-answer');
        shown.forEach(function (a, i) { if (tiles[i]) patchSaverTile(tiles[i], a); });
        return;
      }
      wrap.dataset.sig = sig;
      wrap.classList.remove('scrolling');
      wrap.classList.add('is-static');
      wrap.innerHTML = shown.map(saverTile).join('');
      return;
    }
    if (wrap.dataset.sig === sig && wrap.classList.contains('scrolling')) {
      var all = wrap.querySelectorAll('.saver-answer:not(.saver-sponsor)');
      all.forEach(function (tile, i) { patchSaverTile(tile, shown[i % shown.length]); });
      return;
    }
    wrap.dataset.sig = sig;
    wrap.classList.remove('is-static');
    wrap.classList.add('scrolling');
    var entries = saverScrollEntries(shown);
    var set = entries.map(function (e) { return e.a ? saverTile(e.a) : saverSponsorTile(e.s); }).join('');
    var setHidden = set.replace(/data-saver-sponsor="/g, 'tabindex="-1" data-saver-sponsor="');
    /* v7: the tiles are parade-scale now (~41vw wide, 82vw on phones),
       so the loop is timed by TRACK WIDTH, not answer count — a constant
       ~25px/s drift, the same stately pace v6 had, at any screen size.
       (v6's flat 13s-per-answer would drag the wide tiles past at
       ~60px/s on a TV.) One set passing = setW / 25 seconds. */
    var vwSaver = window.innerWidth || 1200;
    var tileWSaver = vwSaver <= 640 ? vwSaver * 0.82 : Math.min(820, vwSaver * 0.41);
    var dur = Math.max(30, Math.round(entries.length * (tileWSaver + 20) / 25));
    wrap.innerHTML = '<div class="saver-scroll-viewport"><div class="saver-scroll-track" style="animation-duration:' + dur + 's">'
      + '<div class="saver-scroll-set">' + set + '</div>'
      + '<div class="saver-scroll-set" aria-hidden="true">' + setHidden + '</div>'
      + '</div></div>';
  }

  /* ----- open / close: unattended, gestureless-tolerant ----- */
  var saverOpen = false, saverTimer = null, saverWake = null;
  var shownAt = 0, tickCount = 0;
  function saverTick() {
    if (!saverOpen) return;
    renderSaverClock();
    tickCount++;
    if (typeof document !== 'undefined' && document.hidden) { shownAt = Date.now(); return; }
    if (tickCount % 5 === 0) renderSaverAnswers();          // answers re-read every 5s
    if (Date.now() - shownAt >= PHOTO_MS) { shownAt = Date.now(); showPhoto(poolIdx + 1, false); }
  }
  function openSaver() {
    if (saverOpen) return;
    saverOpen = true;
    overlay.hidden = false;
    document.body.classList.add('saver-on');
    shownAt = Date.now(); tickCount = 0;
    renderSaverClock();
    renderSaverAnswers();
    showPhoto(poolIdx, true);
    saverTimer = setInterval(saverTick, 1000);
    var hint = document.getElementById('saver-exit-hint');
    if (hint) {
      hint.classList.remove('dim');
      setTimeout(function () { if (saverOpen) hint.classList.add('dim'); }, 5000);
    }
    try {
      var de = document.documentElement;
      if (de && de.requestFullscreen) { var pr = de.requestFullscreen(); if (pr && pr.catch) pr.catch(function () {}); }
    } catch (e) { /* fullscreen is a nicety, never a requirement — and without a gesture (a ?display=1 TV bookmark) the browser may simply decline */ }
    try {
      if (navigator.wakeLock && navigator.wakeLock.request) {
        navigator.wakeLock.request('screen').then(function (w) {
          if (saverOpen) saverWake = w;
          else if (w && w.release) w.release();
        }).catch(function () {});
      }
    } catch (e) { /* the saver runs fine without a wake lock */ }
  }
  function closeSaver() {
    if (!saverOpen) return;
    saverOpen = false;
    if (saverTimer) { clearInterval(saverTimer); saverTimer = null; }
    overlay.hidden = true;
    document.body.classList.remove('saver-on');
    try { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen(); } catch (e) {}
    try { if (saverWake && saverWake.release) saverWake.release(); } catch (e) {}
    saverWake = null;
  }
  ['saver-btn', 'saver-start-btn'].forEach(function (id) {
    var b = document.getElementById(id);
    if (b) b.addEventListener('click', openSaver);
  });
  var exitBtn = document.getElementById('saver-exit');
  if (exitBtn) exitBtn.addEventListener('click', function (ev) {
    if (ev && ev.stopPropagation) ev.stopPropagation();
    closeSaver();
  });
  overlay.addEventListener('click', function () { if (saverOpen) closeSaver(); });
  document.addEventListener('keydown', function (ev) {
    if (!saverOpen) return;
    var t = ev.target;
    if (t && /INPUT|TEXTAREA|SELECT/.test(t.tagName || '')) return;
    closeSaver();
  });

  /* v57: the photo block is two plain links now (the mailto button +
     the quick form) — the on-page gate that watched the old fake
     form's fields is gone with the form itself. Submissions still
     pass the human review gate before joining the pool. */

  /* another writer (the Your-pins zone) can change the shared store —
     keep this module's view of the answers half in sync, and expose
     the opener for the drawer's screensaver entry */
  document.addEventListener('ccl-pins-changed', function () {
    pins = pinStore.answers;
    paintPins();
    if (saverOpen) renderSaverAnswers();
  });
  window.CCLOpenSaver = openSaver;

  paintPins();

  /* language flips re-render the saver's own chrome (same wrap pattern
     as the schools board and the tide glance) */
  var langSetSaverPrev = langSet;
  langSet = function (lang) {
    langSetSaverPrev(lang);
    paintPins();
    if (saverOpen) { renderSaverClock(); renderSaverAnswers(); showPhoto(poolIdx, true); }
  };

  /* a TV / office screen can bookmark straight into the mode */
  try {
    if (new URLSearchParams(window.location.search).get('display') === '1') {
      setTimeout(openSaver, 350);
    }
  } catch (e) { /* no query string — the buttons still work */ }
})();

/* ============================================================
   LOCAL SERVICES DIRECTORY — category filter (micro-business
   tier, business plan §6 addendum, 2026-11-05). The rows are
   static HTML in Events & News; this only shows/hides them.
   Empty categories get a per-category honest empty state
   (EN/ES, re-rendered on the language toggle via the same
   langSet wrap the saver module uses). No data is fetched and
   no listing is ever created here — listings arrive by hand
   after the request-form review, like sponsors.
   ============================================================ */
(function () {
  var wrap = document.getElementById('dir-filters');
  var list = document.getElementById('dir-list');
  var emptyEl = document.getElementById('dir-empty');
  if (!wrap || !list || !emptyEl) return;

  var EMPTY = {
    childcare: {
      en: 'No child care listings yet, the first sitter, nanny or family daycare to join is listed free.',
      es: 'Aún no hay anuncios de cuidado infantil, la primera niñera o guardería familiar que se sume aparece gratis.'
    },
    cleaning: {
      en: 'No cleaners listed yet. Make houses shine anywhere in this county? This is your spot, free.',
      es: 'Aún no hay servicios de limpieza. ¿Dejas las casas brillando en este condado? Este es tu lugar, gratis.'
    },
    handyman: {
      en: 'No handymen or repair folks yet, the first listing here is free.',
      es: 'Aún no hay manitas ni reparadores, el primer anuncio aquí es gratis.'
    },
    pets: {
      en: 'No pet sitters or groomers yet. Walk dogs or board cats around here? Claim the first spot, free.',
      es: 'Aún no hay cuidadores de mascotas. ¿Paseas perros o cuidas gatos por aquí? Reclama el primer lugar, gratis.'
    },
    yard: {
      en: 'No yard & garden listings yet, mowing, pruning, brush hauling. First one in is free.',
      es: 'Aún no hay anuncios de patio y jardín, cortar el césped, podar, retirar ramas. El primero entra gratis.'
    },
    tutoring: {
      en: 'No tutors listed yet. Math help, reading help, test prep, the first listing is free.',
      es: 'Aún no hay tutores. Ayuda con matemáticas, lectura, preparación de exámenes, el primer anuncio es gratis.'
    },
    moving: {
      en: 'No movers or haulers yet. Got a truck and a strong back? Be the first, free.',
      es: 'Aún no hay mudanzas ni fletes. ¿Tienes una camioneta y una espalda fuerte? Sé el primero, gratis.'
    },
    other: {
      en: 'Nothing else here yet, listings are free.',
      es: 'Nada más por aquí todavía, los anuncios son gratis.'
    },
    freehelp: {
      en: 'No free-help listings yet, churches with free food nights, free support services, neighbours helping neighbours. Know one? Add it with the form above, it is free, like everything on this shelf.',
      es: 'Aún no hay anuncios de ayuda gratuita, iglesias con cenas gratuitas, servicios de apoyo sin costo, vecinos ayudando a vecinos. ¿Conoces uno? Agrégalo con el formulario de arriba, es gratis, como todo en este estante.'
    },
    dining: {
      en: 'No places to eat or drink listed yet, the first cafe, kitchen or taproom to join is listed free.',
      es: 'Aún no hay lugares para comer o beber, el primer café o restaurante que se sume aparece gratis.'
    },
    shops: {
      en: 'No shops listed yet, the first store to join is listed free.',
      es: 'Aún no hay tiendas, la primera que se sume aparece gratis.'
    },
    stay: {
      en: 'No places to stay listed yet, the first inn, B&B or camp to join is listed free.',
      es: 'Aún no hay hospedaje, el primero que se sume aparece gratis.'
    },
    auto: {
      en: 'No auto services listed yet, parts, repair or fuel, the first listing is free.',
      es: 'Aún no hay servicios de autos, el primer anuncio es gratis.'
    },
    pro: {
      en: 'No professional services listed yet, the first listing is free.',
      es: 'Aún no hay servicios profesionales, el primer anuncio es gratis.'
    }
  };

  var cur = 'all';
  function renderDir() {
    var shown = 0;
    list.querySelectorAll('.dir-item').forEach(function (item) {
      var cat = item.getAttribute('data-dircat');
      var show = cur === 'all' || cat === cur;
      item.hidden = !show;
      if (show) shown++;
    });
    if (shown === 0 && EMPTY[cur]) {
      emptyEl.textContent = EMPTY[cur][langCur === 'es' ? 'es' : 'en'];
      emptyEl.hidden = false;
    } else {
      emptyEl.hidden = true;
    }
    applyCap();
  }

  wrap.querySelectorAll('.dir-chip').forEach(function (btn) {
    btn.addEventListener('click', function () {
      wrap.querySelectorAll('.dir-chip').forEach(function (x) {
        x.classList.remove('active');
        x.setAttribute('aria-pressed', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-pressed', 'true');
      cur = btn.getAttribute('data-dirfilter') || 'all';
      var chipTop = wrap.getBoundingClientRect().top;
      renderDir();
      /* Keep the category chips where the reader tapped them: filtering shrinks the list below, which used to yank the page and lose their place (Travis, Dec 21 2026). */
      window.scrollBy(0, wrap.getBoundingClientRect().top - chipTop);
    });
  });

  /* LIST CAP (Travis, 2026-11-21 — the Tillamook treatment): in the
     unfiltered "all" view the directory shows the founding entries
     plus the first 6 regular listings; the rest sit behind a See
     more / See less toggle (expand in place). VISUAL ONLY: capping
     toggles a .cap-off class, never the hidden attribute, so the
     category filter above and the map's pin sync (which keys off
     hidden) keep covering the FULL set — and the moment a category
     chip is picked, the cap lifts and every match shows. A map pin
     tap on a capped row (the pin handler adds .dir-flash) expands
     the list so the row can be flashed and seen. */
  var capOpen = false;
  var capWrap = document.createElement('div');
  capWrap.className = 'cev-more-wrap';
  var capBtn = document.createElement('button');
  capBtn.type = 'button';
  capBtn.className = 'cev-more';
  capWrap.appendChild(capBtn);
  list.after(capWrap);
  capBtn.addEventListener('click', function () {
    capOpen = !capOpen;
    applyCap();
    /* Collapsing from the bottom of the expanded list would strand
       the reader at the foot of the page (Travis, 2026-11-21):
       ride back up to the top of the services card. Expanding
       never moves the scroll position. */
    if (!capOpen) {
      var card = document.getElementById('services-card');
      if (card) {
        try { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
        catch (e) { try { card.scrollIntoView(); } catch (e2) { /* no scroll */ } }
      }
    }
  });
  function applyCap() {
    var items = list.querySelectorAll('.dir-item');
    var regular = 0, capped = 0;
    items.forEach(function (item) {
      var off = false;
      if (cur === 'all' && !capOpen && !item.classList.contains('dir-founding')) {
        regular++;
        if (regular > 6) off = true;
      }
      item.classList.toggle('cap-off', off);
      if (off) capped++;
    });
    capWrap.hidden = !(cur === 'all' && (capped > 0 || capOpen));
    capBtn.setAttribute('aria-expanded', capOpen ? 'true' : 'false');
    var es = (typeof langCur !== 'undefined' && langCur === 'es');
    capBtn.innerHTML = capOpen
      ? (es ? 'Ver menos' : 'See less')
      : (es ? 'Ver más <span class="cev-more-n">(' + capped + ' más)</span>'
            : 'See more <span class="cev-more-n">(' + capped + ' more)</span>');
  }
  if (window.MutationObserver) {
    var capMo = new MutationObserver(function (muts) {
      muts.forEach(function (m) {
        if (m.target.classList.contains('dir-flash') && m.target.classList.contains('cap-off')) {
          capOpen = true;
          applyCap();
          try { m.target.scrollIntoView({ block: 'nearest' }); } catch (e) { /* older browser */ }
        }
      });
    });
    list.querySelectorAll('.dir-item').forEach(function (item) {
      capMo.observe(item, { attributes: true, attributeFilter: ['class'] });
    });
  }

  renderDir();

  /* language flips re-render the JS-owned empty state (same wrap
     pattern as the schools board, the tide glance and the saver) */
  var langSetDirPrev = langSet;
  langSet = function (lang) {
    langSetDirPrev(lang);
    renderDir();
  };
})();

/* ---------- Community Help entry cards: See more pull-downs (2026-11-14) ----------
   In the Help view each entry is now its own little card; entries whose
   description runs long keep it behind the same double-chevron pull-down
   as the incident cards (labels from alertToggleLabel, EN/ES), while
   short entries simply show everything. One delegated listener covers
   every toggle in the view; the langSet wrap re-bakes the labels on a
   language flip, mirroring the incidents wrap. */
(function () {
  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('#view-help .dir-toggle') : null;
    if (!btn) return;
    var item = btn.closest('.dir-item');
    if (!item) return;
    var open = item.classList.toggle('open');
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    var lbl = btn.querySelector('.dir-toggle-label');
    if (lbl) lbl.textContent = alertToggleLabel(open);
  });
  var langSetHelpPrev = langSet;
  langSet = function (lang) {
    langSetHelpPrev(lang);
    document.querySelectorAll('#view-help .dir-item').forEach(function (item) {
      var lbl = item.querySelector('.dir-toggle-label');
      if (lbl) lbl.textContent = alertToggleLabel(item.classList.contains('open'));
    });
  };
})();

/* ---------- Community Help LIST CAPS (Travis, 2026-11-21 — the
   Tillamook treatment, same rule as the directory cap above): each
   Help list shows its first 6 entries; any beyond that sit behind a
   See more / See less toggle that expands in place. Lists at or
   under 6 entries are untouched and get no toggle. Visual only —
   entries are hidden with the .cap-off class, and each entry's own
   description pull-down keeps working either way. ---------- */
(function () {
  var CAP = 6;
  var reapply = [];
  document.querySelectorAll('#view-help .dir-list').forEach(function (list) {
    var items = Array.prototype.slice.call(list.querySelectorAll('.dir-item'));
    if (items.length <= CAP) return;
    var open = false;
    var wrap = document.createElement('div');
    wrap.className = 'cev-more-wrap';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cev-more';
    wrap.appendChild(btn);
    list.after(wrap);
    function apply() {
      var capped = 0;
      items.forEach(function (item, i) {
        var off = !open && i >= CAP;
        item.classList.toggle('cap-off', off);
        if (off) capped++;
      });
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      var es = (typeof langCur !== 'undefined' && langCur === 'es');
      btn.innerHTML = open
        ? (es ? 'Ver menos' : 'See less')
        : (es ? 'Ver más <span class="cev-more-n">(' + capped + ' más)</span>'
              : 'See more <span class="cev-more-n">(' + capped + ' more)</span>');
    }
    btn.addEventListener('click', function () {
      open = !open;
      apply();
      /* Same scroll trap as the directory cap: collapsing from the
         bottom strands the reader at the foot of the page — ride
         back up to this list's card heading (Travis, 2026-11-21).
         Expanding never moves the scroll position. */
      if (!open) {
        var card = list.closest('section.card') || list;
        try { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
        catch (e) { try { card.scrollIntoView(); } catch (e2) { /* no scroll */ } }
      }
    });
    apply();
    reapply.push(apply);
  });
  if (reapply.length) {
    var langSetCapPrev = langSet;
    langSet = function (lang) {
      langSetCapPrev(lang);
      reapply.forEach(function (f) { f(); });
    };
  }
})();

/* ---------- v55: founding house cells live in the flow ----------
   The v6 phone mover is retired: the founding panel is now the three
   sponsor spots themselves, and its two old house cells — County
   Watch and the nonprofit notice — are static residents of Today's
   flow at every width, sitting exactly where the mover used to carry
   them on phones (County Watch just before Tonight & Tomorrow, the
   nonprofit notice just before the County Briefing), carrying the
   .in-flow styling permanently. Moved in the HTML, never duplicated,
   ids and links unchanged. */

/* ---------- your commute: typical drive times (v9, 2026-11-05) ----------
   Travis's last pre-ship addition: one card at the top of Travel —
   right above the roads card and its My Route strip — answering
   "how long's the drive?" for a pickable county town → a pickable
   destination. St. Helens → St. Johns is the default pair, the one
   he named. Routing is the free OSRM public service, fetched live
   by the page itself (keyless, no fetcher involvement).
   HONESTY (binding): OSRM drives the route at posted speeds in
   free-flow conditions — the number is a TYPICAL drive, never a
   live-traffic reading, and the card says so in both languages
   ("Typical drive — no live traffic" / "Tiempo típico — sin
   tráfico en vivo") directly under the answer.
   Picks persist in localStorage ccl-commute-v1, and the last good
   result per town pair is cached in the same store: a failed fetch
   shows the cached reading with its own checked time instead of an
   error, and only a pair with no cache at all shows the plain
   couldn't-load line. Recomputed when the picks change, when the
   Travel view opens (skipping a fetch whose cache is under five
   minutes old), and once at load so a pinned copy on Today is
   never stuck on the loading line. */
(function () {
  var DRIVE_KEY = 'ccl-commute-v1';
  var FROM = [
    { name: 'St. Helens', lat: 45.8597, lon: -122.8390 },
    { name: 'Scappoose', lat: 45.7407, lon: -122.8776 },
    { name: 'Columbia City', lat: 45.8901, lon: -122.8110 },
    { name: 'Rainier', lat: 46.0896, lon: -122.9367 },
    { name: 'Clatskanie', lat: 46.1033, lon: -123.2043 },
    { name: 'Vernonia', lat: 45.8595, lon: -123.1901 }
  ];
  var TO = [
    { name: 'St. Johns', es: 'St. Johns', lat: 45.5899, lon: -122.7543 },
    { name: 'Downtown Portland', es: 'Centro de Portland', lat: 45.5152, lon: -122.6784 },
    { name: 'Longview', es: 'Longview', lat: 46.1386, lon: -122.9544 }
  ];
  var TXT = {
    en: { checking: 'Working out the drive…', checked: 'Checked', via: 'via', min: 'min', hr: 'hr', fail: "Couldn't load the drive time, try again in a bit" },
    es: { checking: 'Calculando el viaje…', checked: 'Consultado', via: 'por', min: 'min', hr: 'h', fail: 'No se pudo cargar el tiempo de manejo, inténtalo de nuevo en un rato' }
  };
  var store = { from: 'St. Helens', to: 'St. Johns', cache: {} };
  try {
    var saved = JSON.parse(window.localStorage.getItem(DRIVE_KEY) || 'null');
    if (saved) {
      if (FROM.some(function (t) { return t.name === saved.from; })) store.from = saved.from;
      if (TO.some(function (t) { return t.name === saved.to; })) store.to = saved.to;
      if (saved.cache && typeof saved.cache === 'object') store.cache = saved.cache;
    }
  } catch (e) { /* storage blocked — the defaults still apply */ }
  function save() { try { window.localStorage.setItem(DRIVE_KEY, JSON.stringify(store)); } catch (e) { /* non-fatal */ } }
  function pairKey() { return store.from + '>' + store.to; }
  function T() { return TXT[langCur === 'es' ? 'es' : 'en']; }
  function escTxt(s) { return (typeof esc === 'function') ? esc(s) : s; }

  var lastState = { kind: 'checking', entry: null };
  var fetching = false;

  function fmtDur(sec) {
    var mins = Math.max(1, Math.round(sec / 60));
    if (mins < 60) return '≈ ' + mins + ' ' + T().min;
    var h = Math.floor(mins / 60), r = mins % 60;
    return '≈ ' + h + ' ' + T().hr + (r ? ' ' + r + ' ' + T().min : '');
  }
  function fmtMi(m) {
    var mi = m / 1609.344;
    return (mi >= 10 ? String(Math.round(mi)) : mi.toFixed(1)) + ' mi';
  }
  function fmtAt(at) {
    try { return new Date(at).toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' }); }
    catch (e) { return ''; }
  }
  function renderChips() {
    var fb = document.getElementById('drive-from-chips');
    var tb = document.getElementById('drive-to-chips');
    if (fb) {
      fb.innerHTML = FROM.map(function (t) {
        return '<button class="drive-chip' + (t.name === store.from ? ' active' : '') + '" type="button" data-drive-from="' + t.name + '" aria-pressed="' + (t.name === store.from) + '">' + t.name + '</button>';
      }).join('');
      fb.querySelectorAll('[data-drive-from]').forEach(function (b) {
        b.addEventListener('click', function () {
          var v = b.getAttribute('data-drive-from');
          if (store.from === v) return;
          store.from = v; save(); renderChips(); refresh(true);
        });
      });
    }
    if (tb) {
      tb.innerHTML = TO.map(function (t) {
        var label = langCur === 'es' ? t.es : t.name;
        return '<button class="drive-chip' + (t.name === store.to ? ' active' : '') + '" type="button" data-drive-to="' + t.name + '" aria-pressed="' + (t.name === store.to) + '">' + label + '</button>';
      }).join('');
      tb.querySelectorAll('[data-drive-to]').forEach(function (b) {
        b.addEventListener('click', function () {
          var v = b.getAttribute('data-drive-to');
          if (store.to === v) return;
          store.to = v; save(); renderChips(); refresh(true);
        });
      });
    }
  }
  function renderBody() {
    var body = document.getElementById('drive-body');
    if (!body) return;
    if (lastState.kind === 'ok' && lastState.entry) {
      var e = lastState.entry;
      var sub = fmtMi(e.m) + (e.via ? ' · ' + T().via + ' ' + escTxt(e.via) : '');
      body.innerHTML = '<div class="drive-big">' + fmtDur(e.sec) + '</div>'
        + '<div class="drive-sub">' + sub + '</div>'
        + '<div class="drive-checked">' + T().checked + ' ' + fmtAt(e.at) + '</div>';
    } else if (lastState.kind === 'fail') {
      body.innerHTML = '<p class="drive-fail">' + T().fail + '</p>';
    } else {
      body.innerHTML = '<p class="loading">' + T().checking + '</p>';
    }
  }
  function refresh(force) {
    var key = pairKey();
    var hit = store.cache[key];
    if (!force && hit && (Date.now() - hit.at) < 5 * 60 * 1000) {
      lastState = { kind: 'ok', entry: hit }; renderBody(); return;
    }
    if (hit) { lastState = { kind: 'ok', entry: hit }; renderBody(); }
    else if (lastState.kind !== 'ok') { lastState = { kind: 'checking', entry: null }; renderBody(); }
    if (fetching) return;
    var f = FROM.filter(function (t) { return t.name === store.from; })[0] || FROM[0];
    var t = TO.filter(function (x) { return x.name === store.to; })[0] || TO[0];
    fetching = true;
    var url = 'https://router.project-osrm.org/route/v1/driving/' + f.lon + ',' + f.lat + ';' + t.lon + ',' + t.lat + '?overview=false&steps=true';
    fetch(url).then(function (r) { return r.json(); }).then(function (d) {
      fetching = false;
      var rt = d && d.routes && d.routes[0];
      if (!rt || typeof rt.duration !== 'number') throw new Error('no route');
      var summary = (rt.legs && rt.legs[0] && rt.legs[0].summary) || '';
      var entry = { sec: rt.duration, m: rt.distance, via: summary.split(',')[0].trim(), at: Date.now() };
      store.cache[key] = entry; save();
      if (pairKey() === key) { lastState = { kind: 'ok', entry: entry }; renderBody(); }
      else refresh(true); // the picks moved mid-flight — chase the new pair
    }).catch(function () {
      fetching = false;
      if (pairKey() !== key) { refresh(true); return; }
      var c = store.cache[key];
      if (c) lastState = { kind: 'ok', entry: c };
      else lastState = { kind: 'fail', entry: null };
      renderBody();
    });
  }

  renderChips();
  refresh(false);
  /* Recompute when the Travel view opens (same wrap discipline as
     the langSet wraps: the original function runs first, untouched). */
  if (typeof cclShowView === 'function') {
    var prevShow = cclShowView;
    cclShowView = function (name) { prevShow(name); if (name === 'travel') refresh(false); };
  }
  if (typeof langSet === 'function') {
    var prevLang = langSet;
    langSet = function (lang) { prevLang(lang); renderChips(); renderBody(); };
  }
})();

/* ============================================================
   v45 — LOCAL SERVICES DIRECTORY MAP (2026-11-08).
   A small Leaflet map inside the services card: one pin per
   listed business, read from the dir-item articles themselves
   (data-lat / data-lng in the markup — no data file; listings
   are added by hand after review, like sponsors). Built lazily
   the first time the Events & News view opens (the card lives
   in a hidden view; Leaflet needs a sized container), kept in
   step with the category filter by watching the rows' hidden
   state. Tapping a pin names the business and flashes its row.
   ============================================================ */
(function () {
  var el = document.getElementById('dir-map');
  if (!el) return;
  var map = null;
  function rows() {
    return Array.prototype.slice.call(
      document.querySelectorAll('#dir-list .dir-item[data-lat][data-lng]'));
  }
  function pinIcon() {
    return L.divIcon({
      className: 'dir-pin',
      html: '<span class="dir-pin-dot"></span>',
      iconSize: [22, 22], iconAnchor: [11, 11]
    });
  }
  function bizName(item) {
    var h = item.querySelector('h3');
    if (!h) return 'Local business';
    var c = h.cloneNode(true);
    var badge = c.querySelector('.dir-badge');
    if (badge) badge.remove();
    return c.textContent.trim();
  }
  function syncPins() {
    if (!map) return;
    rows().forEach(function (item) {
      var m = item._dirMarker;
      if (!m) return;
      if (item.hidden) { if (map.hasLayer(m)) map.removeLayer(m); }
      else if (!map.hasLayer(m)) m.addTo(map);
    });
  }
  function build() {
    if (map) return;
    if (typeof L === 'undefined') { el.style.display = 'none'; var h = document.querySelector('.dir-map-hint'); if (h) h.style.display = 'none'; return; }
    map = L.map('dir-map', { scrollWheelZoom: false }).setView([46.02, -122.98], 10);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors', maxZoom: 18
    }).addTo(map);
    var pts = [];
    rows().forEach(function (item) {
      var lat = parseFloat(item.getAttribute('data-lat'));
      var lng = parseFloat(item.getAttribute('data-lng'));
      if (!isFinite(lat) || !isFinite(lng)) return;
      var metaEl = item.querySelector('.dir-meta');
      var m = L.marker([lat, lng], { icon: pinIcon() }).addTo(map);
      m.bindPopup('<div class="dirpop"><div class="dirpop-name">' +
        bizName(item) + '</div>' +
        (metaEl ? '<div class="dirpop-meta">' + metaEl.textContent.trim() + '</div>' : '') +
        '</div>');
      m.on('click', function () {
        try { item.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { /* older browser */ }
        item.classList.remove('dir-flash');
        void item.offsetWidth;
        item.classList.add('dir-flash');
      });
      item._dirMarker = m;
      pts.push([lat, lng]);
    });
    if (pts.length === 1) { map.setView(pts[0], 14); map._dirPoint = pts[0]; }
    else if (pts.length > 1) { map._dirBounds = L.latLngBounds(pts).pad(0.15); map.fitBounds(map._dirBounds); }
    else map.setView([46.02, -122.98], 10);
    syncPins();
    setTimeout(function () { try { map.invalidateSize(); } catch (e) {} }, 250);
  }
  if (window.MutationObserver) {
    var mo = new MutationObserver(syncPins);
    rows().forEach(function (item) {
      mo.observe(item, { attributes: true, attributeFilter: ['hidden'] });
    });
  }
  if (typeof cclShowView === 'function') {
    var prevShow = cclShowView;
    cclShowView = function (name) {
      prevShow(name);
      if (name === 'travel' || name === 'more') {
        var wasBuilt = !!map;
        setTimeout(function () {
          build();
          if (map) { try { map.invalidateSize(); } catch (e) {} }
          if (map) { /* refit every switch: desktop two-col layout can
               resize the container after first build, leaving world zoom */
            /* First build happens mid-slide, when Leaflet can measure
               a hidden/animating container and the fitBounds lands at
               world zoom (Travis, 2026-11-21: the services map opened
               "out of orbit"). Once the slide has settled, size again
               and re-apply the stored fit — the same settle treatment
               the main map's switch hook gets (item 4v hookDelay). */
            setTimeout(function () {
              try {
                map.invalidateSize();
                if (map._dirBounds) map.fitBounds(map._dirBounds);
                else if (map._dirPoint) map.setView(map._dirPoint, 14);
              } catch (e) {}
            }, 900);
          }
        }, 60);
      }
    };
  }
  if (typeof cclViewCur !== 'undefined' && (cclViewCur === 'travel' || cclViewCur === 'more')) {
    setTimeout(build, 400);
  }
})();

/* ---------- REFINEMENTS BATCH 1 (v61): town info + emergency view ---------- */
async function townFillForecast(town) {
  const el = $('town-forecast');
  if (!el) return;
  try {
    if (!forecastUrlCache[town.name]) {
      const pts = await getJSON('https://api.weather.gov/points/'
        + town.lat + ',' + town.lon);
      forecastUrlCache[town.name] = pts.properties.forecast;
    }
    const fc = await getJSON(forecastUrlCache[town.name]);
    const p = fc && fc.properties && fc.properties.periods && fc.properties.periods[0];
    if (!p) throw new Error('no period');
    el.textContent = '🌤️ ' + town.name + ', ' + p.name + ': ' + p.shortForecast
      + ', ' + p.temperature + '°' + p.temperatureUnit + '.';
  } catch (e) {
    el.textContent = '🌤️ Forecast for ' + town.name
      + ' is on the Outdoors tab, the weather service did not answer just now.';
  }
}
async function townFillRiver() {
  const el = $('town-river');
  if (!el) return;
  try {
    const d = await getJSON(USGS_IV_URL);
    const parts = [];
    (d.value.timeSeries || []).forEach(ts => {
      const code = ts.sourceInfo && ts.sourceInfo.siteCode
        && ts.sourceInfo.siteCode[0] && ts.sourceInfo.siteCode[0].value;
      const varc = ts.variable && ts.variable.variableCode
        && ts.variable.variableCode[0] && ts.variable.variableCode[0].value;
      const g = GAUGES.find(x => x.site === code);
      if (!g || varc !== '00065') return;
      const vals = ts.values && ts.values[0] && ts.values[0].value;
      if (!vals || !vals.length) return;
      const v = parseFloat(vals[vals.length - 1].value);
      if (isFinite(v)) parts.push(g.label.replace(' River', '') + ' ' + v.toFixed(2) + ' ft');
    });
    el.textContent = parts.length
      ? '🌊 Rivers right now: ' + parts.join(' · ') + ', flood stages on the Outdoors tab.'
      : '🌊 River gauges did not answer just now, full levels on the Outdoors tab.';
  } catch (e) {
    el.textContent = '🌊 River gauges did not answer just now, full levels on the Outdoors tab.';
  }
}

let emMap = null, emStarted = false, emCoordsWired = false;
function initEmergency() {
  emWireCoords();
  if (!emStarted) { emStarted = true; emLoadStatus(); }
  if (typeof L === 'undefined') return;
  const el = document.getElementById('em-map');
  if (!el) return;
  if (!emMap) {
    emMap = L.map('em-map', { scrollWheelZoom: false }).setView([46.02, -122.98], 10);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18, attribution: '© OpenStreetMap contributors'
    }).addTo(emMap);
    emPlotRoads();
  } else {
    setTimeout(() => { try { emMap.invalidateSize(); } catch (e) { /* map mid-boot */ } }, 80);
  }
}
async function emPlotRoads() {
  try {
    const d = await getJSON('data/roads.json');
    let n = 0;
    (d.incidents || []).forEach(i => {
      if (i.lat == null || i.lon == null || !inBox(i.lat, i.lon)) return;
      n++;
      L.circleMarker([i.lat, i.lon], { radius: 7, color: '#8a3c07',
        fillColor: '#e8760a', fillOpacity: 0.85, weight: 2 }).addTo(emMap)
        .bindPopup('<strong>' + esc(i.title || 'Road incident') + '</strong>'
          + (i.place ? '<br>' + esc(i.place) : '')
          + (i.impact ? '<br>' + esc(i.impact) : ''));
    });
    const u = $('em-map-updated');
    if (u) u.textContent = n + ' incidents in the county snapshot';
    if (n === 0 && emMap) { /* still a useful map: county view stands */ }
  } catch (e) { /* snapshot unreachable — the map itself still renders */ }
}
async function emLoadStatus() {
  const set = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };
  try {
    const a = await getJSON(NWS_ALERTS_URL);
    const f = (a && a.features) || [];
    set('em-row-alerts', f.length
      ? f.length + ' active, ' + ((f[0].properties && f[0].properties.event) || 'weather alert')
      : 'No active weather alerts for the county.');
  } catch (e) { set('em-row-alerts', 'Weather service did not answer, open the card for the latest.'); }
  try {
    const d = await getJSON('data/roads.json');
    const inc = (d.incidents || []).filter(i => i.lat != null && inBox(i.lat, i.lon));
    const b = d.bridge || {};
    set('em-row-roads', inc.length + ' road incidents in the county snapshot'
      + (b.name ? ' · ' + b.name + ': ' + (b.status || 'see card') : '')
      + (d.fetched_at ? ' · snapshot ' + d.fetched_at.slice(0, 16).replace('T', ' ') + 'Z' : '') + '.');
  } catch (e) { set('em-row-roads', 'Road snapshot did not load, open the card for the latest.'); }
  try {
    const d = await getJSON(USGS_IV_URL);
    const parts = [];
    (d.value.timeSeries || []).forEach(ts => {
      const code = ts.sourceInfo && ts.sourceInfo.siteCode
        && ts.sourceInfo.siteCode[0] && ts.sourceInfo.siteCode[0].value;
      const varc = ts.variable && ts.variable.variableCode
        && ts.variable.variableCode[0] && ts.variable.variableCode[0].value;
      const g = GAUGES.find(x => x.site === code);
      if (!g || varc !== '00065') return;
      const vals = ts.values && ts.values[0] && ts.values[0].value;
      if (!vals || !vals.length) return;
      const v = parseFloat(vals[vals.length - 1].value);
      if (isFinite(v)) parts.push(g.label.replace(' River', '') + ' ' + v.toFixed(2) + ' ft');
    });
    set('em-row-rivers', parts.length ? parts.join(' · ') + '.' : 'Gauges quiet, open the card for levels.');
  } catch (e) { set('em-row-rivers', 'Gauges did not answer, open the card for levels.'); }
  try {
    const d = await getJSON('data/schools.json');
    const rep = (d.districts || []).filter(x => x.status && x.status !== 'no_report');
    set('em-row-schools', rep.length
      ? rep.map(x => x.name + ': ' + x.status.replace(/_/g, ' ')).join(' · ')
      : 'No closures or delays reported by any district.');
  } catch (e) { set('em-row-schools', 'School board did not load, open the card for the latest.'); }
  if (typeof airData !== 'undefined' && airData && airData.cur && airData.cur.aqi != null) {
    set('em-row-air', 'AQI ' + airData.cur.aqi + ' (' + airCat(airData.cur.aqi).name + ') near '
      + (airData.town || 'the county') + '.');
  } else {
    set('em-row-air', 'Open the Air & Smoke card for the current reading.');
  }
  const u = $('em-status-updated');
  if (u) u.textContent = 'checked just now';
}
function emWireCoords() {
  if (emCoordsWired) return;
  const btn = $('em-coords-btn'), out = $('em-coords-out'), copy = $('em-coords-copy');
  if (!btn || !out) return;
  emCoordsWired = true;
  let lastFix = '';
  btn.addEventListener('click', () => {
    if (!navigator.geolocation) {
      out.textContent = 'Location unavailable, this browser has no GPS access. The map above still shows where you are headed.';
      return;
    }
    out.textContent = 'Finding you…';
    navigator.geolocation.getCurrentPosition(
      pos => {
        const la = pos.coords.latitude, lo = pos.coords.longitude;
        lastFix = la.toFixed(5) + ', ' + lo.toFixed(5);
        out.textContent = lastFix;
        if (copy) {
          copy.hidden = false;
          copy.textContent = 'Copy coordinates (±'
            + Math.round(pos.coords.accuracy || 0) + ' m)';
        }
        if (emMap) {
          L.marker([la, lo]).addTo(emMap)
            .bindPopup('You are here').openPopup();
          emMap.setView([la, lo], 12);
        }
      },
      () => {
        out.textContent = 'Location unavailable, check that location is allowed for this site, or read your position off the map above.';
      },
      { enableHighAccuracy: true, timeout: 12000 });
  });
  if (copy) copy.addEventListener('click', async () => {
    if (!lastFix) return;
    try { await navigator.clipboard.writeText(lastFix); copy.textContent = 'Copied ✓'; }
    catch (e) {
      const ta = document.createElement('textarea');
      ta.value = lastFix; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); copy.textContent = 'Copied ✓'; } catch (e2) { /* numbers stay on screen */ }
      ta.remove();
    }
    setTimeout(() => { copy.textContent = 'Copy coordinates'; }, 2000);
  });
}
/* ---------- END REFINEMENTS BATCH 1 module ---------- */

/* ---------- Batch Nov 15 (item 11): the v71 forecast-head pin hack is
   retired. The pill strip is now its own pinnable unit (forecast-week-
   card, whose .forecast-head is a .card-head, so initPins grows its
   button there) and the detailed forecast card carries its own
   .card-head again, so initPins grows its button inside the card.
   Two separate pins, two separate cards. */

/* ---------- v90: founding spots 2 and 3 weave through Today on phones ----------
   Travis (2026-11-15): on a phone the founding panel stacked all three
   spots at the top of Today — a wall of ads before any content. Now, at
   the founding grid's own breakpoint (760px, where the panel's three
   columns become one), spot 1 keeps the panel and spots 2 and 3 move
   down the view to the natural breaks the v6 mover first used: spot 2
   just before the County Watch house cell (after the commute / before-
   you-go cluster), spot 3 just before the nonprofit house cell (after
   Tonight & Tomorrow and Schools). Each stands as its own in-flow
   deep-green glass card — content, sponsor, content, sponsor. Wider
   than 760px nothing moves at all: the cells never leave the panel and
   the desktop layout is exactly as it was. The move is structural: it
   carries whichever cells hold spots 2 and 3, open invitations or
   filled sponsors alike, and every link, ribbon and button rides along
   because the nodes themselves move — nothing is copied or rebuilt. */
(function () {
  var grid = document.querySelector('#founding-panel .founding-cells');
  var watch = document.getElementById('founding-cell-watch');
  var nonprofit = document.getElementById('founding-cell-nonprofit');
  if (!grid || !watch || !nonprofit || !window.matchMedia) return;
  var cells = grid.querySelectorAll(':scope > .founding-cell');
  if (cells.length < 3) return;
  var spot2 = cells[1];
  var spot3 = cells[2];
  var mq = window.matchMedia('(max-width: 760px)');
  function weave() {
    spot2.classList.add('in-flow');
    spot3.classList.add('in-flow');
    watch.parentNode.insertBefore(spot2, watch);
    nonprofit.parentNode.insertBefore(spot3, nonprofit);
  }
  function restore() {
    spot2.classList.remove('in-flow');
    spot3.classList.remove('in-flow');
    grid.appendChild(spot2);
    grid.appendChild(spot3);
  }
  function apply() { if (mq.matches) { weave(); } else { restore(); } }
  if (mq.addEventListener) { mq.addEventListener('change', apply); }
  else if (mq.addListener) { mq.addListener(apply); }
  apply();
})();

/* =====================================================================
   REDESIGN ITEM 2 (Travis, 2026-11-20) — appended block:
   (a) Your town card photo backgrounds, (b) the event-cards scroller
   under the founding panel, (c) ticker event tile deep-linking.
   ===================================================================== */

/* (b) The event-cards scroller. Selection: specials first (free /
   giveaways / bazaars / markets / limited-time items), then the
   soonest upcoming; duplicates by event key removed. Series
   grouping (Travis, 2026-12-04): one event running on several
   days collapses into ONE card with a date-range line; the
   calendar still lists every date on its own day. Each card
   links to its own event card in the Events view. */
var glanceNextEvKey = null;
function evsIsSpecial(ev) {
  return /free|giveaway|giving tree|bazaar|boutique|market|tree lighting|breakfast with santa|photos with santa/i
    .test((ev.title || '') + ' ' + (ev.note || ''));
}
/* Match only the reviewed occurrences. Never rotate a different event's art into a card. */
const eventCorrections = [
  ["Teen & Tween Drop-In", ["2026-12-22", "2026-12-29"], {"img": "img/events/file-popcorn.jpg", "img_origin": "subject-photo", "img_caption": "Popcorn, a snack example", "img_credit": "File photo · Alex Munsell · CC0", "img_source": "https://commons.wikimedia.org/wiki/File:Bowl_of_Popcorn_(Unsplash).jpg", "img_license": "https://creativecommons.org/publicdomain/zero/1.0/deed.en", "note": "Students in grades 4–12 can drop in for a snack and a different activity each week."}],
  ["Community Meals free dinner: baked ham dinner", ["2026-12-22"], {"displayTitle": "Community Meals • Baked ham dinner"}],
  ["Fiber Friends", ["2026-12-22", "2026-12-29"], {"img": "img/events/file-yarn.jpg", "img_origin": "subject-photo", "img_caption": "Colorful yarn", "img_credit": "File photo · Lusi Lindwurm · CC BY-SA 4.0", "img_source": "https://commons.wikimedia.org/wiki/File:Rainbow_yarn_for_knitting,_display_in_front_of_a_needlework_shop_in_Graz,_Austria,_GW23-100.jpg", "img_license": "https://creativecommons.org/licenses/by-sa/4.0", "note": "Bring a craft project to work on with other crafters on the second floor. The group meets Tuesdays from 6 to 8 PM."}],
  ["Faith in Translation", ["2026-12-22"], {"img": "img/events/file-bible.jpg", "img_origin": "subject-photo", "img_caption": "Open Bible", "img_credit": "File photo · John-Mark Kuznietsov · CC0", "img_source": "https://commons.wikimedia.org/wiki/File:John-Mark_Kuznietsov_2016-12-13_(Unsplash).jpg", "img_license": "https://creativecommons.org/publicdomain/zero/1.0/deed.en", "note": "Pastors Lydia and Scott explore one word from Sunday’s Scripture, its Greek roots and how it translates into English and Russian. Tuesdays from 7 to 7:20 PM.", "location": "Rainier United Methodist Church, 101 E C St, Rainier, OR"}],
  ["Board of Commissioners Meeting", ["2026-12-23", "2026-12-30"], {"img": "img/events/file-gavel.jpg", "img_origin": "subject-photo", "img_caption": "Meeting gavel", "img_credit": "File photo · Joe Gratz · CC0", "img_source": "https://commons.wikimedia.org/wiki/File:Courtroom_One_Gavel_-_Flickr_-_Joe_Gratz.jpg", "img_license": "https://creativecommons.org/publicdomain/zero/1.0/deed.en"}],
  ["Pokémon TCG Open Play", ["2026-12-23", "2026-12-30", "2027-01-06"], {"img": "img/events/file-pokemon.jpg", "img_origin": "subject-photo", "img_caption": "Pokémon trading cards", "img_credit": "File photo · Fernando Martello · CC BY-SA 4.0", "img_source": "https://commons.wikimedia.org/wiki/File:Pokemon_cards_and_sets.jpg", "img_license": "https://creativecommons.org/licenses/by-sa/4.0"}],
  ["Lego Thrill- Free Build December", ["2026-12-27"], {"img": "img/events/ev-lego-bricks.jpg", "img_origin": "subject-photo", "displayTitle": "LEGO Thrill • December free build", "img_credit": "File photo · Alan Chia via Wikimedia Commons", "note": "Drop in for a free build with LEGO bricks. All ages and abilities are welcome. Children 13 and younger must come with an adult. Hosted by Jamie Stockdale and sponsored by Advocate Access NW and Beyond the Forest.", "location": "230 S 1st St, St. Helens, OR 97051"}],
  ["Board of County Commissioners Work Session", ["2026-12-30"], {"img": "img/events/file-podium.jpg", "img_origin": "subject-photo", "img_caption": "Podium microphone", "img_credit": "File photo · A S M Jobaer · CC BY-SA 4.0", "img_source": "https://commons.wikimedia.org/wiki/File:Gooseneck_microphone_on_podium_with_stage_bokeh_lights_01.jpg", "img_license": "https://creativecommons.org/licenses/by-sa/4.0"}],
  ["Ukulele Jam", ["2026-12-31"], {"img": "img/events/file-ukulele.jpg", "img_origin": "subject-photo", "img_caption": "Ukulele strings and sound hole", "img_credit": "File photo · Melissa Ursula Dawn Goldsmith · CC BY-SA 4.0", "img_source": "https://commons.wikimedia.org/wiki/File:Pineapple_Ukulele_with_Feather_and_Seashells.jpg", "img_license": "https://creativecommons.org/licenses/by-sa/4.0"}],
  ["New Year’s Eve Pajama Party!", ["2026-12-31"], {"img": "img/events/ev-pajama-party.jpg", "img_origin": "subject-photo", "img_credit": "Photo: SHVETS production / Pexels License (free to use)", "note": "Wear family-friendly pajamas for dinner and live music by CloudShine from 5 to 8 PM. Reservations are welcome. Beer and cider are also available in nonalcoholic options."}],
  ["All Ages New Years Eve Glow Party", ["2026-12-31"], {"displayTitle": "All-ages New Year’s Eve glow party", "note": "Wear neon for a DJ, dancing, games, a photo booth and a wish wall. The party starts at 6 PM, with a countdown at 9 PM for midnight in New York. Doors close at 10 PM.", "location": "The Lodge Carts, 51875 SW Old Portland Road, Scappoose, OR"}],
  ["Barbie Club", ["2027-01-02"], {"img": "img/events/file-barbie.jpg", "img_origin": "subject-photo", "img_caption": "Barbie doll", "img_credit": "File photo · Geni · CC BY-SA 4.0", "img_source": "https://commons.wikimedia.org/wiki/File:Talk_With_Me!_Barbie_doll.JPG", "img_license": "https://creativecommons.org/licenses/by-sa/4.0", "note": "Barbie Club meets in the library meeting room on the first Saturday of the month from 10:30 AM to noon."}],
  ["First meeting of the new year", ["2027-01-03"], {"img": "img/events/file-lasso.jpg", "img_origin": "subject-photo", "img_caption": "Lasso knot", "img_credit": "File photo · Markus Bärlocher · Public domain", "img_source": "https://commons.wikimedia.org/wiki/File:Lassoknoten_Lasso.jpg", "img_license": "", "displayTitle": "Owen Rodeo staff and volunteer meeting"}],
  ["Rainier youth and middle school wrestling starts", ["2027-01-04"], {"img": "img/events/file-wrestling.jpg", "img_origin": "subject-photo", "img_caption": "Wrestling shoes", "img_credit": "File photo · User Rdikeman on en.wikipedia · CC BY-SA 3.0", "img_source": "https://commons.wikimedia.org/wiki/File:Asics_wrestling_shoes.jpg", "img_license": "https://creativecommons.org/licenses/by-sa/3.0/"}],
  ["January 2027 Meeting", ["2027-01-05"], {"img": "img/events/file-networking.jpg", "img_origin": "subject-photo", "img_caption": "Handshake", "img_credit": "File photo · amtec_photos · CC BY-SA 2.0", "img_source": "https://commons.wikimedia.org/wiki/File:Handshake_-_Men_-_37969911295.jpg", "img_license": "https://creativecommons.org/licenses/by-sa/2.0", "displayTitle": "Women’s networking • January meeting", "note": "Meet other women in business through a networking exercise and exchange resources. Retirees and newcomers to Columbia County are welcome.", "location": "230 S 1st St, St. Helens, OR"}],
  ["Social Security Workshop | Warren Country Inn", ["2027-01-05"], {"note": "Schultz Retirement Solutions explains how Social Security benefits are calculated, how filing age affects payments and how benefits fit into retirement income. Bring questions. A light meal is provided."}],
  ["Medicare 101 Workshop | Warren Country Inn", ["2027-01-06"], {"note": "Schultz Retirement Solutions covers Medicare Parts A through D, eligibility, timing and common terms. Bring questions for the presenter. A light meal is provided."}],
  ["January 2027 Meeting:  Columbia County Emergency Management Coordinator, Jessica Kozyar", ["2027-01-07"], {"displayTitle": "Clatskanie Chamber lunch with Jessica Kozyar", "note": "Columbia County Emergency Management Coordinator Jessica Kozyar speaks at the Clatskanie Chamber of Commerce meeting. Order lunch at noon.", "location": "Colvins, Clatskanie, OR"}],
  ["Little Sprouts Winter Classes at Creekside Junior Academy", ["2027-01-12"], {"note": "Little Sprouts offers Play & Music on Tuesdays and Play & Create on Wednesdays, Jan. 12 through March 17, for ages 15 months to 3½ years. Activities include music, open gym, art and sensory play. Each class series costs $100. Enroll in both and one is free. Register at creeksidejunioracademy.com."}],
  ["Youth STEAM Wednesdays", ["2027-01-13"], {"img": "img/events/file-steam.jpg", "img_origin": "subject-photo", "img_caption": "Colored pencils", "img_credit": "File photo · Artsy Crafty · CC0", "img_source": "https://commons.wikimedia.org/wiki/File:Colored_pencils_lined_up_on_pink_surface.jpg", "img_license": "https://creativecommons.org/publicdomain/zero/1.0/deed.en"}],
  ["Scappoose Boosters: Spring Chinook Derby Planning Meeting", ["2027-01-14"], {"note": "Help the Scappoose Boosters plan the Spring Chinook Derby. Everyone is welcome at the school library at 6 PM.", "location": "Scappoose High School Library, SE High School Way, Scappoose, OR"}],
  ["Live Music by Cloudshine", ["2027-01-15"], {"img": "img/events/file-cloudshine.jpg", "img_origin": "subject-photo", "img_caption": "Vocal microphone", "img_credit": "File photo · Angie from Sawara, Chiba-ken, Japan · CC BY 2.0", "img_source": "https://commons.wikimedia.org/wiki/File:Microphone_closeup.jpg", "img_license": "https://creativecommons.org/licenses/by/2.0", "note": "Luanna Gratzer performs live as CloudShine. Dinner and drinks are available. Ages 21 and older.", "location": "Alston Pub and Grub, 25196 Alston Rd, Rainier, OR"}],
  ["Rules Meeting", ["2027-01-16"], {"img": "img/events/file-racing.jpg", "img_origin": "subject-photo", "img_caption": "Tire tread", "img_credit": "File photo · Lee Coursey from Decatur, GA · CC BY 2.0", "img_source": "https://commons.wikimedia.org/wiki/File:Texture_-_tire_tread_(30784753).jpg", "img_license": "https://creativecommons.org/licenses/by/2.0", "displayTitle": "River City Speedway racing rules meeting", "note": "River City Speedway invites drivers, car owners and fans to discuss rules for 4 Cylinder Tuners, Pure Stock, Street Stock and Sportsman. The meeting runs from 10 AM to 4 PM.", "location": "105 Port Ave, St. Helens, OR 97051"}],
  ["Fellowship Lunch", ["2027-01-16"], {"img": "img/events/file-salad.jpg", "img_origin": "subject-photo", "img_caption": "Vegetarian salad, a serving example", "img_credit": "File photo · zone41 (Flickr) · CC BY 2.0", "img_source": "https://commons.wikimedia.org/wiki/File:Greek_Salad_Choriatiki.jpg", "img_license": "https://creativecommons.org/licenses/by/2.0", "note": "The church serves vegetarian and plant-based dishes on the third Sabbath of each month. Everyone is welcome. Guests do not need to bring food.", "location": "Krenzler Hall & Gym, 54289 Columbia River Hwy, Scappoose, OR"}],
  ["2027 Columbia County Fair & Rodeo Queen Coronation", ["2027-01-16"], {"img": "img/events/ev-rodeo-hat.jpg", "img_origin": "subject-photo", "img_credit": "Photo: -oo0(GoldTrader)0oo- via Wikimedia Commons, public domain"}],
  ["Be2Weeks Ready (Free Community Series)", ["2027-01-21"], {"img": "img/events/ev-prepared-kit.jpg", "img_origin": "subject-photo", "img_credit": "Photo: Red Cross via Wikimedia Commons, public domain (FEMA Photo Library)", "note": "Learn how to make an emergency plan and supply your household for two weeks after a disaster. Local experts cover a different topic at each of three free sessions. Register for one, two or all three."}],
  ["CHS Jazz Combo at The Hub", ["2027-01-22"], {"img": "img/events/file-brass.jpg", "img_origin": "subject-photo", "img_caption": "Brass instruments", "img_credit": "File photo · Garry Knight from London, England · CC BY-SA 2.0", "img_source": "https://commons.wikimedia.org/wiki/File:Where_There%27s_Brass_(photo_by_Garry_Knight).jpg", "img_license": "https://creativecommons.org/licenses/by-sa/2.0", "note": "The Clatskanie High School Jazz Band opens the evening, followed by a jam for all ages and skill levels. Bring an instrument to join in. Admission is free from 6 to 7:30 PM. Dinner and drinks are available for purchase.", "location": "Clatskanie Food Hub, 80 Steele St, Clatskanie, OR"}],
  ["Capital Options for Businesses (Rainier)", ["2027-01-26"], {"img": "img/events/ev-calculator.jpg", "img_origin": "subject-photo", "img_credit": "Photo: Foppe Hoekstra via Wikimedia Commons, CC BY-SA 3.0", "note": "Noah Brockman of the Oregon SBDC Capital Access Team explains business loans, credit lines and investors. The Rainier session runs from noon to 1 PM. Admission and food are free.", "location": "Rainier City Hall, 106 W B St, Rainier, OR", "url": "https://www.eventbrite.com/e/capital-options-for-businesses-rainier-tickets-2003302431500", "source": "Columbia Business Alliance"}],
  ["February 2027 Meeting", ["2027-02-02"], {"img": "img/events/file-notebook.jpg", "img_origin": "subject-photo", "img_caption": "Coffee and a notebook", "img_credit": "File photo · Freddy Castro · CC0", "img_source": "https://commons.wikimedia.org/wiki/File:Coffee,_notebooks_and_pen_(Unsplash).jpg", "img_license": "https://creativecommons.org/publicdomain/zero/1.0/deed.en", "displayTitle": "Women’s networking • February meeting", "note": "A networking exercise helps women in business get to know one another and share resources. Retirees and newcomers to Columbia County are welcome.", "location": "230 S 1st St, St. Helens, OR"}],
  ["Paint and Sip at Goble", ["2027-01-31"], {"note": "Family friendly paint and sip at Goble Tavern on Sunday, Jan. 31 at 5 PM. Paint an adorable winter gnome. Tickets are on Eventbrite; search Goble Tavern Paint and Sip."}],
  ["Community Meals free dinner: menu to be determined", ["2026-12-29"], {"img": "img/events/file-dinner.jpg", "img_origin": "subject-photo", "img_caption": "Place setting", "img_credit": "File photo · Stock Catalog · CC BY 2.0", "img_source": "https://commons.wikimedia.org/wiki/File:Empty_table_setting_plate_fork_knife_(42585288225).jpg", "img_license": "https://creativecommons.org/licenses/by/2.0", "displayTitle": "Community Meals • Menu to be announced"}]
];
function applyEventCorrections(ev) {
  const entry = eventCorrections.find(([title, dates]) => title === ev.title && dates.includes(ev.date));
  if (entry) Object.assign(ev, entry[2]);
  return ev;
}
function eventCardReady(ev) {
  return !!(String(ev.note || '').trim() && String(ev.location || '').trim() &&
    ev.img && !/\/icons?\/|town-default|icon-events/i.test(ev.img));
}
function eventPhotoCredit(ev) {
  if (!ev.img_source || !/^https:\/\/commons\.wikimedia\.org\//.test(ev.img_source)) return esc(ev.img_credit);
  const terms = /^https:\/\/creativecommons\.org\//.test(ev.img_license || '')
    ? ' · <a href="' + esc(ev.img_license) + '" target="_blank" rel="noopener">License</a>' : '';
  return esc(ev.img_caption) + '. ' + esc(ev.img_credit) + ' · <a target="_blank" rel="noopener" href="' +
    esc(ev.img_source) + '">Original</a>' + terms;
}
function evsSeriesKeyOf(ev) {
  /* SERIES GROUPING (Travis, 2026-12-04): one event that runs on
     several days gets ONE scroller card with a date-range line, not a
     card per day — "why would you need it that many times" in a strip
     that slides by. The CALENDAR still lists the event on each day it
     runs; only the scroller groups. The data carries no series id, so
     the key is normalized title + venue. The venue is the location's
     name part (before the street address); the municipal feed leaves
     location empty on its library series, so there the source — which
     names the library — stands in. (v199 keyed on the raw location
     string and split every library series in two: feed records with
     no location vs community records with the full address.) */
  // Different menus must keep their own dates and descriptions.
  var venue = normalizeEventTitle((ev.location || '').split(',')[0]);
  if (!venue) venue = normalizeEventTitle(ev.source || '');
  return normalizeEventTitle(ev.title) + '|' + venue;
}
var EVS_DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function evsRangeWhen(dates, times) {
  /* The grouped card's when-line: "Dec 5–20 · Sat & Sun, 11:00 AM".
     dates = the series' sorted unique dates, times = its members'
     time strings. The day pattern appears only when the series does
     NOT run every day inside its range (so nobody shows up on a day
     it is not on); the time appears only when every date shares it —
     differing times stay in the calendar's per-day cards. */
  function md(ds) {
    var d = new Date(ds + 'T12:00:00');
    return d.toLocaleString('en-US', { month: 'short' }) + ' ' + d.getDate();
  }
  var first = dates[0], last = dates[dates.length - 1];
  var fD = new Date(first + 'T12:00:00'), lD = new Date(last + 'T12:00:00');
  var range;
  if (fD.getMonth() === lD.getMonth() && fD.getFullYear() === lD.getFullYear())
    range = fD.toLocaleString('en-US', { month: 'short' }) + ' ' + fD.getDate() + '\u2013' + lD.getDate();
  else range = md(first) + ' \u2013 ' + md(last);
  var tail = '';
  var spanDays = Math.round((lD - fD) / 86400000) + 1;
  if (spanDays !== dates.length) {
    var dowSeen = {}, dows = [];
    dates.forEach(function (ds) {
      var w = new Date(ds + 'T12:00:00').getDay();
      if (!dowSeen[w]) { dowSeen[w] = 1; dows.push(w); }
    });
    /* Monday-first order, so a weekend series reads "Sat & Sun". */
    dows.sort(function (a, b) { return ((a + 6) % 7) - ((b + 6) % 7); });
    if (dows.length < 7) {
      var names = dows.map(function (w) { return EVS_DOW[w]; });
      tail = names.length === 1 ? names[0]
        : names.slice(0, -1).join(', ') + ' & ' + names[names.length - 1];
    }
  }
  var t0 = times[0] || '';
  var sameTime = times.every(function (t) { return (t || '') === t0; });
  if (sameTime && t0) tail += (tail ? ', ' : '') + t0;
  return tail ? range + ' \u00b7 ' + tail : range;
}

/* EVENT INFO ENRICHMENT (Travis, Dec 21 2026): municipal feeds carry
   title/date only, so cards showed no description and pool pictures.
   Known recurring events get their verified description, venue and
   subject photo here (survives fetcher rewrites of data/*.json).
   Descriptions researched from official source pages Dec 21 2026;
   never invent details the source does not state. */
/* Travis-approved event pictures Dec 21 2026: exact date+title only,
   so a licensed subject photo can never wander onto another event.
   Organizer originals without permission remain held off-site. */
var EVS_APPROVED_IMGS = {
  "2027-01-03|first meeting of the new year": ["img/events/ev-owen-rodeo-meeting.jpg", "File photo: rodeo grounds ticket booth and arena fence, not the Vernonia meeting place. Photo: SounderBruce via Wikimedia Commons, CC BY-SA 4.0"],
  "2026-12-22|community meals free dinner: baked ham dinner": ["img/events/ev-community-meals-ham.jpg", "File photo: baked ham. Photo: Renee Comet / National Cancer Institute, public domain, via Wikimedia Commons"],
  "2027-01-05|january 2027 meeting": ["img/events/ev-womens-power-hour-jan.jpg", "Photo: Rawpixel Ltd via Wikimedia Commons, CC BY 2.0"],
  "2027-01-05|social security workshop | warren country inn": ["img/events/ev-social-security-workshop.jpg", "Photo: Free Images via Wikimedia Commons, CC BY 2.0"],
  "2027-01-06|medicare 101 workshop | warren country inn": ["img/events/ev-medicare-101.jpg", "Photo: https://www.medicare.gov via Wikimedia Commons, Public domain"],
  "2027-01-07|january 2027 meeting: columbia county emergency management coordinator, jessica kozyar": ["img/events/ev-emergency-management-meeting.jpg", "Photo: FederalElection via Wikimedia Commons, CC BY-SA 4.0"],
  "2027-01-08|the agrarian society": ["img/events/ev-agrarian-society.jpg", "Photo: Syced via Wikimedia Commons, CC0"],
  "2027-01-14|scappoose boosters: spring chinook derby planning meeting": ["img/events/ev-chinook-derby-planning.jpg", "Photo: USFWS - Pacific Region via Wikimedia Commons, CC0"],
  "2027-01-16|rules meeting": ["img/events/ev-river-city-rules-meeting.jpg", "Photo: Carey Akin via Wikimedia Commons, CC BY-SA 2.0"],
  "2027-02-02|february 2027 meeting": ["img/events/ev-womens-power-hour-feb.jpg", "Photo: freddthompson via Wikimedia Commons, CC BY-SA 2.0"],
  "2027-01-04|rainier youth and middle school wrestling starts": ["img/events/ev-rainier-wrestling.jpg", "Photo: David Morris / Pexels License (free to use)"],
  "2026-12-31|new year’s eve pajama party!": ["img/events/ev-pajama-party.jpg", "Photo: SHVETS production / Pexels License (free to use)"],
  "2026-12-31|all ages new years eve glow party": ["img/events/ev-glow-party.jpg", "Photo: Meruyert Gonullu / Pexels License (free to use)"],
  "2027-01-09|line dancing & karaoke at alston": ["img/events/ev-line-dancing-boots.jpg", "Photo: Autumn Dunne / Pexels License (free to use)"],
  "2027-01-15|live music by cloudshine": ["img/events/ev-cloudshine-file-photo.jpg", "Photo: RDNE Stock project / Pexels License (free to use)"],
  "2027-01-16|fellowship lunch": ["img/events/ev-fellowship-lunch.jpg", "Photo: fauxels / Pexels License (free to use)"],
  "2027-01-20|paint and sip at alston january 20th": ["img/events/ev-paint-sip-alston.jpg", "Photo: Pavel Danilyuk / Pexels License (free to use)"],
  "2027-01-23|can and bottle drive": ["img/events/ev-can-bottle-drive.jpg", "Photo: Darren Patterson / Pexels License (free to use)"],
  "2027-01-24|soup for the group!": ["img/events/ev-soup-for-group.jpg", "Photo: kaboompics / Pexels License (free to use)"],
  "2027-01-31|paint and sip at goble": ["img/events/ev-paint-sip-goble-gnome.jpg", "Photo: Susanne Jutzeler, suju-foto / Pexels License (free to use)"]
};
var EVS_INFO = [
  [/true crime book club/i, {note:'Discuss The Man From The Train by Bill James, the book and the crime. In person, ages 18+, first floor by the periodicals.', location:'Scappoose Public Library, 52469 SE 2nd St, Scappoose', img:'img/events/ev-book-club.jpg'}],
  [/fiber friends/i, {note:'Crafting group: bring a current project and work while chatting with other crafters. Second floor.', location:'Scappoose Public Library, 52469 SE 2nd St, Scappoose'}],
  [/music and movement/i, {note:'Sing, dance, play, learn. For children ages 0-5 with their caregivers.', location:'Scappoose Public Library, 52469 SE 2nd St, Scappoose'}],
  [/teen & tween drop-in|teen and tween/i, {note:'Drop in, have a snack, and see what the group is doing that week. Grades 4-12.', location:'Scappoose Public Library, 52469 SE 2nd St, Scappoose'}],
  [/lego open play/i, {note:'Drop by and build something amazing.', location:'Scappoose Public Library, 52469 SE 2nd St, Scappoose'}],
  [/produce distribution/i, {note:'Free produce with Columbia Pacific Food Bank, 10 AM to noon. Leftovers stay in the library after noon. All welcome.', location:'Scappoose Public Library, 52469 SE 2nd St, Scappoose', img:'img/events/ev-produce.jpg'}],
  [/ukulele jam/i, {note:'Bring your ukulele and play along.', location:'Scappoose Public Library, 52469 SE 2nd St, Scappoose'}],
  [/barbie club/i, {note:'First Saturdays, 10:30 AM to noon, in the library meeting room.', location:'Scappoose Public Library, 52469 SE 2nd St, Scappoose'}],
  [/board of commissioners meeting|board of county commissioners work session/i, {note:'Columbia County Board of Commissioners, public meeting. Also available as a web meeting.', location:'John Gumm Building, 251 St. Helens St, Room 203, St. Helens'}],
  [/children'?s christmas choir|christmas choir concert/i, {note:'Columbia County children sing a Christmas choir concert.', img:'img/events/ev-choir-kids.jpg'}],
  [/faith in translation/i, {note:'One Word Before Sunday with Pastors Lydia and Scott, Tuesdays 7:00 to 7:20 PM.'}],
  [/closed for christmas|closed new year/i, {note:'Scappoose Public Library is closed for the holiday.', location:'Scappoose Public Library, 52469 SE 2nd St, Scappoose'}],
  [/christmas eve - closed|christmas day - closed|new year'?s day - closed/i, {note:'St. Helens city offices are closed for the holiday: City Hall, public library, police lobby, recreation and city shops.', location:'City of St. Helens'}],
  [/city offices closed/i, {note:'City offices are closed for the holiday.', location:'City of Scappoose'}],
  [/service notice.*special office hours/i, {note:'Columbia County holiday hours: non-essential county offices are closed Dec. 24 for the mandated furlough and Dec. 25 for Christmas. Public Works is open Dec. 24, 7:30 to 11:30 AM; the Columbia Transfer Station is open Dec. 24, 8:00 AM to 1:00 PM; both are closed Dec. 25.', location:'Columbia County', img:'img/card-courthouse.jpg'}],
  [/non-essential county offices closed/i, {note:'Non-essential Columbia County offices are closed for the furlough day.', location:'Columbia County'}],
  [/closing early new year/i, {note:'Scappoose Public Library closes early for New Year\u2019s Eve.', location:'Scappoose Public Library, 52469 SE 2nd St, Scappoose'}],
  [/open noon-5pm/i, {note:'St. Helens Public Library is open noon to 5 PM today.', location:'St. Helens Public Library'}]
];
function evsEnrich(ev) {
  if (!ev || ev._enriched) return ev;
  ev._enriched = 1;
  // The organizer supplied these venues in the event description.
  const details = {
    'https://www.facebook.com/events/2260612778167399/': ['Warren Country Inn, 56575 Columbia River Hwy, Warren, OR'],
    'https://www.facebook.com/events/1659058385920187/': ['Warren Country Inn, 56575 Columbia River Hwy, Warren, OR'],
    'https://www.facebook.com/events/2110535929839489/': ['Columbia County Fairgrounds', 'Doors open at 4 PM and dinner starts at 5 PM. Live and silent auctions and a dessert dash support 2027 Fair & Rodeo Queen Kayla Hunt. Tickets are $30 for adults, $25 for visiting royalty and children ages 6–12, and free for children 5 and younger.'],
    'https://www.facebook.com/events/4662818860648327/': [null, 'The Agrarian Society meets on the second Friday of the month to discuss local food, land and practical skills. The topic changes monthly. Food and drinks are available for a donation.'],
    'https://www.facebook.com/events/1886850286072953/': [null, 'Owen Rodeo Entertainment staff and volunteers will discuss the 2027 schedule and insurance policies.'],
  }[ev.url];
  if (details) {
    if (!ev.location && details[0]) ev.location = details[0];
    if (details[1]) ev.note = details[1];
  }
  if (ev.note) ev.note = ev.note.replace(/Coordiantor/g, 'Coordinator');
  if (ev.location) ev.location = ev.location.replace(/, United States, Oregon (\d{5})$/, ' $1').replace(/\s+,/g, ',').replace(/,(?=\S)/g, ', ');
  if (ev.img === 'img/icons/icon-events.png') ev.img = '';
  if (ev.img === 'img/events/ev-laundry-day.jpg') { ev.img_origin = 'subject-photo'; ev.img_credit = 'File photo: commercial washer close-up, not the Laundry With Love location. Photo: Baron Maddock, CC BY 4.0, via Wikimedia Commons (https://commons.wikimedia.org/wiki/File:Dexter_C-Series_T-600_coin-op_washing_machine.jpg)'; }
  var approved = EVS_APPROVED_IMGS[(ev.date || '') + '|' + (ev.title || '').toLowerCase().replace(/\s+/g, ' ')];
  if (approved) { ev.img = approved[0]; ev.img_credit = approved[1]; ev.img_origin = 'subject-photo'; }
  for (var i = 0; i < EVS_INFO.length; i++) {
    if (EVS_INFO[i][0].test(ev.title || '')) {
      var info = EVS_INFO[i][1];
      if (!ev.note && info.note) ev.note = info.note;
      if (!ev.location && info.location) ev.location = info.location;
      if (!ev.img && info.img) { ev.img = info.img; ev.img_origin = 'subject-photo'; }
      break;
    }
  }
  if (ev.img === 'img/events/ev-produce.jpg') {
    ev.img_origin = 'Scappoose Public Library flyer';
    ev.img_credit = 'Flyer courtesy of Scappoose Public Library, used with permission.';
  }
  return applyEventCorrections(ev);
}
function evsEnrichAll() {
  if (typeof eventsCache !== 'undefined' && eventsCache && eventsCache.events)
    eventsCache.events.forEach(evsEnrich);
}
/* Closures, cancellations and no-meeting notices are calendar
   information, not events: they stay in the calendar and never ride
   the scroller or the next-event pill (Travis, Dec 21 2026). */
function evsIsNonEvent(ev) {
  return /closed|closure|cancel|no city council meeting|no meeting|furlough|closing early|open noon|service notice|special office hours/i
    .test(ev.title || '');
}
function buildEventScroller() {
  var track = document.getElementById('ev-scroll-track');
  if (!track || typeof eventsCache === 'undefined' || !eventsCache) return;
  var today = todayStrPT();
  evsEnrichAll();
  var evs = (eventsCache.events || []).filter(function (ev) {
    return !evEnded(ev,today) && !evsIsNonEvent(ev) && eventCardReady(ev);
  });
  var seen = {}, picked = [];
  evs.forEach(function (ev) {
    var k = evcalKeyOf(ev);
    if (seen[k]) return;
    seen[k] = 1;
    picked.push(ev);
  });
  /* Group the picked records into series (same title + location):
     one scroller card per series, standing on its soonest date. The
     per-date records stay in the data — the calendar needs them. */
  var groups = {}, order = [];
  picked.forEach(function (ev) {
    var sk = evsSeriesKeyOf(ev);
    if (!groups[sk]) { groups[sk] = []; order.push(sk); }
    groups[sk].push(ev);
  });
  var items = order.map(function (sk) {
    var members = groups[sk].slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return parseTimeToMinutes(a.time) - parseTimeToMinutes(b.time);
    });
    var dateSet = {}, dates = [];
    members.forEach(function (m) {
      if (!dateSet[m.date]) { dateSet[m.date] = 1; dates.push(m.date); }
    });
    return { rep: members[0], members: members, dates: dates,
             special: members.some(evsIsSpecial) };
  });
  items.sort(function (a, b) {
    if (a.dates[0] !== b.dates[0]) return a.dates[0] < b.dates[0] ? -1 : 1;
    return parseTimeToMinutes(a.rep.time) - parseTimeToMinutes(b.rep.time);
  });
  if (!items.length) {
    track.innerHTML = '<p class="loading">Nothing coming up right now.</p>';
    return;
  }
  var html = items.map(function (it) {
    var ev = it.rep;
    var when = it.dates.length === 1
      ? fmtDay(new Date(ev.date + 'T12:00:00')) + (ev.time ? ' \u00b7 ' + ev.time : '')
      : evsRangeWhen(it.dates, it.members.map(function (m) { return m.time; }));
    if (it.dates.length > 1 && /^Laundry With Love/i.test(ev.title)) {
      when = 'Second Friday monthly · ' + fmtDay(new Date(ev.date + 'T12:00:00')) + ', ' + ev.time;
    }
    var evImg = ev.img;
    return '<a class="evs-card" href="#events-card" data-evkey="' + esc(evcalKeyOf(ev)) + '">'
      + '<img class="evs-img' + (evImg.includes('icon-events') ? ' evs-img-icon' : '') + '" src="' + esc(evImg) + '" alt="" loading="lazy" decoding="async">'
      + '<span class="evs-body"><span class="evs-when">' + when
      + (it.special ? ' <span class="evs-tag">Special</span>' : '') + '</span>'
      + '<span class="evs-title">' + esc(ev.displayTitle || ev.title || '') + '</span>'
      + (ev.note ? '<span class="evs-sum">' + esc(ev.note) + '</span>' : '')
      + (ev.location ? '<span class="evs-loc">' + esc(ev.location) + '</span>' : (ev.source ? '<span class="evs-loc">' + esc(ev.source) + '</span>' : ''))
      + (ev.img_credit ? '<span class="evs-credit">' + esc((ev.img_caption && /example/.test(ev.img_caption) ? ev.img_caption + ' · ' : '') + ev.img_credit) + '</span>' : '')
      + '</span></a>';
  }).join('');
  /* REDESIGN FIX BATCH (Travis, 2026-11-20): no auto-scroll and no
     clone loop — the track is a plain swipe/click scroll that stays
     exactly where the user leaves it. */
  track.innerHTML = html;
  track.querySelectorAll('.evs-card').forEach(function (card) {
    card.addEventListener('click', function (e) {
      e.preventDefault();
      evsOpenEvent(card.getAttribute('data-evkey'));
    });
  });
}

/* Item 2i: the briefing card's per-event cards ride the same
   deep-link path as the scroller's cards. */
document.addEventListener('click', function (e) {
  var c = e.target && e.target.closest ? e.target.closest('.brief-ev-card[data-evkey]') : null;
  if (!c) return;
  e.preventDefault();
  evsOpenEvent(c.getAttribute('data-evkey'));
});
function evsScrollToKey(key) {
  if (!key) return;
  var cards = document.querySelectorAll('#events-card .cev-card');
  for (var i = 0; i < cards.length; i++) {
    if (cards[i].getAttribute('data-evkey') === key) {
      try { cards[i].scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      catch (e) { cards[i].scrollIntoView(); }
      finderFlashEl(cards[i], false);
      cevToggleDetail(cards[i], true); /* v163: land on the event OPEN, details showing */
      return;
    }
  }
}
function evsOpenEvent(key) {
  /* v165: land on the event's own DAY, not the coming-up list. The
     list's 16-row cap (plus its community/library exemptions) silently
     drops ordinary Facebook events past rank 16 - the Wonderland
     Bazaar included - so the scroll-to-card landed nowhere for exactly
     the events the scroller promotes. A picked day renders ALL of its
     events (v164), so the target always exists there; the key map is
     complete for every calendar event. Fallback: the old expanded
     list when a key does not resolve. */
  const ev = evcalByKey && evcalByKey[key];
  if (ev && ev.date) {
    cevDay = ev.date; cevKind = 'all'; cevOpen = false;
    renderEvents();
  } else {
    cevResetView(); /* expand the full list so the target card exists */
  }
  cclRouteAnchor({ getAttribute: function () { return '#events-card'; } });
  setTimeout(function () { evsScrollToKey(key); }, 500);
}

/* (c) The glance ticker's "Next event" tile names a specific event —
   tapping it (or any of its loop clones) opens that event, not just
   the Events view. The router still handles the view switch; this
   adds the scroll-to-event once we land. */
document.addEventListener('click', function (ev) {
  if (!glanceNextEvKey) return;
  var t = ev.target;
  var tile = t && typeof t.closest === 'function' ? t.closest('.glance-tile') : null;
  if (!tile) return;
  if (!tile.querySelector('[data-i18n="glevents"]')) return;
  var key = glanceNextEvKey;
  cevResetView();
  setTimeout(function () { evsScrollToKey(key); }, 600);
});

/* (e) REDESIGN ITEM 2k, BUILT (Travis, 2026-11-20): the NEWS
   scroller under the Community Notice cell. Data comes from
   data/news.json (built by fetch_news.py) — real local stories,
   politics and heavy news filtered out at the source, every story
   carrying its own photo. Cards link OUT to the publisher's story
   page. The section stays hidden when the snapshot is missing or
   empty, so a failed news fetch never leaves a hole on Today. */
var newsStoriesCache = [];
var newsReturnView = 'today';
function newsEnter(from) {
  newsReturnView = from || 'today';
  if (typeof cclShowView === 'function') cclShowView('news');
}
function newsWhen(s) {
  try { return fmtDay(new Date(s.date + 'T12:00:00')); } catch (e) { return ''; }
}

  /* Headline normalization + story-cluster dedupe (Watchdog Dec 13, 2026):
     agency feeds arrive ALL-CAPS and the same developing story arrives
     from three outlets. Normalize casing at render (data is fetcher-
     regenerated), collapse clusters to one item (our exclusive wins),
     label business fundraising so it never reads as straight news. */
  var NEWS_PROPER = {tillamook:'Tillamook',columbia:'Columbia',pelican:'Pelican',brewing:'Brewing',
    wildlife:'Wildlife',center:'Center',north:'North',coast:'Coast',sheriff:'Sheriff',
    oregon:'Oregon',wilson:'Wilson',river:'River',highway:'Highway',guard:'Guard',
    dept:'Dept',department:'Department',transportation:'Transportation',food:'Food',
    bank:'Bank',communitea:'CommuniTea',winter:'Winter',concert:'Concert',series:'Series',
    kathryn:'Kathryn',claire:'Claire',white:'White',clover:'Clover',grange:'Grange',
    friday:'Friday',saturday:'Saturday',sunday:'Sunday',monday:'Monday',tuesday:'Tuesday',
    wednesday:'Wednesday',thursday:'Thursday',jan:'Jan',feb:'Feb',mar:'Mar',apr:'Apr',
    jun:'Jun',jul:'Jul',aug:'Aug',sep:'Sep',sept:'Sep',oct:'Oct',nov:'Nov',dec:'Dec',
    hwy:'Hwy',st:'St',helens:'Helens',scappoose:'Scappoose',rainier:'Rainier',
    vernonia:'Vernonia',clatskanie:'Clatskanie',garibaldi:'Garibaldi',rockaway:'Rockaway',
    beach:'Beach',manzanita:'Manzanita',nehalem:'Nehalem',wheeler:'Wheeler',bay:'Bay',
    city:'City',pacific:'Pacific',gabel:'Gable',gable:'Gable',road:'Road'};
  var NEWS_ACRONYM = {us:'US',odot:'ODOT',nws:'NWS',osp:'OSP',fbi:'FBI',ccb:'CCB'};
  function newsNormTitle(t) {
    t = String(t || '');
    var letters = t.replace(/[^A-Za-z]/g, '');
    if (!letters) return t;
    var caps = letters.replace(/[^A-Z]/g, '').length / letters.length;
    var capsPrefix = /^[A-Z][A-Z0-9 '&().,-]{12,}:/.test(t);
    if (caps < 0.6 && !capsPrefix) return t;
    var out = t.replace(/\bu\.s\./gi, 'US').toLowerCase().replace(/[a-z]+(?:'[a-z]+)?/g, function (w) {
      var base = w.replace(/'s$/, '');
      if (NEWS_ACRONYM[base]) return NEWS_ACRONYM[base] + (w.slice(base.length) || '');
      if (NEWS_PROPER[base]) return NEWS_PROPER[base] + (w.slice(base.length) || '');
      return w;
    });
    out = out.replace(/(^\s*[a-z])|([:;]\s*[a-z])/g, function (m) { return m.toUpperCase(); });
    return out;
  }
  function newsClusterKey(s) {
    var t = ((s.title || '') + ' ' + (s.summary || '')).toLowerCase();
    if (/(highway 6|hwy\.? 6)/.test(t) && /(wilson river|fell|cliff)/.test(t) &&
        /(found|deceased|search|rescue)/.test(t)) return 'hwy6-mp20';
    if (/pelican/.test(t) && /(wildlife center|rescue)/.test(t)) return 'pelican-rescue';
    return null;
  }
  function newsClusterRank(s) {
    if (s.featured || newsIsOwnStory(s)) return 0;
    if (/fundraising/i.test(s.title || '')) return 1;
    return 2;
  }
  function newsDedupeClusters(list) {
    var best = {}, order = [];
    list.forEach(function (s) {
      s.title = newsNormTitle(s.title);
      if (/fundraising/i.test(s.title || '')) s._label = 'Community fundraising';
      var k = newsClusterKey(s);
      if (!k) { order.push(s); return; }
      if (!(k in best)) { best[k] = s; order.push(s); return; }
      if (newsClusterRank(s) < newsClusterRank(best[k])) {
        order[order.indexOf(best[k])] = s; best[k] = s;
      }
    });
    return order;
  }
  function newsLabelHtml(s) {
    return s._label ? '<span class="nws-label">' + esc(s._label) + '</span>' : '';
  }

function newsIsOwnStory(s) { return !!s && s.source === 'Columbia County Live' && s.exclusive !== false; }
function newsBadgeHtml(s) {
  if (!s || s.source !== 'Columbia County Live') return '';
  return s.exclusive === true
    ? '<span class="nws-badge nws-badge-exclusive">Columbia County Live Exclusive</span>'
    : '<span class="nws-badge nws-badge-original">Columbia County Live Original Reporting</span>';
}
const newsFileCaptions = {
  "img/news/clatskanie-downtown-tedder.jpg": "Downtown Clatskanie · 2009 file photo",
  "img/news/angel-tree-file.jpg": "Angel Tree volunteers in Colorado · 2018 file photo",
  "img/news/vet-clinic-file.jpg": "Veterinary clinic in Germany · 2020 file photo",
  "img/news/hazmat-file-photo.jpg": "Hazmat equipment · file photo",
  "img/news/highway-30-dogs.jpg": "Great Pyrenees · breed example"
};
function newsCardHtml(s, i) {
  const caption = newsFileCaptions[s.img];
  const teaser = s.slug === 'spice-kits-baby-sitters-club-party-clatskanie-library'
    ? 'The library scheduled Spice Society kit pickup and an all-ages party with crafts, activities and games for Monday, Dec. 21.'
    : String(s.dek || s.summary || '').split(/\n\s*\n/)[0];
  var excl = s.exclusive === true && s.source === 'Columbia County Live';
  return '<a class="nws-card" href="' + (excl ? '/stories/' + encodeURIComponent(s.slug || '') + '/' : '#news-card') + '" data-news-idx="' + i + '">'
    + '<img class="nws-img" src="' + esc(s.img || '') + '" alt="" loading="lazy" decoding="async">'
    + '<span class="nws-body">' + newsBadgeHtml(s) + '<span class="nws-when">' + esc(newsWhen(s)) + '</span>'
    + newsLabelHtml(s) + '<span class="nws-title">' + esc(s.title || '') + '</span>'
    + (s.summary ? '<span class="nws-sum">' + esc(teaser.length > 220 ? teaser.slice(0, 220).replace(/\s+\S*$/, '') + '…' : teaser) + '</span>' : '')
    + (s.source ? '<span class="nws-loc">' + esc(s.source) + '</span>' : '')
    + (caption ? '<span class="nws-file-caption">' + esc(caption) + '</span>' : '')
    + '</span></a>';
}
function renderNewsList() {
  var list = document.getElementById('news-list');
  if (!list) return;
  var es = (typeof langCur !== 'undefined' && langCur === 'es');
  if (!newsStoriesCache.length) {
    list.innerHTML = '<p class="loading">' + (es ? 'No hay historias ahora mismo.' : 'No stories right now.') + '</p>';
    return;
  }
  list.innerHTML = newsStoriesCache.map(function (st, i) {
    return '<div class="news-row" data-news-idx="' + i + '">'
      + '<button class="news-row-head" type="button" data-news-toggle="' + i + '" aria-expanded="false">'
      + (st.img ? '<img class="news-row-img" src="' + esc(st.img) + '" alt="" loading="lazy" decoding="async">' : '')
      + '<span class="news-row-main"><span class="nws-when">' + esc(newsWhen(st)) + (st.source ? ' · ' + esc(st.source) : '') + '</span>'
      + '<span class="news-row-title">' + esc(st.title || '') + '</span></span>'
      + '<span class="news-row-more">' + (es ? 'Ver más' : 'See more') + '</span>'
      + '<span class="news-row-arrow" aria-hidden="true">›</span></button>'
      + '<div class="news-row-detail" hidden>'
      + (st.summary ? '<p class="news-story-summary">' + esc(st.summary) + '</p>' : '')
      + (st.img_credit ? '<p class="news-photo-credit">' + esc(st.img_credit) + '</p>' : '')
      + '<p class="news-story-credit">' + (es ? 'Historia de ' : 'Story from ') + esc(st.source || '') + (es ? ', de medios locales.' : '.') + '</p>'
      + '<a class="news-readfull" href="' + esc(st.url || '') + '" target="_blank" rel="noopener">' + (es ? 'Leer la historia completa →' : 'Read the full story →') + '</a>'
      + '</div></div>';
  }).join('');
  if (!list._newsWired) {
    list._newsWired = true;
    list.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-news-toggle]') : null;
      if (btn && list.contains(btn)) {
        var st = newsStoriesCache[parseInt(btn.getAttribute('data-news-toggle'), 10)];
        if (st && st.exclusive === true && st.source === 'Columbia County Live' && st.slug) { location.href = '/stories/' + encodeURIComponent(st.slug) + '/'; return; }
        toggleNewsRow(btn);
      }
    });
  }
}
function toggleNewsRow(btn) {
  var card = btn.closest('.news-row');
  if (!card) return;
  var detail = card.querySelector('.news-row-detail');
  if (!detail) return;
  var es = (typeof langCur !== 'undefined' && langCur === 'es');
  var open = detail.hidden;
  detail.hidden = !open;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  card.classList.toggle('open', open);
  var lbl = btn.querySelector('.news-row-more');
  if (lbl) lbl.textContent = open ? (es ? 'Ver menos' : 'See less') : (es ? 'Ver más' : 'See more');
}
function openNewsStory(i) {
  /* Today scroller cards land here (v143): the story expands inline
     in the News view list and scrolls into view — no page swap. */
  var list = document.getElementById('news-list');
  if (!list) return;
  var card = list.querySelector('.news-row[data-news-idx="' + i + '"]');
  if (!card) return;
  var btn = card.querySelector('[data-news-toggle]');
  var detail = card.querySelector('.news-row-detail');
  if (btn && detail && detail.hidden) toggleNewsRow(btn);
  card.scrollIntoView({ block: 'start' });
}
function closeNewsStory() {
  var box = document.getElementById('news-story');
  var list = document.getElementById('news-list');
  if (box) { box.hidden = true; box.innerHTML = ''; }
  if (list) {
    list.hidden = false;
    list.querySelectorAll('.news-row.open').forEach(function (card) {
      var btn = card.querySelector('[data-news-toggle]');
      if (btn) toggleNewsRow(btn);
    });
  }
}
/* NEWS RANKING (Travis, 2026-11-21 — BOTH county sites): the feed
   leads with the most INTERESTING stories, not just the newest.
   Interesting does not mean good news: wild, crazy, odd or
   remarkable things that happened in town are prized (unusual
   wildlife, record catches, strange happenings, big community
   moments, curious local history/science). Crime, blotter and
   general bad news sink to the bottom, capped at one story in the
   first six shown. Politics never reaches this code — fetch_news.py
   already filtered it out upstream; do not weaken that.
   The sort lives HERE, in the rendering, because the fetcher
   regenerates data/news.json every cycle — any order baked into
   the data file washes away on the next refresh. Every story the
   Today scroller and the News view show comes through
   buildNewsScroller(), so ranking the array once here ranks both.
   Tiers (0 first):
     0 high    — high-interest local: the lead material
     1 useful  — useful everyday local: notices, bazaars, season
                 and weather columns, community gatherings
     2 routine — ordinary local items: council/admin, columns
     3 crime   — crime/blotter and general bad news
   A story carrying an explicit "tier" name in the data (set by an
   agent, e.g. to promote a genuinely major local safety story out
   of the crime tier) always wins over the keyword guess. Inside a
   tier: newest first. The keyword lists mirror fetch_news.py's
   classify_tier() — keep the two in step. Maintainer write-up:
   ccl-redesign/NEWS-WIRING.md ("News ranking" section). */
var NEWS_TIER_ORDER = { high: 0, useful: 1, routine: 2, crime: 3 };
var NEWS_CRIME_WORDS = [
  'arrested', 'arrest', 'charged', 'pleads', 'pleaded', 'convicted',
  'sentenced', 'jail', 'prison', 'inmate', 'burglary', 'robbery',
  'theft', 'stolen', 'assault', 'shooting', 'stabbing', 'homicide',
  'murder', 'dui', 'overdose', 'fatal', 'killed', 'body found',
  'missing person', 'missing', 'death', 'indicted', 'blotter',
  'police', 'sheriff', 'measles', 'outbreak', 'dies', 'died'
];
var NEWS_HIGH_WORDS = [
  'record', 'biggest', 'largest', 'rare', 'unusual', 'strange',
  'odd', 'giant', 'massive', 'whale', 'eagle', 'aurora',
  'northern lights', 'meteor', 'eclipse', 'king tide',
  'cat of the week', 'dog of the week', 'pet of the week',
  'special olympics', 'championship', 'state title', 'semifinal',
  'semifinals', 'debut', 'museum', 'holiday tree', 'capitol',
  'launched', 'celebrates', 'celebrating', 'celebration', 'rescue',
  'rescued', 'catch', 'haunted', 'ghost', 'discovers', 'discovered',
  'discovery', 'miracle', 'returns', 'oldest', 'mystery'
];
var NEWS_USEFUL_WORDS = [
  'bazaar', 'market', 'fair', 'party', 'season', 'delayed',
  'delay', 'opens', 'opening', 'closes', 'closing', 'closed',
  'schedule', 'inspection', 'inspections', 'scored', 'harvest',
  'fishing', 'crab', 'library', 'registration', 'tickets',
  'weather', 'surf', 'tides', 'clinic', 'holiday', 'school',
  'parade', 'festival'
];
function newsWordHit(text, words) {
  for (var i = 0; i < words.length; i++) {
    var w = words[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp('\\b' + w + '\\b').test(text)) return words[i];
  }
  return null;
}
function newsTierOf(s) {
  if (s && Object.prototype.hasOwnProperty.call(NEWS_TIER_ORDER, s.tier)) return s.tier;
  var t = ((s && s.title) || '').toLowerCase();
  var text = t + ' ' + ((s && s.summary) || '').toLowerCase();
  /* Crime/bad-news is checked first, so a grim story never rides a
     positive keyword to the top. */
  if (newsWordHit(text, NEWS_CRIME_WORDS)) return 'crime';
  if (t.indexOf('weather') !== -1) return 'useful';
  if (t.indexOf('photos:') === 0 || newsWordHit(text, NEWS_HIGH_WORDS)) return 'high';
  if (newsWordHit(text, NEWS_USEFUL_WORDS)) return 'useful';
  return 'routine';
}
function rankNewsStories(stories) {
  var arr = (stories || []).slice();
  arr.forEach(function (s) { s._ntier = NEWS_TIER_ORDER[newsTierOf(s)]; });
  arr.sort(function (a, b) {
    if (a._ntier !== b._ntier) return a._ntier - b._ntier;
    var da = a.date || '', db = b.date || '';
    return da < db ? 1 : (da > db ? -1 : 0);
  });
  /* Crime cap: at most one crime-tier story in the first six shown;
     extras drop below position six, order preserved. (If the whole
     feed is nearly all crime there may be nothing to backfill with —
     stories are never dropped, only reordered.) */
  var head = arr.slice(0, 6), tail = arr.slice(6);
  var headCrime = head.filter(function (s) { return s._ntier === 3; });
  if (headCrime.length > 1) {
    var demoted = headCrime.slice(1);
    head = head.filter(function (s) { return demoted.indexOf(s) === -1; });
    var fill = [];
    tail = tail.filter(function (s) {
      if (s._ntier !== 3 && fill.length < demoted.length) { fill.push(s); return false; }
      return true;
    });
    arr = head.concat(fill, tail, demoted);
  }
  arr.forEach(function (s) { delete s._ntier; });
  return arr;
}

function newsOwnFirst(list) {
  var own = list.filter(newsIsOwnStory);
  if (!own.length) return list;
  return own.concat(list.filter(function (s) { return !newsIsOwnStory(s); }));
}

/* Freshness decay (Dec 21 night): hand rank leads 2 days, then newer
   stories pass it — stale exclusives must not bury today's originals. */
function newsEffRank(s) {
  /* Rank 90+ is the ended/expired marker (e.g. rank 96 on a Monday
     event story): it must sink below decayed stories, never ride
     freshness back near the top after its date passes (Dec 22 2026
     Spice Kits defect). Exclusive keeps its hand rank until replaced,
     matching tab-news.js. */
  if (s && s.rank >= 90) return 120;
  if (s && s.exclusive === true && newsIsOwnStory(s)) return s.rank || 50;
  var d = new Date(((s && (s.published_at || s.date)) || '') + (s && s.published_at ? '' : 'T12:00:00'));
  var age = isNaN(d.getTime()) ? 999 : (Date.now() - d.getTime()) / 86400000;
  return age <= 2 ? (s.rank || 50) : 99;
}
function newsFreshSort(a, b) {
  var r = newsEffRank(a) - newsEffRank(b);
  if (r) return r;
  var da = a.published_at || a.date || '', db = b.published_at || b.date || '';
  return da < db ? 1 : (da > db ? -1 : 0);
}
function buildNewsScroller() {
  var sec = document.getElementById('news-scroll');
  var track = document.getElementById('news-scroll-track');
  if (!sec || !track) return;
  Promise.all([getSnapshot('news.json'),
               getSnapshot('news-extra.json').catch(function () { return null; })])
  .then(function (pair) {
    var data = pair[0], extra = pair[1];
    /* Dec 21 2026 (Travis: homepage showed only two stories): merge
       own originals from news-extra like tab-news.js does, dedupe by
       normalized title and retain the complete ranked archive. */
    var seenT = {}, merged = [];
    (((extra && extra.stories) || []).concat((data && data.stories) || [])).forEach(function (st) {
      var k = (st.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (!k || seenT[k]) return;
      seenT[k] = 1;
      merged.push(st);
    });
    merged.sort(newsFreshSort);
    var stories = newsDedupeClusters(merged);
    newsStoriesCache = stories;
    renderNewsList();
    if (!stories.length) { sec.hidden = true; return; }
    /* REDESIGN FIX BATCH (Travis, 2026-11-20): no auto-scroll, no
       clones. Cards open the story inside the News view. */
    track.innerHTML = stories.map(function (st, i) { return newsCardHtml(st, i); }).join('');
    track.querySelectorAll('.nws-card').forEach(function (card) {
      card.addEventListener('click', function (e) {
        var idx = parseInt(card.getAttribute('data-news-idx'), 10);
        var st = stories[idx];
        /* Travis Dec 25 2026: Exclusive cards go straight to the full
           story page with all pictures, never inline summary expand. */
        if (st && st.exclusive === true && st.source === 'Columbia County Live' && st.slug) { location.href = '/stories/' + encodeURIComponent(st.slug) + '/'; return; }
        e.preventDefault();
        newsEnter('today');
        openNewsStory(idx);
      });
    });
    sec.hidden = false;
  }).catch(function () { sec.hidden = true; });
}
var newsEntryBtn = document.getElementById('news-entry');
if (newsEntryBtn) newsEntryBtn.addEventListener('click', function () { closeNewsStory(); newsEnter('more'); });
/* Item 4k(6): the Events entry card is gone (Travis, 2026-11-20
   23:02); Today's way in is the "See all the news" row under the
   news scroller, returning to Today. */
var newsSeeAllBtn = document.getElementById('news-see-all');
if (newsSeeAllBtn) newsSeeAllBtn.addEventListener('click', function () { closeNewsStory(); newsEnter('today'); });
var newsViewBack = document.getElementById('news-view-back');
if (newsViewBack) newsViewBack.addEventListener('click', function () { if (typeof cclShowView === 'function') cclShowView(newsReturnView || 'today'); });
/* Desktop arrows for the swipe scrollers (events + news): they page
   the viewport; the scroll position then stays where it was left. */
document.querySelectorAll('.sc-arrow').forEach(function (btn) {
  btn.addEventListener('click', function () {
    var vp = document.getElementById(btn.getAttribute('data-for'));
    if (!vp) return;
    var dir = parseInt(btn.getAttribute('data-dir'), 10) || 1;
    vp.scrollBy({ left: dir * Math.round(vp.clientWidth * 0.85), behavior: 'smooth' });
  });
});
buildNewsScroller();

/* Boot safety net: if an init path rendered before this block's
   functions were reachable, apply the town photo and build the
   scroller once everything has settled. */
setTimeout(function () {
  homePhotoApply();
  if (typeof eventsCache !== 'undefined' && eventsCache) buildEventScroller();
  buildNewsScroller();
}, 1200);

/* (d) REDESIGN ITEM 2b: the Today forecast card mirrors the Outdoors
   forecast pills — the same .forecast-week component, filled by the
   same renderWeekStrip from the same NWS data. A MutationObserver
   keeps the Today copy in sync (the same mirroring pattern the pins
   system uses for its copies), and the document-delegated drag-scroll
   above already covers every .forecast-week, this one included. */
(function mirrorTodayWx() {
  var srcEl = document.getElementById('forecast-week');
  var dstEl = document.getElementById('forecast-week-today');
  if (!srcEl || !dstEl) return;
  var sync = function () {
    if (dstEl.innerHTML !== srcEl.innerHTML) dstEl.innerHTML = srcEl.innerHTML;
    var su = document.getElementById('forecast-updated');
    var du = document.getElementById('forecast-updated-today');
    if (su && du && du.textContent !== su.textContent) du.textContent = su.textContent;
  };
  new MutationObserver(sync).observe(srcEl, { childList: true, subtree: true, characterData: true });
  var su0 = document.getElementById('forecast-updated');
  if (su0) new MutationObserver(sync).observe(su0, { childList: true, subtree: true, characterData: true });
  sync();
})();

/* ---------- ccl-v269 sponsor spacing on phones (Travis 2026-12-21) ----------
   Audit mirror of the TCL fix: Today clustered founding seat 3 +
   nonprofit house cell + merch card together, with Support right
   after events near founding seat 1. On phones Support moves after
   Your Town and merch moves after the news scroller, so sponsor/
   support cards sit evenly through the page, none adjacent.
   Desktop order restored unchanged. */
(function () {
  var support = document.getElementById("support-card");
  var merch = document.getElementById("merch-card-today");
  var go = document.getElementById("go-card");
  var briefing = document.getElementById("briefing-card");
  var frontpage = document.getElementById("frontpage");
  var news = document.getElementById("news-scroll");
  if (!support || !merch || !go || !briefing || !frontpage || !news || !window.matchMedia) return;
  var mq = window.matchMedia("(max-width: 899px)");
  function before(node, anchor) { anchor.parentNode.insertBefore(node, anchor); }
  function weave() { before(support, go); before(merch, briefing); }
  function restore() { before(support, frontpage); before(merch, news); }
  function apply() { if (mq.matches) { weave(); } else { restore(); } }
  if (mq.addEventListener) { mq.addEventListener("change", apply); }
  else if (mq.addListener) { mq.addListener(apply); }
  apply();
})();

/* Newsletter signup card: separate from the Today sponsor panels,
   bottom of every other view. Columbia routes to the live Beehiiv
   signup. Tillamook has no separate sending edition yet (Beehiiv Free
   holds one list and the Dec 21 issue was Columbia-only), so its card
   is an honest waitlist and never routes Tillamook readers onto the
   Columbia list. Promotion rule: always state free perks, reader
   merch discount codes, and more perks coming, without claiming a
   code is active before it is created, tested, and announced. */
(function () {
  var tillamook = /tillamook/i.test(document.title);
  function card() {
    var el = document.createElement('article');
    el.className = 'card newsletter-card';
    var logoImg = '<img class="newsletter-logo" src="img/logo-ccl-transparent.png" alt="" loading="lazy" decoding="async">';
    if (tillamook) {
      el.setAttribute('aria-label', 'Tillamook County Live Weekly waitlist');
      el.innerHTML = logoImg + '<div class="card-head"><h2>Tillamook County Live Weekly is coming, free</h2></div>'
        + '<p class="card-note">The separate Tillamook edition is in prep and not sending yet, so we are not putting Tillamook readers on the Columbia County list. Join the free waitlist and we will email you when the Tillamook edition launches: one email a week with the Editor\u2019s Pick story, what you need to know, more local picks, and your full week of events. Free reader perks will include merch discount codes in the newsletter, with more perks coming. No paywall, unsubscribe anytime.</p>'
        + '<p><a class="share-btn primary" data-goatcounter-click="newsletter-waitlist-tillamook" href="mailto:nomadov3rland@gmail.com?subject=Tillamook%20County%20Live%20Weekly%20waitlist&body=Please%20add%20me%20to%20the%20free%20Tillamook%20County%20Live%20Weekly%20waitlist.%0A%0AName%3A%0ATown%3A">Join the free waitlist \u2192</a></p>';
    } else {
      el.setAttribute('aria-label', 'Columbia County Live Weekly newsletter signup');
      el.innerHTML = logoImg + '<div class="card-head"><h2>Columbia County Live Weekly, free in your email</h2></div>'
        + '<p class="card-note">One email a week: the Editor\u2019s Pick story, what you need to know, more local picks, and your full week of events in one calendar. Free perks for readers include merch discount codes in the newsletter, with more perks coming. Free, no paywall, unsubscribe anytime.</p>'
        + '<p><a class="share-btn primary" data-goatcounter-click="newsletter-signup" href="https://countyliveweekly.beehiiv.com/subscribe" target="_blank" rel="noopener">Sign up free \u2192</a></p>';
    }
    return el;
  }
  document.querySelectorAll('section.view').forEach(function (view) {
    if (view.id === 'view-today') {
      // A sibling of the entire panel, including when mobile moves individual sponsors.
      var panel = view.querySelector('#founding-panel');
      if (panel) { panel.after(card()); return; }
      var merch = view.querySelector('#merch-card-today');
      if (merch && merch.parentNode) { merch.parentNode.insertBefore(card(), merch.nextSibling); return; }
    }
    view.appendChild(card());
  });
})();

/* Back to top popup (Travis, Dec 21 2026): small button appears
   after scrolling, sits above the bottom tab bar. */
(function () {
  var btn = document.createElement('button');
  btn.type = 'button'; btn.id = 'back-to-top'; btn.textContent = '\u2191 Top';
  btn.setAttribute('aria-label', 'Back to top');
  btn.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: 'smooth' }); });
  document.body.appendChild(btn);
  function onScroll() { btn.classList.toggle('show', window.scrollY > 600); }
  window.addEventListener('scroll', onScroll, { passive: true }); onScroll();
})();
