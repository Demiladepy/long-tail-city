import { palette } from '@theme'
import { SplashScreen, Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import 'react-native-reanimated'
import { AppProviders } from '@/components/app-providers'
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
        </Stack>
        <StatusBar style="light" />
      </AppProviders>
    </GestureHandlerRootView>
  )
}
