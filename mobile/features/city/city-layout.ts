import { Building, Tombstone } from './city-types'

// Isometric geometry. A building stands on its front-bottom corner (x, y).
// The left face runs w px back-left, the right face d px back-right, at a 2:1 slope.
export interface PlacedBuilding {
  id: string
  x: number
  y: number
  w: number
  d: number
  h: number
}

export interface PlacedTombstone {
  id: string
  x: number
  y: number
  w: number
  h: number
}

export interface DistrictLayout {
  width: number
  height: number
  buildings: PlacedBuilding[]
  tombstones: PlacedTombstone[]
  // The graveyard hill, when there is one.
  hill: { cx: number; cy: number; rx: number; ry: number } | null
}

const SIDE_MARGIN = 16
const GAP = 14
// Space above the tallest roof for beacons, cranes and the callout.
const ROOF_ROOM = 90

export function hash01(text: string) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  // Final avalanche (murmur3 fmix32) so neighbouring windows do not light in bands.
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

function lerpLog(value: number, lo: number, hi: number, outLo: number, outHi: number) {
  const t = (Math.log10(Math.max(1, value)) - lo) / (hi - lo)
  return outLo + Math.min(1, Math.max(0, t)) * (outHi - outLo)
}

// Height = market cap and width = liquidity, on one log scale for the whole
// city, so a building means the same thing in every district.
export function buildingSize(building: Building, maxHeight: number) {
  const wonk = Math.round(hash01(building.id) * 4) - 2
  const h = Math.round(lerpLog(building.mcap_usd, 3, 9.5, 44, maxHeight)) + wonk
  const w = Math.round(lerpLog(building.liquidity_usd, 2.5, 7.5, 17, 36))
  return { w, d: Math.round(w * 0.8), h }
}

// Rows of buildings, biggest market caps at the back. A small district is two
// rows that fit the screen. A big one gets more rows (roughly a square city)
// and is explored with pinch-zoom and pan.
const SMALL_DISTRICT = 12
const ROW_SPACING = 104 // room for a name under each building

export function rowCount(n: number) {
  return n <= SMALL_DISTRICT ? 2 : Math.ceil(Math.sqrt(n / 2.5))
}

export function layoutBuildings(buildings: Building[], viewWidth: number, viewHeight: number): DistrictLayout {
  let groundBack = Math.round(viewHeight * 0.66)
  const rowsTotal = rowCount(buildings.length)
  const spacing = rowsTotal <= 2 ? Math.round(viewHeight * 0.24) : ROW_SPACING
  // In a big city, cap towers relative to the row gap so back rows stay visible.
  const maxHeight = Math.max(
    60,
    rowsTotal <= 2 ? groundBack - ROOF_ROOM : Math.min(groundBack - ROOF_ROOM, spacing * 2.6),
  )

  // Many rows of low buildings start near the top instead of under a third of a screen of empty sky.
  if (rowsTotal > 2) {
    const tallest = Math.max(...buildings.map((b) => buildingSize(b, maxHeight).h))
    groundBack = Math.min(groundBack, tallest + ROOF_ROOM)
  }

  const sorted = [...buildings].sort((a, b) => b.mcap_usd - a.mcap_usd)
  const perRow = Math.max(1, Math.ceil(sorted.length / rowsTotal))
  const rows = Array.from({ length: rowsTotal }, (_, r) => sorted.slice(r * perRow, (r + 1) * perRow))
  const lastGround = groundBack + (rowsTotal - 1) * spacing
  const height = Math.max(viewHeight, lastGround + Math.round(viewHeight * 0.1))

  const placedRows = rows.map((row, r) => {
    const ground = groundBack + r * spacing
    let cursor = SIDE_MARGIN
    // Tallest in the middle of the row reads as a skyline.
    const ordered = centreTallest(row)
    return ordered.map((b) => {
      const size = buildingSize(b, maxHeight)
      const x = cursor + size.w
      cursor = x + size.d + GAP
      return { id: b.id, x, y: ground, ...size, right: cursor }
    })
  })

  const contentWidth = Math.max(viewWidth, ...placedRows.map((row) => (row.at(-1)?.right ?? 0) + SIDE_MARGIN))
  // Centre each row in the content.
  const placed = placedRows.flatMap((row) => {
    const rowWidth = (row.at(-1)?.right ?? 0) - GAP + SIDE_MARGIN
    const shift = Math.max(0, (contentWidth - rowWidth) / 2)
    return row.map(({ right: _r, ...p }) => ({ ...p, x: p.x + shift }))
  })

  return { width: contentWidth, height, buildings: placed, tombstones: [], hill: null }
}

function centreTallest<T extends { mcap_usd: number }>(row: T[]) {
  const out: T[] = []
  row.forEach((b, i) => (i % 2 === 0 ? out.push(b) : out.unshift(b)))
  return out
}

// Graveyard: rows of slabs on a low hill.
export function layoutGraveyard(tombstones: Tombstone[], viewWidth: number, height: number): DistrictLayout {
  const perRow = Math.max(3, Math.floor((viewWidth - 2 * SIDE_MARGIN) / 52))
  const rows = Math.max(1, Math.ceil(tombstones.length / perRow))
  // The hill grows with the number of rows so slabs never overlap.
  const ry = Math.max(height * 0.22, rows * 18)
  const hill = { cx: viewWidth / 2, cy: Math.max(height * 0.78, ry * 0.2 + 150), rx: viewWidth * 0.62, ry }
  height = Math.max(height, Math.ceil(hill.cy + hill.ry))
  const top = hill.cy - hill.ry * 0.55
  const rowGap = (hill.ry * 1.1) / rows
  const placed = tombstones.map((t, i) => {
    const row = Math.floor(i / perRow)
    const col = i % perRow
    const inRow = Math.min(perRow, tombstones.length - row * perRow)
    const spacing = (viewWidth - 2 * SIDE_MARGIN) / (inRow + 1)
    const jitter = (hash01(t.id) - 0.5) * 8
    return {
      id: t.id,
      x: Math.round(SIDE_MARGIN + spacing * (col + 1) + jitter),
      y: Math.round(top + rowGap * (row + 0.5) + (row % 2) * 4),
      w: 20,
      h: 26,
    }
  })
  return { width: viewWidth, height, buildings: [], tombstones: placed, hill }
}

// Front-most hit wins: front rows and later buildings are drawn last.
export function hitTest(layout: DistrictLayout, px: number, py: number): string | null {
  for (let i = layout.tombstones.length - 1; i >= 0; i--) {
    const t = layout.tombstones[i]
    if (px >= t.x - t.w / 2 - 6 && px <= t.x + t.w / 2 + 6 && py >= t.y - t.h - 6 && py <= t.y + 6) return t.id
  }
  const ordered = drawOrder(layout.buildings)
  for (let i = ordered.length - 1; i >= 0; i--) {
    const b = ordered[i]
    const top = b.y - b.h - (b.w + b.d) / 2 - 12
    if (px >= b.x - b.w - 4 && px <= b.x + b.d + 4 && py >= top && py <= b.y + 14) return b.id
  }
  return null
}

// Back to front: lower ground line (larger y) is nearer the viewer.
export function drawOrder(buildings: PlacedBuilding[]) {
  return [...buildings].sort((a, b) => a.y - b.y || a.x - b.x)
}

// Top of the roof, for beacons and callouts.
export function roofPoint(b: PlacedBuilding) {
  return { x: b.x + (b.d - b.w) / 2, y: b.y - b.h - (b.w + b.d) / 4 }
}

// --- Stable layout -------------------------------------------------------
// A rise or a fall must never move the neighbours. Each building keeps the spot
// it was given; a new one takes the gap a fallen building left (if it fits) or
// goes on the end of the shortest row. The district is laid out afresh only on
// a district switch, a resize, or once it has grown by a third.

interface Anchor {
  x: number
  y: number
  row: number
  left: number // footprint edges when placed
  right: number
}

export interface StableLayoutState {
  key: string
  viewWidth: number
  viewHeight: number
  maxHeight: number
  baseCount: number
  added: number
  anchors: Map<string, Anchor>
  rowRight: number[]
  rowGround: number[]
  width: number
  height: number
}

function maxHeightFor(n: number, viewHeight: number) {
  const groundBack = Math.round(viewHeight * 0.66)
  const rowsTotal = rowCount(n)
  const spacing = rowsTotal <= 2 ? Math.round(viewHeight * 0.24) : ROW_SPACING
  return Math.max(60, rowsTotal <= 2 ? groundBack - ROOF_ROOM : Math.min(groundBack - ROOF_ROOM, spacing * 2.6))
}

function freshState(key: string, buildings: Building[], viewWidth: number, viewHeight: number) {
  const layout = layoutBuildings(buildings, viewWidth, viewHeight)
  const grounds = [...new Set(layout.buildings.map((b) => b.y))].sort((a, b) => a - b)
  const rowGround = grounds.length ? grounds : [Math.round(viewHeight * 0.66)]
  const rowRight = rowGround.map(() => SIDE_MARGIN)
  const anchors = new Map<string, Anchor>()
  for (const p of layout.buildings) {
    const row = rowGround.indexOf(p.y)
    anchors.set(p.id, { x: p.x, y: p.y, row, left: p.x - p.w, right: p.x + p.d })
    rowRight[row] = Math.max(rowRight[row], p.x + p.d + GAP)
  }
  const state: StableLayoutState = {
    key,
    viewWidth,
    viewHeight,
    maxHeight: maxHeightFor(buildings.length, viewHeight),
    baseCount: buildings.length,
    added: 0,
    anchors,
    rowRight,
    rowGround,
    width: layout.width,
    height: layout.height,
  }
  return { layout, state }
}

export function stableLayoutBuildings(
  prev: StableLayoutState | null,
  key: string,
  buildings: Building[],
  viewWidth: number,
  viewHeight: number,
): { layout: DistrictLayout; state: StableLayoutState } {
  if (!prev || prev.key !== key || prev.viewWidth !== viewWidth || prev.viewHeight !== viewHeight) {
    return freshState(key, buildings, viewWidth, viewHeight)
  }
  const present = new Set(buildings.map((b) => b.id))
  const newcomers = buildings.filter((b) => !prev.anchors.has(b.id))
  if (prev.added + newcomers.length > Math.max(4, Math.ceil(prev.baseCount / 3))) {
    return freshState(key, buildings, viewWidth, viewHeight)
  }

  const anchors = new Map(prev.anchors)
  const rowRight = [...prev.rowRight]
  // Gaps left by buildings that are gone, front rows first (newcomers are small).
  const gaps = [...anchors.entries()]
    .filter(([id]) => !present.has(id))
    .sort((a, b) => b[1].y - a[1].y || a[1].x - b[1].x)
  let width = prev.width

  // Smallest first, in a stable order.
  for (const b of [...newcomers].sort((a, c) => a.mcap_usd - c.mcap_usd || a.id.localeCompare(c.id))) {
    const size = buildingSize(b, prev.maxHeight)
    const span = size.w + size.d
    const gapIdx = gaps.findIndex(([, g]) => g.right - g.left + GAP >= span)
    if (gapIdx >= 0) {
      const [oldId, g] = gaps.splice(gapIdx, 1)[0]
      anchors.delete(oldId)
      // Inside the old footprint, centred.
      const left = g.left + Math.max(0, (g.right - g.left - span) / 2)
      anchors.set(b.id, { x: left + size.w, y: g.y, row: g.row, left, right: left + span })
      continue
    }
    // The shortest row, front rows winning ties.
    let row = 0
    for (let r = 1; r < rowRight.length; r++) if (rowRight[r] <= rowRight[row]) row = r
    const x = rowRight[row] + size.w
    rowRight[row] = x + size.d + GAP
    anchors.set(b.id, { x, y: prev.rowGround[row], row, left: x - size.w, right: x + size.d })
    width = Math.max(width, rowRight[row] + SIDE_MARGIN)
  }

  const placed: PlacedBuilding[] = buildings.map((b) => {
    const a = anchors.get(b.id)!
    return { id: b.id, x: a.x, y: a.y, ...buildingSize(b, prev.maxHeight) }
  })
  const state: StableLayoutState = { ...prev, anchors, rowRight, width, added: prev.added + newcomers.length }
  return {
    layout: { width, height: prev.height, buildings: placed, tombstones: [], hill: null },
    state,
  }
}
