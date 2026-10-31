import { requireNativeModule, requireNativeViewManager } from "expo-modules-core"
import type { ComponentType } from "react"
import { PermissionsAndroid, Platform } from "react-native"
import type { CameraRole, CameraRuntime, CameraRuntimeEvent } from "../../../src/cameras/types"

type NativeCameraRuntime = Omit<CameraRuntime, "subscribe"> & {
  addListener(
    eventName: "onRuntimeEvent",
    listener: (event: CameraRuntimeEvent) => void,
  ): { remove(): void }
}

const nativeModule = requireNativeModule<NativeCameraRuntime>("CameraRuntime")

export const cameraRuntime: CameraRuntime = {
  discoverSources: () => nativeModule.discoverSources(),
  async requestPermission(sourceId) {
    if (Platform.OS === "android" && !sourceId.startsWith("stream:")) {
      const permission = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.CAMERA,
      )
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
        return false
      }
    }
    return nativeModule.requestPermission(sourceId)
  },
  canOpenPair: (eye, scene) => nativeModule.canOpenPair(eye, scene),
  openPair: (input) => nativeModule.openPair(input),
  close: () => nativeModule.close(),
  setEyeRegion: (insetPercent) => nativeModule.setEyeRegion(insetPercent),
  captureSceneSnapshot: (sessionId) => nativeModule.captureSceneSnapshot(sessionId),
  startRecording: (sessionId) => nativeModule.startRecording(sessionId),
  stopRecording: (reason) => nativeModule.stopRecording(reason ?? "user"),
  subscribe(listener) {
    const subscription = nativeModule.addListener("onRuntimeEvent", listener)
    return () => subscription.remove()
  },
}

export type CameraPreviewProps = {
  role: CameraRole
  mirror?: boolean
  style?: object
}

export const CameraPreview = requireNativeViewManager<CameraPreviewProps>(
  "CameraRuntime",
) as ComponentType<CameraPreviewProps>
