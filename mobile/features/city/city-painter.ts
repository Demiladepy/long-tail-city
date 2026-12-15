import { BuildingState, buildingFaces, buildingStates, motion, palette } from '@theme'
import {
  createPicture,
  PaintStyle,
  SkCanvas,
  SkFont,
  Skia,
  SkPaint,
  SkPicture,
  StrokeCap,
  TileMode,
} from '@shopify/react-native-skia'
import { CRACK_PATHS } from './crack-paths'
import { DistrictLayout, hash01, PlacedBuilding, PlacedTombstone, roofPoint } from './city-layout'
import { BuildingMotion, easeOut } from './city-motion'

// Draws a district with Skia's imperative API, recorded once into a picture.
// Rules from the art board: silhouette before colour, light means activity,
// one sponsor colour per job.

export interface PaintedBuilding {
  placed: PlacedBuilding
  state: BuildingState
  // Share of windows lit, 0 to 1.
  light: number
  district: string
  /** Short name under the building; null draws none. */
  label: string | null
  stockMarketOpen: boolean
  selected: boolean
  /** Share of the bonding curve filled, 0 to 100, for scaffolding on a launchpad. */
  bondingPct?: number | null
  /** Where the building is in an event animation; absent or all null when still. */
  motion?: BuildingMotion
}

export interface PaintedTombstone {
  placed: PlacedTombstone
  selected: boolean
}

export interface PaintInput {
  layout: DistrictLayout
  buildings: PaintedBuilding[]
  tombstones: PaintedTombstone[]
  focusColor: string
  font: SkFont | null
}

const paints = new Map<string, SkPaint>()
function fill(color: string, alpha = 1) {
  const key = `f${color}${alpha}`
  let p = paints.get(key)
  if (!p) {
    p = Skia.Paint()
    p.setAntiAlias(true)
    p.setColor(Skia.Color(color))
    p.setAlphaf(alpha)
    paints.set(key, p)
  }
  return p
}
function stroke(color: string, width: number, alpha = 1) {
  const key = `s${color}${width}${alpha}`
  let p = paints.get(key)
  if (!p) {
    p = Skia.Paint()
    p.setAntiAlias(true)
    p.setStyle(PaintStyle.Stroke)
    p.setStrokeWidth(width)
    p.setStrokeCap(StrokeCap.Round)
    p.setColor(Skia.Color(color))
    p.setAlphaf(alpha)
    paints.set(key, p)
  }
  return p
}

function quad(canvas: SkCanvas, pts: number[], paint: SkPaint) {
  const path = Skia.PathBuilder.Make()
  path.moveTo(pts[0], pts[1])
  for (let i = 2; i < pts.length; i += 2) path.lineTo(pts[i], pts[i + 1])
  path.close()
  canvas.drawPath(path.detach(), paint)
}

// The last picture drawn. When nothing visible changed, the same picture goes back to the
// canvas and nothing is redrawn at all.
let last: { key: string; layout: DistrictLayout; picture: SkPicture } | null = null

export function cityPicture(input: PaintInput): SkPicture {
  const { layout } = input
  const key = [
    input.focusColor,
    input.font ? 1 : 0,
    ...input.buildings.map(buildingKey),
    ...input.tombstones.map((t) => `${t.placed.id}${t.selected}`),
  ].join(';')
  if (last?.key === key && last.layout === layout) return last.picture
  const picture = createPicture((canvas) => paintCity(canvas, input), { width: layout.width, height: layout.height })
  last = { key, layout, picture }
  return picture
}

function paintCity(canvas: SkCanvas, input: PaintInput) {
  const { layout } = input
  canvas.drawColor(Skia.Color(palette.skyInk))
  paintHorizon(canvas, layout)
  if (layout.hill) paintGraveyard(canvas, layout, input.tombstones, input.focusColor)
  for (const b of input.buildings) canvas.drawPicture(buildingPicture(b, input.focusColor))
  // Names last, so a building in front never covers the name of the one behind it.
  for (const b of input.buildings) paintLabel(canvas, b, input.font)
}

// --- Picture cache ---------------------------------------------------------
// Drawing a building means hashing and placing every window, far too slow to repeat for a
// whole district on each update. Each still building is recorded once and replayed until
// something visible about it changes.
const LIGHT_STEPS = 12
const MAX_CACHED = 2500
const pictures = new Map<string, SkPicture>()

/** Light in steps, so a slow fade changes the drawing a few times and not on every tick. */
export const lightStep = (light: number) => Math.round(light * LIGHT_STEPS) / LIGHT_STEPS

export function buildingKey(b: PaintedBuilding) {
  const p = b.placed
  return [
    p.id,
    p.x,
    p.y,
    p.w,
    p.d,
    p.h,
    b.state,
    lightStep(b.light),
    b.selected ? 1 : 0,
    b.district,
    b.district === 'stocks' && b.stockMarketOpen ? 1 : 0,
    b.bondingPct == null ? '' : Math.round(b.bondingPct),
    b.label ?? '',
  ].join('|')
}

function buildingPicture(b: PaintedBuilding, focusColor: string) {
  const key = `${buildingKey(b)}|${focusColor}`
  let picture = pictures.get(key)
  if (picture)
    pictures.delete(key) // put back below, so the oldest entry is the least used
  else {
    const { x, y, w, d, h } = b.placed
    picture = createPicture(
      (canvas) => {
        paintBuilding(canvas, { ...b, light: lightStep(b.light) }, focusColor)
      },
      Skia.XYWHRect(x - w - 60, y - h - 90, w + d + 120, h + 130),
    )
  }
  pictures.set(key, picture)
  if (pictures.size > MAX_CACHED) pictures.delete(pictures.keys().next().value!)
  return picture
}

const MAX_LABEL = 9
/** Token symbols are untrusted text: plain characters only, and short. */
export function buildingLabel(symbol: string): string | null {
  const clean = symbol.replace(/[^\x21-\x7e ]/g, '').trim()
  if (!clean || clean === '?') return null
  return clean.length > MAX_LABEL ? `${clean.slice(0, MAX_LABEL - 1)}…` : clean
}

export function paintLabel(canvas: SkCanvas, b: PaintedBuilding, font: SkFont | null) {
  if (!font || !b.label || b.state === 'collapsed' || b.state === 'tombstone') return
  const { x, y, w, d } = b.placed
  // Cut to the building's own width, so neighbours' names never run into each other.
  const room = w + d + 8
  let text = b.label
  let width = font.measureText(text).width
  for (let n = text.length - 1; width > room && n > 1; n--) {
    text = `${b.label.replace('…', '').slice(0, n)}…`
    width = font.measureText(text).width
  }
  const color = b.state === 'cracking' ? palette.signalCoral : palette.paper
  const left = x + (d - w) / 2 - width / 2
  canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(left - 3, y + 2, width + 6, 13), 3, 3), fill(palette.skyInk, 0.8))
  canvas.drawText(text, left, y + 12, fill(color, b.selected ? 1 : 0.85), font)
}

// The only place the Solana gradient appears: a faint band on the horizon.
function paintHorizon(canvas: SkCanvas, layout: DistrictLayout) {
  const top = layout.height * 0.3
  const shader = Skia.Shader.MakeLinearGradient(
    { x: 0, y: top },
    { x: layout.width, y: top },
    [Skia.Color(palette.solanaPurple), Skia.Color(palette.solanaGreen)],
    null,
    TileMode.Clamp,
  )
  const paint = Skia.Paint()
  paint.setShader(shader)
  paint.setAlphaf(0.1)
  canvas.drawRect(Skia.XYWHRect(0, top, layout.width, 40), paint)
}

export function paintBuilding(canvas: SkCanvas, b: PaintedBuilding, focusColor: string) {
  const m = b.motion
  const { x, y } = b.placed
  // Rise: the building grows out of the ground (scaffolding too).
  if (m?.rise != null) {
    const e = Math.max(0.02, easeOut(m.rise))
    canvas.save()
    canvas.translate(x, y)
    canvas.scale(1, e)
    canvas.translate(-x, -y)
    paintBuildingStill(canvas, { ...b, motion: { ...m, rise: null } }, focusColor)
    canvas.restore()
    return
  }
  if (b.state === 'collapsed' && m?.fall != null) return paintFalling(canvas, b, m.fall)
  paintBuildingStill(canvas, b, focusColor)
}

function paintBuildingStill(canvas: SkCanvas, b: PaintedBuilding, focusColor: string) {
  const { x, y, w, d, h } = b.placed
  const m = b.motion
  switch (b.state) {
    case 'scaffolding':
      return paintScaffolding(canvas, b.placed, b.selected, focusColor, 1, b.bondingPct)
    case 'collapsed':
      return paintRubble(canvas, b.placed)
    case 'tombstone':
      return
  }

  const cracking = b.state === 'cracking'
  // Crack: the lean sets in as the crack spreads, then holds.
  const crackT = cracking && m?.crack != null ? easeOut(m.crack) : 1
  if (cracking) {
    canvas.save()
    canvas.rotate(-motion.crackLeanDeg * crackT, x, y)
  }

  const token = buildingStates[b.state]
  const lx = x - w,
    ly = y - w / 2
  const rx = x + d,
    ry = y - d / 2
  quad(canvas, [lx, ly, x, y, x, y - h, lx, ly - h], fill(token.faces.left))
  quad(canvas, [x, y, rx, ry, rx, ry - h, x, y - h], fill(token.faces.right))
  quad(canvas, [lx, ly - h, x, y - h, rx, ry - h, x - w + d, y - w / 2 - d / 2 - h], fill(token.faces.top))

  // A lit roof line: the silhouette reads against the night sky.
  canvas.drawLine(lx, ly - h, x, y - h, stroke(palette.fog, 1, 0.55))
  canvas.drawLine(x, y - h, rx, ry - h, stroke(palette.fog, 1, 0.55))

  paintWindows(canvas, b, [lx, ly], [x, y], 0)
  paintWindows(canvas, b, [x, y], [rx, ry], 1)

  if (cracking) paintCrack(canvas, b.placed, crackT)
  if (b.selected) {
    const outline = stroke(focusColor, 1.5)
    quad(canvas, [lx, ly, x, y, rx, ry, rx, ry - h, x - w + d, y - w / 2 - d / 2 - h, lx, ly - h], outline)
  }

  const roof = roofPoint(b.placed)
  if (b.state === 'graduated') {
    // Graduation: the scaffolding drops away and the beacon comes on.
    const g = m?.graduate != null ? easeOut(m.graduate) : 1
    if (g < 1) {
      canvas.save()
      canvas.translate(0, g * h * 0.4)
      paintScaffolding(canvas, b.placed, false, focusColor, 1 - g)
      canvas.restore()
    }
    canvas.drawLine(roof.x, roof.y, roof.x, roof.y - 9, stroke(palette.fog, 1))
    canvas.drawCircle(roof.x, roof.y - 11, 3 * Math.max(0.3, g), fill(palette.solanaGreen))
    canvas.drawCircle(roof.x, roof.y - 11, 7 * g, fill(palette.solanaGreen, 0.18))
  } else if (b.district === 'downtown' && !cracking) {
    // Aircraft warning light on Downtown roofs.
    canvas.drawCircle(roof.x, roof.y - 6, 2.5, fill(palette.solanaPurple))
  }

  if (cracking) canvas.restore()
}

// Windows on one face. `from` and `to` are the face's bottom edge.
function paintWindows(canvas: SkCanvas, b: PaintedBuilding, from: number[], to: number[], face: number) {
  const { w, d, h, id } = b.placed
  const len = face === 0 ? w : d
  // Alive is quiet: no lit windows, only dim ones.
  const light = b.state === 'alive' ? 0 : b.light
  const cols = Math.max(2, Math.round(len / 9))
  const rows = Math.max(3, Math.floor((h - 8) / 12))
  const du = 1 / cols
  const ww = du * 0.5
  const rowH = (h - 8) / rows
  const wh = rowH * 0.55
  const isStock = b.district === 'stocks'
  const litColor = isStock ? palette.brass : palette.sodium
  // Cracking: windows die floor by floor from the top.
  const darkRows = b.state === 'cracking' ? Math.ceil(rows * 0.45) : 0
  const canLight = buildingStates[b.state].windowsCanLight && (!isStock || b.stockMarketOpen)

  // One path per window colour per face: hundreds of panes become three draw
  // calls, which matters with 1,500 buildings.
  const batches = new Map<string, ReturnType<typeof Skia.PathBuilder.Make>>()
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const seed = hash01(`${id}:${face}:${r}:${c}`)
      // A little wonk: skip the odd pane.
      if (seed < 0.05) continue
      const fromTop = rows - 1 - r
      let color: string = buildingFaces.windowDark
      if (fromTop >= darkRows && canLight) {
        if (seed < 0.05 + light * 0.95) color = litColor
        else if (seed > 0.7) color = buildingFaces.windowDim
      }
      const u0 = c * du + (du - ww) / 2
      const u1 = u0 + ww
      const z0 = 6 + r * rowH + (rowH - wh) / 2
      const z1 = z0 + wh
      let path = batches.get(color)
      if (!path) {
        path = Skia.PathBuilder.Make()
        batches.set(color, path)
      }
      path.moveTo(from[0] + dx * u0, from[1] + dy * u0 - z0)
      path.lineTo(from[0] + dx * u1, from[1] + dy * u1 - z0)
      path.lineTo(from[0] + dx * u1, from[1] + dy * u1 - z1)
      path.lineTo(from[0] + dx * u0, from[1] + dy * u0 - z1)
      path.close()
    }
  }
  batches.forEach((path, color) => canvas.drawPath(path.detach(), fill(color)))
}

function paintCrack(canvas: SkCanvas, b: PlacedBuilding, spread = 1) {
  const full = CRACK_PATHS[Math.floor(hash01(`${b.id}:crack`) * CRACK_PATHS.length)]
  // The crack runs down the face as it spreads.
  const shape = full.slice(0, Math.max(2, Math.ceil(full.length * spread)))
  const lx = b.x - b.w,
    ly = b.y - b.w / 2
  const path = Skia.PathBuilder.Make()
  shape.forEach(([u, v], i) => {
    const px = lx + (b.x - lx) * u
    const py = ly + (b.y - ly) * u - b.h + v * b.h
    if (i === 0) path.moveTo(px, py)
    else path.lineTo(px, py)
  })
  canvas.drawPath(path.detach(), stroke(palette.signalCoral, 1.8))
}

function paintScaffolding(
  canvas: SkCanvas,
  b: PlacedBuilding,
  selected: boolean,
  focusColor: string,
  alpha = 1,
  bondingPct: number | null = null,
) {
  const { x, y, w, d, h } = b
  const a = Math.round(alpha * 10) / 10 // a few cached paints, not one per frame
  if (a <= 0) return
  const line = stroke(selected ? focusColor : palette.paper, 1, (selected ? 1 : 0.75) * a)
  const lx = x - w,
    ly = y - w / 2
  const rx = x + d,
    ry = y - d / 2
  // Netting between the poles: an unfinished building still reads as a solid shape.
  quad(canvas, [lx, ly, x, y, x, y - h, lx, ly - h], fill(buildingFaces.left, 0.55 * a))
  quad(canvas, [x, y, rx, ry, rx, ry - h, x, y - h], fill(buildingFaces.right, 0.55 * a))
  // Uprights and top edges.
  canvas.drawLine(lx, ly, lx, ly - h, line)
  canvas.drawLine(x, y, x, y - h, line)
  canvas.drawLine(rx, ry, rx, ry - h, line)
  canvas.drawLine(lx, ly - h, x, y - h, line)
  canvas.drawLine(x, y - h, rx, ry - h, line)
  canvas.drawLine(lx, ly, x, y, line)
  canvas.drawLine(x, y, rx, ry, line)
  // Floors with chevron braces.
  const floors = Math.max(2, Math.floor(h / 22))
  for (let f = 1; f <= floors; f++) {
    const z = (h / floors) * f
    const zPrev = (h / floors) * (f - 1)
    canvas.drawLine(lx, ly - z, x, y - z, line)
    canvas.drawLine(x, y - z, rx, ry - z, line)
    canvas.drawLine(lx, ly - zPrev, (lx + x) / 2, (ly + y) / 2 - z + (z - zPrev) / 2, line)
  }
  // Crane: mast, arm, and the bonding bar track (filled when the API sends bonding progress).
  const mastTop = ry - h - 22
  canvas.drawLine(rx, ry - h, rx, mastTop, stroke(palette.paper, 1.5, 0.9 * a))
  canvas.drawLine(rx, mastTop, lx - 6, mastTop, stroke(palette.paper, 1.5, 0.9 * a))
  const barStart = lx - 2
  const barEnd = lx + (rx - lx) * 0.5
  canvas.drawLine(barStart, mastTop + 5, barEnd, mastTop + 5, stroke(palette.fog, 2, 0.5 * a))
  // The bonding bar fills as the curve fills; full means it is about to graduate.
  if (bondingPct != null && bondingPct > 0) {
    const f = Math.min(1, bondingPct / 100)
    canvas.drawLine(
      barStart,
      mastTop + 5,
      barStart + (barEnd - barStart) * f,
      mastTop + 5,
      stroke(palette.solanaGreen, 2, a),
    )
  }
  // One work lamp.
  canvas.drawCircle((lx + rx) / 2, y - h - (w + d) / 4 + 8, 2.5, fill(palette.sodium, a))
}

// Collapse: the tower drops into its own footprint, leaning, while the rubble settles in.
function paintFalling(canvas: SkCanvas, b: PaintedBuilding, t: number) {
  const { x, y, w, d, h } = b.placed
  const e = easeOut(t)
  const a = Math.round((1 - e) * 10) / 10
  if (a > 0) {
    const hh = h * (1 - e * 0.9)
    const lx = x - w,
      ly = y - w / 2
    const rx = x + d,
      ry = y - d / 2
    canvas.save()
    canvas.rotate(-(motion.crackLeanDeg + e * 7), x, y)
    const faces = buildingStates.cracking.faces
    quad(canvas, [lx, ly, x, y, x, y - hh, lx, ly - hh], fill(faces.left, a))
    quad(canvas, [x, y, rx, ry, rx, ry - hh, x, y - hh], fill(faces.right, a))
    quad(canvas, [lx, ly - hh, x, y - hh, rx, ry - hh, x - w + d, y - w / 2 - d / 2 - hh], fill(faces.top, a))
    canvas.restore()
  }
  // Dust, then rubble.
  const dust = Math.round(Math.sin(Math.PI * e) * 4) / 10
  if (dust > 0)
    canvas.drawOval(Skia.XYWHRect(x - w * 1.3, y - 18 - e * 10, (w + d) * 1.3, 24 + e * 10), fill(palette.fog, dust))
  if (e > 0.5) paintRubble(canvas, b.placed)
}

function paintRubble(canvas: SkCanvas, b: PlacedBuilding) {
  const { x, y, w, d } = b
  const base = fill(buildingFaces.left)
  quad(canvas, [x - w, y - w / 2, x - w * 0.3, y - w / 2 - 10, x + d * 0.4, y - 7, x + d, y - d / 2, x, y], base)
  quad(canvas, [x - w * 0.5, y - 6, x - w * 0.1, y - 14, x + d * 0.3, y - 4], fill(buildingFaces.top))
  canvas.drawCircle(x - w * 0.2, y - 16, 4, fill(palette.granite, 0.5))
}

function paintGraveyard(canvas: SkCanvas, layout: DistrictLayout, tombstones: PaintedTombstone[], focusColor: string) {
  const hill = layout.hill!
  canvas.drawOval(Skia.XYWHRect(hill.cx - hill.rx, hill.cy - hill.ry, hill.rx * 2, hill.ry * 2), fill(palette.moss))
  // One lamp, nothing else lit.
  const lampX = layout.width - 40
  const lampBase = hill.cy - hill.ry * 0.2
  canvas.drawLine(lampX, lampBase, lampX, lampBase - 120, stroke(palette.granite, 1.5))
  canvas.drawCircle(lampX, lampBase - 122, 4, fill(palette.sodium))

  for (const t of tombstones) {
    const { x, y, w, h } = t.placed
    const r = w / 2
    const slab = fill(palette.granite)
    canvas.drawCircle(x, y - h + r, r, slab)
    canvas.drawRect(Skia.XYWHRect(x - r, y - h + r, w, h - r), slab)
    // An inscription and a ground line, so it reads as a gravestone at any zoom.
    const mark = stroke(palette.streetSlate, 1.2, 0.7)
    canvas.drawLine(x - 5, y - h + 10, x + 5, y - h + 10, mark)
    canvas.drawLine(x - 3.5, y - h + 14, x + 3.5, y - h + 14, mark)
    canvas.drawLine(x - r - 3, y, x + r + 3, y, stroke(palette.skyInk, 1.5, 0.45))
    if (t.selected) {
      const outline = stroke(focusColor, 1.5)
      canvas.drawCircle(x, y - h + r, r + 2, outline)
    }
  }
}
