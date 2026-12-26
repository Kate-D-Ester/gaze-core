import type { RigBoard, RigLens } from "./rig-vision.types"
import {
  isNewWearerFrame,
  MAX_WEARER_GAP_MS,
  MIN_WEARER_HOLD_MS,
  MIN_WEARER_SAMPLES,
} from "./rig-wearer"
import type {
  RigWearerSample,
  RigWearerSnapshot,
  WearerDot,
  WearerFrameStamp,
} from "./rig-wearer.types"

const wait = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

export async function collectWearerHold(
  read: () => RigWearerSnapshot | null,
  board: RigBoard | WearerDot,
  lens: RigLens,
  previous: WearerFrameStamp | null,
  signal: AbortSignal,
  status: (message: string) => void,
  widthMm = 0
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
    await wait(2000)
  } else if (board === "wearer-second") {
    await wait(900)
  }
  const start = performance.now()
  const deadline = performance.now() + 10000
  const samples: RigWearerSample[] = []
  let last = previous
  let hint =
    "Waiting for synchronized frames. Keep both eyes tracked and the card visible."
  while (performance.now() < deadline) {
    signal.throwIfAborted()
    const frame = read()
    const sampledAt = performance.now()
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
        if (performance.now() >= deadline) {
          break
        }
        const prior = samples.at(-1)
        if (
          prior &&
          sceneTimestamp - prior.sceneTimestamp > MAX_WEARER_GAP_MS
        ) {
          samples.length = 0
        }
        samples.push({
          ...last,
          sampledAt,
          rays,
          target,
          ...(screen && !widthMm && { directionOnly: true }),
        })
        const duration = sceneTimestamp - samples[0].sceneTimestamp
        if (
          samples.length >= MIN_WEARER_SAMPLES &&
          duration >= MIN_WEARER_HOLD_MS
        ) {
          return samples
        }
        hint = "Keep looking at the red dot."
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
      sampledAt - samples[samples.length - 1].sceneTimestamp > MAX_WEARER_GAP_MS
    ) {
      samples.length = 0
      hint = "Tracking paused. Keep the card visible and both eyes tracked."
    }
    status(hint)
    await wait(65)
  }
  throw new Error(`Capture timed out. ${hint} Retry this dot when ready.`)
}
