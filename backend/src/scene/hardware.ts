import type {
  Cameras,
  EyeSide,
  SceneSetup,
} from "../../../frontend/apps/web/src/features/scene-rig/scene.types"
import {
  fitRigAlignment,
  fitRigLens,
  type RigBoard,
  type RigLens,
  type RigRole,
} from "../../../frontend/apps/web/src/features/scene-eye-tracking/rig-vision"
import { validateView } from "../../../frontend/apps/web/src/features/scene-eye-tracking/rig-vision-cv"
import { wireFixtureFaces } from "../../../frontend/apps/web/src/features/scene-eye-tracking/rig-setup-measurements"
import type { Hardware } from "./solve"

function validateHolds(
  input: SceneSetup,
  roles: RigRole[],
  boards: Cameras<RigBoard>
) {
  if (input.holds.length < 4)
    throw new Error("Capture at least four synchronized fixture views.")
  const previous = new Map<RigRole, number>()
  for (const hold of input.holds) {
    const times = roles.map((role) => {
      const view = hold[role]
      const reference = input.views[role]?.[0]
      if (!view || !reference) throw new Error(`Missing ${role} camera views.`)
      if (
        !Number.isFinite(view.time) ||
        view.time <= (previous.get(role) ?? -Infinity)
      ) {
        throw new Error(`Use increasing timestamps for the ${role} camera.`)
      }
      previous.set(role, view.time)
      if (view.width !== reference.width || view.height !== reference.height) {
        throw new Error(
          `Keep the ${role} camera resolution fixed throughout calibration.`
        )
      }
      validateView(view, boards[role]!)
      return view.time
    })
    if (Math.max(...times) - Math.min(...times) > 100)
      throw new Error("Capture all cameras within 100 ms of each other.")
  }
}

export async function fitHardware(input: SceneSetup): Promise<Hardware> {
  const { mode, squareMm, views, wire, holds } = input
  const eyes: EyeSide[] = mode === "both" ? ["left", "right"] : [mode]
  const board = (role: RigRole): RigBoard => {
    const size = squareMm[role]
    if (!size) throw new Error(`Measure the ${role} card square size.`)
    return { role, columns: 7, rows: 5, squareMm: size }
  }
  const boards: Cameras<RigBoard> = { scene: board("scene") }
  for (const eye of eyes) boards[eye] = board(eye)
  const faces = wireFixtureFaces(boards, wire)
  validateHolds(input, ["scene", ...eyes], boards)
  const lenses: Cameras<RigLens> = {
    scene: (await fitRigLens(views.scene, boards.scene)).lens,
  }
  for (const eye of eyes)
    lenses[eye] = (await fitRigLens(views[eye]!, boards[eye]!)).lens
  const { rms, ...poses } = await fitRigAlignment(holds, boards, faces, lenses)
  return { mode, lenses, poses, rmsPx: rms }
}
