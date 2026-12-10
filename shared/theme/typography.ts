// Family names match what each Expo Google Fonts package registers, so the
// app can pass them straight to useFonts and fontFamily.
//   Instrument Serif: @expo-google-fonts/instrument-serif
//   IBM Plex Sans:    @expo-google-fonts/ibm-plex-sans
//   IBM Plex Mono:    @expo-google-fonts/ibm-plex-mono
export const fontFamilies = {
  serif: 'InstrumentSerif_400Regular',
  serifItalic: 'InstrumentSerif_400Regular_Italic',
  sans: 'IBMPlexSans_400Regular',
  sansMedium: 'IBMPlexSans_500Medium',
  sansSemiBold: 'IBMPlexSans_600SemiBold',
  mono: 'IBMPlexMono_400Regular',
  monoMedium: 'IBMPlexMono_500Medium',
} as const;

export type FontFamily = (typeof fontFamilies)[keyof typeof fontFamilies];

export type TextStyleToken = {
  readonly fontFamily: FontFamily;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly fontWeight: '400' | '500' | '600';
  readonly tabularNums: boolean;
};

// Serif styles are for names, districts and epitaphs only.
// Mono styles use tabular figures so numbers line up as they change.
export const textStyles = {
  displayXL: { fontFamily: fontFamilies.serif, fontSize: 44, lineHeight: 44, fontWeight: '400', tabularNums: false },
  displayL: { fontFamily: fontFamilies.serif, fontSize: 38, lineHeight: 40, fontWeight: '400', tabularNums: false },
  displayM: { fontFamily: fontFamilies.serif, fontSize: 28, lineHeight: 30, fontWeight: '400', tabularNums: false },
  displayS: { fontFamily: fontFamilies.serif, fontSize: 22, lineHeight: 24, fontWeight: '400', tabularNums: false },
  titleM: { fontFamily: fontFamilies.sansSemiBold, fontSize: 17, lineHeight: 24, fontWeight: '600', tabularNums: false },
  body: { fontFamily: fontFamilies.sans, fontSize: 15, lineHeight: 22, fontWeight: '400', tabularNums: false },
  bodySmall: { fontFamily: fontFamilies.sans, fontSize: 13, lineHeight: 19, fontWeight: '400', tabularNums: false },
  caption: { fontFamily: fontFamilies.sans, fontSize: 12, lineHeight: 17, fontWeight: '400', tabularNums: false },
  label: { fontFamily: fontFamilies.monoMedium, fontSize: 11.5, lineHeight: 16, fontWeight: '500', tabularNums: true },
  numberL: { fontFamily: fontFamilies.mono, fontSize: 19, lineHeight: 26, fontWeight: '400', tabularNums: true },
  numberM: { fontFamily: fontFamilies.mono, fontSize: 15, lineHeight: 22, fontWeight: '400', tabularNums: true },
  numberS: { fontFamily: fontFamilies.mono, fontSize: 12.5, lineHeight: 18, fontWeight: '400', tabularNums: true },
} as const satisfies Record<string, TextStyleToken>;

export type TextStyleName = keyof typeof textStyles;
