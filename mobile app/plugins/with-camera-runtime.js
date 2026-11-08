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
    for (const permission of [
      "android.permission.FOREGROUND_SERVICE",
      "android.permission.FOREGROUND_SERVICE_CAMERA",
      "android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE",
      "android.permission.POST_NOTIFICATIONS",
      "android.permission.WAKE_LOCK",
      "android.permission.ACCESS_WIFI_STATE",
      "android.permission.CHANGE_WIFI_STATE",
    ]) {
      AndroidConfig.Permissions.ensurePermission(manifest, permission)
    }

    const application = manifest.manifest.application?.[0]
    if (!application) throw new Error("Could not add the GazeCore camera capture service to the Android manifest.")
    const services = application.service ?? []
    const serviceName = "expo.modules.cameraruntime.CameraCaptureService"
    if (!services.some((service) => service.$?.["android:name"] === serviceName)) {
      services.push({
        $: {
          "android:name": serviceName,
          "android:exported": "false",
          "android:foregroundServiceType": "camera|connectedDevice",
          "android:stopWithTask": "true",
        },
      })
    }
    application.service = services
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
