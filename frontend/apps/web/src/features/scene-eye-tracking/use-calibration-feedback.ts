import { useCallback, useEffect, useRef, useState } from "react"
import { MAX_FRAME_AGE_MS, sceneRegion, sceneRegionLabel } from "./calibration"
import type { SceneSession } from "./scene-session"
import type { SceneSessionSnapshot } from "./scene-session.types"
import type { CalibrationHold, CollectionResult } from "./scene.types"
import type { Cue } from "./use-calibration-feedback.types"
const CUES = {
  locked: [[520, 0, 0.1]],
  lost: [[140, 0, 0.18]],
  saved: [
    [880, 0, 0.08],
    [1320, 0.12, 0.1],
  ],
} satisfies Record<Cue, number[][]>
function createTone(audio: AudioContext, frequency: number, volume: number) {
  const tone = audio.createOscillator()
  const gain = audio.createGain()
  tone.frequency.value = frequency
  gain.gain.setValueAtTime(0, audio.currentTime)
  gain.gain.linearRampToValueAtTime(volume, audio.currentTime + 0.01)
  tone.connect(gain)
  gain.connect(audio.destination)
  tone.onended = () => {
    tone.disconnect()
    gain.disconnect()
  }
  return { tone, gain }
}
function playCue(audio: AudioContext, cue: Cue) {
  for (const [frequency, delay, duration] of CUES[cue]) {
    const { tone, gain } = createTone(audio, frequency, 0.1)
    const start = audio.currentTime + delay
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(0.1, start + 0.01)
    gain.gain.linearRampToValueAtTime(0, start + duration)
    tone.start(start)
    tone.stop(start + duration + 0.01)
  }
}
const SOUND_KEY = "gaze-core.scene.point-sound"
export function calibrationGuidance(
  state: SceneSessionSnapshot
): string | null {
  if (!state.capture || state.method !== "hand") {
    return null
  }
  if (state.depthSweep === "ready") {
    return "Center saved. Press Space for the depth sweep, or choose Continue at one distance."
  }
  if (state.depthSweep === "recording") {
    if (state.depthSweepReady) {
      return "Ready to finish. Press Space to save the depth sweep."
    }
    if (state.depthSweepFinishRequested) {
      return "Finish requested. Keep looking at your fingertip and moving it until you hear the save tone."
    }
    return "Move your fingertip slowly closer and farther while looking at it. Press Space to finish when ready."
  }
  const collection = state.collection
  if (!collection?.target || collection.armed) {
    return null
  }
  const pointIndex = state.fitFailure?.retryIndex ?? collection.holds.length
  const region = sceneRegionLabel(sceneRegion(collection.target))
  if (state.fixedDistance && state.capture === "calibration") {
    const distance = pointIndex === 0 ? "your working distance" : "the same distance"
    return `Point ${pointIndex + 1}. ${region} of the camera view. Look at your fingertip at ${distance} and hold for the tone.`
  }
  let distance = ""
  if (state.binocular) {
    if (state.fixedDistance) {
      distance = " At the same distance as the center point."
    } else if (state.capture === "calibration") {
      distance =
        pointIndex === 0
          ? " At your usual working distance."
          : ` At the ${pointIndex % 2 ? "farther" : "closer"} distance.`
    }
  }
  return `${state.capture === "validation" ? "Accuracy check" : "Point"} ${pointIndex + 1}. ${region} of the camera view.${distance} Look at your physical fingertip, press Space, and hold for the tone.`
}
export function useCalibrationFeedback(session: SceneSession) {
  const [enabled, setEnabled] = useState(() => {
    try {
      return localStorage.getItem(SOUND_KEY) !== "off"
    } catch {
      return true
    }
  })
  const context = useRef<AudioContext | null>(null)
  const lastSaved = useRef<CalibrationHold | null>(null)
  const previous = useRef<CollectionResult | null>(null)
  const progressTone = useRef<ReturnType<typeof createTone> | null>(null)
  const deadline = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastBuzz = useRef(-Infinity)
  const speechReady = useRef(false)
  const lastGuidance = useRef<string | null>(null)
  const speech = useRef<SpeechSynthesisUtterance | null>(null)
  const previousDepth = useRef<SceneSessionSnapshot["depthSweep"]>(null)
  const previousDepthSamples = useRef(0)
  const stopSpeech = useCallback(() => {
    if (speech.current && typeof speechSynthesis !== "undefined") {
      try {
        speechSynthesis.cancel()
      } catch {
        // A failed speech service must not interrupt capture or cleanup.
      }
    }
    speech.current = null
  }, [])
  const stopProgress = useCallback(() => {
    if (deadline.current) {
      clearTimeout(deadline.current)
    }
    deadline.current = null
    const current = progressTone.current
    const audio = context.current
    progressTone.current = null
    if (!current || !audio) {
      return
    }
    try {
      current.gain.gain.cancelScheduledValues(audio.currentTime)
      current.gain.gain.setValueAtTime(0.04, audio.currentTime)
      current.gain.gain.linearRampToValueAtTime(0, audio.currentTime + 0.02)
      current.tone.stop(audio.currentTime + 0.03)
    } catch {
      /* A disconnected audio device cannot interrupt collection. */
    }
  }, [])
  // Unlock audio from a click/Space gesture, never by requesting a permission.
  const unlockAudio = useCallback(() => {
    try {
      context.current ??= new AudioContext()
      void context.current.resume().catch(() => {})
    } catch {
      /* Audio is optional; capture remains available. */
    }
  }, [])
  const prepare = useCallback(() => {
    if (enabled) {
      speechReady.current = true
      unlockAudio()
    }
  }, [enabled, unlockAudio])
  useEffect(
    () =>
      session.subscribe(() => {
        const state = session.getSnapshot()
        const collection = state.collection
        const before = previous.current
        const beforeDepth = previousDepth.current
        const beforeDepthSamples = previousDepthSamples.current
        previousDepth.current = state.depthSweep
        previousDepthSamples.current = state.depthSweepSamples ?? 0
        previous.current = collection
        const guidance = calibrationGuidance(state)
        if (!state.capture) {
          lastGuidance.current = null
          stopSpeech()
        } else if (
          enabled &&
          speechReady.current &&
          guidance &&
          guidance !== lastGuidance.current
        ) {
          lastGuidance.current = guidance
          try {
            if (
              typeof speechSynthesis !== "undefined" &&
              typeof SpeechSynthesisUtterance !== "undefined"
            ) {
              stopSpeech()
              const utterance = new SpeechSynthesisUtterance(guidance)
              utterance.rate = 1.05
              speech.current = utterance
              speechSynthesis.speak(utterance)
            }
          } catch {
            // Spoken guidance is optional; the capture tones and Space still work.
          }
        }
        if (!collection) {
          stopProgress()
          return
        }
        const saved = collection?.holds.at(-1)
        const audio = context.current
        const canPlay = enabled && audio?.state === "running"
        const buzz = () => {
          if (!canPlay || performance.now() - lastBuzz.current < 1000) {
            return
          }
          lastBuzz.current = performance.now()
          playCue(audio, "lost")
        }
        let cue: Cue | null = null
        const depthRecording = state.depthSweep === "recording"
        const capturing =
          depthRecording ||
          (!state.depthSweep && collection.status === "capturing")
        const samples = depthRecording
          ? (state.depthSweepSamples ?? 0)
          : collection.samples
        const beforeSamples = depthRecording
          ? beforeDepthSamples
          : (before?.samples ?? 0)
        if (
          beforeDepth === "recording" &&
          !state.depthSweep &&
          !state.fixedDistance &&
          state.capture
        ) {
          cue = "saved"
        } else if (
          collection.status === "saved" &&
          saved &&
          saved !== lastSaved.current
        ) {
          lastSaved.current = saved
          cue = "saved"
        } else if (capturing && samples > 0) {
          if (beforeSamples === 0) {
            cue = "locked"
          }
        }
        try {
          if (!capturing || !canPlay) {
            stopProgress()
            if (
              collection.armed &&
              before?.armed &&
              ((collection.status === "paused" && before.status !== "paused") ||
                (before.status === "capturing" &&
                  collection.status === "settling"))
            ) {
              buzz()
            }
          } else if (samples > beforeSamples) {
            if (!progressTone.current) {
              progressTone.current = createTone(audio, 660, 0.04)
              progressTone.current.tone.start()
            }
            if (deadline.current) {
              clearTimeout(deadline.current)
            }
            // Renew only from new paired samples. Repaints cannot sustain sound.
            deadline.current = setTimeout(() => {
              stopProgress()
              if (
                session.getSnapshot().collection?.armed ||
                session.getSnapshot().depthSweep === "recording"
              ) {
                try {
                  buzz()
                } catch {
                  /* Optional audio. */
                }
              }
            }, MAX_FRAME_AGE_MS)
          }
          if (cue && canPlay) {
            playCue(audio, cue)
          }
        } catch {
          /* A failed audio device must never interrupt collection. */
        }
      }),
    [enabled, session, stopProgress, stopSpeech]
  )
  useEffect(() => {
    if (!enabled) {
      stopProgress()
      stopSpeech()
    }
  }, [enabled, stopProgress, stopSpeech])
  useEffect(
    () => () => {
      stopProgress()
      stopSpeech()
      void context.current?.close().catch(() => {})
    },
    [stopProgress, stopSpeech]
  )
  const toggle = () => {
    const next = !enabled
    if (next) {
      speechReady.current = true
      unlockAudio()
    } else {
      stopProgress()
      stopSpeech()
    }
    setEnabled(next)
    try {
      localStorage.setItem(SOUND_KEY, next ? "on" : "off")
    } catch {
      /* Preference storage is optional. */
    }
  }
  return { enabled, prepare, toggle }
}
