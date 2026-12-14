"""Offline, one-dimensional polynomial fits for spherical Web Mercator."""
import json
from pathlib import Path

import mpmath as mp

mp.mp.dps = 55
radius = mp.mpf('6378137')


def forward(lat):
    return radius * mp.asinh(mp.tan(mp.radians(lat)))


def inverse(y):
    return mp.degrees(mp.atan(mp.sinh(y / radius)))


def fit(function, width, count):
    # A polynomial on [-1/2, 1/2] for each positive half-band center.
    rows = []
    peak = 0
    for i in range(count):
        def value(x):
            return function((i + mp.mpf('.5') + x) * width)
        polynomial, error = mp.chebyfit(value, [-mp.mpf('.5'), mp.mpf('.5')], 8, error=True)
        peak = max(peak, error)
        rows.append([float(c) for c in polynomial])
    print(function.__name__, 'estimated max mm', float(peak) * (1000 if function == forward else 112000000))
    return rows


if __name__ == '__main__':
    tables = {
        'forward': fit(forward, mp.mpf(2) / 3, 128),
        'inverse': fit(inverse, 640000, 32)
    }
    Path('tools/mercator.json').write_text(json.dumps(tables, separators=(',', ':')) + '\n')
