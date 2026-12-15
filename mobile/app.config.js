// app.json holds the app config. This only adds the Firebase file that Android push alerts need.
// google-services.json stays out of git: EAS builds get it from the GOOGLE_SERVICES_JSON file
// variable, local builds from mobile/google-services.json. Without it the app builds, minus push.
const fs = require('fs')
const path = require('path')

module.exports = ({ config }) => {
  const local = path.join(__dirname, 'google-services.json')
  const file = process.env.GOOGLE_SERVICES_JSON || (fs.existsSync(local) ? './google-services.json' : null)
  return file ? { ...config, android: { ...config.android, googleServicesFile: file } } : config
}
