"""Independent WGS84 accuracy sweep. Run from the repository root."""
import json
from pathlib import Path
from subprocess import run

import numpy as np
import pyproj
from pyproj import Transformer

rng = np.random.default_rng(270762)
proj = Transformer.from_crs(4326, 32632, always_xy=True)
print('Testing against PROJ', pyproj.proj_version_str, flush=True)


def pairs(x, y):
    return np.column_stack((x, y))


def checks():
    # Dense grid including both seams, meridian, UTM limits and equator.
    lons = np.linspace(3, 15, 601)
    lats = np.linspace(-80, 84, 4101)
    for block in np.array_split(lats, 5):
        lon, lat = np.meshgrid(lons, block)
        yield pairs(lon.ravel(), lat.ravel()), None
    for _ in range(5):
        yield pairs(rng.uniform(3, 15, 500000), rng.uniform(-80, 84, 500000)), None
    # Approach all band edges from both sides (also check exact ties).
    for inverse, width in [(False, 1.35), (True, 150000)]:
        edges = (np.arange(-63, 64) + .5) * width
        edges = np.concatenate([edges + width * eps for eps in (-1e-10, 0, 1e-10)])
        if inverse:
            x, y = np.meshgrid(np.linspace(-170000, 1170000, 1201), edges)
            lon, lat = proj.transform(x, y, direction='INVERSE')
            mask = (lon >= 3) & (lon <= 15) & (lat >= -80) & (lat <= 84)
            yield pairs(lon[mask], lat[mask]), pairs(x[mask], y[mask])
        else:
            lon, lat = np.meshgrid(lons, edges[(edges >= -80) & (edges <= 84)])
            yield pairs(lon.ravel(), lat.ravel()), None


def verify():
    peaks = np.zeros((2, 3))
    squares = np.zeros_like(peaks)
    where = np.zeros((2, 3, 2))
    count = 0
    for angles, xy in checks():
        if xy is None:
            xy = pairs(*proj.transform(*angles.T))
        raw = run(['node', 'tools/verify.js'], input=angles.tobytes() + xy.tobytes(),
                  check=True, capture_output=True).stdout
        errors = np.frombuffer(raw, dtype='float64').reshape(2, 3, len(angles))
        maximum = errors.max(axis=2)
        assert np.isfinite(maximum).all()
        top = maximum > peaks
        where[top] = angles[errors.argmax(axis=2)[top]]
        peaks[top] = maximum[top]
        squares += (errors**2).sum(axis=2)
        count += len(angles)
    print(f'{count:,} points per direction and backend')
    for i, direction in enumerate(['forward', 'inverse']):
        for j, mode in enumerate(['JS', 'SIMD', 'auto']):
            print(f'{direction} {mode:4}  max {peaks[i,j]:.7f} mm  '
                  f'RMS {np.sqrt(squares[i,j]/count):.7f} mm  at {where[i,j]}')
    assert np.all(peaks < 0.1), 'Regression beyond the 0.1 mm test threshold'


def fixtures():
    # Compact deterministic controls for normal tests without Python.
    controls = []
    for zone in range(1, 61):
        for south in [False, True]:
            crs = (32700 if south else 32600) + zone
            p = Transformer.from_crs(4326, crs, always_xy=True)
            lon = 6*zone - 183 + 3*np.sin(zone*7)
            lat = (-80 if south else 84)*(zone-1)/59
            controls.append([zone, 'S' if south else 'N', lon, lat, *p.transform(lon, lat)])
    for zone, lon, lat in [(1,-180,-80), (60,180,84), (32,3,56), (31,9,72),
                           (33,9,84), (35,33,83), (37,33,72), (48,103.8,1.3),
                           (56,151.2153,-33.8568), (31,3,0), (32,9,-80)]:
        p = Transformer.from_crs(4326, (32700 if lat < 0 else 32600)+zone, always_xy=True)
        controls.append([zone, 'S' if lat < 0 else 'N', lon, lat, *p.transform(lon, lat)])
    Path('test/controls.json').write_text('[\n' + ',\n'.join('  '+json.dumps(c)
                                                    for c in controls)+'\n]\n')


if __name__ == '__main__':
    import sys
    if '--fixtures' in sys.argv:
        fixtures()
    verify()
