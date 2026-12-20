import { accountKey } from "./account-storage"
import { preview } from "./preview"
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import type {
  DesktopFrame,
  Point,
  RemoteMode,
  RemoteSettings,
  ViewportProjection,
} from "./remote-eye-tracking.types"
import { RemoteSession, type SessionState } from "./session"
import {
  PHONE_CAMERA_POSITIONS,
  WEBCAM_POSITIONS,
  WEBCAM_TILTS,
  type WebcamPlacement,
} from "./remote-eye-tracking.types"
const UNKNOWN_PLACEMENT: WebcamPlacement = {
  position: "unspecified",
  tilt: "unspecified",
}

export function desktopFrame(): DesktopFrame | null {
  const {
    screenX,
    screenY,
    outerWidth,
    outerHeight,
    innerWidth,
    innerHeight,
    devicePixelRatio,
    screen,
  } = window
  const border = (outerWidth - innerWidth) / 2
  if (
    !screen?.width ||
    !screen.height ||
    !(
      innerWidth > 0 &&
      innerHeight > 0 &&
      border >= 0 &&
      border <= 24 &&
      outerHeight >= innerHeight &&
      devicePixelRatio > 0
    ) ||
    !Number.isFinite(screenX + screenY + outerHeight)
  ) {
    return null
  }
  return {
    left: screenX + border,
    top: screenY + Math.max(0, outerHeight - innerHeight - border),
    width: innerWidth,
    height: innerHeight,
    ratio: devicePixelRatio,
    screenWidth: screen.width,
    screenHeight: screen.height,
  }
}

export function desktopProjection(
  anchor: DesktopFrame | null,
  current: DesktopFrame | null,
  allowDisjoint = false
): ViewportProjection | null {
  if (
    !anchor ||
    !current ||
    anchor.screenWidth !== current.screenWidth ||
    anchor.screenHeight !== current.screenHeight ||
    anchor.ratio !== current.ratio
  ) {
    return null
  }
  const dx = anchor.left - current.left
  const dy = anchor.top - current.top
  if (
    !allowDisjoint &&
    (dx >= current.width ||
      dx <= -anchor.width ||
      dy >= current.height ||
      dy <= -anchor.height)
  ) {
    return null
  }
  const scale: Point = [
    anchor.width / current.width,
    anchor.height / current.height,
  ]
  const shift: Point = [dx / current.width, dy / current.height]
  return {
    scale,
    shift,
    changed:
      dx !== 0 ||
      dy !== 0 ||
      anchor.width !== current.width ||
      anchor.height !== current.height,
  }
}

export function useDesktopFrame(enabled: boolean) {
  const [frame, setFrame] = useState(desktopFrame)
  useEffect(() => {
    if (!enabled) {
      return
    }
    const sync = () => {
      if (document.hidden) {
        return
      }
      const next = desktopFrame()
      setFrame((previous) =>
        JSON.stringify(previous) === JSON.stringify(next) ? previous : next
      )
    }
    sync()
    const timer = window.setInterval(sync, 500)
    window.addEventListener("resize", sync)
    document.addEventListener("visibilitychange", sync)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener("resize", sync)
      document.removeEventListener("visibilitychange", sync)
    }
  }, [enabled])
  return frame
}

function readPhoneRotation(): number | null {
  const angle =
    window.screen?.orientation?.angle ?? Reflect.get(window, "orientation")
  return typeof angle === "number" && Number.isFinite(angle)
    ? ((angle % 360) + 360) % 360
    : null
}

const noRotation = () => null

export function usePhoneRotation(enabled: boolean, onRotate: () => void) {
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!enabled) {
        return () => {}
      }
      let previous = readPhoneRotation()
      const changed = () => {
        const current = readPhoneRotation()
        if (previous === current) {
          return
        }
        previous = current
        onRotate()
        notify()
      }
      const orientation = window.screen?.orientation
      orientation?.addEventListener?.("change", changed)
      window.addEventListener("orientationchange", changed)
      window.addEventListener("resize", changed)
      document.addEventListener("visibilitychange", changed)
      return () => {
        orientation?.removeEventListener?.("change", changed)
        window.removeEventListener("orientationchange", changed)
        window.removeEventListener("resize", changed)
        document.removeEventListener("visibilitychange", changed)
      }
    },
    [enabled, onRotate]
  )
  return useSyncExternalStore(
    subscribe,
    enabled ? readPhoneRotation : noRotation,
    noRotation
  )
}

export function useWebcamPlacement(
  cameraIdentity: string,
  phoneRotation?: number | null
) {
  const mobile = phoneRotation !== undefined
  const positions = mobile ? PHONE_CAMERA_POSITIONS : WEBCAM_POSITIONS
  const suffix = mobile ? `.mobile.${phoneRotation ?? "unknown"}` : ""
  const key = cameraIdentity
    ? accountKey(
        `gazecore.webcam-placement.v1.${cameraIdentity}${suffix}`,
        preview()?.account?.id
      )
    : ""
  const saved = useMemo(() => {
    try {
      if (key) {
        const value = JSON.parse(
          globalThis.localStorage?.getItem(key) ?? "null"
        )
        if (
          value &&
          Object.hasOwn(positions, value.position) &&
          Object.hasOwn(WEBCAM_TILTS, value.tilt)
        ) {
          return {
            position: value.position,
            tilt: value.tilt,
          } as WebcamPlacement
        }
      }
    } catch {
      // An unavailable preference store does not prevent calibration.
    }
    return UNKNOWN_PLACEMENT
  }, [key, positions])
  const [selection, setSelection] = useState({ key, value: saved })
  const placement = selection.key === key ? selection.value : saved
  function setPlacement(value: WebcamPlacement) {
    setSelection({ key, value })
    try {
      if (key) {
        globalThis.localStorage?.setItem(key, JSON.stringify(value))
      }
    } catch {
      // The selection remains available for this session.
    }
  }
  return { placement, positions, setPlacement }
}

export function useRemoteTracker(
  settings: RemoteSettings,
  onInterruption?: () => void,
  onPresenceBreak?: () => void
) {
  const interruption = useRef(onInterruption)
  const presenceBreak = useRef(onPresenceBreak)
  useEffect(() => {
    interruption.current = onInterruption
    presenceBreak.current = onPresenceBreak
  }, [onInterruption, onPresenceBreak])
  const videoRef = useRef<HTMLVideoElement>(null)
  const sessionRef = useRef<RemoteSession | null>(null)
  const latest = useRef<SessionState["observation"]>(null)
  const [state, setState] = useState<SessionState>({
    status: "idle",
    error: "",
    devices: [],
    cameraAccess: "idle",
    cameraError: "",
    observation: null,
    webcamTrackingEpoch: 0,
    webcamPresenceEpoch: 0,
    fps: 0,
    source: null,
    sourceName: "",
  })
  useEffect(() => {
    const video = videoRef.current
    if (!video) {
      return
    }
    let previousStatus: SessionState["status"] = "idle"
    let previousPresenceEpoch = 0
    const session = new RemoteSession(video, (value) => {
      latest.current = value.observation
      if (value.webcamPresenceEpoch > previousPresenceEpoch) {
        presenceBreak.current?.()
      }
      previousPresenceEpoch = value.webcamPresenceEpoch
      if (
        value.status === "error" ||
        (value.status === "idle" && previousStatus !== "idle")
      ) {
        interruption.current?.()
      }
      previousStatus = value.status
      setState(value)
    })
    sessionRef.current = session
    const visibility = () =>
      session.setCameraHidden(!preview()?.desktop && document.hidden)
    const leave = () => session.stop()
    document.addEventListener("visibilitychange", visibility)
    window.addEventListener("pagehide", leave)
    return () => {
      document.removeEventListener("visibilitychange", visibility)
      window.removeEventListener("pagehide", leave)
      session.dispose()
      sessionRef.current = null
    }
  }, [])
  useEffect(() => {
    sessionRef.current?.setSettings(settings)
  }, [settings])
  const start = useCallback(
    (mode: RemoteMode, deviceId?: string) =>
      sessionRef.current?.start(mode, deviceId),
    []
  )
  const startVideo = useCallback(
    (mode: RemoteMode, file: File) =>
      sessionRef.current?.startVideo(mode, file),
    []
  )
  const stop = useCallback(() => sessionRef.current?.stop(), [])
  const requestCameraAccess = useCallback(
    () => sessionRef.current?.requestCameraAccess(),
    []
  )
  const refreshDevices = useCallback(
    () => sessionRef.current?.refreshDevices(),
    []
  )
  return {
    state,
    videoRef,
    latest,
    start,
    startVideo,
    stop,
    requestCameraAccess,
    refreshDevices,
  }
}
