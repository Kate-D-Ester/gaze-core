import { expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

const mappingPath = join(import.meta.dir, "../android/app/build/outputs/mapping/release/mapping.txt")

test.skipIf(!existsSync(mappingPath))("release APK preserves both USB frame callbacks used by JNI", () => {
  const mapping = readFileSync(mappingPath, "utf8")
  expect(mapping).toMatch(/void expo\.modules\.cameraruntime\.CameraStreamManager\.startUsbFeed\$lambda\$[^\n]* -> onFrame/)
  expect(mapping).toMatch(/void expo\.modules\.cameraruntime\.CameraRuntimeCoordinator\.openSource\$lambda\$[^\n]* -> onFrame/)
})

test.skipIf(!existsSync(mappingPath))("release APK preserves MediaPipe's reflected and native interfaces", () => {
  const mapping = readFileSync(mappingPath, "utf8")
  for (const name of [
    "com.google.mediapipe.framework.PacketCallback",
    "com.google.mediapipe.framework.ProtoUtil$SerializedMessage",
    "com.google.mediapipe.proto.MediaPipeLoggingProto$SystemInfo",
    "com.google.common.flogger.FluentLogger",
  ]) {
    expect(mapping).toContain(`${name} -> ${name}:`)
  }
})
