"""Generate bivariate Chebyshev fits for WGS84 using high precision arithmetic.

Reference equations: https://proj.org/en/stable/operations/projections/tmerc.html
Krüger series through n^6. No projection library is needed at runtime.
"""
import json
from pathlib import Path

import mpmath as mp

mp.mp.dps = 55
n = 1 / (2 * mp.mpf("298.257223563") - 1)
e = 2*mp.sqrt(n)/(1+n)
R = 6378137 * mp.mpf('.9996') / (1+n) * (1+n**2/4+n**4/64+n**6/256)
rad = mp.pi/180


def series(rows):
    return [sum(mp.mpf(c)*n**j for j, c in enumerate(row.split(), i))
            for i, row in enumerate(rows, 1)]


alpha = series([
    '1/2 -2/3 5/16 41/180 -127/288 7891/37800',
    '13/48 -3/5 557/1440 281/630 -1983433/1935360',
    '61/240 -103/140 15061/26880 167603/181440',
    '49561/161280 -179/168 6601661/7257600',
    '34729/80640 -3418889/1995840', '212378941/319334400'])
beta = series([
    '-1/2 2/3 -37/96 1/360 81/512 -96199/604800',
    '-1/48 -1/15 437/1440 -46/105 1118711/3870720',
    '-17/480 37/840 209/4480 -5569/90720',
    '-4397/161280 11/504 830251/7257600',
    '-4583/161280 108847/3991680', '-20648693/638668800'])


def transform(z, coeff):
    return z + sum(c*mp.sin(2*j*z) for j, c in enumerate(coeff, 1))


def project(lam, phi):
    tau = mp.sinh(mp.asinh(mp.tan(phi))-e*mp.atanh(e*mp.sin(phi)))
    c = mp.cos(lam)
    z = mp.mpc(mp.atan(tau/c), mp.asinh(mp.sin(lam)/mp.sqrt(tau*tau+c*c)))
    w = transform(z, alpha)
    return w.imag, w.real


def unproject(eta, xi):
    z = transform(mp.mpc(xi, eta), beta)
    s, c = mp.sinh(z.imag), mp.cos(z.real)
    psi = mp.asinh(mp.sin(z.real)/mp.sqrt(s*s+c*c))
    # Fixed point iteration in isometric latitude, only used offline.
    q = psi
    for _ in range(12):
        q = psi+e*mp.atanh(e*mp.tanh(q))
    return mp.atan(s/c), mp.atan(mp.sinh(q))


def cheb_nodes(size):
    return [mp.cos((2*i+1)*mp.pi/(2*size)) for i in range(size)]


def dct(size):
    return mp.matrix([
        [mp.cos((2*j+1)*i*mp.pi/(2*size))*(2 if i else 1)/size
         for j in range(size)] for i in range(size)])


# Both lanes share the same polynomial shape. Each row corresponds to
# another power of squared longitude (or scaled squared easting).
SHAPE = [4, 4, 3, 2]
BANDS = 64
SIZE = 10


def power_basis(length, slope, offset):
    """Row i contains the coefficients of T_i(slope*x + offset)."""
    p = mp.matrix(length)
    p[0,0] = 1
    p[1,0], p[1,1] = offset, slope
    for i in range(2, length):
        for j in range(i+1):
            p[i,j] = 2*offset*p[i-1,j]-p[i-2,j]
            if j:
                p[i,j] += 2*slope*p[i-1,j-1]
    return p


def band(reverse, number, span, d, nodes):
    # q is the longitude offset in radians, or eta divided by a parabola
    # with the same zeros as cos(xi). This removes the inverse pole singularity.
    def parabola(t):
        return 1 - (2*t/mp.pi)**2

    qmax = 6*rad
    if reverse:
        t = max(0, number-mp.mpf('.5')) * span
        qmax *= mp.mpf('1.015') * mp.cos(t)/parabola(t)
    values = [mp.matrix(SIZE), mp.matrix(SIZE)]
    for i, a in enumerate(nodes):
        q = mp.sqrt((1+a)/2)*qmax
        for j, b in enumerate(nodes):
            t = (number+b/2)*span
            if reverse:
                x, y = unproject(q*parabola(t), t)
            else:
                x, y = project(q, t)
            values[0][i,j] = x/q
            values[1][i,j] = y

    # Convert to the actual runtime units before rounding to binary64.
    # Inverse denominator = pole^2 - (northing / bandWidth)^2.
    xunit = (mp.pi/(2*span))**2 / R if reverse else rad
    out = 1/rad if reverse else R
    xp = power_basis(SIZE, 2*(xunit/qmax)**2, -1)
    yp = power_basis(SIZE, 2, 0)
    lanes, bounds = [], []
    for k, v in enumerate(values):
        c = d*v*d.T
        discarded = 0
        for i in range(SIZE):
            for j in range(SIZE):
                if i >= len(SHAPE) or j >= SHAPE[i]:
                    discarded += abs(c[i,j])
                    c[i,j] = 0
                elif number == 0 and j % 2 != k:
                    c[i,j] = 0
        bounds.append(discarded * (1 if k else qmax)*R*1000)
        powers = xp.T*c*yp*out*(1 if k else xunit)
        lanes.append([float(powers[i,j]) for i, count in enumerate(SHAPE)
                      for j in range(count)])
    return [v for pair in zip(*lanes) for v in pair], bounds


def generate():
    params = {'shape': SHAPE}
    d, nodes = dct(SIZE), cheb_nodes(SIZE)
    for reverse in [False, True]:
        name = 'inverse' if reverse else 'forward'
        span = 150000/R if reverse else mp.mpf('1.35')*rad
        width = span*R if reverse else span/rad
        coeffs, bounds = zip(*(band(reverse, i, span, d, nodes) for i in range(BANDS)))
        print(name, 'maximum sum of dropped terms in mm',
              [float(max(v)) for v in zip(*bounds)])
        params[name] = dict(scale=float(1/width), table=coeffs)
        if reverse:
            params[name]['pole2'] = float((mp.pi/(2*span))**2)
    Path('tools/coefficients.json').write_text(json.dumps(params, separators=(',', ':'))+'\n')


if __name__ == '__main__':
    generate()
