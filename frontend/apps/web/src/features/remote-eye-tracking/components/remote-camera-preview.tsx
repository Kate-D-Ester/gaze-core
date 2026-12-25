import { LoaderCircle } from "lucide-react"
import { StudioLandscape } from "./remote-mode-picker"
import { EyeReticle } from "@/features/tracking-ui/eye-reticle"
import {
  RemotePreviewStyles,
  RemotePreviewOverlayStyles,
  RemotePreviewPlaceholderStyles,
  RemoteSpinStyles,
} from "@/features/tracking-ui/remote-styles"
import type { RemoteCameraPreviewProps } from "./remote-camera-preview.types"
import {
  RemoteSphereOverlay,
  RemoteVectorOverlay,
} from "./remote-vector-overlay"
import { projectIrEyeSpheres } from "../ir-perspective"
import type { IrSphereCalibrationDiagnostic } from "../ir-face-features.types"

const SPHERE_FAILURE_LABELS: Record<
  Exclude<IrSphereCalibrationDiagnostic["status"], "accepted">,
  string
> = {
  "invalid-input": "invalid calibration samples",
  "insufficient-motion": "more head turning and nodding needed",
  "insufficient-targets": "not enough calibration targets",
  "unobservable-geometry": "eye geometry could not be determined",
  "parameter-limit": "geometry reached a fit limit",
  "pupil-mismatch": "pupil/head mismatch",
  "spatial-validation": "gaze targets did not validate",
  "motion-validation": "head movement did not validate",
  "no-motion-improvement": "head compensation did not improve gaze",
  "capture-unusable": "head capture was incomplete",
  "head-reference-unavailable": "fresh head/pupil samples needed; recalibrate",
}

export function RemoteCameraPreview({
  observation,
  calibration = null,
  sphereDiagnostic = null,
  showVectors = false,
  mode,
  roi,
  replaying,
  selecting,
  status,
  startup,
  resumePreview,
  videoRef,
  onPointerDown,
  onPointerUp,
}: RemoteCameraPreviewProps) {
  const loadingLabel = {
    access: "Waiting for camera access…",
    playback: "Waiting for video…",
    model: "Camera on · Loading eye tracking…",
    cpu: "Camera on · Retrying eye tracking on CPU…",
  }
  let placeholder = "Camera off"
  if (status === "loading") {
    placeholder = startup ? loadingLabel[startup] : "Starting…"
  }
  if (resumePreview) {
    placeholder = "Select Play preview to start video"
  }
  const geometry = observation?.binocularGeometry
  const model =
    mode === "ir" && calibration?.mode === "ir"
      ? calibration.sphereModel
      : undefined
  const headAvailable =
    geometry?.version === "ir-rigid-head-v2" &&
    Number.isFinite(geometry.headConfidence) &&
    geometry.headConfidence >= 0.45 &&
    geometry.headConfidence <= 1
  const spheres =
    model && headAvailable && !replaying && observation?.source !== "video"
      ? projectIrEyeSpheres(model, geometry.frame)
      : null
  let modelStatus = "3D model pending · calibrate with head movement"
  if (calibration) {
    modelStatus = "2D calibration active · 3D model pending"
  }
  if (sphereDiagnostic && sphereDiagnostic.status !== "accepted") {
    modelStatus = `3D fit rejected · ${SPHERE_FAILURE_LABELS[sphereDiagnostic.status]}`
  }
  if (!headAvailable) {
    modelStatus = "3D head reference unavailable"
  }
  if (spheres) {
    modelStatus = "3D spheres active"
  }
  if (replaying) {
    modelStatus = "Video inspection · 3D calibration inactive"
  }
  return (
    <div
      className={`remote-preview ${RemotePreviewStyles} ${mode === "ir" || replaying ? "" : "mirrored"} ${selecting ? "selecting" : ""}`}
      style={{
        aspectRatio: observation
          ? `${observation.width}/${observation.height}`
          : "16/9",
      }}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
    >
      <video
        ref={videoRef}
        playsInline
        muted
        controls={replaying}
        aria-label={replaying ? "Local video recording" : "Local camera feed"}
      />
      {observation && (
        <svg
          className={`remote-preview-overlay ${RemotePreviewOverlayStyles}`}
          viewBox={`0 0 ${observation.width} ${observation.height}`}
          aria-hidden="true"
        >
          {observation.faceBox && (
            <rect
              {...observation.faceBox}
              fill="none"
              stroke="var(--preview-guide)"
              strokeWidth="3"
            />
          )}
          {observation.eyes.map((eye, index) => (
            <g key={index}>
              <circle
                cx={eye.center[0]}
                cy={eye.center[1]}
                r={Math.max(eye.radius, 3)}
                fill="none"
                stroke="var(--preview-guide)"
                strokeWidth="3"
              />
              <EyeReticle
                x={eye.center[0]}
                y={eye.center[1]}
                radius={Math.max(eye.reticleRadius ?? eye.radius, 3)}
              />
            </g>
          ))}
          {showVectors && spheres && <RemoteSphereOverlay spheres={spheres} />}
          {showVectors && observation.vectors && (
            <RemoteVectorOverlay
              vectors={observation.vectors}
              faceWidth={observation.faceBox?.width ?? observation.width / 2}
            />
          )}
          {mode === "ir" && (roi.width !== 1 || roi.height !== 1) && (
            <rect
              x={roi.x * observation.width}
              y={roi.y * observation.height}
              width={roi.width * observation.width}
              height={roi.height * observation.height}
              fill="none"
              stroke="#edd7a4"
              strokeWidth="3"
            />
          )}
        </svg>
      )}
      {mode === "ir" && (
        <output
          aria-label="IR gaze model status"
          className="pointer-events-none absolute top-3 left-3 rounded bg-black/70 px-2 py-1 text-[11px] text-[var(--dim)]"
        >
          {modelStatus}
        </output>
      )}
      {mode === "ir" && observation?.eyeRegions && (
        <svg
          className={`remote-preview-overlay ${RemotePreviewOverlayStyles}`}
          viewBox={`0 0 ${observation.width} ${observation.height}`}
          aria-hidden="true"
        >
          {observation.eyeRegions.map((region, index) => (
            <rect
              key={index}
              {...region}
              fill="none"
              stroke="#edd7a4"
              strokeWidth="2"
            />
          ))}
          {observation.glints?.map((point, index) => (
            <circle
              key={index}
              cx={point[0]}
              cy={point[1]}
              r={3}
              fill="#edd7a4"
            />
          ))}
        </svg>
      )}
      {status !== "ready" && (
        <div
          className={`remote-preview-placeholder ${RemotePreviewPlaceholderStyles} ${replaying ? "pointer-events-none" : ""}`}
        >
          {status === "loading" && !resumePreview ? (
            <LoaderCircle
              size={30}
              className={`remote-spin ${RemoteSpinStyles}`}
            />
          ) : (
            !resumePreview && (
              <div className="absolute inset-0 [&>div]:h-full [&>div]:rounded-none">
                <StudioLandscape />
              </div>
            )
          )}
          <span className="relative rounded-full bg-black/60 px-4 py-2 text-white">
            {placeholder}
          </span>
        </div>
      )}
    </div>
  )
}
