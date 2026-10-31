import { createElement, type ComponentType } from "react"
import {
  requireNativeView as requireNativeViewManager,
  requireOptionalNativeModule,
} from "expo"
import { PermissionsAndroid, Platform, View } from "react-native"
import type { CameraRole, CameraRuntime, CameraRuntimeEvent } from "../../../src/cameras/types"

type NativeCameraRuntime = Omit<CameraRuntime, "subscribe"> & {
  addListener(
    eventName: "onRuntimeEvent",
    listener: (event: CameraRuntimeEvent) => void,
  ): { remove(): void }
}

const nativeModule = requireOptionalNativeModule<NativeCameraRuntime>("CameraRuntime")

export const cameraRuntimeAvailable = nativeModule !== null

function getNativeModule(): NativeCameraRuntime {
  if (!nativeModule) {
    throw new Error(
      "GazeCore Scene needs its installed development build. Expo Go does not include the native camera and UVC module.",
    )
  }
  return nativeModule
}

export const cameraRuntime: CameraRuntime = {
  discoverSources: () => getNativeModule().discoverSources(),
  getCameraModes: (sourceId) => getNativeModule().getCameraModes(sourceId),
  async requestPermission(sourceId) {
    if (Platform.OS === "android" && !sourceId.startsWith("stream:")) {
      const permission = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.CAMERA,
      )
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
        return false
      }
    }
    return getNativeModule().requestPermission(sourceId)
  },
  openSource: (role, source) => {
    const runtime = getNativeModule()
    if (typeof runtime.openSource !== "function") {
      return Promise.reject(
        new Error(
          "This GazeCore Scene build is out of date. Install the latest development APK, then reconnect the camera.",
        ),
      )
    }
    return runtime.openSource(role, source)
  },
  canOpenPair: (eye, scene) => getNativeModule().canOpenPair(eye, scene),
  openPair: (input) => getNativeModule().openPair(input),
  startMjpegServer: () => getNativeModule().startMjpegServer(),
  stopMjpegServer: () => getNativeModule().stopMjpegServer(),
  copyToClipboard: (value) => getNativeModule().copyToClipboard(value),
  close: () => getNativeModule().close(),
  captureSceneSnapshot: (sessionId) => getNativeModule().captureSceneSnapshot(sessionId),
  startRecording: (sessionId) => getNativeModule().startRecording(sessionId),
  stopRecording: (reason) => getNativeModule().stopRecording(reason ?? "user"),
  subscribe(listener) {
    const subscription = getNativeModule().addListener("onRuntimeEvent", listener)
    return () => subscription.remove()
  },
}

export type CameraPreviewProps = {
  role: CameraRole
  mirror?: boolean
  style?: object
}

const NativeCameraPreview = nativeModule
  ? (requireNativeViewManager<CameraPreviewProps>("CameraRuntime") as ComponentType<CameraPreviewProps>)
  : null

export function CameraPreview(props: CameraPreviewProps) {
  if (!NativeCameraPreview) {
    return createElement(View, { style: props.style })
  }
  return createElement(NativeCameraPreview, props)
}
