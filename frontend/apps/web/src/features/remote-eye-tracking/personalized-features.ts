import { IR_PERSPECTIVE_VERSION } from "./ir-perspective"
import { RGB_EMBEDDING_SIZE } from "./rgb-model-version"
import type { PersonalizedInputKind } from "./remote-eye-tracking.types"

export function personalizedFeatureVersion(
  kind: PersonalizedInputKind
): string {
  if (kind === "binocular-perspective") {
    return IR_PERSPECTIVE_VERSION
  }
  if (kind === "binocular-camera") {
    return "binocular-camera-plane-v1"
  }
  if (kind === "appearance-refined") {
    return "blazegaze-dense16-pixel-iris-v1"
  }
  if (kind === "appearance") {
    return "blazegaze-dense16-headplane-v1"
  }
  return "binocular-headplane-v1"
}

export function personalizedFeatureCount(kind: PersonalizedInputKind): number {
  return isBinocularInput(kind) ? 10 : RGB_EMBEDDING_SIZE + 10
}

export function isBinocularInput(kind: PersonalizedInputKind): boolean {
  return (
    kind === "binocular" ||
    kind === "binocular-camera" ||
    kind === "binocular-perspective"
  )
}
