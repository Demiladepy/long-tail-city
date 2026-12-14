import { palette } from '@theme'
import { SplashScreen, Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import 'react-native-reanimated'
import { AppProviders } from '@/components/app-providers'
import { useAlertRouting } from '@/features/wallet/notifications'
import { useAppFonts } from '@/theme/fonts'

SplashScreen.preventAutoHideAsync().catch(() => {})

export default function RootLayout() {
  const fontsReady = useAppFonts()

  useEffect(() => {
    if (fontsReady) SplashScreen.hideAsync().catch(() => {})
  }, [fontsReady])

  if (!fontsReady) return null

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: palette.skyInk }}>
      <AppProviders>
        <Stack screenOptions={{ contentStyle: { backgroundColor: palette.skyInk }, headerShown: false }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="block" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="wallet" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="trade" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="check" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="obituary" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
        </Stack>
        <AlertRouting />
        <StatusBar style="light" />
      </AppProviders>
    </GestureHandlerRootView>
  )
}

// Crack alert taps (and the tap that launched the app) open the prepared sell.
function AlertRouting() {
  useAlertRouting()
  return null
}
