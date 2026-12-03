# Makes data/montreal_island.geojson (the island view's outline) from the Ville de Montréal's "Limites terrestres".
#   1. Download limites-terrestres.geojson from https://donnees.montreal.ca/dataset/limites-terrestres into data/
#   2. From the project folder run:  python3 scripts/make_island_data.py data/limites-terrestres.geojson data
# Merges the 72 pieces (the island of Montréal and the small islands around it, with their lakes as holes) and
# simplifies the shoreline to about 10 m, so the map loads a small file. Needs shapely (pip install shapely).
import json, math, os, sys
from shapely.affinity import scale
from shapely.geometry import mapping, shape
from shapely.ops import unary_union

src, out = sys.argv[1], sys.argv[2]
with open(src, encoding='utf-8') as f:
    land = unary_union([shape(feat['geometry']) for feat in json.load(f)['features']])

# Simplify in metres (degrees scaled at the island's middle latitude), then scale back to degrees.
kx, ky = 111320 * math.cos(math.radians(45.55)), 110540
simple = scale(scale(land, kx, ky, origin=(0, 0)).simplify(10, preserve_topology=True), 1 / kx, 1 / ky, origin=(0, 0))

def rounded(coords):
    return [[round(x, 5), round(y, 5)] for x, y in coords]   # 5 decimals: about 1 m

geom = mapping(simple)
polys = geom['coordinates'] if geom['type'] == 'MultiPolygon' else [geom['coordinates']]
feature = {
    'type': 'Feature',
    'properties': {'source': 'Ville de Montréal, Limites terrestres (donnees.montreal.ca)', 'simplified_m': 10},
    'geometry': {'type': 'MultiPolygon', 'coordinates': [[rounded(ring) for ring in poly] for poly in polys]}
}
path = os.path.join(out, 'montreal_island.geojson')
with open(path, 'w', encoding='utf-8') as f:
    json.dump({'type': 'FeatureCollection', 'features': [feature]}, f, separators=(',', ':'))
area_ha = scale(simple, kx, ky, origin=(0, 0)).area / 1e4
print(f'{path}: {len(polys)} pieces, about {area_ha:,.0f} ha, {os.path.getsize(path) / 1024:.0f} KB')
