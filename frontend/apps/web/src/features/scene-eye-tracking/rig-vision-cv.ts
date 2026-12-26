import type {
  FrameDimensions,
  Point,
  Vector3,
} from "../eye-tracking/eye-tracking.types"
import {
  boardCorner,
  projectRigPoint,
  transform,
  validLens,
  validateBoard,
} from "./rig-vision-geometry"
import type {
  RigBoard,
  RigLens,
  RigPose,
  RigView,
  Resource,
  RigCV,
  Own,
} from "./rig-vision.types"

export async function loadRigCv(): Promise<RigCV> {
  const { loadOpenCv } = await import("../eye-tracking/opencv")
  return (await loadOpenCv()).cv as RigCV
}
// Embind objects own WASM memory, including during detector or solver failures.
function withResources<T>(body: (own: Own) => T): T {
  const resources: Resource[] = []
  try {
    return body((value) => {
      resources.push(value)
      return value
    })
  } finally {
    for (const value of resources.reverse()) {
      value.delete()
    }
  }
}
const offsets = {
  left: 128,
  right: 256,
  scene: 384,
  "wearer-first": 512,
  "wearer-second": 640,
  "wearer-screen": 768,
}
function makeBoard(cv: RigCV, own: Own, b: RigBoard) {
  validateBoard(b)
  // Disjoint marker ranges identify each fixture face even if another is also visible.
  const offset = b.role ? offsets[b.role] : 0
  const count = Math.floor((b.columns * b.rows) / 2)
  const ids = own(
    cv.matFromArray(
      count,
      1,
      cv.CV_32S,
      Array.from({ length: count }, (_, i) => offset + i)
    )
  )
  return own(
    new cv.aruco_CharucoBoard(
      new cv.Size(b.columns, b.rows),
      b.squareMm,
      b.squareMm * 0.7,
      own(cv.getPredefinedDictionary(cv.DICT_5X5_1000)),
      ids
    )
  )
}
export async function renderBoardPixels(board: RigBoard) {
  const cv = await loadRigCv()
  return withResources((own) => {
    const b = makeBoard(cv, own, board)
    // 100 pixels per square preserves integral marker borders across board sizes.
    const width = board.columns * 100
    const height = board.rows * 100
    const gray = own(new cv.Mat())
    const rgba = own(new cv.Mat())
    b.generateImage(new cv.Size(width, height), gray, 0, 1)
    cv.cvtColor(gray, rgba, cv.COLOR_GRAY2RGBA)
    return { width, height, data: new Uint8ClampedArray(rgba.data) }
  })
}
export async function renderRigBoard(board: RigBoard): Promise<ImageData> {
  const { width, height, data } = await renderBoardPixels(board)
  const image = new ImageData(width, height)
  image.data.set(data)
  return image
}
function area(a: number[], b: number[], c: number[]) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}
export function validateView(v: RigView, b: RigBoard) {
  validateBoard(b)
  const n = (b.columns - 1) * (b.rows - 1)
  if (
    ![v.width, v.height].every((x) => Number.isInteger(x) && x > 0) ||
    v.ids.length < 8 ||
    v.ids.length !== v.points.length ||
    new Set(v.ids).size !== v.ids.length ||
    !v.ids.every((id) => Number.isInteger(id) && id >= 0 && id < n) ||
    !v.points.every(([x, y]) => x >= 0 && x < v.width && y >= 0 && y < v.height)
  ) {
    throw new Error(
      "Fewer than eight grid corners are usable. Show more of the board, move it closer, or improve focus."
    )
  }
  const corners = v.ids.map((id) => boardCorner(id, b))
  // The largest triangle anchored at the first ID tests both 2-D spread and
  // winding. A reflected preview must be undone before solving optical poses.
  let largest = 0
  let signedPixels = 0
  for (let j = 1; j < corners.length; j++) {
    for (let k = j + 1; k < corners.length; k++) {
      const world = area(corners[0], corners[j], corners[k])
      if (Math.abs(world) > largest) {
        largest = Math.abs(world)
        signedPixels =
          Math.sign(world) * area(v.points[0], v.points[j], v.points[k])
      }
    }
  }
  if (
    largest < 2 * b.squareMm ** 2 ||
    signedPixels < Math.max(32, 0.001 * v.width * v.height)
  ) {
    throw new Error(
      "Show a larger, front-facing grid with corners spread in both directions. Check camera mirroring."
    )
  }
}
// Ignore isolated hot pixels and glare when estimating the usable gray range.
// Only the retry is adjusted. Keep blackouts from becoming high-contrast noise.
function retryContrast(data: Uint8Array) {
  const histogram = new Uint32Array(256)
  const step = Math.max(1, Math.floor(data.length / 32768))
  for (let i = 0; i < data.length; i += step) {
    histogram[data[i]]++
  }
  const tail = Math.ceil((data.length / step) * 0.01)
  let low = 0
  let high = 255
  let count = histogram[low]
  while (count < tail) {
    count += histogram[++low]
  }
  count = histogram[high]
  while (count < tail) {
    count += histogram[--high]
  }
  const span = high - low
  if (span < 8 || span > 112) {
    return null
  }
  const gain = Math.min(12, 200 / span)
  return { gain, offset: 128 - (gain * (low + high)) / 2 }
}

export async function detectRigBoard(
  image: ImageData,
  board: RigBoard
): Promise<RigView> {
  const cv = await loadRigCv()
  if (
    !image.width ||
    !image.height ||
    image.data.length !== image.width * image.height * 4
  ) {
    throw new Error("The camera frame has no readable RGBA pixels.")
  }
  return withResources((own) => {
    const b = makeBoard(cv, own, board)
    const detector = own(
      new cv.aruco_CharucoDetector(
        b,
        own(new cv.aruco_CharucoParameters()),
        own(new cv.aruco_DetectorParameters()),
        own(new cv.aruco_RefineParameters(10, 3, true))
      )
    )
    const rgba = own(cv.matFromImageData(image))
    const gray = own(new cv.Mat())
    cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY)
    // A new marker array is essential. OpenCV treats a nonempty one as supplied input.
    const detect = (frame: typeof gray, scale: number) => {
      const corners = own(new cv.Mat())
      const ids = own(new cv.Mat())
      const markerIds = own(new cv.Mat())
      detector.detectBoard(
        frame,
        corners,
        ids,
        own(new cv.MatVector()),
        markerIds
      )
      const codes = Array.from(markerIds.data32S)
      if (new Set(codes).size !== codes.length) {
        throw new Error("Repeated marker IDs. Show only one copy of each card.")
      }
      const view: RigView = {
        width: image.width,
        height: image.height,
        ids: Array.from(ids.data32S),
        points: [],
      }
      // Resize maps pixel centers, not pixel corners. Fit solely in sensor coordinates.
      const xy = corners.data32F
      for (let i = 0; i < xy.length; i += 2) {
        view.points.push([
          (xy[i] + 0.5) / scale - 0.5,
          (xy[i + 1] + 0.5) / scale - 0.5,
        ])
      }
      return { view, codes }
    }
    let best = detect(gray, 1)
    // Try one bounded deblur pass for small printed codes. Preserve the native result
    // when it has better support. Never merge IDs from two separate detections.
    const pixels = gray.rows * gray.cols
    if (best.view.ids.length < 16 && pixels <= 1920 * 1080) {
      const smooth = own(new cv.Mat())
      const sharp = own(new cv.Mat())
      const contrast = retryContrast(gray.data)
      if (contrast) {
        // Stretch before smoothing to preserve small changes in 8-bit shadow detail.
        gray.convertTo(gray, cv.CV_8U, contrast.gain, contrast.offset)
        cv.GaussianBlur(gray, gray, new cv.Size(3, 3), 0.65)
      }
      cv.GaussianBlur(gray, smooth, new cv.Size(5, 5), 1.3)
      // On QVGA and smaller sensors, more edge gain helps slightly defocused
      // marker cells. Avoid stacking it with the gain used for dim scenes.
      const amount = !contrast && pixels <= 320 * 240 ? 2.2 : 1.5
      cv.addWeighted(gray, 1 + amount, smooth, -amount, 0, sharp)
      const scale = pixels <= 1280 * 720 ? 2 : 1
      let enlarged = sharp
      if (scale === 2) {
        enlarged = own(new cv.Mat())
        cv.resize(
          sharp,
          enlarged,
          new cv.Size(gray.cols * scale, gray.rows * scale),
          0,
          0,
          cv.INTER_CUBIC
        )
      }
      const retry = detect(enlarged, scale)
      if (
        retry.view.ids.length > best.view.ids.length ||
        (!best.view.ids.length && retry.codes.length > best.codes.length)
      ) {
        best = retry
      }
    }
    if (best.view.ids.length < 8 && board.role) {
      const seen = (["left", "right", "scene"] as const).find(
        (role) =>
          role !== board.role &&
          best.codes.filter(
            (id) => id >= offsets[role] && id < offsets[role] + 17
          ).length >= 3
      )
      if (seen) {
        throw new Error(
          `The ${seen} card is visible. Check the camera assignment and show its matching card.`
        )
      }
    }
    if (best.codes.length < 2) {
      throw new Error(
        "Show one matching board. Check focus and move closer only while the print stays sharp."
      )
    }
    validateView(best.view, board)
    return best.view
  })
}
function pointArrays(cv: RigCV, own: Own, view: RigView, b: RigBoard) {
  validateView(view, b)
  const n = view.ids.length
  return {
    object: own(
      cv.matFromArray(
        n,
        1,
        cv.CV_32FC3,
        view.ids.flatMap((id) => boardCorner(id, b))
      )
    ),
    pixels: own(cv.matFromArray(n, 1, cv.CV_32FC2, view.points.flat())),
  }
}
export function errorLimitPx(view: FrameDimensions) {
  return Math.max(1.25, 0.0025 * Math.max(view.width, view.height))
}
export function reprojection(
  view: RigView,
  board: RigBoard,
  lens: RigLens,
  cameraFromBoard: RigPose
) {
  let sum = 0
  let worst = 0
  for (const [i, id] of view.ids.entries()) {
    const pixel = projectRigPoint(
      lens,
      transform(cameraFromBoard, boardCorner(id, board))
    )
    const error = pixel
      ? Math.hypot(pixel[0] - view.points[i][0], pixel[1] - view.points[i][1])
      : Infinity
    sum += error ** 2
    worst = Math.max(worst, error)
  }
  return {
    sum,
    count: view.ids.length,
    rms: Math.sqrt(sum / view.ids.length),
    worst,
  }
}
export function solveBoardPose(
  cv: RigCV,
  view: RigView,
  board: RigBoard,
  lens: RigLens
) {
  if (
    !validLens(lens) ||
    view.width !== lens.width ||
    view.height !== lens.height
  ) {
    throw new Error(
      "Capture this board at the resolution used to calibrate this lens."
    )
  }
  return withResources((own) => {
    const { object, pixels } = pointArrays(cv, own, view, board)
    const matrix = own(
      cv.matFromArray(3, 3, cv.CV_64F, [
        lens.fx,
        0,
        lens.cx,
        0,
        lens.fy,
        lens.cy,
        0,
        0,
        1,
      ])
    )
    const dist = own(
      cv.matFromArray(lens.distortion.length, 1, cv.CV_64F, lens.distortion)
    )
    const rvec = own(new cv.Mat())
    const tvec = own(new cv.Mat())
    const rotation = own(new cv.Mat())
    if (!cv.solvePnP(object, pixels, matrix, dist, rvec, tvec)) {
      throw new Error("The board pose could not be solved.")
    }
    cv.Rodrigues(rvec, rotation)
    const pose: RigPose = {
      rotation: Array.from(rotation.data64F) as RigPose["rotation"],
      translation: Array.from(tvec.data64F) as Vector3,
    }
    const r = pose.rotation
    const t = pose.translation
    if (r[2] * t[0] + r[5] * t[1] + r[8] * t[2] <= 0) {
      throw new Error(
        "The pose faces away from the camera. Check the board orientation."
      )
    }
    const error = reprojection(view, board, lens, pose)
    const limit = errorLimitPx(view)
    if (!(error.rms <= limit && error.worst <= 3 * limit)) {
      throw new Error(
        "Board reprojection error is too high. Refocus and capture another clear, steady view."
      )
    }
    return { pose, error }
  })
}
export function calibrateViews(cv: RigCV, views: RigView[], board: RigBoard) {
  const { width, height } = views[0]
  return withResources((own) => {
    const objects = own(new cv.MatVector())
    const pixels = own(new cv.MatVector())
    for (const view of views) {
      const data = pointArrays(cv, own, view, board)
      objects.push_back(data.object)
      pixels.push_back(data.pixels)
    }
    const matrix = own(new cv.Mat())
    const dist = own(new cv.Mat())
    const perView = own(new cv.Mat())
    const rms = cv.calibrateCameraExtended(
      objects,
      pixels,
      new cv.Size(width, height),
      matrix,
      dist,
      own(new cv.MatVector()),
      own(new cv.MatVector()),
      own(new cv.Mat()),
      own(new cv.Mat()),
      perView,
      cv.CALIB_FIX_K3
    )
    const k = matrix.data64F
    const lens: RigLens = {
      width,
      height,
      fx: k[0],
      fy: k[4],
      cx: k[2],
      cy: k[5],
      distortion: Array.from(dist.data64F),
    }
    return { lens, rms, worst: Math.max(...perView.data64F) }
  })
}
export function centerOfView(v: RigView): Point {
  return v.points.reduce<Point>(
    (sum, [x, y]) => [
      sum[0] + x / v.points.length,
      sum[1] + y / v.points.length,
    ],
    [0, 0]
  )
}
