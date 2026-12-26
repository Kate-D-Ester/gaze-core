import { createElement, type ComponentType } from "react"
import {
  requireNativeView as requireNativeViewManager,
  requireOptionalNativeModule,
} from "expo"
import { PermissionsAndroid, Platform, View } from "react-native"
import type {
  CameraRole,
  CameraRuntime,
  CameraRuntimeEvent,
  MjpegStreamSelection,
} from "../../../src/cameras/types"

type NativeCameraRuntime = Omit<CameraRuntime, "subscribe" | "requestBackgroundPermission"> & {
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

function getRecordingRuntime(): NativeCameraRuntime {
  const runtime = getNativeModule()
  if (typeof runtime.listMjpegRecordings !== "function" || typeof runtime.startMjpegRecording !== "function" || typeof runtime.stopMjpegRecording !== "function") {
    throw new Error("Install the latest GazeCore app update to record camera streams.")
  }
  return runtime
}

export const cameraRuntime: CameraRuntime = {
  discoverSources: () => getNativeModule().discoverSources(),
  acknowledgeEyeFrame: (role, frameId) => nativeModule?.acknowledgeEyeFrame?.(role, frameId) ?? Promise.resolve(),
  getCameraModes: (sourceId) => getNativeModule().getCameraModes(sourceId),
  getCaptureJob: () => getNativeModule().getCaptureJob(),
  startMjpegBatch: (selections: MjpegStreamSelection[]) => getNativeModule().startMjpegBatch(selections),
  stopMjpegBatch: () => getNativeModule().stopMjpegBatch(),
  setMjpegTransform: (sourceId, rotation, flipX, flipY) => getNativeModule().setMjpegTransform(sourceId, rotation, flipX, flipY),
  startMjpegRecording: (sourceId) => getRecordingRuntime().startMjpegRecording(sourceId),
  stopMjpegRecording: (sourceId) => getRecordingRuntime().stopMjpegRecording(sourceId),
  listMjpegRecordings: () => getRecordingRuntime().listMjpegRecordings(),
  appendRecordingBatch: (sessionId, batchJson) => getNativeModule().appendRecordingBatch(sessionId, batchJson),
  loadRecordingSession: (sessionId) => getNativeModule().loadRecordingSession(sessionId),
  async requestBackgroundPermission() {
    if (Platform.OS !== "android" || Number(Platform.Version) < 33) return true
    const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
    if (await PermissionsAndroid.check(permission)) return true
    const result = await PermissionsAndroid.request(permission, {
      title: "Keep camera capture active",
      message: "Allow notifications so GazeCore can show when a stream or eye recording is running in the background.",
      buttonPositive: "Allow",
      buttonNegative: "Not now",
    })
    return result === PermissionsAndroid.RESULTS.GRANTED
  },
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
  close: (reason) => getNativeModule().close(reason),
  captureSceneCard: () => getNativeModule().captureSceneCard(),
  captureSceneSnapshot: (sessionId) => getNativeModule().captureSceneSnapshot(sessionId),
  startRecording: (sessionId, metadataJson) => getNativeModule().startRecording(sessionId, metadataJson),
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
