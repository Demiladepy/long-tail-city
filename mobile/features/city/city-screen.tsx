import { radius } from '@theme'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { LayoutChangeEvent, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { AttributionPlaque } from '@/components/attribution-plaque'
import { WalletButton } from '@/features/wallet/wallet-ui'
import { buildingFact } from './building-state'
import { checkCardQuery } from './check-card'
import { useTheme } from '@/theme/theme-provider'
import { UiText } from '@/theme/ui-text'
import { lastHourCounts, openingDistrict } from './city-events'
import { playHaptic } from '@/theme/haptics'
import { useBlock } from '@/features/wallet/use-block'
import { useWallet } from '@/features/wallet/use-wallet'
import { useWatched } from '@/features/wallet/use-watch'
import { DataSource, useCity } from './city-data'
import { blockHaptics } from './city-motion'
import { focusHandled, subscribeFocus } from './focus'
import { CityState } from './city-types'
import { fellAt, formatAgo, formatLifespan, formatUsd, tombstoneLink } from './city-format'
import { CityScene } from './city-scene'
import { DistrictId } from './city-types'

// The city fades its lights over 20 s, so it needs a slow clock; only the "updated N s ago"
// line ticks every second, in its own component, so a tick never re-renders the city.
const CITY_TICK_MS = 4000

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}

// Haptics only for your own block (held or watched buildings): crack and collapse buzz
// REJECT, graduation CONFIRM. The rest of the city stays silent (haptics map).
function useBlockHaptics(city: CityState | null) {
  const wallet = useWallet()
  const block = useBlock(wallet?.account?.address ?? null)
  const watched = useWatched()
  const ids = useMemo(() => {
    const set = new Set<string>(watched.data ?? [])
    if (block.data && !block.data.demo) {
      for (const h of block.data.holdings ?? []) if (h.building_id) set.add(h.building_id)
      for (const w of block.data.watched) set.add(w.building_id)
    }
    return set
  }, [block.data, watched.data])
  const prev = useRef<CityState | null>(null)
  useEffect(() => {
    if (!city) return
    for (const event of blockHaptics(prev.current, city, ids, Date.now())) playHaptic(event)
    prev.current = city
  }, [city, ids])
}

export function CityScreen() {
  const { colors } = useTheme()
  const { city, source, error, streaming, fresh } = useCity()
  const queryClient = useQueryClient()
  useBlockHaptics(city)
  const now = useNow(CITY_TICK_MS)
  // Until the first live snapshot the choice can still change; after that only the user moves it.
  const [chosen, setDistrict] = useState<DistrictId | null>(null)
  if (!chosen && city && fresh) setDistrict(openingDistrict(city))
  const district = chosen ?? openingDistrict(city)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focus, setFocus] = useState<{ id: string; nonce: number } | null>(null)
  const [focusWanted, setFocusWanted] = useState<string | null>(null)

  // An alert tap: switch to the building's district, select it and fly there.
  useEffect(() => subscribeFocus(setFocusWanted), [])
  useEffect(() => {
    if (!focusWanted || !city) return
    const b = city.buildings[focusWanted] ?? city.falling[focusWanted]
    if (!b) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- an outside event (an alert tap) moves the screen once
    setDistrict(b.district)
    setSelectedId(b.id)
    setFocus((f) => ({ id: b.id, nonce: (f?.nonce ?? 0) + 1 }))
    focusHandled(focusWanted)
    setFocusWanted(null)
  }, [focusWanted, city])
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)

  // The check card starts loading on the tap that selects the building, not when it opens.
  const selectedLive = Boolean(selectedId && city?.buildings[selectedId])
  useEffect(() => {
    if (selectedId && selectedLive) void queryClient.prefetchQuery(checkCardQuery(selectedId))
  }, [selectedId, selectedLive, queryClient])

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout
    if (!size || size.width !== width || size.height !== height) setSize({ width, height })
  }

  const counts = city ? lastHourCounts(city, now) : null
  const selectedTomb =
    selectedId && !city?.buildings[selectedId] ? (city?.tombstones.find((t) => t.id === selectedId) ?? null) : null

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <UiText variant="displayL" accessibilityRole="header">
          Long Tail City
        </UiText>
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Opens the buildings you hold and watch"
          onPress={() => router.push('/block')}
          style={[styles.pill, { borderColor: colors.border, backgroundColor: colors.surface }]}
        >
          <UiText variant="body">Your Block</UiText>
        </Pressable>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
        style={styles.chipRow}
      >
        {(city?.districts ?? []).map((d) => {
          const active = d.id === district
          return (
            <Pressable
              key={d.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => {
                setDistrict(d.id)
                setSelectedId(null)
              }}
              style={[
                styles.chip,
                active
                  ? { backgroundColor: colors.textPrimary, borderColor: colors.textPrimary }
                  : { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <UiText variant={active ? 'titleM' : 'body'} color={active ? colors.background : colors.textPrimary}>
                {d.label}
              </UiText>
            </Pressable>
          )
        })}
      </ScrollView>

      <View style={styles.scene} onLayout={onLayout}>
        {city && size ? (
          <CityScene
            city={city}
            district={district}
            nowMs={now}
            width={size.width}
            height={size.height}
            selectedId={selectedId}
            onSelect={setSelectedId}
            focus={focus}
          />
        ) : (
          <View style={styles.centre}>
            <UiText variant="bodySmall" color={colors.textSecondary}>
              {error
                ? `Could not reach the city. Check your connection; it retries on its own. (${error.message})`
                : 'Loading the city…'}
            </UiText>
          </View>
        )}
      </View>

      <View style={[styles.footer, { borderColor: colors.border }]}>
        {/* One slot of fixed height for whatever is selected. If it grew, the city above would
            shrink, be laid out again and lose the user's zoom on every tap. */}
        <View style={styles.slot}>
          {/* In the graveyard: yesterday's obituary card. */}
          {district === 'graveyard' && !selectedTomb && (
            <View style={styles.selected}>
              <View style={styles.selectedText}>
                <UiText variant="titleM" numberOfLines={1}>
                  Yesterday&apos;s obituary
                </UiText>
                <UiText variant="bodySmall" color={colors.textSecondary} numberOfLines={1}>
                  Who fell, how long they lived, their peak
                </UiText>
              </View>
              <WalletButton label="Read" onPress={() => router.push('/obituary')} />
            </View>
          )}
          {/* A tapped gravestone: when it fell, how long it lived, and the transaction that ended it. */}
          {selectedTomb && (
            <View style={styles.selected}>
              <View style={styles.selectedText}>
                <UiText variant="titleM" numberOfLines={1}>{`In memory of $${selectedTomb.symbol}`}</UiText>
                <UiText variant="bodySmall" color={colors.textSecondary} numberOfLines={2}>
                  {`fell ${fellAt(selectedTomb.collapsed_at)} · lived ${formatLifespan(selectedTomb.lived_seconds)} · peak ${formatUsd(selectedTomb.peak_liquidity_usd)}`}
                </UiText>
              </View>
              <WalletButton
                label={tombstoneLink(selectedTomb).label}
                tone="quiet"
                onPress={() => void Linking.openURL(tombstoneLink(selectedTomb).url)}
              />
            </View>
          )}
          {/* The tapped building: one plain fact, then its check card (verdict, life expectancy, Watch / Buy / Sell). */}
          {selectedId && city?.buildings[selectedId] && (
            <View style={styles.selected}>
              <View style={styles.selectedText}>
                <UiText variant="titleM" numberOfLines={1}>{`$${city.buildings[selectedId].symbol}`}</UiText>
                <UiText variant="bodySmall" color={colors.textSecondary} numberOfLines={1}>
                  {buildingFact(city.buildings[selectedId], city)}
                </UiText>
              </View>
              <WalletButton
                label="Check card"
                onPress={() =>
                  router.push({
                    pathname: '/check',
                    params: { building_id: selectedId, status: city.buildings[selectedId].status },
                  })
                }
              />
            </View>
          )}
          {district !== 'graveyard' && !selectedTomb && !selectedLive && (
            <View style={styles.footerRow}>
              <UiText variant="numberM">Last hour</UiText>
              {counts ? (
                <UiText variant="numberM">
                  <UiText variant="numberM" color={colors.up}>{`▲ ${counts.rose} rose`}</UiText>
                  {' · '}
                  <UiText variant="numberM" color={colors.down}>{`▼ ${counts.fell} fell`}</UiText>
                  {` · ${counts.graduated} graduated`}
                </UiText>
              ) : null}
            </View>
          )}
        </View>
        <View style={styles.footerRow}>
          <StatusLine
            source={source}
            generatedAt={city?.generatedAt ?? null}
            offline={Boolean(error)}
            streaming={streaming}
            fresh={fresh}
          />
          <AttributionPlaque />
        </View>
      </View>
    </SafeAreaView>
  )
}

function StatusLine({
  source,
  generatedAt,
  offline,
  streaming,
  fresh,
}: {
  source: DataSource
  generatedAt: string | null
  offline: boolean
  streaming: boolean
  fresh: boolean
}) {
  const { colors } = useTheme()
  const now = useNow(1000)
  const ago = generatedAt ? formatAgo(Math.max(0, now - Date.parse(generatedAt))) : null
  let text = 'Live · connecting'
  if (source === 'demo') text = 'Demo data · contract mocks'
  else if (source === 'server-mock') text = 'Mock data · the server has no CoinGecko key yet'
  else if (ago && offline) text = `Offline · showing the city from ${ago}. Reconnecting…`
  else if (ago && !fresh) text = `Showing the city from ${ago} · updating…`
  else if (ago) text = `Live${streaming ? '' : ' · reconnecting'} · updated ${ago}`
  return (
    <UiText variant="bodySmall" color={colors.textSecondary}>
      {text}
    </UiText>
  )
}

const styles = StyleSheet.create({
  slot: { height: 62, justifyContent: 'center' },
  selected: { alignItems: 'center', flexDirection: 'row', gap: 12 },
  selectedText: { flex: 1 },
  screen: { flex: 1 },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  pill: {
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  chipRow: { flexGrow: 0, marginTop: 12 },
  chips: { gap: 8, paddingHorizontal: 16 },
  chip: {
    borderRadius: radius.md,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 14,
  },
  scene: { flex: 1, marginTop: 8 },
  centre: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  footer: {
    borderTopWidth: 1,
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  footerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
  },
})
