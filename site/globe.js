import { geoOrthographic, geoPath, geoGraticule, geoDistance } from 'd3-geo'
import land from 'virtual:land'
import { utmFor } from './dist/utm.js'

const $ = id => document.getElementById(id)
const canvas = document.querySelector('canvas')
const ctx = canvas.getContext('2d')
const projection = geoOrthographic().translate([600, 600]).scale(500).clipAngle(90)
const path = geoPath(projection, ctx)
const grid = geoGraticule().step([10, 10])()
const globe = { type: 'Sphere' }
const cities = [
  ['Singapore', 103.8, 1.3], ['Sydney', 151.2153, -33.8568],
  ['San Francisco', -122.4194, 37.7749], ['Reykjavík', -21.9426, 64.1466],
  ['Cape Town', 18.4241, -33.9249], ['Tokyo', 139.6917, 35.6895],
]
let index = 0
let frame
const pattern = document.createElement('canvas')
pattern.width = pattern.height = 7
const ink = pattern.getContext('2d')
ink.fillStyle = 'rgba(0, 60, 53, .55)'
ink.beginPath()
ink.arc(3.5, 3.5, 1.5, 0, Math.PI * 2)
ink.fill()
const dots = ctx.createPattern(pattern, 'repeat')

function draw(feature, fill, stroke, width = 1) {
  ctx.beginPath()
  path(feature)
  if (fill) {
    ctx.fillStyle = fill
    ctx.fill()
  }
  if (stroke) {
    ctx.lineWidth = width
    ctx.strokeStyle = stroke
    ctx.stroke()
  }
}
function circle(x, y, r, fill, stroke, width = 1) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, 2 * Math.PI)
  if (fill) {
    ctx.fillStyle = fill
    ctx.fill()
  }
  if (stroke) {
    ctx.lineWidth = width
    ctx.strokeStyle = stroke
    ctx.stroke()
  }
}
function paint(lon, lat, p) {
  ctx.clearRect(0, 0, 1200, 1200)
  circle(600, 600, 538, null, '#a8c8b7', 1.4)
  ctx.setLineDash([2, 10])
  circle(600, 600, 550, null, '#669b84', 9)
  ctx.setLineDash([])
  const ocean = ctx.createRadialGradient(375, 240, 30, 475, 430, 720)
  ocean.addColorStop(0, '#235e56')
  ocean.addColorStop(0.7, '#083c39')
  ocean.addColorStop(1, '#041f25')
  draw(globe, ocean)
  const green = ctx.createLinearGradient(330, 90, 830, 1090)
  green.addColorStop(0, '#bcfc92')
  green.addColorStop(0.55, '#60ce90')
  green.addColorStop(1, '#1e7c71')
  draw(land, green, '#98f1b0', 1.6)
  draw(land, dots)
  draw(grid, null, 'rgba(190,255,226,.32)', 1.3)
  const shade = ctx.createRadialGradient(600, 600, 325, 600, 600, 500)
  shade.addColorStop(0, 'rgba(3,38,32,0)')
  shade.addColorStop(0.96, 'rgba(2,30,30,.48)')
  shade.addColorStop(1, 'rgba(144,255,176,.25)')
  draw(globe, shade, '#09372b', 2)
  // Trace the selected six-degree strip from south to north and back.
  const west = p.meridian - 3
  draw({ type: 'Polygon', coordinates: [[[west, -80], [west, 84],
    [west + 6, 84], [west + 6, -80], [west, -80]]] }, '#caff614d', '#dafe82', 2)
  const [x, y] = projection([lon, lat])
  if (geoDistance(projection.invert([600, 600]), [lon, lat]) > Math.PI / 2) return
  circle(x, y, 33, '#dcff7e44', '#e3ffa5', 1.8)
  circle(x, y, 15, '#f4ff94', '#083f30', 6)
  $('city').parentElement.style.left = x / 12 + '%'
  $('city').parentElement.style.top = y / 12 + '%'
}

function select(step) {
  index = (index + step + cities.length) % cities.length
  const [city, lon, lat] = cities[index]
  const p = utmFor(lon, lat)
  $('city').textContent = city
  $('zone').textContent = 'UTM ' + p.zone + p.hemisphere
  $('position').textContent = Math.abs(lon).toFixed(4) + '° ' + (lon < 0 ? 'W' : 'E') +
    '  ' + Math.abs(lat).toFixed(4) + '° ' + (lat < 0 ? 'S' : 'N')
  $('lon').value = lon
  $('lat').value = lat
  update()
  cancelAnimationFrame(frame)
  const start = projection.rotate()
  const target = [18 - lon, -lat - 7, -14]
  const delta = (target[0] - start[0] + 540) % 360 - 180
  const time = performance.now()
  const animate = step && !matchMedia('(prefers-reduced-motion: reduce)').matches
  const label = $('city').parentElement
  function rotate(now) {
    const t = animate ? Math.min(1, (now - time) / 580) : 1
    const ease = t * t * (3 - 2 * t)
    projection.rotate(t === 1 ? target :
      [start[0] + delta * ease, start[1] + (target[1] - start[1]) * ease, -14])
    label.hidden = t < 1
    paint(lon, lat, p)
    if (t < 1) frame = requestAnimationFrame(rotate)
  }
  rotate(time)
}

function update() {
  const lon = $('lon').valueAsNumber
  const lat = $('lat').valueAsNumber
  const valid = $('lon').validity.valid && $('lat').validity.valid
  $('message').textContent = valid ? '' : 'Use longitude −180 to 180 and latitude −80 to 84.'
  document.querySelector('.terminal button').disabled = !valid
  if (!valid) {
    $('snippet').textContent = '// Enter a valid WGS84 point'
    $('output').textContent = ''
    return
  }
  const p = utmFor(lon, lat)
  const [e, n] = p.forward(lon, lat)
  $('snippet').innerHTML = [
    '<b>import</b> { utmFor } <b>from</b> <i>\'proj4fast/utm\'</i>',
    '', '<b>const</b> lon = <i>' + lon + '</i>', '<b>const</b> lat = <i>' + lat + '</i>',
    '<b>const</b> zone = utmFor(lon, lat)',
    '<b>const</b> [e, n] = zone.forward(lon, lat)',
  ].join('\n')
  $('output').textContent = 'EPSG:' + p.epsg + '   /   UTM ' + p.zone + p.hemisphere +
    '\nE  ' + e.toFixed(4) + ' m     N  ' + n.toFixed(4) + ' m'
}
for (const id of ['lon', 'lat']) $(id).addEventListener('input', update)
$('prev').onclick = () => select(-1)
$('next').onclick = () => select(1)
select(0)
