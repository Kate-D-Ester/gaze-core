import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import {
  ActivityIndicator,
  Button,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"
import {
  SafeAreaInsetsContext,
  SafeAreaView,
} from "react-native-safe-area-context"
import { Asset } from "expo-asset"
import { WebView } from "@expo/dom-webview"
import type { DomWebViewRef } from "@expo/dom-webview"
import { CameraPreview, cameraRuntime } from "../../modules/camera-runtime/src"
import type {
  CameraMode,
  CameraRole,
  CameraRuntimeEvent,
  CameraSource,
  CameraSourceKind,
  CameraSourceStatus,
  EyeObservation,
} from "../cameras/types"
import { createStreamSource } from "../cameras/network/stream-url"
import {
  orderCameraModes,
  preferredCameraMode,
  resolveCameraMode,
} from "../cameras/modes"
import { CameraModeSelector } from "./CameraModeSelector"
import { EyeRegionEditor } from "./EyeRegionEditor"
import { EyeTrackingOverlay } from "./EyeTrackingOverlay"
import type { CameraTransform } from "../vision/camera-transform"
import { LatestEyeFrame } from "../vision/latest-eye-frame"
import { fitEyeRegion } from "../vision/eye-region-fit"
import { colors } from "../theme/tokens"

import { nextFrame, type Card } from "../domain/rig-frames"
import type {
  SceneClient,
  SceneMode,
  SceneRig,
  SceneFrame,
  SceneCardRole,
  EyeSide,
} from "../domain/scene-client"
import { RigSetup } from "./RigSetup"
import { RigHint } from "./RigHint"
import {
  checkSummary,
  depthDetails,
  guideLink,
  previewPixel,
  projectionLabel,
  rigHelp,
  sensorPixel,
} from "../domain/scene-client"
import { useRigStream } from "./useRigStream"

const sourceLabels: Record<CameraSourceKind, string> = {
  builtin: "Phone",
  uvc: "USB",
  stream: "MJPEG URL",
}
type EyeRole = "eye" | "eye2"
type Region = { x: number; y: number; width: number; height: number }
type EyeSettings = {
  roi: Region
  transform: CameraTransform
  thresholdMode: "auto" | "manual"
  threshold: number
  fov: number
  radius: number
  locked: boolean
}
type SourceConfig = {
  source: CameraSource | null
  modes: CameraMode[]
  mode: CameraMode | null
  url: string
  kind: CameraSourceKind
}
type EyeFrameEvent = Extract<CameraRuntimeEvent, { type: "eye-frame" }>
const defaultEye = (): EyeSettings => ({
  roi: { x: 48, y: 36, width: 544, height: 408 },
  transform: { rotation: 0, mirrorX: false, mirrorY: false },
  thresholdMode: "auto",
  threshold: 50,
  fov: 45,
  radius: 12,
  locked: false,
})
const emptySource = (): SourceConfig => ({
  source: null,
  modes: [],
  mode: null,
  url: "",
  kind: "uvc",
})
const emptyStatus: Record<CameraRole, CameraSourceStatus> = {
  eye: "disconnected",
  eye2: "disconnected",
  scene: "disconnected",
}
function sideFor(mode: SceneMode, role: EyeRole): EyeSide {
  if (mode === "right" || role === "eye2") return "right"
  return "left"
}
type Props = {
  client: SceneClient
  mode: SceneMode
  rig?: SceneRig
  site: string
  onBack: () => void
}
export function RigCamera({ client, mode, rig: initial, site, onBack }: Props) {
  const [rig, setRig] = useState(initial)
  const [cameraRevision, setCameraRevision] = useState(0)
  const eyeRoles: EyeRole[] = mode === "both" ? ["eye", "eye2"] : ["eye"]
  const roles: CameraRole[] = [...eyeRoles, "scene"]
  const labels = {
    eye: mode === "right" ? "Right eye" : "Left eye",
    eye2: "Right eye",
    scene: "Scene",
  }
  const insets = useContext(SafeAreaInsetsContext)
  const [sources, setSources] = useState<CameraSource[]>([])
  const [configs, setConfigs] = useState<Record<CameraRole, SourceConfig>>({
    eye: emptySource(),
    eye2: emptySource(),
    scene: emptySource(),
  })
  const configsRef = useRef(configs)
  const [settings, setSettings] = useState<Record<EyeRole, EyeSettings>>({
    eye: defaultEye(),
    eye2: defaultEye(),
  })
  const settingsRef = useRef(settings)
  const [editingEye, setEditingEye] = useState<EyeRole | null>(null)
  const [statuses, setStatuses] = useState(emptyStatus)
  const [observations, setObservations] = useState<
    Record<EyeRole, EyeObservation | null>
  >({ eye: null, eye2: null })
  const framePumps = useRef<Record<
    EyeRole,
    LatestEyeFrame<EyeFrameEvent>
  > | null>(null)
  const workerReady = useRef<Record<EyeRole, boolean>>({
    eye: false,
    eye2: false,
  })
  const firstWorker = useRef<DomWebViewRef>(null)
  const secondWorker = useRef<DomWebViewRef>(null)
  const [assetUri, setAssetUri] = useState<string | null>(null)
  const [picker, setPicker] = useState<CameraRole | null>(null)
  const [modePicker, setModePicker] = useState<CameraRole | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [sceneSize, setSceneSize] = useState({ width: 1, height: 1 })
  const [sceneDimensions, setSceneDimensions] = useState({
    width: 640,
    height: 480,
  })
  const [eyeSizes, setEyeSizes] = useState<
    Record<EyeRole, { width: number; height: number }>
  >({ eye: { width: 1, height: 1 }, eye2: { width: 1, height: 1 } })

  const {
    verified,
    verify,
    tracking,
    capturing,
    receive,
    reset,
    stop,
    start,
    tap,
    depth,
    setDepth,
    holds,
    options,
    switchFit,
    undo,
    prediction,
  } = useRigStream(client, rig, setError)
  const frozen = tracking || capturing
  const eyes = useRef<Partial<Record<EyeSide, EyeObservation>>>({})
  const previous = useRef<SceneFrame | undefined>(undefined)
  const cards = useRef<Partial<Record<EyeSide, Card & { at: number }>>>({})
  const lastUiUpdate = useRef({ eye: 0, eye2: 0 })
  useLayoutEffect(() => {
    configsRef.current = configs
    settingsRef.current = settings
  }, [settings, configs])
  const send = useCallback((role: EyeRole, value: Record<string, unknown>) => {
    const target = role === "eye" ? firstWorker : secondWorker
    target.current?.injectJavaScript(
      `window.gazeCoreTracker?.message(${JSON.stringify(value)}); true;`,
    )
  }, [])
  useLayoutEffect(() => {
    const createPump = (role: EyeRole) =>
      new LatestEyeFrame<EyeFrameEvent>((frame) =>
        send(role, {
          type: "frame",
          frameId: frame.frameId,
          timestampNs: frame.timestampNs,
          jpegBase64: frame.jpegBase64,
        }),
      )
    framePumps.current = { eye: createPump("eye"), eye2: createPump("eye2") }
    return () => {
      framePumps.current = null
    }
  }, [send])
  const configure = useCallback(
    (role: EyeRole) => {
      const value = settingsRef.current[role]

      const lens = rig?.lenses[sideFor(mode, role)]
      const fov = lens
        ? (2 * Math.atan(lens.width / (2 * lens.fx)) * 180) / Math.PI
        : value.fov
      send(role, {
        type: "configure",
        settings: {
          format: "spatial",
          roi: value.roi,
          threshold: value.threshold,
          thresholdMode: value.thresholdMode,
          lens,
          fov,
          radiusMm: value.radius,
          corners: null,
          locked: value.locked,
        },
        transform: value.transform,
      })
    },
    [send, mode, rig],
  )
  const changeEye = (
    role: EyeRole,
    patch: Partial<EyeSettings>,
    resetModel = true,
  ) => {
    setSettings((current) => ({
      ...current,
      [role]: {
        ...current[role],
        ...patch,
        ...(resetModel ? { locked: false } : {}),
      },
    }))

    delete eyes.current[sideFor(mode, role)]
    reset()
  }
  const refreshSources = useCallback(
    async () => setSources(await cameraRuntime.discoverSources()),
    [],
  )
  useEffect(() => {
    void cameraRuntime
      .discoverSources()
      .then(setSources)
      .catch(() => setError("Could not discover cameras."))
    void Asset.fromModule(require("../../assets/eye-tracker.html"))
      .downloadAsync()
      .then((asset) => setAssetUri(asset.localUri))
      .catch(() => setError("Could not load eye tracker."))
    return () => {
      void cameraRuntime.close().catch(() => undefined)
    }
  }, [])
  useEffect(() => {
    if (workerReady.current.eye) configure("eye")
    if (workerReady.current.eye2) configure("eye2")
  }, [configure, settings])
  useEffect(
    () =>
      cameraRuntime.subscribe((event) => {
        if (event.type === "source-state") {
          setStatuses((current) => ({
            ...current,
            [event.role]: event.status,
          }))
          if (event.status !== "live") {
            reset()
            previous.current = undefined
            eyes.current = {}
            cards.current = {}
          }
        }
        if (event.type === "eye-frame") {
          const role = event.role === "eye2" ? "eye2" : "eye"
          if (!rig)
            cards.current[sideFor(mode, role)] = {
              time: event.timestampNs / 1e6,
              jpeg: event.jpegBase64,
              at: Date.now(),
            }
          framePumps.current?.[role].offer(event)
        }
        if (event.type === "scene-observation") {
          const { width, height } = event.observation
          if (width <= 0 || height <= 0) return
          setSceneDimensions((current) =>
            current.width === width && current.height === height
              ? current
              : { width, height },
          )
          if (!rig) return
          const frame = nextFrame(
            rig,
            event.observation,
            eyes.current,
            previous.current,
          )
          if (frame) {
            previous.current = frame
            receive(frame)
          }
        }
        if (event.type === "error") {
          if (event.code === "SOURCE_LIST_CHANGED")
            void refreshSources().catch(() =>
              setError("Camera list unavailable."),
            )
          else setError(event.message)
        }
      }),
    [mode, rig, receive, reset, refreshSources],
  )
  const onWorkerMessage = (
    role: EyeRole,
    event: { nativeEvent: { data: string } },
  ) => {
    try {
      const message = JSON.parse(event.nativeEvent.data) as {
        type: "ready" | "frame" | "frame-complete" | "error"
        message?: string
      } & Partial<EyeObservation>
      if (message.type === "ready") {
        workerReady.current[role] = true
        configure(role)
        framePumps.current?.[role].setReady(true)
      } else if (message.type === "frame-complete") {
        if (message.frameId !== undefined) {
          void cameraRuntime
            .acknowledgeEyeFrame?.(role, message.frameId)
            .catch(() => undefined)
          framePumps.current?.[role].complete(message.frameId)
        }
      } else if (message.type === "frame") {
        if (message.frameId !== undefined) {
          void cameraRuntime
            .acknowledgeEyeFrame?.(role, message.frameId)
            .catch(() => undefined)
          framePumps.current?.[role].complete(message.frameId)
        }
        const eye = message as EyeObservation
        const current = settingsRef.current[role].roi
        const fitted = fitEyeRegion(current, eye.width, eye.height)
        if (
          fitted.x !== current.x ||
          fitted.y !== current.y ||
          fitted.width !== current.width ||
          fitted.height !== current.height
        ) {
          settingsRef.current[role] = {
            ...settingsRef.current[role],
            roi: fitted,
          }
          changeEye(role, { roi: fitted })
          return
        }

        eyes.current[sideFor(mode, role)] = eye
        if (Date.now() - lastUiUpdate.current[role] >= 120) {
          lastUiUpdate.current[role] = Date.now()
          setObservations((current) => ({ ...current, [role]: eye }))
        }
      } else {
        setError(message.message ?? "Eye tracker failed.")
      }
    } catch {
      setError("Could not read an eye-tracking result.")
    }
  }

  const updateConfig = (role: CameraRole, patch: Partial<SourceConfig>) => {
    setCameraRevision((value) => value + 1)
    setConfigs((current) => ({
      ...current,
      [role]: { ...current[role], ...patch },
    }))
  }
  const resetEyeModels = (which: EyeRole[]) => {
    for (const role of which) {
      framePumps.current?.[role].reset()
      send(role, { type: "reset" })
    }
    const next = { ...settingsRef.current }
    for (const role of which) next[role] = { ...next[role], locked: false }
    settingsRef.current = next
    setSettings(next)
    setObservations((current) => {
      const result = { ...current }
      for (const role of which) result[role] = null
      return result
    })

    reset()
    previous.current = undefined
    eyes.current = {}
    cards.current = {}
  }
  const selectSource = async (role: CameraRole, source: CameraSource) => {
    setBusy(true)
    setError("")
    try {
      if (
        source.kind === "uvc" &&
        !(await cameraRuntime.requestPermission(source.id))
      )
        throw new Error("Allow USB camera access to read its modes.")
      const modes = orderCameraModes(
        await cameraRuntime.getCameraModes(source.id),
      )
      if (!modes.length)
        throw new Error("This camera did not report a usable video mode.")
      updateConfig(role, {
        source,
        modes,
        mode: preferredCameraMode(modes),
        kind: source.kind,
      })
      if (role === "eye" || role === "eye2") resetEyeModels([role])
      setPicker(null)
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not select camera.",
      )
    } finally {
      setBusy(false)
    }
  }
  const openModePicker = async (role: CameraRole) => {
    const config = configsRef.current[role]
    if (!config.source) return
    setBusy(true)
    setError("")
    try {
      if (
        config.source.kind === "uvc" &&
        !(await cameraRuntime.requestPermission(config.source.id))
      )
        throw new Error("Allow USB camera access to read its modes.")
      const modes = config.modes.length
        ? config.modes
        : orderCameraModes(await cameraRuntime.getCameraModes(config.source.id))
      if (!modes.length)
        throw new Error("This camera did not report a usable video mode.")
      const mode = config.mode ? resolveCameraMode(config.mode, modes) : null
      updateConfig(role, { modes, mode: mode ?? preferredCameraMode(modes) })
      setPicker(null)
      setModePicker(role)
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not load camera modes.",
      )
    } finally {
      setBusy(false)
    }
  }
  const connect = async () => {
    setBusy(true)
    setError("")
    try {
      const selected = roles.map((role) => {
        const config = configsRef.current[role]

        if (config.kind === "stream") return createStreamSource(config.url)
        if (!config.source) throw Error("Select a camera for " + labels[role])
        return { ...config.source, selectedMode: config.mode ?? undefined }
      })
      for (const [index, first] of selected.entries())
        for (const second of selected.slice(index + 1)) {
          const result = await cameraRuntime.canOpenPair(first!, second!)
          if (!result.supported)
            throw new Error(
              result.reason ?? "These cameras cannot be opened together.",
            )
        }

      for (const source of selected) {
        if (!(await cameraRuntime.requestPermission(source.id)))
          throw new Error(`Allow camera access for ${source.label}.`)
        if (source.kind !== "stream" && source.selectedMode) {
          const modes = await cameraRuntime.getCameraModes(source.id)
          const resolved = resolveCameraMode(source.selectedMode, modes)
          if (!resolved)
            throw new Error(
              `The saved mode for ${source.label} is no longer supported. Choose another mode.`,
            )
          source.selectedMode = resolved
        }
      }
      resetEyeModels(["eye", "eye2"])

      await cameraRuntime.openPair({
        eye: selected[0]!,
        scene: selected.at(-1)!,
        eye2: mode === "both" ? selected[1] : undefined,
      })
      // Drop any in-flight frames from the previous cameras after native reopening.
      resetEyeModels(["eye", "eye2"])
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not open cameras.",
      )
    } finally {
      setBusy(false)
    }
  }
  const disconnect = async () => {
    setBusy(true)
    try {
      await cameraRuntime.close()
      setStatuses(emptyStatus)
      reset()
      eyes.current = {}
      cards.current = {}
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not close cameras.",
      )
    } finally {
      setBusy(false)
    }
  }

  const chosen = picker ? configs[picker] : null
  const modeConfig = modePicker ? configs[modePicker] : null
  const live = roles.every((role) => statuses[role] === "live")
  const connected = roles.some(
    (role) => statuses[role] === "live" || statuses[role] === "connecting",
  )
  const locked = eyeRoles.every((role) => settings[role].locked)
  const matches =
    !rig ||
    (sceneDimensions.width === rig.lenses.scene.width &&
      sceneDimensions.height === rig.lenses.scene.height &&
      eyeRoles.every((role) => {
        const lens = rig.lenses[sideFor(mode, role)]
        const eye = observations[role]
        return !eye || (lens?.width === eye.width && lens.height === eye.height)
      }))
  const { checking, allowDepth, allowPlane, canVerify } = options
  const gaze = prediction?.pixel
  async function capture(role: SceneCardRole): Promise<Card> {
    if (role === "scene") return cameraRuntime.captureSceneCard()
    const card = cards.current[role]
    if (!card || Date.now() - card.at > 250)
      throw Error("Wait for a fresh " + role + " camera frame.")
    return card
  }
  async function calibrate() {
    if (!rig) return
    setBusy(true)
    setError("")
    try {
      const saved = await verify()
      if (saved) setRig(saved)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Calibration failed.")
    } finally {
      setBusy(false)
    }
  }
  const details = rig && verified ? depthDetails(rig) : ""
  const checked =
    rig && rig.worstDegrees != null
      ? projectionLabel(rig) + " · Worst check " + checkSummary(rig)
      : ""
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Button title="‹ Rigs" onPress={onBack} disabled={busy} />
        <Text style={styles.title}>
          {rig?.name ?? "New rig"} · {mode}
        </Text>
      </View>
      <ScrollView
        removeClippedSubviews={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        <Button
          title="3D assembly"
          onPress={() =>
            Linking.openURL(
              guideLink(
                site + "/calibration/assembly.html",
                mode,
                "dark",
                !!rig,
              ),
            ).catch(() => setError("Could not open guide."))
          }
        />
        <Pressable
          style={[
            styles.scene,
            { aspectRatio: sceneDimensions.width / sceneDimensions.height },
          ]}
          onLayout={(event) => setSceneSize(event.nativeEvent.layout)}
          disabled={
            !rig ||
            busy ||
            !live ||
            !matches ||
            !locked ||
            verified ||
            frozen ||
            holds.length >= 16
          }
          onPress={({ nativeEvent }) =>
            tap([
              sensorPixel(
                nativeEvent.locationX,
                sceneSize.width,
                sceneDimensions.width,
              ),
              sensorPixel(
                nativeEvent.locationY,
                sceneSize.height,
                sceneDimensions.height,
              ),
            ])
          }
        >
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <CameraPreview role="scene" style={StyleSheet.absoluteFill} />
          </View>
          {gaze && (
            <View
              pointerEvents="none"
              style={[
                styles.dot,
                {
                  left:
                    previewPixel(
                      gaze[0],
                      sceneSize.width,
                      sceneDimensions.width,
                    ) - 7,
                  top:
                    previewPixel(
                      gaze[1],
                      sceneSize.height,
                      sceneDimensions.height,
                    ) - 7,
                },
              ]}
            />
          )}
        </Pressable>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {rig && live && !matches && (
          <Text style={styles.error}>
            Use the same camera resolutions as the saved rig.
          </Text>
        )}
        {rig && live && matches && (
          <View style={styles.card}>
            {!locked && (
              <RigHint
                label="Look around, then lock each eye"
                text={rigHelp.lock}
              />
            )}
            {locked && !verified && (
              <>
                <RigHint
                  label="Tap a target and hold still"
                  text={checking ? rigHelp.check : rigHelp.targets}
                />
                {rig.ready && !holds.length && (
                  <Button
                    title={checking ? "New fit" : "Use saved fit"}
                    disabled={busy || frozen}
                    onPress={() => {
                      setError("")
                      switchFit()
                    }}
                  />
                )}
                {(allowDepth || allowPlane) && !frozen && (
                  <>
                    <RigHint
                      label={options.distanceLabel}
                      text={allowPlane ? rigHelp.mono : rigHelp.depth}
                    />
                    <TextInput
                      accessibilityLabel={options.distanceLabel}
                      placeholder={options.placeholder}
                      placeholderTextColor={colors.muted}
                      style={styles.input}
                      value={depth}
                      onChangeText={setDepth}
                      keyboardType="numeric"
                    />
                  </>
                )}
                <Text style={styles.caption}>
                  {capturing ? "Hold steady…" : holds.length + " targets saved"}
                </Text>
                {capturing && <Button title="Cancel hold" onPress={stop} />}
                {holds.length > 0 && (
                  <Button
                    disabled={busy || frozen}
                    title="Undo target"
                    onPress={undo}
                  />
                )}
                <Button
                  title={checking ? "Check saved fit" : "Verify and save"}
                  disabled={busy || frozen || !locked || !canVerify}
                  onPress={calibrate}
                />
              </>
            )}
            {details && <RigHint label={checked} text={details} />}
            {!!checked && !details && (
              <Text style={styles.caption}>{checked}</Text>
            )}
            {rig.ready && verified && (
              <Button
                disabled={
                  !tracking && (busy || !verified || !locked || capturing)
                }
                title={tracking ? "Stop tracking" : "Start tracking"}
                onPress={tracking ? stop : start}
              />
            )}
            {verified && !tracking && (
              <Button
                title="Check again"
                onPress={() => {
                  setError("")
                  reset()
                }}
              />
            )}
            {tracking && (
              <Text style={styles.caption}>
                {prediction?.reason ??
                  (prediction ? "Tracking" : "Waiting for both views…")}
              </Text>
            )}
            {prediction?.depthMm != null && (
              <Text style={styles.body}>
                Depth ≈{Math.round(prediction.depthMm)} mm
              </Text>
            )}
          </View>
        )}
        <View style={styles.eyes}>
          {eyeRoles.map((role) => {
            const observed = observations[role]
            const size = eyeSizes[role]
            const orientation = settings[role].transform
            const canEdit = !frozen && !busy && !settings[role].locked
            const editing = canEdit && editingEye === role
            const width =
              observed?.width ?? (orientation.rotation % 180 ? 480 : 640)
            const height =
              observed?.height ?? (orientation.rotation % 180 ? 640 : 480)
            const outputWidth = Math.min(
              size.width,
              (size.height * width) / height,
            )
            const outputHeight = (outputWidth * height) / width
            const inputWidth =
              orientation.rotation % 180 ? outputHeight : outputWidth
            const inputHeight =
              orientation.rotation % 180 ? outputWidth : outputHeight
            return (
              <View key={role} style={styles.eyeColumn}>
                <Text style={styles.caption}>
                  {labels[role]} · {statuses[role]}
                </Text>
                <View
                  style={styles.eyePreview}
                  onLayout={(event) =>
                    setEyeSizes((current) => ({
                      ...current,
                      [role]: event.nativeEvent.layout,
                    }))
                  }
                >
                  <View
                    pointerEvents="none"
                    style={{
                      position: "absolute",
                      width: inputWidth,
                      height: inputHeight,
                      left: (size.width - inputWidth) / 2,
                      top: (size.height - inputHeight) / 2,
                    }}
                  >
                    <CameraPreview
                      role={role}
                      style={[
                        StyleSheet.absoluteFill,
                        {
                          transform: [
                            { scaleX: orientation.mirrorX ? -1 : 1 },
                            { scaleY: orientation.mirrorY ? -1 : 1 },
                            { rotate: `${orientation.rotation}deg` },
                          ],
                        },
                      ]}
                    />
                  </View>
                  <View
                    pointerEvents="box-none"
                    style={{
                      position: "absolute",
                      width: outputWidth,
                      height: outputHeight,
                      left: (size.width - outputWidth) / 2,
                      top: (size.height - outputHeight) / 2,
                    }}
                  >
                    <EyeTrackingOverlay
                      observation={observed}
                      width={width}
                      height={height}
                      showRegion={false}
                      showStatus={false}
                    />
                    {!settings[role].locked ? (
                      <EyeRegionEditor
                        region={settings[role].roi}
                        editing={editing}
                        frameWidth={width}
                        frameHeight={height}
                        previewWidth={outputWidth}
                        previewHeight={outputHeight}
                        onCommit={(roi) => changeEye(role, { roi })}
                      />
                    ) : null}
                  </View>
                  {!editing ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Choose ${labels[role]} camera`}
                      disabled={busy || connected || frozen}
                      onPress={() => setPicker(role)}
                      style={styles.sourceChip}
                    >
                      <Text numberOfLines={1} style={styles.sourceChipText}>
                        {configs[role].source?.label ??
                          (configs[role].url ? "MJPEG" : "Choose camera")}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                {rig && (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${editing ? "Finish editing" : "Edit"} ${labels[role].toLowerCase()} ROI`}
                      accessibilityState={{
                        selected: editing,
                        disabled: !canEdit,
                      }}
                      disabled={!canEdit}
                      onPress={() => setEditingEye(editing ? null : role)}
                      style={[
                        styles.action,
                        editing && styles.selected,
                        !canEdit && styles.disabled,
                      ]}
                    >
                      <Text style={styles.actionText}>
                        {editing ? "Done" : "Edit ROI"}
                      </Text>
                    </Pressable>
                    <View style={styles.inline}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Reset ${labels[role]} eye region`}
                        disabled={frozen || settings[role].locked}
                        style={styles.action}
                        onPress={() =>
                          changeEye(role, {
                            roi: { x: 0, y: 0, width, height },
                          })
                        }
                      >
                        <Text style={styles.actionText}>⛶</Text>
                      </Pressable>
                    </View>
                    <Pressable
                      disabled={
                        frozen ||
                        (!settings[role].locked &&
                          (!observed?.model?.ready ||
                            observed?.status !== "tracking"))
                      }
                      onPress={() => {
                        setEditingEye(null)
                        changeEye(
                          role,
                          { locked: !settings[role].locked },
                          settings[role].locked,
                        )
                      }}
                      style={[
                        styles.action,
                        (frozen ||
                          (!settings[role].locked &&
                            (!observed?.model?.ready ||
                              observed?.status !== "tracking"))) &&
                          styles.disabled,
                      ]}
                    >
                      <Text style={styles.actionText}>
                        {settings[role].locked ? "Unlock model" : "Lock model"}
                      </Text>
                    </Pressable>
                    <Text style={styles.caption}>
                      {observed?.model?.ready
                        ? "Model ready"
                        : `Model ${Math.round(observed?.model?.progress ?? 0)}%`}
                    </Text>
                    <View style={styles.inline}>
                      <Pressable
                        disabled={frozen}
                        style={styles.action}
                        onPress={() =>
                          changeEye(role, {
                            thresholdMode:
                              settings[role].thresholdMode === "auto"
                                ? "manual"
                                : "auto",
                          })
                        }
                      >
                        <Text style={styles.actionText}>
                          {settings[role].thresholdMode === "auto"
                            ? "Threshold · Auto"
                            : "Threshold · Manual"}
                        </Text>
                      </Pressable>
                      {settings[role].thresholdMode === "manual" ? (
                        <>
                          <Pressable
                            disabled={frozen}
                            style={styles.action}
                            onPress={() =>
                              changeEye(role, {
                                threshold: Math.max(
                                  0,
                                  settings[role].threshold - 5,
                                ),
                              })
                            }
                          >
                            <Text style={styles.actionText}>−</Text>
                          </Pressable>
                          <Text style={styles.caption}>
                            {settings[role].threshold}
                          </Text>
                          <Pressable
                            disabled={frozen}
                            style={styles.action}
                            onPress={() =>
                              changeEye(role, {
                                threshold: Math.min(
                                  255,
                                  settings[role].threshold + 5,
                                ),
                              })
                            }
                          >
                            <Text style={styles.actionText}>+</Text>
                          </Pressable>
                        </>
                      ) : null}
                    </View>
                    <View style={styles.inline}>
                      <Text style={styles.caption}>Radius mm</Text>
                      <TextInput
                        editable={!frozen}
                        keyboardType="decimal-pad"
                        defaultValue={String(settings[role].radius)}
                        key={`${role}-radius-${settings[role].radius}`}
                        onEndEditing={(event) => {
                          const value = Number(event.nativeEvent.text)
                          if (
                            value >= 8 &&
                            value <= 16 &&
                            value !== settings[role].radius
                          )
                            changeEye(role, { radius: value })
                        }}
                        style={styles.shortInput}
                      />
                    </View>
                  </>
                )}
              </View>
            )
          })}
        </View>
        <View style={styles.card}>
          {!connected &&
            roles.map((role) => (
              <Pressable
                key={role}
                onPress={() => setPicker(role)}
                disabled={busy || connected || frozen}
                style={styles.row}
              >
                <Text style={styles.rowName}>{labels[role]}</Text>
                <Text style={styles.link} numberOfLines={1}>
                  {configs[role].source?.label ??
                    (configs[role].kind === "stream" && configs[role].url
                      ? "MJPEG URL"
                      : "Choose")}
                </Text>
              </Pressable>
            ))}
          <Pressable
            disabled={busy || frozen}
            style={styles.primary}
            onPress={() => void (connected ? disconnect() : connect())}
          >
            {busy ? (
              <ActivityIndicator color="#09251b" />
            ) : (
              <Text style={styles.primaryText}>
                {connected ? "Disconnect cameras" : "Connect cameras"}
              </Text>
            )}
          </Pressable>
        </View>

        {!rig && (
          <RigSetup
            key={cameraRevision}
            mode={mode}
            client={client}
            live={live}
            capture={capture}
            saved={(value) => {
              cards.current = {}
              resetEyeModels(eyeRoles)
              setRig(value)
            }}
          />
        )}
      </ScrollView>
      <Modal
        visible={picker !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPicker(null)}
      >
        <View style={styles.scrim}>
          <View
            style={[
              styles.sheet,
              { paddingBottom: 20 + Math.max(insets?.bottom ?? 0, 24) },
            ]}
          >
            <Text style={styles.sheetTitle}>
              {picker ? labels[picker] : "Camera"}
            </Text>
            <View style={styles.inline}>
              {(["builtin", "uvc", "stream"] as CameraSourceKind[]).map(
                (kind) => (
                  <Pressable
                    key={kind}
                    style={[
                      styles.action,
                      chosen?.kind === kind && styles.selected,
                    ]}
                    onPress={() => {
                      if (picker)
                        updateConfig(picker, {
                          kind,
                          source: null,
                          modes: [],
                          mode: null,
                        })
                    }}
                  >
                    <Text style={styles.actionText}>{sourceLabels[kind]}</Text>
                  </Pressable>
                ),
              )}
            </View>
            {chosen?.kind === "stream" ? (
              <TextInput
                value={chosen.url}
                onChangeText={(url) => {
                  if (picker) updateConfig(picker, { url })
                }}
                autoCapitalize="none"
                keyboardType="url"
                placeholder="http://camera/stream"
                placeholderTextColor={colors.muted}
                style={styles.input}
              />
            ) : (
              <ScrollView style={styles.sourceList}>
                {sources
                  .filter((source) => source.kind === chosen?.kind)
                  .map((source) => (
                    <Pressable
                      key={source.id}
                      style={styles.row}
                      onPress={() => {
                        if (picker) void selectSource(picker, source)
                      }}
                    >
                      <Text style={styles.body}>{source.label}</Text>
                    </Pressable>
                  ))}
              </ScrollView>
            )}
            {picker && chosen?.mode ? (
              <Pressable
                style={styles.action}
                disabled={busy}
                onPress={() => void openModePicker(picker)}
              >
                <Text style={styles.actionText}>
                  {chosen.mode.width} × {chosen.mode.height} ·{" "}
                  {chosen.mode.fps.toFixed(1)} FPS · Change
                </Text>
              </Pressable>
            ) : null}
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <View style={styles.inline}>
              <Pressable
                style={styles.action}
                onPress={() => void refreshSources()}
              >
                <Text style={styles.actionText}>Refresh</Text>
              </Pressable>
              <Pressable style={styles.action} onPress={() => setPicker(null)}>
                <Text style={styles.actionText}>Done</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        visible={modePicker !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setModePicker(null)}
      >
        <View style={styles.scrim}>
          <View
            style={[
              styles.sheet,
              { paddingBottom: 20 + Math.max(insets?.bottom ?? 0, 24) },
            ]}
          >
            <ScrollView>
              {modePicker && modeConfig?.modes.length ? (
                <CameraModeSelector
                  modes={modeConfig.modes}
                  selected={modeConfig.mode}
                  onApply={(mode) => {
                    updateConfig(modePicker, { mode })
                    setModePicker(null)
                  }}
                />
              ) : null}
            </ScrollView>
            <Pressable
              style={styles.action}
              onPress={() => setModePicker(null)}
            >
              <Text style={styles.actionText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      {assetUri ? (
        <>
          <WebView
            ref={firstWorker}
            source={{ uri: assetUri }}
            style={styles.hidden}
            containerStyle={styles.hidden}
            onMessage={(event) => onWorkerMessage("eye", event)}
            allowFileAccess
            allowFileAccessFromFileURLs
            originWhitelist={["file://", "about:"]}
          />
          {mode === "both" && (
            <WebView
              ref={secondWorker}
              source={{ uri: assetUri }}
              style={styles.hidden}
              containerStyle={styles.hidden}
              onMessage={(event) => onWorkerMessage("eye2", event)}
              allowFileAccess
              allowFileAccessFromFileURLs
              originWhitelist={["file://", "about:"]}
            />
          )}
        </>
      ) : null}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  disabled: { opacity: 0.45 },
  sourceChip: {
    position: "absolute",
    top: 7,
    left: 7,
    right: 7,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: "#08110edd",
  },
  sourceChipText: { color: colors.text, fontSize: 10, fontWeight: "600" },
  safe: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: "row", alignItems: "center", gap: 16, padding: 16 },
  headerButton: { color: colors.text, fontSize: 30 },
  title: { flex: 1, color: colors.text, fontSize: 20, fontWeight: "700" },
  link: { color: colors.accent, maxWidth: "65%" },
  content: { padding: 16, gap: 14 },
  target: {
    position: "absolute",
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: "#ffca70",
  },
  scene: {
    width: "100%",
    backgroundColor: "#090d0b",
    overflow: "hidden",
    borderRadius: 14,
  },
  dot: {
    position: "absolute",
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.accent,
  },
  eyes: { flexDirection: "row", gap: 10 },
  eyeColumn: { flex: 1, gap: 6 },
  eyePreview: {
    aspectRatio: 4 / 3,
    backgroundColor: "#090d0b",
    overflow: "hidden",
    borderRadius: 10,
  },
  caption: { color: colors.muted, fontSize: 11 },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 14,
    gap: 10,
    backgroundColor: colors.surface,
  },
  section: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    gap: 12,
  },
  rowName: { color: colors.text },
  body: { color: colors.text, lineHeight: 20 },
  error: { color: colors.danger },
  inline: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  action: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
  },
  selected: { borderColor: colors.accent },
  actionText: { color: colors.text, fontSize: 12, fontWeight: "600" },
  primary: {
    backgroundColor: colors.accent,
    borderRadius: 9,
    padding: 12,
    alignItems: "center",
  },
  primaryText: { color: "#09251b", fontWeight: "700" },
  scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "#000a" },
  sheet: {
    maxHeight: "80%",
    backgroundColor: colors.surface,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 20,
    gap: 12,
  },
  sheetTitle: { color: colors.text, fontSize: 20, fontWeight: "700" },
  sourceList: { maxHeight: 260, flexGrow: 0 },
  shortInput: {
    minWidth: 55,
    color: colors.text,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 6,
    padding: 5,
  },
  input: {
    color: colors.text,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 10,
  },
  hidden: { position: "absolute", width: 1, height: 1, opacity: 0 },
})
