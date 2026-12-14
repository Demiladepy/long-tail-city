// Static image imports (Metro bundles them; the value is an asset reference for <Image source>).
declare module '*.png' {
  const asset: number
  export default asset
}
