// BIXI stations: positions from the notebook's GeoJSON, availability live from BIXI's GBFS feed.
// Metro stations: from the STM's GTFS feed, cross-listed with BIXI in the notebook.

// On phones, start zoomed in on downtown so the metro markers do not overlap (touch targets, WCAG 2.5.8).
const isPhone = window.matchMedia('(max-width: 700px)').matches;
const START_VIEW = isPhone ? { center: [45.505, -73.57], zoom: 14 } : { center: [45.52, -73.6], zoom: 12 };
// A click on any dot (métro, Bixi, trip ends, your location, saved points) stays with that dot: it does not also count
// as a click on the map, which (outside the circle) goes back to the starting view.
L.CircleMarker.mergeOptions({ bubblingMouseEvents: false });
const map = L.map('map', { preferCanvas: true })
  .setView(START_VIEW.center, START_VIEW.zoom);
// Panes, bottom to top: coloured land patches, the dashed circle, metro lines, place labels, then the dots.
// None of them take clicks, so the BIXI and metro dots (in the overlay pane above) stay clickable.
[['patches', 330], ['selectArea', 340], ['labels', 360]].forEach(function (pane) {
  const el = map.createPane(pane[0]);
  el.style.zIndex = pane[1];
  el.style.pointerEvents = 'none';
});

// The island's transit-density hexagons show on the map only while the side panel's
// "Want to learn about the transportation land area...?" section is open. It starts closed.
(function linkPatchesToLandSection() {
  const land = document.querySelector('.land-details');
  const show = function () {
    map.getPane('patches').style.display = land && land.open ? '' : 'none';
    if (land && land.open && patchLayer && !selection) { map.fitBounds(L.featureGroup(patchLayer.getLayers()).getBounds()); }   // the whole island
  };
  if (land) { land.addEventListener('toggle', show); }
  show();
})();

// Esri World Light Gray Canvas: a pale grey street map, with its labels drawn above the coloured patches.
// No API key needed. Its tiles stop at zoom 16, so closer zooms enlarge them.
const ESRI_GRAY = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/';
L.tileLayer(ESRI_GRAY + 'World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
  maxZoom: 19, maxNativeZoom: 16,
  attribution: 'Base map &copy; <a href="https://www.esri.com">Esri</a>, HERE, Garmin, &copy; OpenStreetMap contributors | Station data: <a href="https://bixi.com/en/open-data">BIXI Montréal</a>'
}).addTo(map);
L.tileLayer(ESRI_GRAY + 'World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {
  maxZoom: 19, maxNativeZoom: 16, pane: 'labels'
}).addTo(map);

// Phones: the map credits wrap across the whole bottom of the map, so the bottom-left corner ("Add a point")
// is lifted by their height (kept up to date as they wrap). style.css uses --credits-h on phones only.
(function liftAboveCredits() {
  const credits = map.attributionControl && map.attributionControl.getContainer();
  if (!credits || !window.ResizeObserver) { return; }
  new ResizeObserver(function () {
    map.getContainer().style.setProperty('--credits-h', credits.offsetHeight + 'px');
  }).observe(credits);
})();

const STATUS_URL = 'https://gbfs.velobixi.com/gbfs/en/station_status.json';
const REFRESH_MS = 60 * 1000;   // GBFS updates often; once a minute is plenty
const STM_STATUS_URL = '/api/stm/service-status';
const STM_REFRESH_MS = 60 * 1000;

// Colour classes: how many of the thing you are looking for (bikes or docks). Oranges: darker means more.
const classes = [
  { label: 'None', min: 0, max: 0, colour: '#FBE4D2' },
  { label: '1 to 3', min: 1, max: 3, colour: '#F4C2A5' },
  { label: '4 to 9', min: 4, max: 9, colour: '#EA9467' },
  { label: '10 or more', min: 10, max: Infinity, colour: '#D4572A' },
  { label: 'Closed / no data', colour: '#D3CFCA' }
];

let walkM = 300;         // the walking distance from the slider (300 m, about 4 minutes, is the notebook's "near a metro")
const WALK_M_PER_MIN = 80;   // about 4.8 km/h
const MONTREAL_BOUNDS = L.latLngBounds([45.35, -74.05], [45.75, -73.35]);   // roughly where the BIXI stations are
const lineColours = { Green: '#00B300', Orange: '#D95700', Yellow: '#FFD900', Blue: '#0095E6' };   // STM's own colours
const routeLines = { '1': 'Green', '2': 'Orange', '4': 'Yellow', '5': 'Blue' };
// Station order along each line (metro_id), end to end. Transfer stations appear on every line they serve.
const lineOrder = {
  Green: ['M118', 'M120', 'M122', 'M124', 'M126', 'M128', 'M130', 'M132', 'M134', 'M136', 'M138', 'M140', 'M142', 'M144',
    'M146', 'M148', 'M150', 'M152', 'M154', 'M156', 'M158', 'M160', 'M162', 'M164', 'M166', 'M168', 'M170'],
  Orange: ['M222', 'M224', 'M228', 'M230', 'M232', 'M234', 'M236', 'M238', 'M242', 'M244', 'M132', 'M248', 'M250', 'M252',
    'M254', 'M256', 'M258', 'M146', 'M262', 'M264', 'M266', 'M268', 'M270', 'M272', 'M274', 'M276', 'M278', 'M280',
    'M282', 'M286', 'M288'],
  Yellow: ['M146', 'M452', 'M454'],
  Blue: ['M236', 'M534', 'M536', 'M538', 'M540', 'M542', 'M544', 'M546', 'M272', 'M552', 'M554', 'M556']
};

let mode = 'bikes';      // the one interaction: 'bikes' (I want to ride) or 'docks' (I want to park)
let status = {};         // station_id -> live status
let stationsLayer;       // the BIXI circles on the map (all of them, or only the near ones)
let allStations = [];    // every BIXI circle, shown or not
let metroLayer;          // metro stations as round dots (computers, and phones when zoomed out)
let metroIconLayer;      // phones only: the same stations as "M" icons, shown when zoomed in
let metroIconById = {};  // metro_id -> "M" icon
const M_ICON_ZOOM = 15;  // phones: from this zoom in, the dots turn into "M" icons
let metroById = {};      // metro_id -> marker
let disruptionLayer;     // red segments and dashed lines drawn over the metro lines
let selection = null;    // { latlng, radius, label }: the circle chosen by location, metro click or search
let selectCircle;        // the circle drawn for it
let moveHandle;          // the round handle in the middle of the circle: drag it to move the circle
let metroLinePolylines = {};   // line name -> the full métro line on the map (yellow)
let metroLineCasings = {};     // line name -> its faint dark edge underneath
let networkLayer;        // the métro lines cut to the circle (bold), Morphocode-style
let downStations = new Set();   // metro_ids closed by an STM disruption right now
let busRoutes = null;    // [{ route, pts (Web Mercator), bounds }]: one shape per bus route and direction
let busStops = null;     // [{ latlng, p (Web Mercator) }]
let busFailed = false;   // the bus files did not load
let busLayer;            // the bus routes and stops cut to the circle (Morphocode's "Bus network")
const BUS_BLUE = '#2F3BD9';
let bixiMissing = false; // the BIXI station file did not load: the map shows only the metro and STM status
let patchLayer;          // the island's transit-density hexagons (main map only)
let overviewQueued = false;
let metroAlerts = [];    // { kind: 'disruption' | 'notice', title, description, lines, stations, wholeLine }

function countFor(s) {
  if (!s || !s.is_installed || !s.is_renting) { return null; }
  return mode === 'bikes' ? s.num_bikes_available : s.num_docks_available;
}

function colourFor(n) {
  if (n === null) { return classes[4].colour; }
  return classes.find(function (c) { return n >= c.min && n <= c.max; }).colour;
}

function popupFor(p) {
  const s = status[p.station_id];
  let html = '<strong>' + p.name + '</strong><br>Capacity: ' + p.capacity + ' docks' +
    '<br>Nearest metro: ' + p.metro_name + ' (' + p.lines + '), ' + p.metro_dist_m + ' m';
  if (!s) { return html + '<br><em>No live data</em>'; }
  if (!s.is_installed || !s.is_renting) { return html + '<br><em>Station closed</em>'; }
  const ebikes = s.num_ebikes_available || 0;
  return html +
    '<br>Bikes: ' + s.num_bikes_available + ' (' + ebikes + ' electric)' +
    '<br>Free docks: ' + s.num_docks_available +
    '<br><small>Updated ' + new Date(s.last_reported * 1000).toLocaleTimeString() + '</small>';
}

// Live totals for the BIXI stations within walkM of a metro station, counted on the fly.
function metroPopup(p, latlng) {
  let stations = 0, bikes = 0, docks = 0, capacity = 0;
  allStations.forEach(function (layer) {
    if (map.distance(latlng, layer.getLatLng()) > walkM) { return; }
    stations += 1;
    capacity += layer.feature.properties.capacity || 0;
    const s = status[layer.feature.properties.station_id];
    if (s && s.is_installed && s.is_renting) { bikes += s.num_bikes_available; docks += s.num_docks_available; }
  });
  let html = '<strong>Métro ' + p.metro_name + '</strong><br>' + p.lines + ' line' + (p.lines.indexOf('/') > -1 ? 's' : '');
  const disruptions = metroAlerts.filter(function (alert) {
    return alert.kind === 'disruption' && affects(alert, p.metro_id, p.lines.split(' / '));
  });
  const notices = metroAlerts.filter(function (alert) {
    return alert.kind === 'notice' && alert.stations.indexOf(p.metro_id) > -1;
  });
  if (disruptions.length) {
    html += '<br><strong class="down-text">Service disruption:</strong>' +
      disruptions.map(function (alert) { return '<br>' + escapeHTML(alert.description); }).join('');
  }
  if (notices.length) {
    html += '<br><strong>STM notice' + (notices.length > 1 ? 's' : '') + ':</strong>' +
      notices.map(function (alert) { return '<br><small>' + escapeHTML(alert.description) + '</small>'; }).join('');
  }
  if (bixiMissing) { return html + '<br><em>BIXI stations could not be loaded</em>'; }
  if (stations === 0) { return html + '<br><em>No BIXI station within ' + walkM + ' m</em>'; }
  return html + '<br>' + stations + ' BIXI station' + (stations > 1 ? 's' : '') + ' within ' + walkM + ' m (' +
    capacity + ' docks)<br>Right now: ' + bikes + ' bikes, ' + docks + ' free docks';
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, function (character) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
  });
}

function textFor(entries) {
  if (!Array.isArray(entries)) { return ''; }
  const entry = entries.find(function (item) {
    return item && item.text && String(item.language || '').toLowerCase().startsWith('en');
  }) || entries.find(function (item) { return item && item.text; });
  return entry ? String(entry.text) : '';
}

function linesForAlert(alert) {
  const entities = Array.isArray(alert.informed_entities) ? alert.informed_entities : [];
  const lines = new Set();
  entities.forEach(function (entity) {
    if (!entity) { return; }
    const route = String(entity.route_short_name || entity.route_id || '').trim();
    const routeNumber = route.replace(/^0+/, '');
    if (routeLines[routeNumber]) { lines.add(routeLines[routeNumber]); }
    Object.keys(lineColours).forEach(function (line) {
      if (route.toLowerCase().includes(line.toLowerCase())) { lines.add(line); }
    });
  });
  return Array.from(lines);
}

// active_periods is one {start, end} object (Unix seconds); a missing end means "until further notice".
function isActiveNow(alert) {
  const periods = [].concat(alert.active_periods || []);
  if (!periods.length) { return true; }
  const now = Date.now() / 1000;
  return periods.some(function (p) {
    return (!p.start || p.start <= now) && (!p.end || now <= p.end);
  });
}

// Lower case, no accents, punctuation as spaces: "Square-Victoria–OACI" -> " square victoria oaci ".
function normalise(text) {
  return ' ' + String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
}

// Metro stop codes are "10" + the 3 digits of our metro_id: 10552 is Fabre (M552).
function stationsFromStopCodes(entities) {
  return entities.map(function (entity) { return String(entity && entity.stop_code || ''); })
    .filter(function (code) { return /^10\d{3}$/.test(code) && metroById['M' + code.slice(2)]; })
    .map(function (code) { return 'M' + code.slice(2); });
}

// Stations of `line` named in the alert text. Two or more names ("between X and Y") cover everything in between.
function stationsFromText(text, line) {
  const order = lineOrder[line];
  const found = [];
  order.forEach(function (id, index) {
    if (!metroById[id]) { return; }   // metro file did not load
    const name = metroById[id].feature.properties.metro_name;
    const variants = [name, name.split('–')[0]];   // "Square-Victoria–OACI" is often just "Square-Victoria"
    if (variants.some(function (v) { return text.indexOf(normalise(v)) > -1; })) { found.push(index); }
  });
  if (found.length < 2) { return found.map(function (i) { return order[i]; }); }
  return order.slice(Math.min.apply(null, found), Math.max.apply(null, found) + 1);
}

// Turns a raw STM alert into what the map needs, or null if it is not about the metro (or says service is normal).
function classifyAlert(alert) {
  const lines = linesForAlert(alert);
  if (!lines.length) { return null; }
  const texts = [].concat(alert.header_texts || [], alert.description_texts || [])
    .map(function (t) { return t && t.text || ''; }).join(' ');
  if (/service normal|normal metro service/.test(normalise(texts))) { return null; }

  const title = textFor(alert.header_texts) || 'STM service notice';
  const description = (textFor(alert.description_texts) || title).replace(/<[^>]*>/g, '').trim();
  const entities = Array.isArray(alert.informed_entities) ? alert.informed_entities : [];
  let stations = stationsFromStopCodes(entities);
  const hasStopCodes = entities.some(function (e) { return e && e.stop_code; });
  const lineLevel = !hasStopCodes || /your line|votre ligne/.test(normalise(title));

  // A station-level alert (closed entrance, works outside, bus terminus moved) is a notice: the station still runs.
  if (!lineLevel) {
    return { kind: 'notice', title: title, description: description, lines: lines, stations: stations, wholeLine: false,
      until: untilFor(alert) };
  }
  if (!stations.length) {
    const text = normalise(texts);
    lines.forEach(function (line) { stations = stations.concat(stationsFromText(text, line)); });
  }
  return { kind: 'disruption', title: title, description: description, lines: lines, stations: stations,
    wholeLine: stations.length === 0, until: untilFor(alert) };
}

// The end of the alert's active period (a Date), or null for "until further notice".
function untilFor(alert) {
  const ends = [].concat(alert.active_periods || []).map(function (p) { return Number(p && p.end); }).filter(Boolean);
  return ends.length ? new Date(Math.max.apply(null, ends) * 1000) : null;
}

function affects(alert, metroId, stationLines) {
  if (alert.stations.indexOf(metroId) > -1) { return true; }
  return alert.wholeLine && alert.lines.some(function (line) { return stationLines.indexOf(line) > -1; });
}

function renderMetroAlerts(allAlerts) {
  const container = document.getElementById('stm-alerts');
  container.replaceChildren();
  const alerts = allAlerts.filter(function (alert) { return alert.kind === 'disruption'; });
  const noticeCount = allAlerts.length - alerts.length;
  if (!alerts.length) {
    const message = document.createElement('p');
    message.textContent = 'Normal métro service on all lines.';
    container.appendChild(message);
  }
  if (noticeCount) {
    const message = document.createElement('p');
    message.className = 'small';
    message.textContent = noticeCount + ' station notice' + (noticeCount > 1 ? 's' : '') +
      ' (closed entrances, nearby works). Click a metro station to read them.';
    container.appendChild(message);
  }

  alerts.forEach(function (alert) {
    const item = document.createElement('article');
    item.className = 'stm-alert';
    const title = document.createElement('strong');
    title.textContent = alert.title;
    const description = document.createElement('p');
    description.textContent = alert.description;
    item.append(title, description);
    const affectedLines = document.createElement('small');
    affectedLines.textContent = alert.lines.length
      ? 'Affected line' + (alert.lines.length > 1 ? 's' : '') + ': ' + alert.lines.join(', ')
      : 'No metro line identified';
    item.appendChild(affectedLines);
    container.appendChild(item);
  });
}

function metroIcon(lines, down) {
  return L.divIcon({
    className: 'metro' + (lines.length > 1 ? ' transfer' : '') + (down ? ' down' : ''),
    html: '<span style="border-color:' + stationRing(lines) + '">M</span>',   // white, ringed in the line's colour (red when disrupted)
    iconSize: [24, 24]   // 24 px tap area (WCAG 2.5.8); the visible square inside stays 14 px
  });
}

// Station dots (Morphocode-style): white with a ring in the line's STM colour; transfer stations are larger, with a black ring.
// A disrupted station is red. Outside a chosen circle the dots fade back, like the lines.
function stationRing(lines) {
  return lines.length > 1 ? '#111111' : lineColours[lines[0]];
}

function metroDotStyle(lines, down, faded) {
  if (down) { return { radius: 7, weight: 2.5, color: '#7a0000', fillColor: '#d62728', fillOpacity: 1, opacity: 1 }; }
  return {
    radius: lines.length > 1 ? 7 : 5.5, weight: 3, color: stationRing(lines), fillColor: '#ffffff',
    opacity: faded ? 0.45 : 1, fillOpacity: faded ? 0.6 : 1
  };
}

// Phones: dots when zoomed out, "M" icons when zoomed in. Computers always show the dots.
function showingIcons() {
  return !!metroIconLayer && map.getZoom() >= M_ICON_ZOOM;
}

// ---- Layer switches ("Show on the map" in the "I want to..." panel) ----------------------------------------
// Bixi: the station dots. Métro: lines, stations and disruption marks. Bus: the routes and stops inside the circle.
// Lines live in their own panes, so hiding a pane hides them; the dots are layers added to or removed from the map.
// On the main map only the métro starts on (so its stations can be clicked); Bixi and bus stay off over the island
// hexagons until switched on. Choosing a place turns all three on; "Refresh" goes back to the main-map setting.
const MAIN_MAP_LAYERS = { bixi: false, metro: true, bus: false };
const STATION_VIEW_LAYERS = { bixi: true, metro: true, bus: true };
const layerShown = Object.assign({}, MAIN_MAP_LAYERS);

function setLayerShown(name, on) {
  layerShown[name] = on;
  if (name === 'bixi' && stationsLayer) {
    if (on) { map.addLayer(stationsLayer); refilter(); } else { map.removeLayer(stationsLayer); }
  }
  if (name === 'metro') {
    ['metroLines', 'network'].forEach(function (pane) { if (map.getPane(pane)) { map.getPane(pane).style.display = on ? '' : 'none'; } });
    updateMetroView();
  }
  if (name === 'bus' && map.getPane('busNetwork')) {
    map.getPane('busNetwork').style.display = on ? '' : 'none';
  }
}

// Sets the three switches (and their checkboxes in the "Show on the map" panel), e.g. setLayers(MAIN_MAP_LAYERS).
function setLayers(states) {
  Object.keys(states).forEach(function (name) {
    const box = document.querySelector('.layers-panel input[data-layer="' + name + '"]');
    if (box) { box.checked = states[name]; }
    setLayerShown(name, states[name]);
  });
}

function updateMetroView() {
  if (!metroLayer) { return; }
  if (!layerShown.metro) {   // switched off: neither the dots nor the "M" icons
    [metroLayer, metroIconLayer].forEach(function (group) { if (group && map.hasLayer(group)) { map.removeLayer(group); } });
    return;
  }
  const icons = showingIcons();
  if (icons && map.hasLayer(metroLayer)) { map.removeLayer(metroLayer); }
  if (!icons && !map.hasLayer(metroLayer)) { map.addLayer(metroLayer); }
  if (!metroIconLayer) { return; }
  if (icons && !map.hasLayer(metroIconLayer)) { map.addLayer(metroIconLayer); }
  if (!icons && map.hasLayer(metroIconLayer)) { map.removeLayer(metroIconLayer); }
}

// The station's dot or "M" icon, whichever is on the map now.
function shownMetro(id) {
  return showingIcons() ? metroIconById[id] : metroById[id];
}

function latLngsFor(ids) {
  return ids.map(function (id) { return metroById[id].getLatLng(); });
}

// One polyline per line, through its stations in order, under the BIXI dots. Each line in its STM colour, drawn
// Morphocode-style: a medium-bold line with a faint dark edge (so the yellow line still shows on the light grey basemap).
function drawMetroLines() {
  map.createPane('metroLines').style.zIndex = 350;
  Object.keys(lineOrder).forEach(function (line) {
    const latlngs = latLngsFor(lineOrder[line]);
    metroLineCasings[line] = L.polyline(latlngs, {
      pane: 'metroLines', color: '#111111', weight: 6.5, opacity: 0.25, interactive: false, lineCap: 'round'
    }).addTo(map);
    metroLinePolylines[line] = L.polyline(latlngs, {
      pane: 'metroLines', color: lineColours[line], weight: 4.5, opacity: 1, interactive: false, lineCap: 'round'
    }).addTo(map);
  });
  map.createPane('network').style.zIndex = 355;   // the métro inside the circle, just above the full lines
  networkLayer = L.layerGroup().addTo(map);
  disruptionLayer = L.layerGroup().addTo(map);
}

// Down stations turn red; a stretch between two down stations in a row turns red; a disruption we cannot place
// on specific stations draws the whole line dashed red.
function updateMetroMarkers() {
  if (!metroLayer) { return; }
  const disruptions = metroAlerts.filter(function (alert) { return alert.kind === 'disruption'; });
  const down = new Set();
  disruptions.forEach(function (alert) { alert.stations.forEach(function (id) { down.add(id); }); });
  downStations = down;

  [metroLayer, metroIconLayer].forEach(function (group) {
    if (!group) { return; }
    group.eachLayer(function (layer) {
      const lines = layer.feature.properties.lines.split(' / ');
      const isDown = down.has(layer.feature.properties.metro_id);
      if (layer.setIcon) { layer.setIcon(metroIcon(lines, isDown)); }
      else { layer.setStyle(metroDotStyle(lines, isDown, !!selection && !inSelection(layer))); }
    });
  });

  disruptionLayer.clearLayers();
  Object.keys(lineOrder).forEach(function (line) {
    const order = lineOrder[line];
    for (let i = 1; i < order.length; i++) {
      if (down.has(order[i - 1]) && down.has(order[i])) {
        L.polyline(latLngsFor([order[i - 1], order[i]]), {
          pane: 'metroLines', color: '#d62728', weight: 7, interactive: false
        }).addTo(disruptionLayer);
      }
    }
    const unplaced = disruptions.some(function (alert) { return alert.wholeLine && alert.lines.indexOf(line) > -1; });
    if (unplaced) {
      L.polyline(latLngsFor(order), {
        pane: 'metroLines', color: '#d62728', weight: 3, dashArray: '8 8', interactive: false
      }).addTo(disruptionLayer);
    }
  });
}

function loadMetroStatus() {
  return fetch(STM_STATUS_URL)
    .then(function (response) {
      return response.json().then(function (data) {
        if (!response.ok) { throw new Error(data.error || 'HTTP ' + response.status + ' loading STM service status'); }
        return data;
      });
    })
    .then(function (data) {
      if (!Array.isArray(data.alerts)) {
        throw new Error('STM service-status response did not contain an alerts array.');
      }
      // The feed mixes bus and metro notices: keep only metro ones that are in effect right now.
      metroAlerts = data.alerts.filter(isActiveNow).map(classifyAlert).filter(Boolean);
      renderMetroAlerts(metroAlerts);
      updateMetroMarkers();
      document.getElementById('stm-updated').textContent =
        'Checked at ' + new Date().toLocaleTimeString() + (metroLayer ? '' :
          '. The metro station file did not load, so notices are listed here but not shown on the map.');
    })
    .catch(function (error) {
      metroAlerts = [];
      updateMetroMarkers();
      document.getElementById('stm-alerts').textContent =
        'STM service status could not be loaded. Check the local server and API key.';
      document.getElementById('stm-updated').textContent = 'STM feed unavailable';
      console.error(error);
    });
}

function inSelection(layer) {
  return map.distance(selection.latlng, layer.getLatLng()) <= selection.radius;
}

// Phones show every BIXI station. Computers show none until a place is chosen, then only those inside its circle.
function refilter() {
  stationsLayer.clearLayers();
  const waiting = !isPhone && !selection;
  allStations.forEach(function (layer) {
    if (waiting) { return; }
    if (!isPhone && !inSelection(layer)) { return; }
    stationsLayer.addLayer(layer);
  });
  if (metroLayer && map.hasLayer(metroLayer)) { metroLayer.bringToFront(); }   // keep the metro dots drawn on top
  tripEnds.forEach(function (marker) { marker.bringToFront(); });              // and the trip's start and end dots
  scheduleOverview();
  const shown = stationsLayer.getLayers().length;
  const countEl = document.getElementById('count');
  if (!countEl) { return; }   // the live feed failed and the status line was replaced
  if (waiting) {
    countEl.textContent = allStations.length + ' BIXI stations. Choose your location or a métro station to see them';
  } else if (!isPhone) {
    countEl.textContent = shown + ' BIXI station' + (shown === 1 ? '' : 's') + ' within ' + distanceText(selection.radius) +
      ' of ' + selection.label;
  } else {
    countEl.textContent = allStations.length + ' stations';
  }
}

// Draws (or moves) the one circle, shows the BIXI stations inside it and zooms to it.
function selectArea(latlng, radius, label) {
  const fromMainMap = !selection;
  selection = { latlng: latlng, radius: radius, label: label };
  if (fromMainMap) { setLayers(STATION_VIEW_LAYERS); }   // the station view shows Bixi, métro and bus (each can be switched off again)
  document.querySelector('.radius-box').hidden = false;   // the walking-distance slider appears with the first circle
  setSliderMax(latlng);                                     // the slider reaches the farthest station from here
  if (selectCircle) {
    selectCircle.setLatLng(latlng).setRadius(radius);
  } else {
    selectCircle = L.circle(latlng, {
      radius: radius, pane: 'selectArea', interactive: false,
      color: '#111111', weight: 1.5, dashArray: '4 4', fill: false
    }).addTo(map);
  }
  placeMoveHandle(latlng);
  refilter();
  map.fitBounds(latlng.toBounds(radius * 2), { padding: [20, 20], animate: false });
}

// ---- Move the circle (Morphocode-style): drag the round handle in its middle -------------------------------
// The cursor becomes a four-way "move" cross over the handle. Everything inside the circle updates while it moves.
// Keyboard: Tab to the handle, then the arrow keys move the circle 50 m (Shift: 200 m).
function placeMoveHandle(latlng) {
  if (moveHandle) { moveHandle.setLatLng(latlng); return; }
  moveHandle = L.marker(latlng, {
    draggable: true,
    keyboard: true,
    title: 'Drag to move the circle (or use the arrow keys)',
    alt: 'Move the circle',
    zIndexOffset: 2000,
    icon: L.divIcon({
      className: 'move-handle',
      iconSize: [30, 30],
      html: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" ' +
        'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/></svg>'
    })
  }).addTo(map);
  moveHandle.on('dragstart', function () { map.closePopup(); document.body.classList.add('moving-circle'); });
  moveHandle.on('drag', function () { moveCircleTo(moveHandle.getLatLng()); });
  moveHandle.on('dragend', function () { document.body.classList.remove('moving-circle'); finishMove(); });
  moveHandle.getElement().addEventListener('keydown', function (e) {
    const step = e.shiftKey ? 200 : 50;
    const dir = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (!dir) { return; }
    e.preventDefault();
    const c = moveHandle.getLatLng();
    const next = L.latLng(c.lat + dir[0] * step / 111320, c.lng + dir[1] * step / (111320 * Math.cos(c.lat * Math.PI / 180)));
    moveHandle.setLatLng(next);
    moveCircleTo(next);
    finishMove();
  });
}

function moveCircleTo(latlng) {
  if (!selection) { return; }
  selection.latlng = latlng;
  selectCircle.setLatLng(latlng);
  refilter();   // the BIXI stations, land patches, lists and the métro network inside the circle
}

function finishMove() {
  if (!selection) { return; }
  selection.label = 'this spot';
  setSliderMax(selection.latlng);
  refilter();
  setFindMessage('Showing ' + distanceText(selection.radius) + ' around this spot. Drag the circle’s middle to move it.');
}

function selectMetro(layer) {
  selectArea(layer.getLatLng(), walkM, 'Métro ' + layer.feature.properties.metro_name);
}

function restyle() {
  allStations.forEach(function (layer) {
    const n = countFor(status[layer.feature.properties.station_id]);
    layer.setStyle({ fillColor: colourFor(n) });
  });
  scheduleOverview();
}

function loadStatus() {
  return fetch(STATUS_URL)
    .then(function (response) {
      if (!response.ok) { throw new Error('HTTP ' + response.status + ' loading station_status'); }
      return response.json();
    })
    .then(function (data) {
      status = {};
      data.data.stations.forEach(function (s) { status[s.station_id] = s; });
      restyle();
      document.getElementById('status').innerHTML = '<span id="count"></span>, live availability at ' +
        new Date(data.last_updated * 1000).toLocaleTimeString() + metroNote();
      refilter();
    })
    .catch(function (err) {
      document.getElementById('status').textContent =
        'Stations loaded, but live availability could not be fetched. Open the console (F12) for details.';
      console.error(err);
    });
}

function metroNote() {
  return metroLayer ? '' : '. Metro stations could not be loaded';
}

function getJSON(url) {
  return fetch(url).then(function (response) {
    if (!response.ok) { throw new Error('HTTP ' + response.status + ' loading ' + url); }
    return response.json();
  });
}

// The metro file is optional: if it fails, the Bixi map still works, just without metro stations and lines.
const metroFile = getJSON('../data/metro_stations.geojson').catch(function (err) {
  console.error(err);
  return null;
});

// The BIXI file is optional too: if it fails, the metro stations, lines and STM service status still show.
const bixiFile = getJSON('../data/bixi_stations.geojson').catch(function (err) {
  console.error(err);
  return null;
});

// Bus routes and stops (from the STM GTFS feed, made in the bus data step): optional, and the map does not wait for them.
// Only the part inside the chosen circle is drawn (see updateBusNetwork).
Promise.all([getJSON('../data/bus_routes.geojson'), getJSON('../data/bus_stops.geojson')])
  .then(function (results) {
    busRoutes = results[0].features.map(function (f) {
      const pts = f.geometry.coordinates.map(function (c) { return CRS.project(L.latLng(c[1], c[0])); });
      return { route: f.properties.route, pts: pts, bounds: L.bounds(pts) };
    });
    busStops = results[1].features.map(function (f) {
      const c = f.geometry.coordinates;
      return { latlng: L.latLng(c[1], c[0]), p: CRS.project(L.latLng(c[1], c[0])) };
    });
    scheduleOverview();   // a circle may already be chosen
  })
  .catch(function (err) {
    console.error(err);
    busFailed = true;
    scheduleOverview();
  });

Promise.all([bixiFile, metroFile])
  .then(function (results) {
    const data = results[0];
    const metros = results[1];
    if (!data && !metros) { throw new Error('Neither the BIXI nor the metro station file could be loaded.'); }
    bixiMissing = !data;

    // Metro stations: round dots in the line's colour (white with a black ring at transfer stations).
    // Clicking one (dot or "M" icon) draws its circle, zooms in and opens its popup.
    const metroEvents = function (feature, layer) {
      layer.bindPopup(function () { return metroPopup(feature.properties, layer.getLatLng()); });
      layer.on('click', function () {
        selectMetro(layer);
        shownMetro(feature.properties.metro_id).openPopup();   // zooming in may have swapped the dot for an icon
      });
    };
    metroLayer = metros && L.geoJSON(metros, {
      pointToLayer: function (feature, latlng) {
        // Same canvas as the BIXI dots: a separate pane would put a second canvas on top that swallows their clicks.
        return L.circleMarker(latlng, metroDotStyle(feature.properties.lines.split(' / '), false));
      },
      onEachFeature: function (feature, layer) {
        metroById[feature.properties.metro_id] = layer;
        layer.bindTooltip('Métro ' + feature.properties.metro_name, { direction: 'top', offset: [0, -6] });
        metroEvents(feature, layer);
      }
    });
    // Phones: the "M" icons for when the map is zoomed in.
    metroIconLayer = metros && isPhone && L.geoJSON(metros, {
      pointToLayer: function (feature, latlng) {
        return L.marker(latlng, {
          icon: metroIcon(feature.properties.lines.split(' / '), false),
          title: 'Métro ' + feature.properties.metro_name,
          zIndexOffset: 1000
        });
      },
      onEachFeature: function (feature, layer) {
        metroIconById[feature.properties.metro_id] = layer;
        metroEvents(feature, layer);
      }
    });
    if (metroLayer) { drawMetroLines(); }

    const bixiLayer = L.geoJSON(data || [], {
      pointToLayer: function (feature, latlng) {
        return L.circleMarker(latlng, {
          radius: isPhone ? 5 : 4, weight: 1, color: '#4a4a4a', fillOpacity: 1, fillColor: classes[4].colour
        });
      },
      onEachFeature: function (feature, layer) {
        // A function, so the popup shows the latest status when it opens.
        layer.bindPopup(function () { return popupFor(feature.properties); });
      }
    });
    allStations = bixiLayer.getLayers();
    stationsLayer = L.layerGroup();
    stationsLoaded = true;
    if (metroLayer) { map.on('zoomend', updateMetroView); }

    addControls();
    setLayers(selection ? STATION_VIEW_LAYERS : MAIN_MAP_LAYERS);   // a place may already be chosen before the stations load
    addLocateControl();
    setUpFindBox(metros);
    setUpTripCheck(metros);
    if (bixiMissing) {
      document.getElementById('status').textContent = 'The BIXI station file could not be loaded, so only métro ' +
        'stations and STM service status are shown. Try reloading the page.';
    } else {
      document.getElementById('status').innerHTML = '<span id="count"></span>, loading live availability...' + metroNote();
      refilter();
      loadStatus();
      setInterval(loadStatus, REFRESH_MS);
    }
    loadMetroStatus();
    setInterval(loadMetroStatus, STM_REFRESH_MS);
  })
  .catch(function (err) {
    stationsLoaded = true;   // the island view still counts the bus stops
    scheduleOverview();
    document.getElementById('status').textContent =
      'Could not load the BIXI or the metro station file, so the map cannot show any stations. Try reloading the page.';
    document.getElementById('stm-updated').textContent =
      'STM service status was not checked, because the map could not load its station data. Try reloading the page.';
    console.error(err);
  });

// A map panel whose heading is a button: click it to fold the panel away and see more of the map.
function collapsiblePanel(className, headingHTML, bodyHTML) {
  const div = L.DomUtil.create('div', className + ' collapsed');   // starts closed
  div.innerHTML = '<button type="button" class="panel-toggle" aria-expanded="false">' + headingHTML +
    '<i class="arrow" aria-hidden="true"></i></button><div class="panel-body">' + bodyHTML + '</div>';
  const button = div.querySelector('.panel-toggle');
  button.addEventListener('click', function () {
    const collapsed = div.classList.toggle('collapsed');
    button.setAttribute('aria-expanded', String(!collapsed));
  });
  L.DomEvent.disableClickPropagation(div);
  L.DomEvent.disableScrollPropagation(div);
  return div;
}

function addControls() {
  // The toggle: bikes or docks.
  const toggle = L.control({ position: 'topright' });
  toggle.onAdd = function () {
    const div = collapsiblePanel('panel', '<strong>I want to...</strong>',
      '<label><input type="radio" name="mode" value="bikes" checked> take a bike</label>' +
      '<label><input type="radio" name="mode" value="docks"> return a bike</label>');
    div.addEventListener('change', function (e) {
      mode = e.target.value;
      restyle();
      refilter();
    });
    return div;
  };
  toggle.addTo(map);

  // Layer switches, in their own always-open panel under "I want to...": each one shows or hides that layer
  // on the map (the side panel's numbers stay).
  const layers = L.control({ position: 'topright' });
  layers.onAdd = function () {
    const div = L.DomUtil.create('div', 'panel layers-panel');
    div.setAttribute('role', 'group');
    div.setAttribute('aria-labelledby', 'layers-title');
    div.innerHTML = '<strong id="layers-title">Show on the map</strong>' +
      '<label class="switch"><input type="checkbox" role="switch" data-layer="bixi"> Bixi stations</label>' +
      '<label class="switch"><input type="checkbox" role="switch" data-layer="metro" checked> Métro</label>' +
      '<label class="switch"><input type="checkbox" role="switch" data-layer="bus"> Bus</label>';
    div.addEventListener('change', function (e) {
      if (e.target.dataset.layer) { setLayerShown(e.target.dataset.layer, e.target.checked); }
    });
    L.DomEvent.disableClickPropagation(div);
    L.DomEvent.disableScrollPropagation(div);
    return div;
  };
  layers.addTo(map);

  const legend = L.control({ position: 'topright' });   // added after the switches, so it sits right below them
  legend.onAdd = function () {
    // Reads "Legend" (closed to start); inside, a heading for each group of colours.
    return collapsiblePanel('panel legend', '<strong>Legend</strong>',
      '<strong class="legend-sub">Bixi availability</strong>' +
      classes.map(function (c) {
        return '<br><span class="patch-key" style="background:' + c.colour + '"></span>' + c.label;
      }).join('') +
      '<br><strong class="legend-sub">Métro availability</strong>' +
      '<br><span class="line-key network"></span>Métro line, in its STM colour' +
      '<br><span class="ring-key"></span>Métro station (black ring: transfer)' +
      (isPhone ? '<br><span class="metro-key">M</span>Métro station, zoomed in' : '') +
      '<br><span class="down-key round"></span>Station affected by a disruption' +
      '<br><span class="line-key"></span>Disrupted stretch of line' +
      '<br><span class="line-key dashed"></span>Disruption, stations unknown' +
      '<br><strong class="legend-sub">Island view: stations per hexagon</strong>' +
      densityClasses.map(function (c) {
        return '<br><span class="patch-key" style="background:' + c.colour + '"></span>' + (c.max === 0 ? 'None' : c.label.replace(' stations', ''));
      }).join('') +
      '<br><strong class="legend-sub">Around your place</strong>' +
      '<br><span class="area-key"></span>Your walking distance' +
      '<br><span class="bus-key"></span>Bus route and stop (inside your circle)');
  };
  legend.addTo(map);
}

// Messages about finding a place go to the yellow box in the side panel (not over the map, so the view stays clear).
let locateDot;

function setFindMessage(text) {
  document.getElementById('find-msg').textContent = text;
}

function startLocate() {
  setFindMessage('Finding your location...');
  map.locate({ setView: false, enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
}

// "Show my location": a button under the zoom buttons. It asks for the location only when clicked.
function addLocateControl() {
  const control = L.control({ position: 'topleft' });
  control.onAdd = function () {
    const div = L.DomUtil.create('div', 'locate');
    div.innerHTML = '<button type="button" class="locate-button" title="Show my location" ' +
      'aria-label="Show my location and the transit within walking distance">' +
      '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">' +
      '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/>' +
      '<path d="M12 1v4M12 19v4M1 12h4M19 12h4"/></svg></button>' +
      // "Refresh": a circular arrow; puts the map back to how it was when the page opened.
      '<button type="button" class="locate-button refresh-button" title="Refresh: back to the starting view" ' +
      'aria-label="Refresh the map: clear the chosen place and route and go back to the starting view">' +
      '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg></button>';
    div.querySelector('.locate-button:not(.refresh-button)').addEventListener('click', startLocate);
    div.querySelector('.refresh-button').addEventListener('click', resetMap);
    L.DomEvent.disableClickPropagation(div);
    return div;
  };
  control.addTo(map);

  map.on('locationfound', function (e) {
    if (!MONTREAL_BOUNDS.contains(e.latlng)) {
      setFindMessage('You seem to be outside Montréal, so the map stays where it is.');
      return;
    }
    if (locateDot) {
      locateDot.setLatLng(e.latlng);
    } else {
      locateDot = L.circleMarker(e.latlng, {
        radius: 7, weight: 3, color: '#ffffff', fillColor: '#1a73e8', fillOpacity: 1
      }).addTo(map);
    }
    locateDot.bindPopup('<strong>You are here</strong><br><small>Accurate to about ' +
      Math.round(e.accuracy) + ' m</small>');
    map.closePopup();   // e.g. a metro popup from an earlier choice
    selectArea(e.latlng, walkM, 'you');
    setFindMessage('Showing ' + walkM + ' m around you.');
  });

  map.on('locationerror', function (e) {
    setFindMessage(e.code === 1
      ? 'Location access was blocked. You can allow it in your browser settings.'
      : 'Your location could not be found. Try again in a moment.');
  });
}

// The metro_id whose name matches what was typed (exact first, then partial), or undefined.
function findMetroId(text) {
  const typed = normalise(text);
  const ids = Object.keys(metroById);
  const nameOf = function (id) { return normalise(metroById[id].feature.properties.metro_name); };
  return ids.find(function (i) { return nameOf(i) === typed; }) ||
    ids.find(function (i) { return nameOf(i).indexOf(typed) > -1; });
}

// The yellow box in the side panel: "Use my location" and the metro station search.
function setUpFindBox(metros) {
  document.getElementById('find-me').addEventListener('click', startLocate);
  const form = document.getElementById('metro-search');
  if (!metros) {
    form.hidden = true;
    return;
  }
  const names = Object.keys(metroById).map(function (id) { return metroById[id].feature.properties.metro_name; })
    .sort(function (a, b) { return a.localeCompare(b, 'fr'); });
  const list = document.getElementById('metro-names');
  names.forEach(function (name) {
    const option = document.createElement('option');
    option.value = name;
    list.appendChild(option);
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    const typed = document.getElementById('metro-input').value;
    if (!typed.trim()) { setFindMessage('Type the name of a métro station.'); return; }
    const id = findMetroId(typed);
    if (!id) { setFindMessage('No métro station matches that name. Pick one from the list.'); return; }
    const layer = metroById[id];
    selectMetro(layer);
    shownMetro(id).openPopup();
    setFindMessage('Showing ' + walkM + ' m around Métro ' + layer.feature.properties.metro_name + '.');
  });
}

// Phones: the header shows only the title; "More information" opens the status line and the side panel.
document.getElementById('info-toggle').addEventListener('click', function () {
  const open = document.body.classList.toggle('info-open');
  this.setAttribute('aria-expanded', String(open));
  this.textContent = open ? 'Less information' : 'More information';
  map.invalidateSize();   // the map got shorter or taller
});

// ---- Walking distance slider ----------------------------------------------------------------------------

// "3:45" (minutes:seconds) under an hour, "2 h 05" beyond.
function walkTimeText(metres) {
  const seconds = Math.round(metres / WALK_M_PER_MIN * 60);
  if (seconds >= 3600) {
    const minutes = Math.round(seconds / 60);
    return Math.floor(minutes / 60) + ' h ' + String(minutes % 60).padStart(2, '0');
  }
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

// "300 m" or "12.5 km"
function distanceText(metres) {
  return metres >= 1000 ? (metres / 1000).toFixed(1).replace(/\.0$/, '') + ' km' : metres + ' m';
}

// The slider runs from 100 m to the farthest station from the chosen place, spaced proportionally:
// the left half covers about 100 m to 2 km (short walks stay easy to pick), the right half reaches every station.
const MIN_WALK_M = 100;
let maxWalkM = 1500;

function metresFor(position) {
  const m = MIN_WALK_M * Math.pow(maxWalkM / MIN_WALK_M, position / 1000);
  const step = m < 1000 ? 50 : m < 10000 ? 100 : 500;
  return Math.min(maxWalkM, Math.round(m / step) * step);
}

function positionFor(metres) {
  return Math.round(1000 * Math.log(metres / MIN_WALK_M) / Math.log(maxWalkM / MIN_WALK_M));
}

// The farthest BIXI or metro station from this place, rounded up to the next kilometre (at least 1.5 km).
function setSliderMax(latlng) {
  let far = 1500;
  allStations.concat(Object.keys(metroById).map(function (id) { return metroById[id]; })).forEach(function (layer) {
    far = Math.max(far, map.distance(latlng, layer.getLatLng()));
  });
  maxWalkM = Math.ceil(far / 1000) * 1000;
  walkM = Math.min(walkM, maxWalkM);
  document.getElementById('walk-slider').value = positionFor(walkM);
  updateWalkLabels();
}

function updateWalkLabels() {
  document.getElementById('radius-value').textContent = (walkM / 1000).toFixed(2);
  document.getElementById('walk-value').textContent = walkTimeText(walkM);
  document.querySelectorAll('.walk-m').forEach(function (el) { el.textContent = walkM; });
  const [min, sec] = walkTimeText(walkM).split(':');
  document.getElementById('walk-slider').setAttribute('aria-valuetext',
    walkM + ' metres, about ' + Number(min) + ' minutes ' + Number(sec) + ' seconds of walking');
}

(function setUpSlider() {
  const slider = document.getElementById('walk-slider');
  slider.value = positionFor(walkM);
  updateWalkLabels();
  slider.addEventListener('input', function () {
    walkM = metresFor(Number(slider.value));
    updateWalkLabels();
    if (selection) {
      selection.radius = walkM;
      selectCircle.setRadius(walkM);
      setFindMessage('Showing ' + distanceText(walkM) + ' around ' + selection.label + '.');
    }
    if (stationsLayer) { refilter(); }
  });
  // When the slider is let go, zoom so the whole circle fits.
  slider.addEventListener('change', function () {
    if (selection) { map.fitBounds(selection.latlng.toBounds(walkM * 2), { padding: [20, 20] }); }
  });
})();

// ---- "Refresh" button (beside "Show my location"): back to how the map looked when it was first opened ------
const START_WALK_M = walkM;
const START_MAX_WALK_M = maxWalkM;

// A click on the map outside the circle does the same (clicks on dots, panels and popups do not count).
map.on('click', function (e) {
  if (selection && map.distance(e.latlng, selection.latlng) > selection.radius) { resetMap(); }
});

function resetMap() {
  selection = null;
  if (selectCircle) { map.removeLayer(selectCircle); selectCircle = null; }
  if (moveHandle) { map.removeLayer(moveHandle); moveHandle = null; }
  if (routeLayer) { routeLayer.clearLayers(); }
  tripEnds = [];
  if (locateDot) { map.removeLayer(locateDot); locateDot = undefined; }
  map.closePopup();

  // The side panel: hide the slider and the route, empty the messages and the search boxes.
  document.querySelector('.radius-box').hidden = true;
  document.getElementById('trip-result').hidden = true;
  setFindMessage('');
  if (!document.getElementById('trip-form').hidden) { document.getElementById('trip-msg').textContent = ''; }
  ['metro-input', 'trip-from', 'trip-to'].forEach(function (id) { document.getElementById(id).value = ''; });

  // The walking distance goes back to its first value.
  maxWalkM = START_MAX_WALK_M;
  walkM = START_WALK_M;
  document.getElementById('walk-slider').value = positionFor(walkM);
  updateWalkLabels();

  setLayers(MAIN_MAP_LAYERS);   // the main map: métro on (clickable), Bixi and bus off
  if (stationsLayer) { refilter(); } else { scheduleOverview(); }
  map.setView(START_VIEW.center, START_VIEW.zoom);
  setFindMessage('The map is back to where it started.');
}

// ---- Side panel lists: Bixi in the circle, and the island view ---------------------------------------------

const CRS = L.CRS.EPSG3857;

function scheduleOverview() {
  if (overviewQueued) { return; }
  overviewQueued = true;
  requestAnimationFrame(function () { overviewQueued = false; updateOverview(); });
}

function updateOverview() {
  updateNetwork();      // bus and métro networks inside the circle
  updateBixiBlock();    // Bixi inside the circle
  updateIslandView();   // the island hexagons (main map only)
}

// Bixi inside the circle: stations, bikes (electric) and free docks, under the bus and métro networks.
function updateBixiBlock() {
  const block = document.getElementById('bixi-block');
  block.hidden = !selection;
  if (!selection) { return; }
  const msg = document.getElementById('bixi-msg');
  const ids = ['bixi-stations', 'bixi-bikes', 'bixi-ebikes', 'bixi-docks'];
  if (bixiMissing) {
    ids.forEach(function (id) { document.getElementById(id).textContent = '–'; });
    msg.textContent = 'The BIXI stations could not be loaded.';
    return;
  }
  let stations = 0, bikes = 0, ebikes = 0, docks = 0;
  allStations.forEach(function (layer) {
    if (!inSelection(layer)) { return; }
    stations += 1;
    const s = status[layer.feature.properties.station_id];
    if (s && s.is_installed && s.is_renting) {
      bikes += s.num_bikes_available;
      ebikes += s.num_ebikes_available || 0;
      docks += s.num_docks_available;
    }
  });
  [stations, bikes, ebikes, docks].forEach(function (n, i) { document.getElementById(ids[i]).textContent = n; });
  msg.textContent = Object.keys(status).length ? '' : 'Loading live bikes and docks...';
}

// ---- Island view: transit density on 0.5 km hexagons -------------------------------------------------------
// Only on the main map (no place chosen), inside "Want to learn about the transportation land area...?".
// The island is tiled with hexagons 500 m from centre to corner, and each one counts the stations inside it:
// STM bus stops, métro stations and Bixi stations (the stations only, so live bikes and docks do not change it).
// The island is the Ville de Montréal's land outline (data/montreal_island.geojson, made by scripts/make_island_data.py):
// hexagons along the shore are cut to it, so the river is left out and the land areas add up to the island's.
const HEX_R_M = 500;
const HEX_K = 1 / Math.cos(45.55 * Math.PI / 180);   // Web Mercator metres per real metre, middle of the island
const HEX_R = HEX_R_M * HEX_K;
const HEX_MERC_M2 = 3 * Math.sqrt(3) / 2 * HEX_R * HEX_R;   // a whole hexagon, in Web Mercator square metres
const MIN_LAND_M2 = 5000;   // hexagons with less land than this (0.5 ha: a dock or a rock) are left out
// Fewer stations = lighter blue. One hue, light to dark (checked with the dataviz palette validator).
const densityClasses = [
  { label: 'No stations', min: 0, max: 0, colour: '#84b9f3' },
  { label: '1 to 5 stations', min: 1, max: 5, colour: '#519ced' },
  { label: '6 to 12 stations', min: 6, max: 12, colour: '#2370cd' },
  { label: '13 to 24 stations', min: 13, max: 24, colour: '#1757ac' },
  { label: '25 or more stations', min: 25, max: Infinity, colour: '#0e3d7e' }
];
let islandOutline = null;   // [{ rings, box }] in Web Mercator metres (first ring: the shore, then lakes); false if it failed
let islandHexes = null;     // "q,r" -> { q, r, full, landM2, shapes, bus, metro, bixi }, once worked out
let stationsLoaded = false; // the BIXI and métro files have loaded (or failed)
let hexTooltip;

getJSON('../data/montreal_island.geojson')
  .then(function (data) {
    islandOutline = [];
    data.features.forEach(function (f) {
      const polys = f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates];
      polys.forEach(function (poly) {
        const rings = poly.map(function (ring) {
          return ring.slice(0, -1).map(function (c) { return CRS.project(L.latLng(c[1], c[0])); });   // drop the repeated last point
        });
        islandOutline.push({ rings: rings, box: L.bounds(rings[0]) });
      });
    });
    scheduleOverview();
  })
  .catch(function (err) {
    console.error(err);
    islandOutline = false;
    scheduleOverview();
  });

function densityClass(n) {
  return densityClasses.find(function (c) { return n >= c.min && n <= c.max; });
}

// The hexagon a place falls in, as "q,r" (axial coordinates, pointy-top hexagons).
function hexKey(latlng) {
  const p = CRS.project(latlng);
  const q = (Math.sqrt(3) / 3 * p.x - p.y / 3) / HEX_R, r = (2 / 3 * p.y) / HEX_R, s = -q - r;
  let rq = Math.round(q), rr = Math.round(r);
  const rs = Math.round(s);
  const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) { rq = -rr - rs; } else if (dr > ds) { rr = -rq - rs; }
  return rq + ',' + rr;
}

// The six corners of hexagon q,r in Web Mercator metres, anticlockwise.
function hexCorners(q, r) {
  const cx = HEX_R * Math.sqrt(3) * (q + r / 2), cy = HEX_R * 1.5 * r;
  const corners = [];
  for (let i = 0; i < 6; i++) {
    const a = (60 * i - 30) * Math.PI / 180;
    corners.push(L.point(cx + HEX_R * Math.cos(a), cy + HEX_R * Math.sin(a)));
  }
  return corners;
}

function ringArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    sum += p.x * q.y - q.x * p.y;
  }
  return Math.abs(sum) / 2;
}

// The part of `ring` inside the convex, anticlockwise polygon `clip` (Sutherland-Hodgman).
function clipToConvex(ring, clip) {
  let out = ring;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    const side = function (p) { return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x); };   // >= 0: inside
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j], q = input[(j + 1) % input.length];
      const sp = side(p), sq = side(q);
      if (sp >= 0) { out.push(p); }
      if ((sp >= 0) !== (sq >= 0)) {
        const t = sp / (sp - sq);
        out.push(L.point(p.x + t * (q.x - p.x), p.y + t * (q.y - p.y)));
      }
    }
  }
  return out;
}

// Is p (Web Mercator) on the island? Even-odd rule over each piece's shore and lakes.
function onIsland(p) {
  return islandOutline.some(function (piece) {
    if (!piece.box.contains(p)) { return false; }
    let inside = false;
    piece.rings.forEach(function (ring) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i], b = ring[j];
        if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) { inside = !inside; }
      }
    });
    return inside;
  });
}

function buildIslandHexes() {
  const S3 = Math.sqrt(3);
  const all = L.bounds(islandOutline.map(function (piece) { return piece.box.min; })
    .concat(islandOutline.map(function (piece) { return piece.box.max; })));
  const hexes = {};
  const r0 = Math.floor(all.min.y / (1.5 * HEX_R)) - 1, r1 = Math.ceil(all.max.y / (1.5 * HEX_R)) + 1;
  for (let r = r0; r <= r1; r++) {
    const q0 = Math.floor(all.min.x / (S3 * HEX_R) - r / 2) - 1, q1 = Math.ceil(all.max.x / (S3 * HEX_R) - r / 2) + 1;
    for (let q = q0; q <= q1; q++) {
      const corners = hexCorners(q, r);
      const box = L.bounds(corners);
      let land = 0;
      const shapes = [];   // the land inside this hexagon: [shore, lake, ...] per piece of island
      islandOutline.forEach(function (piece) {
        if (!piece.box.intersects(box)) { return; }
        const shore = clipToConvex(piece.rings[0], corners);
        if (shore.length < 3) { return; }
        const shape = [shore];
        land += ringArea(shore);
        piece.rings.slice(1).forEach(function (lake) {
          const water = clipToConvex(lake, corners);
          if (water.length >= 3) { land -= ringArea(water); shape.push(water); }
        });
        shapes.push(shape);
      });
      const centre = CRS.unproject(L.point(HEX_R * S3 * (q + r / 2), HEX_R * 1.5 * r));
      const k = 1 / Math.cos(centre.lat * Math.PI / 180);
      const landM2 = land / (k * k);   // Web Mercator square metres -> real square metres here
      if (landM2 < MIN_LAND_M2) { continue; }
      const full = land >= HEX_MERC_M2 * 0.999;
      hexes[q + ',' + r] = {
        q: q, r: r, full: full, landM2: landM2, bus: 0, metro: 0, bixi: 0,
        shapes: (full ? [[corners]] : shapes).map(function (shape) {
          return shape.map(function (ring) { return ring.map(function (p) { return CRS.unproject(p); }); });
        })
      };
    }
  }

  // Count the stations on the island (along the shore, only those on land, not across the river).
  const count = function (latlng, field) {
    const hex = hexes[hexKey(latlng)];
    if (hex && (hex.full || onIsland(CRS.project(latlng)))) { hex[field] += 1; }
  };
  (busStops || []).forEach(function (stop) { count(stop.latlng, 'bus'); });
  Object.keys(metroById).forEach(function (id) { count(metroById[id].getLatLng(), 'metro'); });
  allStations.forEach(function (layer) { count(layer.getLatLng(), 'bixi'); });
  return hexes;
}

function hexTotal(hex) { return hex.bus + hex.metro + hex.bixi; }

function drawIsland() {
  if (!patchLayer) { patchLayer = L.layerGroup().addTo(map); }
  const byClass = densityClasses.map(function (c) { return { label: c.label, colour: c.colour, area: 0 }; });
  const totals = { bus: 0, metro: 0, bixi: 0 };
  let total = 0;
  const keys = Object.keys(islandHexes);
  keys.forEach(function (key) {
    const hex = islandHexes[key];
    const cls = densityClass(hexTotal(hex));
    byClass[densityClasses.indexOf(cls)].area += hex.landM2;
    total += hex.landM2;
    totals.bus += hex.bus; totals.metro += hex.metro; totals.bixi += hex.bixi;
    L.polygon(hex.shapes, {
      pane: 'patches', interactive: false, color: '#ffffff', weight: 1, fillColor: cls.colour, fillOpacity: 0.8
    }).addTo(patchLayer);
  });

  document.getElementById('land-area').textContent = Math.round(total / 10000).toLocaleString('en-CA');
  document.getElementById('hex-count').textContent = keys.length.toLocaleString('en-CA');
  document.getElementById('island-bus').textContent = busFailed ? '–' : totals.bus.toLocaleString('en-CA');
  document.getElementById('island-metro').textContent = totals.metro.toLocaleString('en-CA');
  document.getElementById('island-bixi').textContent = bixiMissing ? '–' : totals.bixi.toLocaleString('en-CA');
  drawDonut(byClass.filter(function (c) { return c.area > 0; }), total);
  const list = document.getElementById('density-list');
  list.replaceChildren();
  byClass.forEach(function (c) {
    const share = Math.round(c.area / total * 100);
    list.appendChild(listItem(c.colour, c.label, Math.round(c.area / 10000).toLocaleString('en-CA') + ' ha (' + share + '%)'));
  });

  // Point at a hexagon (while the island view is open) to see what it counts.
  hexTooltip = L.tooltip({ direction: 'top', offset: [0, -8] });
  map.on('mousemove', function (e) {
    const open = !selection && document.querySelector('.land-details').open;
    const hex = open && islandHexes[hexKey(e.latlng)];
    if (!hex) { map.closeTooltip(hexTooltip); return; }
    hexTooltip.setLatLng(e.latlng).setContent('<strong>' + hexTotal(hex) + ' station' + (hexTotal(hex) === 1 ? '' : 's') +
      '</strong><br>' + hex.bus + ' bus stop' + (hex.bus === 1 ? '' : 's') + ', ' + hex.metro + ' métro, ' + hex.bixi + ' Bixi' +
      (hex.full ? '' : '<br>' + Math.round(hex.landM2 / 10000) + ' ha of land (on the shore)'));
    if (!map.hasLayer(hexTooltip)) { map.openTooltip(hexTooltip); }
  });
  map.on('mouseout', function () { map.closeTooltip(hexTooltip); });
}

// The island section shows on the main map only; once a place is chosen it closes and hides (and so do the hexagons).
function updateIslandView() {
  const land = document.querySelector('.land-details');
  land.hidden = !!selection;
  if (selection) {
    if (land.open) { land.open = false; }
    if (hexTooltip) { map.closeTooltip(hexTooltip); }
    return;
  }
  if (islandHexes) { return; }   // worked out once: it counts stations, which do not change
  const msg = document.getElementById('island-msg');
  if (islandOutline === false) { msg.textContent = 'The outline of the island could not be loaded, so the island view cannot be drawn.'; return; }
  if (!islandOutline || !stationsLoaded || (!busStops && !busFailed)) { msg.textContent = 'Loading the stations...'; return; }
  islandHexes = buildIslandHexes();
  drawIsland();
  const missing = [busFailed && 'bus stops', bixiMissing && 'BIXI stations'].filter(Boolean);
  msg.textContent = missing.length ? 'The ' + missing.join(' and ') + ' could not be loaded, so they are not counted.' : '';
  document.getElementById('island-overview').hidden = false;
}

// ---- Métro network inside the circle (after Morphocode's "Subway network") ---------------------------------
// On the map: the parts of each line inside the circle are drawn bold and the rest of the line fades back.
// In the side panel: how many lines and stations are inside, with a chip for each line and station.
const LINE_NUMBERS = { Green: '1', Orange: '2', Yellow: '4', Blue: '5' };

// The parts of the straight segment a-b (Web Mercator metres) inside the circle (centre c, radius r), as [from, to].
function segmentInCircle(a, b, c, r) {
  const dx = b.x - a.x, dy = b.y - a.y, fx = a.x - c.x, fy = a.y - c.y;
  const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - r * r;
  const disc = B * B - 4 * A * C;
  if (A === 0 || disc <= 0) { return null; }
  const s = Math.sqrt(disc);
  const t1 = Math.max(0, (-B - s) / (2 * A)), t2 = Math.min(1, (-B + s) / (2 * A));
  if (t1 >= t2) { return null; }
  return [L.point(a.x + t1 * dx, a.y + t1 * dy), L.point(a.x + t2 * dx, a.y + t2 * dy)];
}

// ---- Bus network inside the circle (after Morphocode's "Bus network") ---------------------------------------
// On the map: thin blue routes and small blue stops, only inside the circle (under the métro lines).
// In the side panel: how many routes and stops are inside, with a chip for each route number.
function updateBusNetwork() {
  const block = document.getElementById('bus-block');
  if (!busLayer) {
    const pane = map.createPane('busNetwork');
    pane.style.zIndex = 345;   // under the métro lines (350)
    if (!layerShown.bus) { pane.style.display = 'none'; }   // switched off before the first circle
    busLayer = L.layerGroup().addTo(map);
  }
  busLayer.clearLayers();
  block.hidden = !selection;
  if (!selection) { return; }
  const msg = document.getElementById('bus-msg');
  if (busFailed || !busRoutes) {
    document.getElementById('bus-routes').textContent = '–';
    document.getElementById('bus-stops').textContent = '–';
    document.getElementById('bus-chips').replaceChildren();
    msg.textContent = busFailed ? 'The bus routes could not be loaded.' : 'Loading the bus routes...';
    return;
  }
  msg.textContent = '';

  const c = CRS.project(selection.latlng);
  const r = selection.radius / Math.cos(selection.latlng.lat * Math.PI / 180);   // ground metres -> Mercator metres
  const box = L.bounds([c.x - r, c.y - r], [c.x + r, c.y + r]);
  const routesInside = new Set();
  const pieces = [];
  busRoutes.forEach(function (bus) {
    if (!box.intersects(bus.bounds)) { return; }
    let found = false;
    for (let i = 1; i < bus.pts.length; i++) {
      const piece = segmentInCircle(bus.pts[i - 1], bus.pts[i], c, r);
      if (piece) { pieces.push(piece.map(function (p) { return CRS.unproject(p); })); found = true; }
    }
    if (found) { routesInside.add(bus.route); }
  });
  if (pieces.length) {
    L.polyline(pieces, { pane: 'busNetwork', interactive: false, color: BUS_BLUE, weight: 1.5, opacity: 0.9 }).addTo(busLayer);
  }
  let stops = 0;
  busStops.forEach(function (stop) {
    const dx = stop.p.x - c.x, dy = stop.p.y - c.y;
    if (dx * dx + dy * dy > r * r) { return; }
    stops += 1;
    L.circleMarker(stop.latlng, { pane: 'busNetwork', interactive: false, radius: 2.5, stroke: false, fillColor: BUS_BLUE, fillOpacity: 1 })
      .addTo(busLayer);
  });

  document.getElementById('bus-routes').textContent = routesInside.size;
  document.getElementById('bus-stops').textContent = stops;
  const chips = document.getElementById('bus-chips');
  chips.replaceChildren();
  Array.from(routesInside).sort(function (a, b) { return parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b); })
    .forEach(function (route) { chips.appendChild(Object.assign(document.createElement('li'), { className: 'chip', textContent: route })); });
  if (!routesInside.size) { chips.appendChild(Object.assign(document.createElement('li'), { className: 'chip', textContent: 'None' })); }
}

function updateNetwork() {
  updateBusNetwork();
  const block = document.getElementById('metro-block');
  if (!networkLayer) { block.hidden = true; return; }   // the métro file did not load
  networkLayer.clearLayers();
  const on = !!selection;
  block.hidden = !on;
  // With a circle chosen, the métro outside it fades back; the part inside is drawn bold below.
  Object.keys(metroLinePolylines).forEach(function (line) {
    metroLinePolylines[line].setStyle({ opacity: on ? 0.3 : 1 });
    metroLineCasings[line].setStyle({ opacity: on ? 0.08 : 0.25 });
  });
  metroLayer.eachLayer(function (layer) {
    layer.setStyle(metroDotStyle(layer.feature.properties.lines.split(' / '),
      downStations.has(layer.feature.properties.metro_id), on && !inSelection(layer)));
  });
  if (!on) { return; }

  const c = CRS.project(selection.latlng);
  const r = selection.radius / Math.cos(selection.latlng.lat * Math.PI / 180);   // metres on the ground -> Mercator metres
  const linesInside = [];
  Object.keys(lineOrder).forEach(function (line) {
    const pts = lineOrder[line].map(function (id) { return CRS.project(metroById[id].getLatLng()); });
    const pieces = [];
    for (let i = 1; i < pts.length; i++) {
      const piece = segmentInCircle(pts[i - 1], pts[i], c, r);
      if (piece) { pieces.push(piece.map(function (p) { return CRS.unproject(p); })); }
    }
    if (!pieces.length) { return; }
    linesInside.push(line);
    // The line's own STM colour, with a faint dark edge so it shows on the light grey basemap.
    L.polyline(pieces, { pane: 'network', interactive: false, color: '#111111', weight: 6.5, opacity: 0.25, lineCap: 'round' })
      .addTo(networkLayer);
    L.polyline(pieces, { pane: 'network', interactive: false, color: lineColours[line], weight: 4.5, opacity: 1, lineCap: 'round' })
      .addTo(networkLayer);
  });

  const stations = Object.keys(metroById).map(function (id) { return metroById[id]; }).filter(inSelection);
  document.getElementById('net-lines').textContent = linesInside.length;
  document.getElementById('net-stations').textContent = stations.length;

  const lineChips = document.getElementById('net-line-chips');
  lineChips.replaceChildren();
  linesInside.forEach(function (line) {
    const chip = document.createElement('li');
    chip.className = 'chip line-chip';
    chip.style.background = lineColours[line];
    chip.textContent = LINE_NUMBERS[line] + ' ' + line;
    lineChips.appendChild(chip);
  });
  if (!linesInside.length) { lineChips.appendChild(Object.assign(document.createElement('li'), { className: 'chip', textContent: 'None' })); }

  const stationChips = document.getElementById('net-station-chips');
  stationChips.replaceChildren();
  stations.map(function (m) { return m.feature.properties.metro_name; }).sort(function (a, b) { return a.localeCompare(b, 'fr'); })
    .forEach(function (name) {
      stationChips.appendChild(Object.assign(document.createElement('li'), { className: 'chip', textContent: name }));
    });
  if (!stations.length) { stationChips.appendChild(Object.assign(document.createElement('li'), { className: 'chip', textContent: 'None' })); }
}

// Square metres as hectares with thousands separators: "1,017.15"
function hectaresText(m2) {
  return (m2 / 10000).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function listItem(colour, name, value) {
  const li = document.createElement('li');
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = colour;
  const label = document.createElement('span');
  label.className = 'name';
  label.textContent = name;
  const number = document.createElement('span');
  number.className = 'value';
  number.textContent = value;
  li.append(dot, label, number);
  return li;
}

// Donut chart: one ring segment per category, drawn with stroke dashes (pathLength 100 = the whole ring).
function drawDonut(categories, total) {
  const svg = document.getElementById('donut');
  let offset = 0;
  svg.innerHTML = categories.map(function (cat) {
    const share = total ? cat.area / total * 100 : 0;
    const arc = '<circle cx="80" cy="80" r="46" fill="none" stroke="' + cat.colour + '" stroke-width="48" pathLength="100"' +
      ' stroke-dasharray="' + share + ' ' + (100 - share) + '" stroke-dashoffset="' + (-offset) + '"' +
      ' transform="rotate(-90 80 80)"><title>' + escapeHTML(cat.label) + ': ' + Math.round(share) + '%</title></circle>';
    offset += share;
    return arc;
  }).join('');
  svg.setAttribute('aria-label', 'Share of the island\'s land by stations per hexagon: ' + categories.map(function (cat) {
    return cat.label + ' ' + Math.round(total ? cat.area / total * 100 : 0) + '%';
  }).join(', '));
}

// ---- Check a trip: A to B on the métro ----------------------------------------------------------------------
// Finds the métro route with the fewest stops (a change of line counts as 4 stops), then lists only the STM
// alerts on that route's lines and stations, and whether there are Bixi bikes at the start and docks at the end.

const TRANSFER_COST = 4;
let routeLayer;
let tripEnds = [];       // the start and end dots of the checked trip (click one to explore around it)

function linesAt(id) {
  return Object.keys(lineOrder).filter(function (line) { return lineOrder[line].indexOf(id) > -1; });
}

function metroName(id) {
  return metroById[id].feature.properties.metro_name;
}

// Dijkstra over (station, line) pairs. Returns [{ id, line }, ...] from start to end, or null.
function metroRoute(fromId, toId) {
  const cost = {}, prev = {}, done = {};
  const queue = [];
  linesAt(fromId).forEach(function (line) { const k = fromId + '|' + line; cost[k] = 0; queue.push(k); });
  while (queue.length) {
    queue.sort(function (a, b) { return cost[a] - cost[b]; });
    const key = queue.shift();
    if (done[key]) { continue; }
    done[key] = true;
    const id = key.split('|')[0], line = key.split('|')[1];
    if (id === toId) {
      const path = [];
      for (let k = key; k; k = prev[k]) { path.unshift({ id: k.split('|')[0], line: k.split('|')[1] }); }
      return path;
    }
    const order = lineOrder[line], i = order.indexOf(id);
    const next = [order[i - 1], order[i + 1]].filter(Boolean).map(function (n) { return [n + '|' + line, 1]; })
      .concat(linesAt(id).filter(function (l) { return l !== line; })
        .map(function (l) { return [id + '|' + l, TRANSFER_COST]; }));
    next.forEach(function (pair) {
      const c = cost[key] + pair[1];
      if (!done[pair[0]] && (cost[pair[0]] === undefined || c < cost[pair[0]])) {
        cost[pair[0]] = c;
        prev[pair[0]] = key;
        queue.push(pair[0]);
      }
    });
  }
  return null;
}

// Groups the path into legs: [{ line, ids: [...] }] (a change of line at the same station starts a new leg).
function routeLegs(path) {
  const legs = [];
  path.forEach(function (step) {
    const last = legs[legs.length - 1];
    if (last && last.line === step.line) { last.ids.push(step.id); return; }
    legs.push({ line: step.line, ids: [step.id] });   // first leg, or a change of line at this station
  });
  return legs.filter(function (leg) { return leg.ids.length > 1; });
}

function nearbyBixi(latlng) {
  const out = { stations: 0, bikes: 0, docks: 0 };
  allStations.forEach(function (layer) {
    if (map.distance(latlng, layer.getLatLng()) > walkM) { return; }
    out.stations += 1;
    const s = status[layer.feature.properties.station_id];
    if (s && s.is_installed && s.is_renting) { out.bikes += s.num_bikes_available; out.docks += s.num_docks_available; }
  });
  return out;
}

function untilText(date) {
  if (!date) { return 'Until further notice'; }
  const options = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  if (date.getFullYear() !== new Date().getFullYear()) { options.year = 'numeric'; }
  return 'Posted until ' + date.toLocaleString('en-CA', options);
}

function issueCard(kind, heading, text, small) {
  const card = document.createElement('article');
  card.className = 'stm-alert' + (kind === 'disruption' ? '' : ' ' + kind);
  const title = document.createElement('strong');
  title.textContent = heading;
  card.appendChild(title);
  if (text) { const p = document.createElement('p'); p.textContent = text; card.appendChild(p); }
  if (small) { const sm = document.createElement('small'); sm.textContent = small; card.appendChild(sm); }
  return card;
}

// ---- Addresses: OpenStreetMap's Nominatim, only when "Check my route" is pressed ----
// Its rules: at most one request a second, and credit OpenStreetMap. Results are kept so repeats are free.
const GEOCODE_URL = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=ca&bounded=1' +
  '&accept-language=en&viewbox=-74.05,45.75,-73.35,45.35&q=';
const geocodeCache = {};
let nextGeocodeAt = 0;

function geocode(text) {
  const key = normalise(text);
  if (geocodeCache[key]) { return Promise.resolve(geocodeCache[key]); }
  const wait = Math.max(0, nextGeocodeAt - Date.now());
  nextGeocodeAt = Date.now() + wait + 1100;
  return new Promise(function (resolve) { setTimeout(resolve, wait); })
    .then(function () { return fetch(GEOCODE_URL + encodeURIComponent(text)); })
    .then(function (response) {
      if (!response.ok) { throw new Error('HTTP ' + response.status + ' from the address search'); }
      return response.json();
    })
    .then(function (results) {
      if (!results.length) { return null; }
      const place = { latlng: L.latLng(Number(results[0].lat), Number(results[0].lon)),
        label: results[0].display_name.split(',').slice(0, 3).join(',').trim() };
      geocodeCache[key] = place;
      return place;
    });
}

// A métro station name typed exactly is used as the station; anything else is looked up as an address.
function resolvePlace(text) {
  const typed = normalise(text);
  const id = Object.keys(metroById).find(function (i) { return normalise(metroName(i)) === typed; });
  if (id) { return Promise.resolve({ latlng: metroById[id].getLatLng(), label: 'Métro ' + metroName(id), stationId: id }); }
  return geocode(text);
}

// The few métro stations closest to a place (the closest one is always included).
function nearestStations(latlng, count) {
  return Object.keys(metroById)
    .map(function (id) { return { id: id, d: map.distance(latlng, metroById[id].getLatLng()) }; })
    .sort(function (a, b) { return a.d - b.d; })
    .filter(function (x, i) { return i === 0 || x.d <= 2000; })
    .slice(0, count);
}

const STOP_MIN = 2, CHANGE_MIN = 5;   // rough métro times, only used to choose between stations

// The best plan: walk to a station, ride, walk from a station; or simply walk if that is quicker.
function planTrip(from, to) {
  const starts = from.stationId ? [{ id: from.stationId, d: 0 }] : nearestStations(from.latlng, 3);
  const ends = to.stationId ? [{ id: to.stationId, d: 0 }] : nearestStations(to.latlng, 3);
  let best = null;
  starts.forEach(function (a) {
    ends.forEach(function (b) {
      if (a.id === b.id) { return; }
      const path = metroRoute(a.id, b.id);
      if (!path) { return; }
      const legs = routeLegs(path);
      const stops = legs.reduce(function (n, leg) { return n + leg.ids.length - 1; }, 0);
      const minutes = (a.d + b.d) / WALK_M_PER_MIN + stops * STOP_MIN + (legs.length - 1) * CHANGE_MIN;
      if (!best || minutes < best.minutes) {
        best = { fromId: a.id, toId: b.id, walkStart: a.d, walkEnd: b.d, path: path, legs: legs, minutes: minutes };
      }
    });
  });
  const direct = map.distance(from.latlng, to.latlng);
  if (!best || direct / WALK_M_PER_MIN <= best.minutes) { return { walkOnly: true, direct: direct }; }
  return best;
}

function walkText(metres) {
  const distance = metres >= 1000 ? (metres / 1000).toFixed(1) + ' km' : (Math.round(metres / 10) * 10) + ' m';
  return 'about ' + distance + ' (' + Math.max(1, Math.round(metres / WALK_M_PER_MIN)) + ' min)';
}

function terminusFor(leg) {
  const order = lineOrder[leg.line];
  const forward = order.indexOf(leg.ids[leg.ids.length - 1]) > order.indexOf(leg.ids[0]);
  return metroName(forward ? order[order.length - 1] : order[0]);
}

// One numbered direction: a coloured circle, the instruction, and optionally the stops along the way.
function stepItem(colour, text, stops) {
  const li = document.createElement('li');
  li.style.setProperty('--step-colour', colour);
  if (colour === lineColours.Yellow) { li.className = 'dark-text'; }   // a white number would not show on yellow
  li.appendChild(document.createTextNode(text));
  if (stops) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Show the ' + stops.length + ' stations';
    const list = document.createElement('ol');
    list.className = 'stop-list';
    stops.forEach(function (name) { const s = document.createElement('li'); s.textContent = name; list.appendChild(s); });
    details.append(summary, list);
    li.appendChild(details);
  }
  return li;
}

function showTrip(from, to) {
  const plan = planTrip(from, to);
  const steps = document.getElementById('trip-steps');
  const issues = document.getElementById('trip-issues');
  steps.replaceChildren();
  issues.replaceChildren();
  const WALK_COLOUR = '#555555';

  if (plan.walkOnly) {
    steps.appendChild(stepItem(WALK_COLOUR, 'Walk ' + walkText(plan.direct) + ' from ' + from.label + ' to ' + to.label +
      '. Walking is quicker than taking the métro for this trip.'));
  } else {
    if (plan.walkStart) {
      steps.appendChild(stepItem(WALK_COLOUR, 'Walk ' + walkText(plan.walkStart) + ' from ' + from.label + ' to ' +
        metroName(plan.fromId) + ' station.'));
    }
    plan.legs.forEach(function (leg, n) {
      const first = metroName(leg.ids[0]), last = metroName(leg.ids[leg.ids.length - 1]);
      const ride = leg.ids.length - 1;
      steps.appendChild(stepItem(lineColours[leg.line],
        (n === 0 ? 'At ' + first + ', take' : 'At ' + first + ', change to') + ' the ' + leg.line + ' line toward ' +
        terminusFor(leg) + '. Ride ' + ride + ' stop' + (ride === 1 ? '' : 's') + ' and get off at ' + last + '.',
        leg.ids.map(metroName)));
    });
    if (plan.walkEnd) {
      steps.appendChild(stepItem(WALK_COLOUR, 'Walk ' + walkText(plan.walkEnd) + ' from ' + metroName(plan.toId) +
        ' station to ' + to.label + '.'));
    }
    steps.appendChild(stepItem('#111111', 'Arrive at ' + to.label + '.'));

    // Only the alerts on this route, named by line or station instead of STM's "Your line" / "Your stop".
    const routeIds = new Set(plan.path.map(function (step) { return step.id; }));
    const routeLines = plan.legs.map(function (leg) { return leg.line; });
    metroAlerts.forEach(function (alert) {
      const onRoute = alert.stations.filter(function (id) { return routeIds.has(id); });
      const lineHit = alert.wholeLine && alert.lines.some(function (line) { return routeLines.indexOf(line) > -1; });
      if (!onRoute.length && !lineHit) { return; }
      const where = onRoute.length
        ? onRoute.map(metroName).join(', ') + (alert.kind === 'notice' ? ' station' : '')
        : alert.lines.filter(function (line) { return routeLines.indexOf(line) > -1; }).join(', ') + ' line';
      issues.appendChild(issueCard(alert.kind, (alert.kind === 'disruption' ? 'Disruption: ' : 'Station notice: ') + where,
        alert.description, untilText(alert.until)));
    });
  }

  // A place far from every métro station is often the wrong match for a name (e.g. another campus).
  const FAR_M = 2000;
  [[from, plan.walkOnly ? 0 : plan.walkStart], [to, plan.walkOnly ? 0 : plan.walkEnd]].forEach(function (pair) {
    if (pair[1] > FAR_M) {
      issues.prepend(issueCard('notice', 'Check this place: ' + pair[0].label,
        'It is ' + walkText(pair[1]).split(' (')[0] + ' from the nearest métro station. ' +
        'If this is not the place you meant, add a street number or the neighbourhood.', ''));
    }
  });

  // Bixi at both ends: bikes where you start, docks where you finish.
  if (!bixiMissing) {
    const start = nearbyBixi(from.latlng);
    const end = nearbyBixi(to.latlng);
    if (!start.bikes) {
      issues.appendChild(issueCard('notice', 'Bixi: no bikes near ' + from.label,
        'No Bixi bikes available within ' + walkM + ' m of where you start right now.', ''));
    }
    if (!end.docks) {
      issues.appendChild(issueCard('notice', 'Bixi: no free docks near ' + to.label,
        'No free Bixi docks within ' + walkM + ' m of where you finish right now, so you may not be able to return a bike there.', ''));
    }
    issues.appendChild(issueCard('ok', 'Bixi backup', null, 'Within ' + walkM + ' m: ' + start.bikes + ' bikes near ' +
      from.label + ', ' + end.docks + ' free docks near ' + to.label + '.'));
  }
  if (!issues.querySelector('.stm-alert:not(.ok)')) {
    issues.prepend(issueCard('ok', plan.walkOnly ? 'No métro needed for this trip.'
      : 'No STM disruptions or notices on your route right now.', null, ''));
  }
  document.getElementById('trip-result').hidden = false;

  // On the map: start and end points, dashed walking lines, and the métro route highlighted under the coloured lines.
  if (!routeLayer) { routeLayer = L.layerGroup().addTo(map); }
  routeLayer.clearLayers();
  const walk = { pane: 'selectArea', interactive: false, color: '#111111', weight: 2, dashArray: '2 6' };
  const points = [from.latlng, to.latlng];
  if (plan.walkOnly) {
    L.polyline(points, walk).addTo(routeLayer);
  } else {
    L.polyline([from.latlng, metroById[plan.fromId].getLatLng()], walk).addTo(routeLayer);
    L.polyline([metroById[plan.toId].getLatLng(), to.latlng], walk).addTo(routeLayer);
    plan.legs.forEach(function (leg) {
      L.polyline(latLngsFor(leg.ids), { pane: 'selectArea', interactive: false, color: '#111111', weight: 10, opacity: 0.3 })
        .addTo(routeLayer);
      latLngsFor(leg.ids).forEach(function (p) { points.push(p); });
    });
  }
  // The two ends are clickable: each opens the walking-distance explorer (circle, land patches, Bixi) around it.
  tripEnds = [[from, 'Start', '#111111'], [to, 'End', '#c0261f']].map(function (end) {
    const place = end[0];
    return L.circleMarker(place.latlng, { radius: 9, weight: 3, color: '#ffffff', fillColor: end[2], fillOpacity: 1 })
      .bindTooltip(end[1] + ': ' + place.label, { direction: 'top', offset: [0, -8] })
      .on('click', function () {
        map.closePopup();
        selectArea(place.latlng, walkM, place.label);
        setFindMessage('Showing ' + walkM + ' m around ' + place.label + '.');
      })
      .addTo(routeLayer);
  });
  map.fitBounds(L.latLngBounds(points), { padding: [40, 40] });
  L.popup({ offset: [0, -8], maxWidth: 240 })
    .setLatLng(from.latlng)
    .setContent('<strong>See what is waiting at each end</strong><br>' + (isPhone ? 'Tap' : 'Click') +
      ' the black start dot or the red end dot ' +
      'to see the Bixi bikes and free docks within walking distance.')
    .openOn(map);
}

function setUpTripCheck(metros) {
  const form = document.getElementById('trip-form');
  if (!metros) {
    form.hidden = true;
    document.getElementById('trip-msg').textContent = 'The métro station file did not load, so trips cannot be checked.';
    return;
  }
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    const msg = document.getElementById('trip-msg');
    const button = form.querySelector('button');
    const fromText = document.getElementById('trip-from').value.trim();
    const toText = document.getElementById('trip-to').value.trim();
    if (!fromText || !toText) { msg.textContent = 'Type where you start and where you are going.'; return; }
    msg.textContent = 'Looking up your addresses...';
    button.disabled = true;
    // One after the other, so the address search gets at most one request a second.
    resolvePlace(fromText).then(function (from) {
      return resolvePlace(toText).then(function (to) { return [from, to]; });
    }).then(function (places) {
      const missing = [fromText, toText].filter(function (t, i) { return !places[i]; });
      if (missing.length) {
        msg.textContent = 'Could not find "' + missing.join('" or "') + '" in Montréal. Try adding a street number or the neighbourhood.';
        return;
      }
      msg.textContent = '';
      showTrip(places[0], places[1]);
    }).catch(function (err) {
      console.error(err);
      msg.textContent = 'The address search is not available right now. You can still type métro station names.';
    }).finally(function () { button.disabled = false; });
  });
}
