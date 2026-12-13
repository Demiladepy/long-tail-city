const { getDefaultConfig } = require('expo/metro-config')
const path = require('path')

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname)

// The app imports the shared design tokens (../shared/theme) and the API mocks (../docs/mocks).
const repoRoot = path.resolve(__dirname, '..')
config.watchFolders = [path.join(repoRoot, 'shared'), path.join(repoRoot, 'docs')]
config.resolver.nodeModulesPaths = [path.join(__dirname, 'node_modules')]

// Cache transforms per project; the machine-wide Metro cache can serve stale transforms from other projects.
config.cacheStores = ({ FileStore }) => [
  new FileStore({ root: path.join(__dirname, 'node_modules', '.cache', 'metro') }),
]

module.exports = config
