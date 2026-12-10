import { TextStyleName, textStyles } from '@theme'
import { StyleSheet, Text, TextProps, TextStyle } from 'react-native'
import { useTheme } from '@/theme/theme-provider'

// Font weight is baked into each family name, so fontWeight is left unset:
// on Android, setting it alongside a custom family can fall back to the system font.
const variantStyles = StyleSheet.create(
  Object.fromEntries(
    Object.entries(textStyles).map(([name, token]) => [
      name,
      {
        fontFamily: token.fontFamily,
        fontSize: token.fontSize,
        lineHeight: token.lineHeight,
        ...(token.tabularNums ? { fontVariant: ['tabular-nums'] } : null),
      } satisfies TextStyle,
    ]),
  ) as Record<TextStyleName, TextStyle>,
)

export interface UiTextProps extends TextProps {
  variant?: TextStyleName
  color?: string
}

export function UiText({ variant = 'body', color, style, ...rest }: UiTextProps) {
  const { colors } = useTheme()
  return <Text style={[variantStyles[variant], { color: color ?? colors.textPrimary }, style]} {...rest} />
}
