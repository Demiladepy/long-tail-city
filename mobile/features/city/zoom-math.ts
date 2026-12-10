// Pure maths for pinch-zoom and pan. The functions are worklets, so they also run
// on the UI thread inside gesture callbacks.
//
// Transform: screen = content * scale + translate.

export const MAX_SCALE = 4
// Double-tap zooms to this much closer than the starting view.
export const DOUBLE_TAP_ZOOM = 2.5

export interface Viewport {
  viewWidth: number
  viewHeight: number
  contentWidth: number
  contentHeight: number
}

export interface Transform {
  scale: number
  tx: number
  ty: number
}

// Zoomed all the way out, the whole district fits on screen.
export function minScale(v: Viewport) {
  'worklet'
  return Math.min(1, v.viewWidth / v.contentWidth, v.viewHeight / v.contentHeight)
}

export function clampScale(scale: number, v: Viewport) {
  'worklet'
  return Math.min(MAX_SCALE, Math.max(minScale(v), scale))
}

// Keeps the content on screen: centred when smaller than the view, edges never
// pulled past the view when larger.
export function clampTranslate(t: number, scale: number, viewSize: number, contentSize: number) {
  'worklet'
  const scaled = contentSize * scale
  if (scaled <= viewSize) return (viewSize - scaled) / 2
  return Math.min(0, Math.max(viewSize - scaled, t))
}

export function translateBounds(scale: number, viewSize: number, contentSize: number): [number, number] {
  'worklet'
  const scaled = contentSize * scale
  if (scaled <= viewSize) {
    const centre = (viewSize - scaled) / 2
    return [centre, centre]
  }
  return [viewSize - scaled, 0]
}

export function clampTransform(t: Transform, v: Viewport): Transform {
  'worklet'
  const scale = clampScale(t.scale, v)
  return {
    scale,
    tx: clampTranslate(t.tx, scale, v.viewWidth, v.contentWidth),
    ty: clampTranslate(t.ty, scale, v.viewHeight, v.contentHeight),
  }
}

// Zooms so the content point under (focalX, focalY) stays under it.
export function zoomAround(focalX: number, focalY: number, from: Transform, toScale: number): Transform {
  'worklet'
  const k = toScale / from.scale
  return { scale: toScale, tx: focalX - (focalX - from.tx) * k, ty: focalY - (focalY - from.ty) * k }
}

export function toContent(x: number, y: number, t: Transform) {
  'worklet'
  return { x: (x - t.tx) / t.scale, y: (y - t.ty) / t.scale }
}

// Start at 1:1 (or fitted, if the district is small enough), centred
// horizontally and showing the back rows, where the tallest towers stand.
export function initialTransform(v: Viewport): Transform {
  'worklet'
  const scale = clampScale(1, v)
  return clampTransform({ scale, tx: (v.viewWidth - v.contentWidth * scale) / 2, ty: 0 }, v)
}
