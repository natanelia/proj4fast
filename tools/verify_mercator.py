"""Check accelerated Web Mercator paths against independent native PROJ."""
import numpy as np
import pyproj
from subprocess import run


def sample(source, target, points, limit):
    reference = pyproj.Transformer.from_crs(source, target, always_xy=True)
    expected = np.column_stack(reference.transform(*points.T, errcheck=True))
    output = run(['node', 'tools/verify-mercator.js', str(source), str(target)],
                 input=points.tobytes() + expected.tobytes(), capture_output=True, check=True)
    errors = np.frombuffer(output.stdout, dtype='float64').reshape(2, -1)
    max_error = errors.max(axis=1)
    print(f'{source} to {target}: {len(points):,} points, max mm '
          f'scalar {max_error[0]:.7f} batch {max_error[1]:.7f}', flush=True)
    if not np.all(max_error < limit):
        raise AssertionError(f'Error over {limit} mm at {points[errors.argmax(axis=1)]}')


def grid(x, y):
    a, b = np.meshgrid(x, y)
    return np.column_stack((a.ravel(), b.ravel()))


def seams(values):
    return np.concatenate([values, np.nextafter(values, -np.inf), np.nextafter(values, np.inf)])


def main():
    rng = np.random.default_rng(270762)
    half = np.pi * 6378137
    top = np.degrees(np.arctan(np.sinh(np.pi)))
    print('Web Mercator against PROJ', pyproj.proj_version_str, flush=True)
    # Dense meridian, random points, off-map values and both sides of every
    # polynomial boundary, including the last tabulated band in each direction.
    for source, target, width, height, edges in [
        (4326, 3857, 180., top, np.arange(-127, 128) / 1.5),
        (3857, 4326, half, half, np.arange(-31, 32) * 640000.)
    ]:
        points = np.vstack([
            rng.uniform([-width, -height], [width, height], (500000, 2)),
            np.column_stack([np.zeros(500001), np.linspace(-height, height, 500001)]),
            grid(np.linspace(-width, width, 33), seams(np.r_[-height, edges, height])),
            grid(np.linspace(-width, width, 33), [-height * 1.01, height * 1.01])
        ])
        sample(source, target, points, 0.01)
    for crs in [32632, 32756, 32601, 32760]:
        lon = 6 * (crs % 100) - 183
        west, east = max(lon - 6, -180), min(lon + 6, 180)
        degrees = np.vstack([
            rng.uniform([west, -80], [east, 84], (250000, 2)),
            grid(np.linspace(west, east, 241), np.linspace(-80, 84, 329)),
            grid(np.linspace(west, east, 81), seams(np.array([-80, 0, 84])))
        ])
        for source, target in [(crs, 3857), (3857, crs)]:
            p = pyproj.Transformer.from_crs(4326, source, always_xy=True)
            points = np.column_stack(p.transform(*degrees.T, errcheck=True))
            sample(source, target, points, 0.5)


if __name__ == '__main__':
    main()
