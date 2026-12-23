import test from 'node:test'
import assert from 'node:assert/strict'
import {
  initCropBox,
  moveCropBox,
  resizeCropBox,
  drawCropBoxFromAnchor,
  scaleCropBoxToZoom,
  getCropZoom,
} from '../src/utils/coverCropBox.js'

const EPS = 1e-6

function assertApprox(actual, expected, msg) {
  assert.ok(Math.abs(actual - expected) < EPS, `${msg || 'approx'}: expected ${expected}, got ${actual}`)
}

test('initCropBox centers max locked-ratio crop for landscape, portrait, and matched images', () => {
  const p = initCropBox(1920, 1080, 3 / 4)
  assertApprox(p.h, 1080, 'portrait height fills image')
  assertApprox(p.w, 810, 'portrait width matches 3:4')
  assertApprox(p.x, (1920 - 810) / 2, 'portrait x centered')
  assertApprox(p.y, 0, 'portrait y at top')

  const l = initCropBox(1080, 1920, 16 / 9)
  assertApprox(l.w, 1080, 'landscape width fills image')
  assertApprox(l.h, 607.5, 'landscape height matches 16:9')
  assertApprox(l.x, 0, 'landscape x at left')
  assertApprox(l.y, (1920 - 607.5) / 2, 'landscape y centered')

  const same = initCropBox(1600, 900, 16 / 9)
  assertApprox(same.x, 0, 'matched x')
  assertApprox(same.y, 0, 'matched y')
  assertApprox(same.w, 1600, 'matched w')
  assertApprox(same.h, 900, 'matched h')
})

test('moveCropBox shifts within bounds and clamps at all 4 edges', () => {
  const box = { x: 200, y: 100, w: 400, h: 300 }
  assert.deepEqual(moveCropBox(box, 50, -20, 1000, 600), { x: 250, y: 80, w: 400, h: 300 })
  assert.deepEqual(moveCropBox(box, -999, -999, 1000, 600), { x: 0, y: 0, w: 400, h: 300 })
  assert.deepEqual(moveCropBox(box, 999, 999, 1000, 600), { x: 600, y: 300, w: 400, h: 300 })
})

test('resizeCropBox anchors opposite corner, locks aspect, and stays inside bounds', () => {
  const imgW = 1200
  const imgH = 800
  const aspect = 16 / 9
  const box = { x: 200, y: 150, w: 640, h: 360 }

  // se anchors top-left (200, 150)
  const se = resizeCropBox(box, 'se', -160, 0, imgW, imgH, aspect)
  assertApprox(se.x, 200, 'se keeps left')
  assertApprox(se.y, 150, 'se keeps top')
  assertApprox(se.w, 480, 'se shrinks width')
  assertApprox(se.w / se.h, aspect, 'se locks aspect')

  // nw anchors bottom-right (840, 510)
  const nw = resizeCropBox(box, 'nw', 160, 0, imgW, imgH, aspect)
  assertApprox(nw.x + nw.w, 840, 'nw keeps right')
  assertApprox(nw.y + nw.h, 510, 'nw keeps bottom')
  assertApprox(nw.w / nw.h, aspect, 'nw locks aspect')

  // ne anchors bottom-left (200, 510)
  const ne = resizeCropBox(box, 'ne', 2000, -2000, imgW, imgH, aspect)
  assertApprox(ne.x, 200, 'ne keeps left')
  assertApprox(ne.y + ne.h, 510, 'ne keeps bottom')
  assert.ok(ne.x + ne.w <= imgW + EPS && ne.y >= -EPS, 'ne within bounds')
  assertApprox(ne.w / ne.h, aspect, 'ne locks aspect')

  // sw anchors top-right (840, 150)
  const sw = resizeCropBox(box, 'sw', -2000, 2000, imgW, imgH, aspect)
  assertApprox(sw.x + sw.w, 840, 'sw keeps right')
  assertApprox(sw.y, 150, 'sw keeps top')
  assert.ok(sw.x >= -EPS && sw.y + sw.h <= imgH + EPS, 'sw within bounds')
  assertApprox(sw.w / sw.h, aspect, 'sw locks aspect')
})

test('drawCropBoxFromAnchor supports all 4 drag quadrants with locked ratio', () => {
  const imgW = 1200
  const imgH = 900
  const aspect = 3 / 4
  const quadrants = [
    [300, 200, 600, 600],
    [600, 200, 300, 600],
    [300, 600, 600, 200],
    [600, 600, 300, 200],
  ]
  for (const [ax, ay, cx, cy] of quadrants) {
    const r = drawCropBoxFromAnchor(ax, ay, cx, cy, imgW, imgH, aspect)
    assertApprox(r.w / r.h, aspect, 'quadrant locks aspect')
    assert.ok(r.x >= -EPS && r.y >= -EPS, 'quadrant min bounds')
    assert.ok(r.x + r.w <= imgW + EPS && r.y + r.h <= imgH + EPS, 'quadrant max bounds')
  }
})

test('scaleCropBoxToZoom and getCropZoom round-trip around anchor within bounds', () => {
  const imgW = 1600
  const imgH = 900
  const aspect = 16 / 9
  const initial = initCropBox(imgW, imgH, aspect)
  assertApprox(getCropZoom(initial, imgW, imgH, aspect), 1, 'initial zoom is 1')

  const zoomed = scaleCropBoxToZoom(initial, 2, 1200, 600, imgW, imgH, aspect)
  assertApprox(zoomed.w, 800, 'zoom 2 halves width')
  assertApprox(zoomed.h, 450, 'zoom 2 halves height')
  assertApprox(getCropZoom(zoomed, imgW, imgH, aspect), 2, 'getCropZoom returns 2')
  assert.ok(zoomed.x >= -EPS && zoomed.x + zoomed.w <= imgW + EPS, 'zoomed x in bounds')
  assert.ok(zoomed.y >= -EPS && zoomed.y + zoomed.h <= imgH + EPS, 'zoomed y in bounds')

  const reset = scaleCropBoxToZoom(zoomed, 1, 800, 450, imgW, imgH, aspect)
  assertApprox(reset.x, 0, 'zoom 1 restores x')
  assertApprox(reset.y, 0, 'zoom 1 restores y')
  assertApprox(reset.w, 1600, 'zoom 1 restores w')
  assertApprox(reset.h, 900, 'zoom 1 restores h')
})
