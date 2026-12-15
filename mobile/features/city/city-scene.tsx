import { radius } from '@theme'
import { Canvas, createPicture, Group, Picture, useFont } from '@shopify/react-native-skia'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import {
  GestureDetector,
  useExclusiveGestures,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler'
import Animated, {
  cancelAnimation,
  Easing,
  SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withDecay,
  withTiming,
} from 'react-native-reanimated'
import { useTheme } from '@/theme/theme-provider'
import { UiText } from '@/theme/ui-text'
import { buildingFact, lightLevel, visualState } from './building-state'
import { formatLifespan, formatUsd } from './city-format'
import {
  DistrictLayout,
  drawOrder,
  hitTest,
  layoutGraveyard,
  roofPoint,
  stableLayoutBuildings,
  StableLayoutState,
} from './city-layout'
import { buildingLabel, PaintedBuilding, paintBuilding, cityPicture, paintLabel } from './city-painter'
import { animatingIds, anyAnimating, buildingMotion, isBuried } from './city-motion'
import { Building, CityState, DistrictId } from './city-types'
import { isUsMarketOpen } from './market-hours'
import {
  clampScale,
  clampTransform,
  clampTranslate,
  DOUBLE_TAP_ZOOM,
  initialTransform,
  toContent,
  Transform,
  translateBounds,
  Viewport,
  zoomAround,
} from './zoom-math'

const CALLOUT_WIDTH = 200
// Settle, never bounce: ease-out within the art board's 400 to 800 ms.
const SETTLE = { duration: 500, easing: Easing.out(Easing.cubic) }

export interface CitySceneProps {
  city: CityState
  district: DistrictId
  nowMs: number
  width: number
  height: number
  selectedId: string | null
  onSelect: (id: string | null) => void
  /** Fly the camera to this building; a new nonce flies again. */
  focus?: { id: string; nonce: number } | null
}

const LABEL_FONT = require('@expo-google-fonts/ibm-plex-sans/600SemiBold/IBMPlexSans_600SemiBold.ttf')
const LABEL_SIZE = 9.5

// Recording a district of a few hundred buildings takes long enough to stall
// the JS thread, so big districts redraw their lights at most every 5 s.
// Zoom and pan are unaffected: they run on the UI thread.
const BIG_DISTRICT = 200
const BIG_DISTRICT_FRAME_MS = 5000

function useFrame<T>(value: T, intervalMs: number, resetKey: string): T {
  const [frame, setFrame] = useState({ value, key: resetKey })
  const lastRef = useRef(0)
  const throttled = intervalMs > 0
  useEffect(() => {
    if (!throttled) return
    const wait = frame.key !== resetKey ? 0 : Math.max(0, lastRef.current + intervalMs - Date.now())
    const timer = setTimeout(() => {
      lastRef.current = Date.now()
      setFrame({ value, key: resetKey })
    }, wait)
    return () => clearTimeout(timer)
  }, [value, intervalMs, throttled, resetKey, frame.key])
  // Small districts and a fresh district switch show the latest value straight away.
  return throttled && frame.key === resetKey ? frame.value : value
}

// Each district remembers where its buildings stand, so a rise or a fall never moves the neighbours.
const stableStates = new Map<string, StableLayoutState>()
function stableLayout(district: string, buildings: Building[], width: number, height: number) {
  const { layout, state } = stableLayoutBuildings(
    stableStates.get(district) ?? null,
    district,
    buildings,
    width,
    height,
  )
  stableStates.set(district, state)
  return layout
}

// Runs a ~30 fps clock only while an event animation is playing; otherwise still.
function useAnimationClock(city: CityState, disabled: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (disabled || !anyAnimating(city, Date.now())) return
    let raf = 0
    let last = 0
    const loop = (t: number) => {
      const n = Date.now()
      const going = anyAnimating(city, n)
      if (!going || t - last > 32) {
        last = t
        setNow(n)
      }
      if (going) raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [city, disabled])
  return now
}

export function CityScene(props: CitySceneProps) {
  const reduceMotion = useReducedMotion()
  const animNow = Math.max(props.nowMs, useAnimationClock(props.city, reduceMotion))
  const districtSize = props.city.order.reduce(
    (n, id) => (props.city.buildings[id]?.district === props.district ? n + 1 : n),
    0,
  )
  // A change in which buildings are moving re-records the still picture straight away,
  // even in a big (throttled) district, so a moving building is never drawn twice.
  const animKey = reduceMotion ? '' : animatingIds(props.city, animNow).join(',')
  const live = useMemo(() => ({ city: props.city, nowMs: props.nowMs }), [props.city, props.nowMs])
  const frame = useFrame(live, districtSize > BIG_DISTRICT ? BIG_DISTRICT_FRAME_MS : 0, `${props.district}|${animKey}`)
  return <CitySceneFrame {...props} city={frame.city} nowMs={frame.nowMs} animNow={animNow} animKey={animKey} />
}

function CitySceneFrame({
  city,
  district,
  nowMs,
  width,
  height,
  selectedId,
  onSelect,
  focus,
  animNow,
  animKey,
}: CitySceneProps & { animNow: number; animKey: string }) {
  const { colors } = useTheme()
  const reduceMotion = useReducedMotion()
  const font = useFont(LABEL_FONT, LABEL_SIZE)

  // Fallen buildings stay in place while they fall and lie as rubble, then only the tombstone remains.
  const fallingKey = Object.keys(city.falling)
    .filter((id) => city.falling[id].district === district && !isBuried(id, city, Math.max(nowMs, animNow)))
    .join(',')
  const buildings = useMemo(
    () => [
      ...city.order.map((id) => city.buildings[id]).filter((b) => b && b.district === district),
      ...(fallingKey ? fallingKey.split(',').map((id) => city.falling[id]) : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [city.order, city.buildings, district, fallingKey],
  )
  const get = (id: string) => city.buildings[id] ?? city.falling[id]

  const layout = useMemo(
    () =>
      district === 'graveyard'
        ? layoutGraveyard(city.tombstones, width, height)
        : stableLayout(district, buildings, width, height),
    [district, city.tombstones, buildings, width, height],
  )

  // The picture is recorded in content coordinates. Zoom and pan are a transform
  // on top, so moving the city never re-records it.
  const picture = useMemo(() => {
    const stockMarketOpen = isUsMarketOpen(new Date(nowMs))
    const moving = new Set(animKey ? animKey.split(',') : [])
    const painted = drawOrder(layout.buildings)
      .filter((placed) => !moving.has(placed.id))
      .map((placed): PaintedBuilding => {
        const building = get(placed.id)
        return {
          placed,
          state: visualState(building, city, nowMs),
          light: lightLevel(building, city, nowMs),
          district: building.district,
          label: buildingLabel(building.symbol),
          stockMarketOpen,
          selected: placed.id === selectedId,
          bondingPct: building.bonding_pct ?? null,
        }
      })
    const tombstones = layout.tombstones.map((placed) => ({ placed, selected: placed.id === selectedId }))
    return cityPicture({ layout, buildings: painted, tombstones, focusColor: colors.focus, font })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, city, nowMs, selectedId, colors.focus, animKey, font])

  // Moving buildings, plus anything drawn in front of them, on top, at animation pace.
  const overlay = useMemo(() => {
    if (!animKey) return null
    const moving = new Set(animKey.split(','))
    const ordered = drawOrder(layout.buildings)
    const boxes = (p: (typeof ordered)[number]) => ({
      l: p.x - p.w - 8,
      r: p.x + p.d + 8,
      t: p.y - p.h - 40,
      b: p.y + 16,
    })
    const movingBoxes = ordered.filter((p) => moving.has(p.id)).map(boxes)
    if (movingBoxes.length === 0) return null
    let seen = false
    const items = ordered.filter((p) => {
      if (moving.has(p.id)) return (seen = true)
      if (!seen) return false
      const bb = boxes(p)
      return movingBoxes.some((m) => bb.l < m.r && bb.r > m.l && bb.t < m.b && bb.b > m.t)
    })
    const stockMarketOpen = isUsMarketOpen(new Date(animNow))
    return createPicture(
      (canvas) => {
        for (const placed of items) {
          const building = get(placed.id)
          if (!building) continue
          const item: PaintedBuilding = {
            placed,
            state: visualState(building, city, animNow),
            light: lightLevel(building, city, animNow),
            district: building.district,
            label: buildingLabel(building.symbol),
            stockMarketOpen,
            selected: placed.id === selectedId,
            bondingPct: building.bonding_pct ?? null,
            motion: buildingMotion(placed.id, city, animNow, reduceMotion),
          }
          paintBuilding(canvas, item, colors.focus)
          paintLabel(canvas, item, font)
        }
      },
      { width: layout.width, height: layout.height },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animKey, animNow, layout, city, selectedId, colors.focus, reduceMotion, font])

  // --- Zoom and pan state (UI thread) ---
  const viewport = useMemo<Viewport>(
    () => ({ viewWidth: width, viewHeight: height, contentWidth: layout.width, contentHeight: layout.height }),
    [width, height, layout.width, layout.height],
  )
  const vp = useSharedValue(viewport)
  const scale = useSharedValue(1)
  const tx = useSharedValue(0)
  const ty = useSharedValue(0)
  const pinchStart = useSharedValue({ scale: 1, tx: 0, ty: 0, fx: 0, fy: 0 })
  const panStart = useSharedValue({ tx: 0, ty: 0 })

  // Shared values use get()/set() rather than .value, as the React Compiler
  // (enabled in app.json) requires.
  const current = (): Transform => {
    'worklet'
    return { scale: scale.get(), tx: tx.get(), ty: ty.get() }
  }
  const apply = (t: Transform, animate: boolean) => {
    'worklet'
    if (animate && !reduceMotion) {
      scale.set(withTiming(t.scale, SETTLE))
      tx.set(withTiming(t.tx, SETTLE))
      ty.set(withTiming(t.ty, SETTLE))
    } else {
      scale.set(t.scale)
      tx.set(t.tx)
      ty.set(t.ty)
    }
  }
  const stop = () => {
    'worklet'
    cancelAnimation(scale)
    cancelAnimation(tx)
    cancelAnimation(ty)
  }

  useEffect(() => {
    vp.set(viewport)
  }, [viewport, vp])

  // New district or new screen size: start from the default view.
  useEffect(() => {
    apply(initialTransform(vp.get()), false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only on these changes
  }, [district, width, height])

  // An alert tap: fly to the building and frame it.
  useEffect(() => {
    if (!focus) return
    const placed = layout.buildings.find((b) => b.id === focus.id)
    if (!placed) return
    const v = vp.get()
    const s = clampScale(Math.max(scale.get(), DOUBLE_TAP_ZOOM), v)
    const cy = placed.y - placed.h / 2
    apply(clampTransform({ scale: s, tx: v.viewWidth / 2 - placed.x * s, ty: v.viewHeight / 2 - cy * s }, v), true)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fly only when asked
  }, [focus?.nonce, layout])

  // Same district, content changed (a building rose or fell): keep the view, just re-clamp.
  useEffect(() => {
    apply(clampTransform(current(), viewport), false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-clamp only when content size changes
  }, [viewport])

  const pinch = usePinchGesture({
    onActivate: (e) => {
      'worklet'
      stop()
      pinchStart.set({ ...current(), fx: e.focalX, fy: e.focalY })
    },
    onUpdate: (e) => {
      'worklet'
      if (!('scale' in e)) return
      const s = pinchStart.get()
      const v = vp.get()
      const zoomed = zoomAround(s.fx, s.fy, s, clampScale(s.scale * e.scale, v))
      // Moving both fingers together pans as well.
      apply(clampTransform({ ...zoomed, tx: zoomed.tx + e.focalX - s.fx, ty: zoomed.ty + e.focalY - s.fy }, v), false)
    },
  })

  const pan = usePanGesture({
    maxPointers: 1,
    onBegin: () => {
      'worklet'
      stop()
    },
    onActivate: () => {
      'worklet'
      panStart.set({ tx: tx.get(), ty: ty.get() })
    },
    onUpdate: (e) => {
      'worklet'
      if (!('translationX' in e)) return
      const v = vp.get()
      const s = scale.get()
      const start = panStart.get()
      tx.set(clampTranslate(start.tx + e.translationX, s, v.viewWidth, v.contentWidth))
      ty.set(clampTranslate(start.ty + e.translationY, s, v.viewHeight, v.contentHeight))
    },
    onDeactivate: (e) => {
      'worklet'
      // A fling glides to a stop and never bounces off the edges.
      if (reduceMotion || e.canceled) return
      const v = vp.get()
      const s = scale.get()
      tx.set(withDecay({ velocity: e.velocityX, clamp: translateBounds(s, v.viewWidth, v.contentWidth) }))
      ty.set(withDecay({ velocity: e.velocityY, clamp: translateBounds(s, v.viewHeight, v.contentHeight) }))
    },
  })

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: (e) => {
      'worklet'
      const v = vp.get()
      const home = initialTransform(v)
      const now = current()
      const zoomedIn = now.scale >= home.scale * 1.8
      apply(
        zoomedIn ? home : clampTransform(zoomAround(e.x, e.y, now, clampScale(home.scale * DOUBLE_TAP_ZOOM, v)), v),
        true,
      )
    },
  })

  const tap = useTapGesture({
    runOnJS: true,
    onActivate: (e) => {
      const p = toContent(e.x, e.y, current())
      onSelect(hitTest(layout, p.x, p.y))
    },
  })

  const gesture = useSimultaneousGestures(pinch, pan, useExclusiveGestures(doubleTap, tap))

  const zoomBy = (factor: number) => {
    const now = current()
    apply(
      clampTransform(zoomAround(width / 2, height / 2, now, clampScale(now.scale * factor, viewport)), viewport),
      true,
    )
  }

  const transform = useDerivedValue(() => [{ translateX: tx.get() }, { translateY: ty.get() }, { scale: scale.get() }])

  const label =
    district === 'graveyard'
      ? `Graveyard, ${layout.tombstones.length} tombstones. Tap one for its record.`
      : `${buildings.length} buildings. Tap a building for its facts.`
  const callout = selectedId ? calloutInfo(city, selectedId, layout, colors) : null

  return (
    <View style={{ width, height }}>
      <GestureDetector gesture={gesture}>
        <View
          accessible
          accessibilityLabel={label}
          accessibilityHint="Pinch to zoom, drag to move around, double-tap to zoom in or back out."
          collapsable={false}
          style={{ width, height }}
        >
          <Canvas style={{ width, height }}>
            <Group transform={transform}>
              <Picture picture={picture} />
              {overlay ? <Picture picture={overlay} /> : null}
            </Group>
          </Canvas>
        </View>
      </GestureDetector>

      {callout ? <Callout info={callout} scale={scale} tx={tx} ty={ty} viewWidth={width} /> : null}

      <View style={styles.zoomControls}>
        <ZoomButton label="+" accessibilityLabel="Zoom in" onPress={() => zoomBy(1.6)} />
        <ZoomButton label={'−'} accessibilityLabel="Zoom out" onPress={() => zoomBy(1 / 1.6)} />
      </View>
    </View>
  )
}

function ZoomButton({
  label,
  accessibilityLabel,
  onPress,
}: {
  label: string
  accessibilityLabel: string
  onPress: () => void
}) {
  const { colors } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={[styles.zoomButton, { backgroundColor: colors.surface, borderColor: colors.border }]}
    >
      <UiText variant="titleM">{label}</UiText>
    </Pressable>
  )
}

interface CalloutData {
  anchor: { x: number; y: number }
  title: string
  fact: string
  accent: string
  border: string
}

function calloutInfo(
  city: CityState,
  id: string,
  layout: DistrictLayout,
  colors: ReturnType<typeof useTheme>['colors'],
): CalloutData | null {
  const placedBuilding = layout.buildings.find((b) => b.id === id)
  if (placedBuilding) {
    const building = city.buildings[id]
    if (!building) return null
    const cracking = building.status === 'cracking'
    return {
      anchor: roofPoint(placedBuilding),
      title: `$${building.symbol}`,
      fact: buildingFact(building, city),
      accent: cracking ? colors.alert : building.status === 'scaffolding' ? colors.focus : colors.textSecondary,
      border: cracking ? colors.alert : colors.border,
    }
  }
  const placedTombstone = layout.tombstones.find((t) => t.id === id)
  const tombstone = city.tombstones.find((t) => t.id === id)
  if (placedTombstone && tombstone) {
    return {
      anchor: { x: placedTombstone.x, y: placedTombstone.y - placedTombstone.h },
      title: `In memory of $${tombstone.symbol}`,
      fact: `lived ${formatLifespan(tombstone.lived_seconds)} · peak ${formatUsd(tombstone.peak_liquidity_usd)}`,
      accent: colors.textSecondary,
      border: colors.border,
    }
  }
  return null
}

// Stays the same size at any zoom and follows its building as the city moves.
function Callout({
  info,
  scale,
  tx,
  ty,
  viewWidth,
}: {
  info: CalloutData
  scale: SharedValue<number>
  tx: SharedValue<number>
  ty: SharedValue<number>
  viewWidth: number
}) {
  const { colors } = useTheme()
  const { x, y } = info.anchor
  const position = useAnimatedStyle(() => {
    const sx = x * scale.get() + tx.get()
    const sy = y * scale.get() + ty.get()
    return {
      transform: [
        { translateX: Math.min(Math.max(8, sx - CALLOUT_WIDTH / 2), viewWidth - CALLOUT_WIDTH - 8) },
        { translateY: Math.max(4, sy - 76) },
      ],
    }
  })
  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      pointerEvents="none"
      style={[styles.callout, { borderColor: info.border, backgroundColor: colors.surface }, position]}
    >
      <UiText variant="displayS" numberOfLines={1}>
        {info.title}
      </UiText>
      <UiText variant="numberS" color={info.accent} numberOfLines={2}>
        {info.fact}
      </UiText>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  callout: {
    borderRadius: radius.lg,
    borderWidth: 1,
    gap: 2,
    left: 0,
    paddingHorizontal: 12,
    paddingVertical: 8,
    position: 'absolute',
    top: 0,
    width: CALLOUT_WIDTH,
  },
  zoomControls: {
    bottom: 12,
    gap: 8,
    position: 'absolute',
    right: 16,
  },
  zoomButton: {
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
})
