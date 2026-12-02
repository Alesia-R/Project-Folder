# Makes data/bus_routes.geojson and data/bus_stops.geojson from the STM's public GTFS feed.
#   1. Download https://www.stm.info/sites/default/files/gtfs/gtfs_stm.zip and unzip it into a folder.
#   2. From the project folder run:  python3 scripts/make_bus_data.py <unzipped GTFS folder> data
# Keeps one shape per bus route and direction (the one most trips use), simplified to about 8 m,
# and every bus stop (métro stations and their platforms are left out). Python standard library only.
import csv, json, math, sys, os
from collections import Counter, defaultdict
src, out = sys.argv[1], sys.argv[2]
def rows(name):
    with open(os.path.join(src, name), encoding='utf-8-sig', newline='') as f:
        yield from csv.DictReader(f)

buses = {r['route_id']: r for r in rows('routes.txt') if r['route_type'] == '3'}
# the shape used by the most trips, for each bus route and direction
count = Counter((t['route_id'], t['direction_id'], t['shape_id']) for t in rows('trips.txt') if t['route_id'] in buses)
best = {}
for (rid, d, sid), n in count.items():
    if n > best.get((rid, d), ('', -1))[1]:
        best[(rid, d)] = (sid, n)
wanted = {sid: key for key, (sid, n) in best.items()}
pts = defaultdict(list)
for p in rows('shapes.txt'):
    if p['shape_id'] in wanted:
        pts[p['shape_id']].append((int(p['shape_pt_sequence']), float(p['shape_pt_lon']), float(p['shape_pt_lat'])))

def simplify(coords, tol_m=8.0):
    lat0 = math.radians(coords[0][1]); kx = 111320 * math.cos(lat0); ky = 110540
    P = [(x * kx, y * ky) for x, y in coords]
    keep = [False] * len(P); keep[0] = keep[-1] = True
    stack = [(0, len(P) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = P[a], P[b]
        dx, dy = bx - ax, by - ay; L2 = dx * dx + dy * dy or 1e-9
        far, idx = -1, None
        for i in range(a + 1, b):
            px, py = P[i]
            t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L2))
            d = math.hypot(px - (ax + t * dx), py - (ay + t * dy))
            if d > far: far, idx = d, i
        if idx is not None and far > tol_m:
            keep[idx] = True; stack += [(a, idx), (idx, b)]
    return [[round(x, 5), round(y, 5)] for (x, y), k in zip(coords, keep) if k]

feats = []
for sid, (rid, d) in wanted.items():
    seq = [(x, y) for _, x, y in sorted(pts[sid])]
    if len(seq) < 2: continue
    r = buses[rid]
    feats.append({'type': 'Feature', 'properties': {'route': r['route_short_name'], 'name': r['route_long_name'], 'dir': int(d)},
                  'geometry': {'type': 'LineString', 'coordinates': simplify(seq)}})
feats.sort(key=lambda f: (int(''.join(c for c in f['properties']['route'] if c.isdigit()) or 0), f['properties']['dir']))
json.dump({'type': 'FeatureCollection', 'features': feats}, open(os.path.join(out, 'bus_routes.geojson'), 'w', encoding='utf-8'),
          ensure_ascii=False, separators=(',', ':'))

stops = []
for s in rows('stops.txt'):
    if s['location_type'] not in ('', '0') or s['parent_station'].startswith('STATION_M'):
        continue   # métro stations and their platforms
    stops.append({'type': 'Feature', 'properties': {'code': s['stop_code'], 'name': s['stop_name']},
                  'geometry': {'type': 'Point', 'coordinates': [round(float(s['stop_lon']), 5), round(float(s['stop_lat']), 5)]}})
json.dump({'type': 'FeatureCollection', 'features': stops}, open(os.path.join(out, 'bus_stops.geojson'), 'w', encoding='utf-8'),
          ensure_ascii=False, separators=(',', ':'))
print(len(buses), 'bus routes,', len(feats), 'route shapes,', len(stops), 'stops')
