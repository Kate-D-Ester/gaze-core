const {
  AndroidConfig,
  withAndroidManifest,
  withInfoPlist,
  withSettingsGradle,
} = require("@expo/config-plugins")

function withCameraRuntime(config) {
  config = withAndroidManifest(config, (config) => {
    const manifest = config.modResults
    const usesFeatures = manifest.manifest["uses-feature"] ?? []
    const hasUsbHost = usesFeatures.some((feature) =>
      feature.$?.["android:name"] === "android.hardware.usb.host",
    )
    if (!hasUsbHost) {
      usesFeatures.push({
        $: {
          "android:name": "android.hardware.usb.host",
          "android:required": "false",
        },
      })
    }
    manifest.manifest["uses-feature"] = usesFeatures
    AndroidConfig.Permissions.ensurePermission(manifest, "android.permission.CAMERA")
    AndroidConfig.Permissions.ensurePermission(manifest, "android.permission.INTERNET")
    return config
  })

  config = withSettingsGradle(config, (config) => {
    const contents = config.modResults.contents
    const includeLine = "include ':droiduvc'"
    const projectLine = "project(':droiduvc').projectDir = new File(rootDir, '../modules/droiduvc')"

    if (!contents.includes(projectLine)) {
      const appInclude = "include ':app'"
      if (!contents.includes(appInclude)) {
        throw new Error("Could not add the local droiduvc module to android/settings.gradle.")
      }
      config.modResults.contents = contents.replace(
        appInclude,
        `${appInclude}\n${includeLine}\n${projectLine}`,
      )
    }
    return config
  })

  return withInfoPlist(config, (config) => {
    config.modResults.NSCameraUsageDescription ??=
      "GazeCore uses the eye and scene cameras to calibrate and record scene gaze."
    config.modResults.NSLocalNetworkUsageDescription ??=
      "GazeCore connects directly to an MJPEG / video stream URL that you enter."
    return config
  })
}

module.exports = withCameraRuntime
