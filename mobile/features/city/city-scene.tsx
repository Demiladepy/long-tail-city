import { radius } from '@theme'
import { Canvas, createPicture, Picture } from '@shopify/react-native-skia'
import { useMemo } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { useTheme } from '@/theme/theme-provider'
import { UiText } from '@/theme/ui-text'
import { buildingFact, lightLevel, visualState } from './building-state'
import { formatLifespan, formatUsd } from './city-format'
import { drawOrder, hitTest, layoutBuildings, layoutGraveyard, roofPoint } from './city-layout'
import { paintCity } from './city-painter'
import { CityState, DistrictId } from './city-types'
import { isUsMarketOpen } from './market-hours'

const CALLOUT_WIDTH = 200

export interface CitySceneProps {
  city: CityState
  district: DistrictId
  nowMs: number
  width: number
  height: number
  selectedId: string | null
  onSelect: (id: string | null) => void
}

export function CityScene({ city, district, nowMs, width, height, selectedId, onSelect }: CitySceneProps) {
  const { colors } = useTheme()

  const buildings = useMemo(
    () => city.order.map((id) => city.buildings[id]).filter((b) => b && b.district === district),
    [city.order, city.buildings, district],
  )

  const layout = useMemo(
    () =>
      district === 'graveyard'
        ? layoutGraveyard(city.tombstones, width, height)
        : layoutBuildings(buildings, width, height),
    [district, city.tombstones, buildings, width, height],
  )

  const picture = useMemo(() => {
    const stockMarketOpen = isUsMarketOpen(new Date(nowMs))
    const painted = drawOrder(layout.buildings).map((placed) => {
      const building = city.buildings[placed.id]
      return {
        placed,
        state: visualState(building, city, nowMs),
        light: lightLevel(building, city, nowMs),
        district: building.district,
        stockMarketOpen,
        selected: placed.id === selectedId,
      }
    })
    const tombstones = layout.tombstones.map((placed) => ({ placed, selected: placed.id === selectedId }))
    return createPicture(
      (canvas) => paintCity(canvas, { layout, buildings: painted, tombstones, focusColor: colors.focus }),
      { width: layout.width, height: layout.height },
    )
  }, [layout, city, nowMs, selectedId, colors.focus])

  const label =
    district === 'graveyard'
      ? `Graveyard, ${layout.tombstones.length} tombstones. Tap one for its record.`
      : `${buildings.length} buildings. Tap a building for its facts.`

  return (
    <ScrollView
      horizontal
      scrollEnabled={layout.width > width}
      showsHorizontalScrollIndicator={false}
      style={{ width, height }}
    >
      <Pressable
        accessibilityLabel={label}
        onPress={(e) => onSelect(hitTest(layout, e.nativeEvent.locationX, e.nativeEvent.locationY))}
        style={{ width: layout.width, height }}
      >
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Canvas style={{ width: layout.width, height }}>
            <Picture picture={picture} />
          </Canvas>
        </View>
        {selectedId ? <Callout city={city} id={selectedId} layout={layout} /> : null}
      </Pressable>
    </ScrollView>
  )
}

function Callout({ city, id, layout }: { city: CityState; id: string; layout: ReturnType<typeof layoutBuildings> }) {
  const { colors } = useTheme()
  const placedBuilding = layout.buildings.find((b) => b.id === id)
  const placedTombstone = layout.tombstones.find((t) => t.id === id)

  let anchor: { x: number; y: number } | null = null
  let title = ''
  let fact = ''
  let accent = colors.textSecondary
  let border = colors.border

  if (placedBuilding) {
    const building = city.buildings[id]
    if (!building) return null
    anchor = roofPoint(placedBuilding)
    title = `$${building.symbol}`
    fact = buildingFact(building, city)
    if (building.status === 'cracking') {
      accent = colors.alert
      border = colors.alert
    } else if (building.status === 'scaffolding') {
      accent = colors.focus
    }
  } else if (placedTombstone) {
    const tombstone = city.tombstones.find((t) => t.id === id)
    if (!tombstone) return null
    anchor = { x: placedTombstone.x, y: placedTombstone.y - placedTombstone.h }
    title = `In memory of $${tombstone.symbol}`
    fact = `lived ${formatLifespan(tombstone.lived_seconds)} · peak ${formatUsd(tombstone.peak_liquidity_usd)}`
  }
  if (!anchor) return null

  const left = Math.min(Math.max(8, anchor.x - CALLOUT_WIDTH / 2), layout.width - CALLOUT_WIDTH - 8)
  const top = Math.max(4, anchor.y - 76)

  return (
    <View
      accessibilityLiveRegion="polite"
      pointerEvents="none"
      style={[styles.callout, { left, top, borderColor: border, backgroundColor: colors.surface }]}
    >
      <UiText variant="displayS" numberOfLines={1}>
        {title}
      </UiText>
      <UiText variant="numberS" color={accent} numberOfLines={2}>
        {fact}
      </UiText>
    </View>
  )
}

const styles = StyleSheet.create({
  callout: {
    borderRadius: radius.lg,
    borderWidth: 1,
    gap: 2,
    paddingHorizontal: 12,
    paddingVertical: 8,
    position: 'absolute',
    width: CALLOUT_WIDTH,
  },
})
