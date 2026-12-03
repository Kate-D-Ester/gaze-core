import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { RemoteMode, RemoteSettings } from "./remote-eye-tracking.types"
import { RemoteSession, type SessionState } from "./session"
import {
  WEBCAM_POSITIONS,
  WEBCAM_TILTS,
  type WebcamPlacement,
} from "./remote-eye-tracking.types"
const UNKNOWN_PLACEMENT: WebcamPlacement = {
  position: "unspecified",
  tilt: "unspecified",
}

export function useWebcamPlacement(cameraIdentity: string) {
  const key = cameraIdentity
    ? `gazecore.webcam-placement.v1.${cameraIdentity}`
    : ""
  const saved = useMemo(() => {
    try {
      if (key) {
        const value = JSON.parse(
          globalThis.localStorage?.getItem(key) ?? "null"
        )
        if (
          value &&
          Object.hasOwn(WEBCAM_POSITIONS, value.position) &&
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
  }, [key])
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
  return { placement, setPlacement }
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
    const hide = () => {
      if (document.hidden) {
        session.stop()
      }
    }
    document.addEventListener("visibilitychange", hide)
    return () => {
      document.removeEventListener("visibilitychange", hide)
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
