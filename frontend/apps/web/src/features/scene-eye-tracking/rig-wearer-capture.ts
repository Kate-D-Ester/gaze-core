import { MAX_FRAME_AGE_MS } from "./calibration"
import type { RigBoard, RigLens } from "./rig-vision.types"
import {
  isNewWearerFrame,
  MAX_WEARER_GAP_MS,
  advanceWearerHold,
} from "./rig-wearer"
import type {
  RigWearerSample,
  RigWearerSnapshot,
  WearerDot,
  WearerFrameStamp,
} from "./rig-wearer.types"

const captureClock = {
  now: () => performance.now(),
  wait: (milliseconds: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, milliseconds)),
}

export async function collectWearerHold(
  read: () => RigWearerSnapshot | null,
  board: RigBoard | WearerDot,
  lens: RigLens,
  previous: WearerFrameStamp | null,
  signal: AbortSignal,
  status: (message: string) => void,
  widthMm = 0,
  clock = captureClock
): Promise<RigWearerSample[]> {
  const screen = typeof board === "string"
  status(
    screen
      ? "Keep looking at the red dot."
      : "Look at the red dot. Capture starts in two seconds."
  )
  const { detectRigBoard, locateRigTarget } = await import("./rig-vision")
  const { locateScreenDot } = await import("./rig-screen-card")
  if (!screen) {
    await clock.wait(2000)
  } else if (board === "wearer-second") {
    await clock.wait(900)
  }
  const start = clock.now()
  const deadline = start + 10000
  const samples: RigWearerSample[] = []
  let last = previous
  let hint =
    "Waiting for synchronized frames. Keep both eyes tracked and the card visible."
  while (clock.now() < deadline) {
    signal.throwIfAborted()
    const frame = read()
    const sampledAt = clock.now()
    if (
      frame &&
      Math.min(frame.sceneTimestamp, ...frame.eyeTimestamps) >= start &&
      isNewWearerFrame(frame, last, sampledAt)
    ) {
      const { image, rays, sceneTimestamp, eyeTimestamps, sceneId, eyeIds } =
        frame
      last = { sceneTimestamp, eyeTimestamps, sceneId, eyeIds }
      // Fit only a continuous fixation. A failed detection breaks the hold.
      try {
        const target = screen
          ? await locateScreenDot(image, lens, board, widthMm)
          : await locateRigTarget(
              await detectRigBoard(image, board),
              board,
              lens
            )
        signal.throwIfAborted()
        if (clock.now() >= deadline) {
          break
        }
        const state = advanceWearerHold(samples, {
          ...last,
          sampledAt,
          rays,
          target,
          ...(screen && !widthMm && { directionOnly: true }),
        })
        if (state === "steady") {
          return samples
        }
        if (state === "gap") {
          hint = `Camera gap over ${MAX_WEARER_GAP_MS} ms. Raise the slowest camera's frame rate or reduce delays.`
        } else if (state === "moving") {
          hint =
            "Eyes moved or the pupil image is unstable. Keep fixating the dot."
        } else {
          hint = "Keep looking at the red dot."
        }
      } catch (e) {
        signal.throwIfAborted()
        samples.length = 0
        hint =
          e instanceof Error
            ? e.message
            : "Bring the measured card into clear view."
      }
    } else if (
      samples.length &&
      // A frame captured in time can still be in transit. The gap is checked
      // on capture timestamps above and the age of each arriving image is bounded.
      sampledAt - samples[samples.length - 1].sceneTimestamp >
        MAX_WEARER_GAP_MS + MAX_FRAME_AGE_MS
    ) {
      samples.length = 0
      hint = "Tracking paused. Keep the card visible and both eyes tracked."
    }
    status(hint)
    // Target a polling interval rather than stacking it on top of card processing.
    await clock.wait(Math.max(1, 65 - (clock.now() - sampledAt)))
  }
  throw new Error(`Capture timed out. ${hint} Retry this dot when ready.`)
}
