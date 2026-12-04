import { describe, expect, test } from "bun:test"
import { matchSavedCamera, savedCameraKey } from "../src/cameras/camera-preferences"
import type { CameraSource } from "../src/cameras/types"

const usb: CameraSource = { id: "uvc:1001", kind: "uvc", label: "Sonix CNF9055", facing: "external" }
const builtin: CameraSource = { id: "camera:0", kind: "builtin", label: "Back camera", facing: "back" }

describe("camera preferences", () => {
  test("matches a reconnected USB camera whose transient device ID changed", () => {
    expect(matchSavedCamera(savedCameraKey(usb), [{ ...usb, id: "uvc:1009" }])?.id).toBe("uvc:1009")
  })
  test("does not guess between identical USB cameras", () => {
    expect(matchSavedCamera(savedCameraKey(usb), [{ ...usb, id: "uvc:1009" }, { ...usb, id: "uvc:1010" }])).toBeUndefined()
  })
  test("identifies built-in cameras by their stable platform ID", () => {
    expect(matchSavedCamera(savedCameraKey(builtin), [{ ...builtin, id: "camera:1" }])).toBeUndefined()
  })
})
