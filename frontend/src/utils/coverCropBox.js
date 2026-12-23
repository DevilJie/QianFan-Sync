const MIN_ZOOM = 1
const MAX_ZOOM = 5

export function getMaxCropSize(imgW, imgH, aspect) {
  if (!(imgW > 0 && imgH > 0 && aspect > 0)) {
    return { w: 0, h: 0 }
  }
  const w = Math.min(imgW, imgH * aspect)
  const h = w / aspect
  return { w, h }
}

export function getMinCropSize(imgW, imgH, aspect) {
  const { w: maxW } = getMaxCropSize(imgW, imgH, aspect)
  if (!(maxW > 0)) {
    return { w: 0, h: 0 }
  }
  const minW = Math.min(maxW, Math.max(48, maxW * 0.15))
  return { w: minW, h: minW / aspect }
}

export function initCropBox(imgW, imgH, aspect) {
  const { w, h } = getMaxCropSize(imgW, imgH, aspect)
  if (!(w > 0 && h > 0)) {
    return { x: 0, y: 0, w: 0, h: 0 }
  }
  return {
    x: (imgW - w) / 2,
    y: (imgH - h) / 2,
    w,
    h,
  }
}

export function clampCropBox(box, imgW, imgH, aspect) {
  const { w: maxW } = getMaxCropSize(imgW, imgH, aspect)
  if (!(maxW > 0)) {
    return { x: 0, y: 0, w: 0, h: 0 }
  }
  const { w: minW } = getMinCropSize(imgW, imgH, aspect)
  const rawW = Number.isFinite(box?.w) ? box.w : maxW
  const w = Math.max(minW, Math.min(maxW, rawW))
  const h = w / aspect
  const maxX = Math.max(0, imgW - w)
  const maxY = Math.max(0, imgH - h)
  const x = Math.max(0, Math.min(maxX, Number.isFinite(box?.x) ? box.x : (imgW - w) / 2))
  const y = Math.max(0, Math.min(maxY, Number.isFinite(box?.y) ? box.y : (imgH - h) / 2))
  return { x, y, w, h }
}

export function moveCropBox(box, dxImg, dyImg, imgW, imgH) {
  if (!box || !(box.w > 0 && box.h > 0)) {
    return { x: 0, y: 0, w: 0, h: 0 }
  }
  const maxX = Math.max(0, imgW - box.w)
  const maxY = Math.max(0, imgH - box.h)
  return {
    x: Math.max(0, Math.min(maxX, box.x + dxImg)),
    y: Math.max(0, Math.min(maxY, box.y + dyImg)),
    w: box.w,
    h: box.h,
  }
}

export function resizeCropBox(box, handle, dxImg, dyImg, imgW, imgH, aspect) {
  if (!box || !(imgW > 0 && imgH > 0 && aspect > 0)) {
    return initCropBox(imgW, imgH, aspect)
  }
  let ax, ay, signX, signY
  switch (handle) {
    case 'nw':
      ax = box.x + box.w
      ay = box.y + box.h
      signX = -1
      signY = -1
      break
    case 'ne':
      ax = box.x
      ay = box.y + box.h
      signX = 1
      signY = -1
      break
    case 'sw':
      ax = box.x + box.w
      ay = box.y
      signX = -1
      signY = 1
      break
    case 'se':
      ax = box.x
      ay = box.y
      signX = 1
      signY = 1
      break
    default:
      return clampCropBox(box, imgW, imgH, aspect)
  }

  const availW = signX > 0 ? imgW - ax : ax
  const availH = signY > 0 ? imgH - ay : ay
  const maxFromAnchor = Math.min(availW, availH * aspect)
  if (!(maxFromAnchor > 0)) {
    return clampCropBox(box, imgW, imgH, aspect)
  }

  const candW =
    Math.abs(dxImg) >= Math.abs(dyImg) * aspect
      ? box.w + signX * dxImg
      : (box.h + signY * dyImg) * aspect
  const minW = Math.min(getMinCropSize(imgW, imgH, aspect).w, maxFromAnchor)
  const newW = Math.max(minW, Math.min(maxFromAnchor, candW))
  const newH = newW / aspect
  const rawX = signX > 0 ? ax : ax - newW
  const rawY = signY > 0 ? ay : ay - newH
  const x = Math.max(0, Math.min(Math.max(0, imgW - newW), rawX))
  const y = Math.max(0, Math.min(Math.max(0, imgH - newH), rawY))
  return { x, y, w: newW, h: newH }
}

export function drawCropBoxFromAnchor(ax, ay, curX, curY, imgW, imgH, aspect) {
  if (!(imgW > 0 && imgH > 0 && aspect > 0)) {
    return { x: 0, y: 0, w: 0, h: 0 }
  }
  const clampedAx = Math.max(0, Math.min(imgW, ax))
  const clampedAy = Math.max(0, Math.min(imgH, ay))
  const clampedCurX = Math.max(0, Math.min(imgW, curX))
  const clampedCurY = Math.max(0, Math.min(imgH, curY))
  const dx = clampedCurX - clampedAx
  const dy = clampedCurY - clampedAy
  const signX = dx >= 0 ? 1 : -1
  const signY = dy >= 0 ? 1 : -1

  const availW = signX > 0 ? imgW - clampedAx : clampedAx
  const availH = signY > 0 ? imgH - clampedAy : clampedAy
  const maxFromAnchor = Math.min(availW, availH * aspect)
  if (!(maxFromAnchor > 0)) {
    return initCropBox(imgW, imgH, aspect)
  }

  const desiredW = Math.max(Math.abs(dx), Math.abs(dy) * aspect)
  const minW = Math.min(getMinCropSize(imgW, imgH, aspect).w, maxFromAnchor)
  const newW = Math.max(minW, Math.min(maxFromAnchor, desiredW))
  const newH = newW / aspect
  const rawX = signX > 0 ? clampedAx : clampedAx - newW
  const rawY = signY > 0 ? clampedAy : clampedAy - newH
  const x = Math.max(0, Math.min(Math.max(0, imgW - newW), rawX))
  const y = Math.max(0, Math.min(Math.max(0, imgH - newH), rawY))
  return { x, y, w: newW, h: newH }
}

export function scaleCropBoxToZoom(box, zoom, anchorImgX, anchorImgY, imgW, imgH, aspect) {
  const { w: maxW } = getMaxCropSize(imgW, imgH, aspect)
  if (!(maxW > 0)) {
    return { x: 0, y: 0, w: 0, h: 0 }
  }
  const safeBox = box && box.w > 0 && box.h > 0 ? box : initCropBox(imgW, imgH, aspect)
  const clampedZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number.isFinite(zoom) ? zoom : MIN_ZOOM))
  const { w: minW } = getMinCropSize(imgW, imgH, aspect)
  const newW = Math.max(minW, Math.min(maxW, maxW / clampedZoom))
  const newH = newW / aspect

  const ax = Number.isFinite(anchorImgX) ? anchorImgX : safeBox.x + safeBox.w / 2
  const ay = Number.isFinite(anchorImgY) ? anchorImgY : safeBox.y + safeBox.h / 2
  const relX = (ax - safeBox.x) / safeBox.w
  const relY = (ay - safeBox.y) / safeBox.h

  const rawX = ax - relX * newW
  const rawY = ay - relY * newH
  const maxX = Math.max(0, imgW - newW)
  const maxY = Math.max(0, imgH - newH)
  return {
    x: Math.max(0, Math.min(maxX, rawX)),
    y: Math.max(0, Math.min(maxY, rawY)),
    w: newW,
    h: newH,
  }
}

export function getCropZoom(box, imgW, imgH, aspect) {
  const { w: maxW } = getMaxCropSize(imgW, imgH, aspect)
  if (!(maxW > 0 && box?.w > 0)) {
    return MIN_ZOOM
  }
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, maxW / box.w))
}
