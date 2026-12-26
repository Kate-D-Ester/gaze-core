import { z } from "zod"

const time = z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER)
const dimension = z.number().int().min(32).max(4096)
const point = z.tuple([z.number(), z.number()])
const vector = z.tuple([z.number(), z.number(), z.number()])
const eye = z.strictObject({
  time,
  confidence: z.number().min(0).max(1),
  resolutionDegrees: z.number().min(0).max(90).optional(),
  origin: vector,
  direction: vector,
})
export const frameSchema = z.strictObject({
  seq: z.number().int().nonnegative(),
  now: time,
  scene: z.strictObject({ time, width: dimension, height: dimension }),
  left: eye.optional(),
  right: eye.optional(),
})
const view = z.strictObject({
  width: dimension,
  height: dimension,
  ids: z.array(z.number().int().min(0).max(23)).min(8).max(24),
  points: z.array(point).min(8).max(24),
})
const timed = view.extend({ time })
const cameras = <T extends z.ZodType>(field: T) =>
  z.strictObject({
    scene: field,
    left: field.optional(),
    right: field.optional(),
  })
const length = z.number().positive().max(2000)
const signed = z.number().min(-2000).max(2000)
const angle = z.number().min(-180).max(180)
const branch = z.strictObject({
  distanceMm: length,
  heightMm: signed,
  angleDeg: angle,
  cameraSide: z.enum(["left", "right", "swivel"]),
  edgeDeg: angle.optional(),
  tiltDeg: angle.optional(),
})
export const setupSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(64),
    mode: z.enum(["left", "right", "both"]),
    squareMm: cameras(z.number().positive().max(200)),
    wire: z.strictObject({
      scene: z.strictObject({
        hubToHousingMm: signed,
        housingToTMm: length,
        heightMm: signed,
        offsetMm: signed.optional(),
      }),
      left: branch.optional(),
      right: branch.optional(),
    }),
    views: cameras(z.array(view).min(10).max(60)),
    holds: z.array(cameras(timed)).min(4).max(24),
  })
  .refine((input) => {
    for (const role of ["left", "right"] as const) {
      const expected = input.mode === "both" || input.mode === role
      if (
        [input.wire, input.squareMm, input.views, ...input.holds].some(
          (value) => (value[role] !== undefined) !== expected
        )
      )
        return false
    }
    return true
  })
export const observeSchema = z.strictObject({
  role: z.enum(["scene", "left", "right"]),
  jpeg: z.string().min(40).max(3_000_000).base64(),
})
export const idSchema = z.uuid()
const revision = z.number().int().positive()
const distance = z.number().min(80).max(10000).optional()
export const ticketSchema = z.strictObject({
  id: idSchema,
  revision,
  checkId: z.uuid().optional(),
})
export const helloSchema = z.strictObject({ ticket: z.uuid() })
const hold = z.strictObject({
  pixel: point,
  depthMm: distance,
  planeMm: distance,
  frames: z.array(frameSchema).min(8).max(150),
})
export const calibrationSchema = z.union([
  z.strictObject({ revision, holds: z.array(hold).min(2).max(16) }),
  z.strictObject({
    revision,
    checkOnly: z.literal(true),
    holds: z.array(hold).min(1).max(16),
  }),
])
