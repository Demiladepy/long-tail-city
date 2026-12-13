// A random id per install, so judges can watch buildings and get alerts before connecting a wallet.
import 'react-native-get-random-values'
import AsyncStorage from '@react-native-async-storage/async-storage'

const KEY = 'ltc.device_id.v1'
let cached: Promise<string> | null = null

function randomId() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return 'dev-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function getDeviceId(): Promise<string> {
  cached ??= (async () => {
    const existing = await AsyncStorage.getItem(KEY).catch(() => null)
    if (existing) return existing
    const id = randomId()
    await AsyncStorage.setItem(KEY, id).catch(() => {})
    return id
  })()
  return cached
}
