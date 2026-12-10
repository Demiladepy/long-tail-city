import { nativeWalletAvailable } from './constants/runtime'

// quick-crypto is a native module, so it is only installed where it exists.
// In Expo Go and on web it is skipped and the wallet stays unavailable.
if (nativeWalletAvailable) {
  require('react-native-quick-crypto').install()
}
