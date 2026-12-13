import { isRunningInExpoGo } from 'expo'
import { NativeModules, Platform, TurboModuleRegistry } from 'react-native'

// Expo Go and the browser cannot load the native wallet modules (Seeker Connect,
// quick-crypto and its base64/nitro dependencies). Only a development build or
// a release APK can.
//
// Note: Constants.executionEnvironment is 'storeClient' in BOTH Expo Go and
// development builds, so it cannot tell them apart. Use isRunningInExpoGo().
export const isExpoGo = isRunningInExpoGo()

// Belt and braces: also confirm the native modules are really in this binary,
// so a missing module disables the wallet instead of crashing at startup.
function hasNativeModules() {
  const turbo = (name: string) => {
    try {
      return TurboModuleRegistry.get(name) != null
    } catch {
      return false
    }
  }
  return turbo('QuickBase64') && turbo('NitroModules') && NativeModules.SeekerConnect != null
}

export const nativeWalletAvailable = Platform.OS !== 'web' && !isExpoGo && hasNativeModules()
