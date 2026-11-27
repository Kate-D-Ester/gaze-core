import type { CameraTransform } from "../eye-tracking/camera-transform"
import { isExcludedStreamUrl } from "../eye-tracking/network-source"
import { savedCameraSources } from "../eye-tracking/use-camera-source-preferences"
import type { CameraSourceRole } from "../eye-tracking/use-camera-source-preferences.types"
import type {
  EyeModel,
  FrameDimensions,
} from "../eye-tracking/eye-tracking.types"
import type { TrackerController } from "../eye-tracking/use-tracker.types"
import { hashCameraIdentity } from "../tracking-calibration/use-camera-identity"
import type {
  SceneProfileCamera,
  SceneProfileEye,
  SceneProfileRig,
  SceneProfileSource,
} from "./calibration-profiles.types"
import type { SceneCamera } from "./scene-camera"

function sourceIdentity(source: SceneProfileSource | null) {
  if (source?.kind === "camera" && source.deviceId) {
    return `usb:${source.deviceId}`
  }
  if (source?.kind === "network" && source.url) {
    return `network:${source.url}`
  }
  return ""
}

async function captureCamera(
  source: SceneProfileSource | null,
  transform: CameraTransform
): Promise<SceneProfileCamera | undefined> {
  const identity = sourceIdentity(source)
  if (!identity || !source?.captureSize) {
    return
  }
  return {
    sourceKey: await hashCameraIdentity(identity),
    captureSize: { ...source.captureSize },
    transform: { ...transform },
  }
}

async function captureEye(
  tracker: TrackerController,
  model: EyeModel | null
): Promise<SceneProfileEye | undefined> {
  if (!tracker.settings.locked || !model?.ready) {
    return
  }
  const { format, roi, threshold, thresholdMode, fov, radiusMm, corners } =
    tracker.settings
  const geometry = structuredClone({
    settings: { format, roi, threshold, thresholdMode, fov, radiusMm, corners },
    model,
    frameDimensions: tracker.dimensions,
  })
  const camera = await captureCamera(tracker.source, tracker.transform)
  return camera && { ...camera, ...geometry }
}

export async function captureSceneProfileRig(
  tracker: TrackerController,
  model: EyeModel | null,
  camera: SceneCamera,
  secondTracker?: TrackerController,
  secondModel: EyeModel | null = null
): Promise<SceneProfileRig | undefined> {
  const scene = camera.getSnapshot()
  const [eye, secondEye, sceneCamera] = await Promise.all([
    captureEye(tracker, model),
    secondTracker ? captureEye(secondTracker, secondModel) : undefined,
    captureCamera(scene.source, scene.transform),
  ])
  if (!eye || !sceneCamera || (secondTracker && !secondEye)) {
    return
  }
  return { eye, ...(secondEye && { secondEye }), scene: sceneCamera }
}

async function resolveSource(
  saved: SceneProfileCamera,
  active: SceneProfileSource | null,
  roles: CameraSourceRole[],
  devices: MediaDeviceInfo[],
  label: string
): Promise<SceneProfileSource> {
  const candidates = [
    active,
    ...roles.flatMap(savedCameraSources),
    ...devices.map(({ deviceId }) => ({ kind: "camera", deviceId })),
  ]
  const checked = new Set<string>()
  for (const source of candidates) {
    const identity = sourceIdentity(source)
    if (!source || !identity || checked.has(identity)) {
      continue
    }
    checked.add(identity)
    if ((await hashCameraIdentity(identity)) === saved.sourceKey) {
      return source
    }
  }
  throw new Error(
    `The saved ${label} camera could not be found. Select or reconnect it in camera setup, then try again.`
  )
}

function sameSize(a: FrameDimensions | undefined, b: FrameDimensions) {
  return a?.width === b.width && a.height === b.height
}

export async function restoreSceneProfileRig(
  rig: SceneProfileRig,
  tracker: TrackerController,
  camera: SceneCamera,
  secondTracker?: TrackerController
) {
  if (rig.secondEye && !secondTracker) {
    throw new Error(
      "Choose the profile’s number of eye cameras in the Camera step."
    )
  }
  const scene = camera.getSnapshot()
  const devices = [
    ...tracker.devices,
    ...(secondTracker?.devices ?? []),
    ...scene.devices,
  ]
  const [eyeSource, secondSource, sceneSource] = await Promise.all([
    resolveSource(
      rig.eye,
      tracker.getSource(),
      ["scene-eye", "eye"],
      devices,
      "left eye"
    ),
    rig.secondEye && secondTracker
      ? resolveSource(
          rig.secondEye,
          secondTracker.getSource(),
          ["scene-second-eye", "second-eye"],
          devices,
          "right eye"
        )
      : null,
    resolveSource(rig.scene, scene.source, ["scene"], devices, "scene"),
  ])
  const sources = [eyeSource, secondSource, sceneSource]
  const ids = sources.flatMap((source) =>
    source?.deviceId ? [source.deviceId] : []
  )
  const urls = sources.flatMap((source) => (source?.url ? [source.url] : []))
  if (
    new Set(ids).size !== ids.length ||
    urls.some((url, index) => isExcludedStreamUrl(url, urls.slice(index + 1)))
  ) {
    throw new Error("The profile needs a different camera for each view.")
  }

  async function connect(
    controller: Pick<TrackerController, "startCamera" | "startNetworkStream">,
    source: SceneProfileSource,
    active: SceneProfileSource | null,
    size: FrameDimensions
  ) {
    if (
      sourceIdentity(active) === sourceIdentity(source) &&
      sameSize(active?.captureSize, size)
    ) {
      return
    }
    if (source.deviceId) {
      await controller.startCamera(
        source.deviceId,
        ids.filter((id) => id !== source.deviceId),
        size
      )
    } else if (source.url) {
      await controller.startNetworkStream(source.url)
    }
  }

  const currentEye = tracker.getSource()
  const currentSecond = secondTracker?.getSource() ?? null
  const changedCamera = (
    active: SceneProfileSource | null,
    next: SceneProfileSource | null
  ) => !!active && sourceIdentity(active) !== sourceIdentity(next)
  if (changedCamera(currentEye, eyeSource)) {
    tracker.stop()
  }
  if (changedCamera(currentSecond, secondSource)) {
    secondTracker?.stop()
  }
  if (changedCamera(scene.source, sceneSource)) {
    camera.stop()
  }
  await connect(tracker, eyeSource, tracker.getSource(), rig.eye.captureSize)
  if (secondTracker && secondSource && rig.secondEye) {
    await connect(
      secondTracker,
      secondSource,
      secondTracker.getSource(),
      rig.secondEye.captureSize
    )
  }
  await connect(
    camera,
    sceneSource,
    camera.getSnapshot().source,
    rig.scene.captureSize
  )
  if (
    sourceIdentity(tracker.getSource()) !== sourceIdentity(eyeSource) ||
    (rig.secondEye &&
      secondTracker &&
      sourceIdentity(secondTracker.getSource()) !==
        sourceIdentity(secondSource)) ||
    sourceIdentity(camera.getSnapshot().source) !== sourceIdentity(sceneSource)
  ) {
    throw new Error(
      "A saved camera could not connect. Check the connections and try again."
    )
  }
  // The scene USB capture size is published on its first decoded frame.
  const sceneSize = camera.getSnapshot().source?.captureSize
  if (sceneSize && !sameSize(sceneSize, rig.scene.captureSize)) {
    throw new Error(
      "The scene camera is delivering a different resolution. Restore its saved resolution and try again."
    )
  }
  if (
    !tracker.restoreEyeSetup(rig.eye) ||
    (secondTracker &&
      rig.secondEye &&
      !secondTracker.restoreEyeSetup(rig.secondEye))
  ) {
    throw new Error(
      "An eye camera is delivering a different resolution. Restore its saved resolution and try again."
    )
  }
  camera.setTransform(rig.scene.transform)
}
