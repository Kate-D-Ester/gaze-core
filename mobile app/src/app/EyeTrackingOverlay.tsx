import { useSyncExternalStore } from "react"
import { StyleSheet, Text, View } from "react-native"
import type { EyeObservation } from "../cameras/types"
import type { EyeObservationStore } from "./eye-observation-store"

type Props = {
  observation: EyeObservation | null
  width: number
  height: number
  showRegion?: boolean
  showModel?: boolean
  showStatus?: boolean
}

type LiveProps = Omit<Props, "observation"> & { store: EyeObservationStore }

export function LiveEyeTrackingOverlay({ store, ...props }: LiveProps) {
  const observation = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  return <EyeTrackingOverlay observation={observation} {...props} />
}

export function EyeTrackingOverlay({
  observation,
  width,
  height,
  showRegion = true,
  showModel = true,
  showStatus = true,
}: Props) {
  if (width <= 0 || height <= 0) return null
  const roi = showRegion ? observation?.roi : null
  const model = showModel ? observation?.model : null
  const pupil = observation?.pupil
  const ellipse = pupil ? (observation?.previewPupil ?? pupil) : observation?.candidate
  const confidence = pupil?.confidence ?? observation?.candidate?.confidence
  const tracking = observation?.status === "tracking" && observation.pupil !== null

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {roi ? (
        <View
          style={[
            styles.region,
            {
              left: `${(roi.x / width) * 100}%`,
              top: `${(roi.y / height) * 100}%`,
              width: `${(roi.width / width) * 100}%`,
              height: `${(roi.height / height) * 100}%`,
            },
          ]}
        />
      ) : null}
      {model ? (
        <View
          style={[
            styles.model,
            {
              left: `${((model.x - model.radius) / width) * 100}%`,
              top: `${((model.y - model.radius) / height) * 100}%`,
              width: `${(model.radius * 2 / width) * 100}%`,
              height: `${(model.radius * 2 / height) * 100}%`,
            },
          ]}
        >
          <View style={styles.reticle}>
            <Text style={[styles.arrow, styles.arrowTop]}>▽</Text>
            <Text style={[styles.arrow, styles.arrowRight]}>◁</Text>
            <Text style={[styles.arrow, styles.arrowBottom]}>△</Text>
            <Text style={[styles.arrow, styles.arrowLeft]}>▷</Text>
          </View>
        </View>
      ) : null}
      {ellipse ? (
        <View
          style={[
            styles.pupil,
            !tracking && styles.candidate,
            {
              left: `${((ellipse.x - ellipse.major) / width) * 100}%`,
              top: `${((ellipse.y - ellipse.minor) / height) * 100}%`,
              width: `${(ellipse.major * 2 / width) * 100}%`,
              height: `${(ellipse.minor * 2 / height) * 100}%`,
              transform: [{ rotate: `${ellipse.angle}rad` }],
            },
          ]}
        />
      ) : null}
      {showStatus && observation ? (
        <View style={styles.status}>
          <View style={[styles.dot, tracking && styles.dotTracking]} />
          <Text style={styles.statusText}>
            {tracking
              ? `Pupil ${Math.round((confidence ?? 0) * 100)}%`
              : observation.status === "reacquiring"
                ? "Reacquiring pupil"
                : observation.lossReason ?? "Pupil not found"}
          </Text>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  region: {
    position: "absolute",
    borderColor: "#92d8bd",
    borderWidth: 1.5,
    borderStyle: "dashed",
  },
  model: {
    position: "absolute",
    borderColor: "#9ab7f5",
    borderWidth: 1,
    borderRadius: 999,
  },
  reticle: {
    position: "absolute",
    left: "-20%",
    top: "-20%",
    width: "140%",
    height: "140%",
    borderWidth: 1.5,
    borderColor: "#6deeff",
    borderRadius: 999,
    shadowColor: "#00d7ff",
    shadowOpacity: 0.9,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 0 },
  },
  arrow: {
    position: "absolute",
    width: 18,
    height: 20,
    color: "#6deeff",
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "700",
    textAlign: "center",
    textShadowColor: "#00d7ff",
    textShadowRadius: 5,
    textShadowOffset: { width: 0, height: 0 },
  },
  arrowTop: { left: "50%", top: "1%", marginLeft: -9 },
  arrowRight: { right: "1%", top: "50%", marginTop: -10 },
  arrowBottom: { left: "50%", bottom: "1%", marginLeft: -9 },
  arrowLeft: { left: "1%", top: "50%", marginTop: -10 },
  pupil: {
    position: "absolute",
    borderColor: "#9ce4c3",
    borderWidth: 2,
    borderRadius: 999,
    backgroundColor: "rgba(81, 192, 149, 0.12)",
  },
  candidate: {
    borderColor: "#f0d78c",
    borderStyle: "dashed",
    backgroundColor: "transparent",
  },
  status: {
    position: "absolute",
    top: 8,
    left: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: "92%",
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: "rgba(8, 11, 14, 0.78)",
  },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#f0d78c" },
  dotTracking: { backgroundColor: "#9ce4c3" },
  statusText: { color: "#eef3f2", fontSize: 11, flexShrink: 1 },
})
