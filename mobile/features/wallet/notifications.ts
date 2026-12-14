// Crack alerts: channels, the "Review and sell" / "Mute this building" actions, push registration,
// and routing a tap (even from a cold start) straight to the prepared sell.
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import { router } from 'expo-router'
import { useEffect } from 'react'
import { Platform } from 'react-native'
import { requestFocus } from '@/features/city/focus'
import { getDeviceId } from './device-id'
import { walletApi } from './wallet-api'

export const ALERT_CHANNEL = 'building-alerts'
export const OBITUARY_CHANNEL = 'daily-obituary'
export const CRACK_CATEGORY = 'crack'
export const ACTION_SELL = 'review_sell'
export const ACTION_MUTE = 'mute'

export interface CrackAlertData {
  kind: 'crack'
  building_id: string
  symbol: string | null
  alert_id: string
  sent_at: string
  test?: boolean
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
})

let setupDone: Promise<void> | null = null

/** Channels and actions. Safe to call many times. */
export function setupNotifications() {
  setupDone ??= (async () => {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(ALERT_CHANNEL, {
        name: 'Building alerts',
        description: 'When a building on your block cracks',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 120, 80, 120],
      })
      await Notifications.setNotificationChannelAsync(OBITUARY_CHANNEL, {
        name: 'Daily obituary',
        description: "Yesterday's tombstones",
        importance: Notifications.AndroidImportance.LOW,
        sound: null,
      })
    }
    await Notifications.setNotificationCategoryAsync(CRACK_CATEGORY, [
      { identifier: ACTION_SELL, buttonTitle: 'Review and sell', options: { opensAppToForeground: true } },
      { identifier: ACTION_MUTE, buttonTitle: 'Mute this building', options: { opensAppToForeground: false } },
    ])
  })().catch((e) => {
    setupDone = null
    throw e
  })
  return setupDone
}

export type PushStatus = 'granted' | 'denied' | 'unavailable' | 'no-project'

export function easProjectId(): string | undefined {
  return (Constants.expoConfig?.extra?.eas?.projectId as string | undefined) ?? Constants.easConfig?.projectId
}

/** Asks for permission (Android 13+), gets the Expo push token, and tells our backend. */
export async function registerForPush(wallet: string | null): Promise<PushStatus> {
  await setupNotifications()
  const device_id = await getDeviceId()
  if (!Device.isDevice) {
    await walletApi.pushRegister(device_id, null, wallet).catch(() => {})
    return 'unavailable'
  }
  let { status } = await Notifications.getPermissionsAsync()
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status
  if (status !== 'granted') {
    await walletApi.pushRegister(device_id, null, wallet).catch(() => {})
    return 'denied'
  }
  const projectId = easProjectId()
  if (!projectId) return 'no-project'
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId })
  await walletApi.pushRegister(device_id, token, wallet)
  return 'granted'
}

export async function pushPermission(): Promise<'granted' | 'denied' | 'undetermined'> {
  return (await Notifications.getPermissionsAsync()).status as 'granted' | 'denied' | 'undetermined'
}

function alertData(response: Notifications.NotificationResponse): CrackAlertData | null {
  const d = response.notification.request.content.data as Partial<CrackAlertData> | undefined
  if (d?.kind !== 'crack' || typeof d.building_id !== 'string' || typeof d.alert_id !== 'string') return null
  return d as CrackAlertData
}

async function handle(response: Notifications.NotificationResponse) {
  const d = alertData(response)
  if (!d) return
  if (response.actionIdentifier === ACTION_MUTE) {
    const device_id = await getDeviceId()
    await walletApi.mute(device_id, d.building_id).catch(() => {})
    await Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => {})
    return
  }
  // "Review and sell", or a tap on the alert itself: fly the city to the building,
  // then open the prepared sell over it.
  requestFocus(d.building_id)
  await new Promise((r) => setTimeout(r, 700))
  router.push({
    pathname: '/trade',
    params: {
      building_id: d.building_id,
      side: 'sell',
      alert_id: d.alert_id,
      sent_at: d.sent_at,
      test: d.test ? '1' : '0',
    },
  })
}

/** Mount once at the root. Handles taps while running and the tap that launched the app. */
export function useAlertRouting() {
  useEffect(() => {
    // Alerts are an Android feature; the web preview has no notification module.
    if (Platform.OS === 'web') return
    void setupNotifications().catch(() => {})
    const seen = new Set<string>()
    const once = (r: Notifications.NotificationResponse) => {
      const id = `${r.notification.request.identifier}:${r.actionIdentifier}`
      if (seen.has(id)) return
      seen.add(id)
      void handle(r)
    }
    const sub = Notifications.addNotificationResponseReceivedListener(once)
    void Notifications.getLastNotificationResponseAsync().then((r) => {
      if (r) {
        once(r)
        void Notifications.clearLastNotificationResponseAsync?.().catch(() => {})
      }
    })
    return () => sub.remove()
  }, [])
}
