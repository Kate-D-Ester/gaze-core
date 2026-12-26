import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import { colors } from "../theme/tokens"

type Props = {
  onOpenEyeTracking: () => void
  onOpenMjpeg: () => void
}

export function HomeScreen({ onOpenEyeTracking, onOpenMjpeg }: Props) {
  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.page} showsVerticalScrollIndicator={false}>
        <View style={styles.topBar}>
          <View style={styles.brandLockup}>
            <Image source={require("../../assets/gazecore-app-icon.png")} style={styles.brandImage} accessibilityLabel="GazeCore logo" />
            <View>
              <Text style={styles.brand}>GazeCore</Text>
              <Text style={styles.brandSub}>CAMERA TOOLS</Text>
            </View>
          </View>
          <View style={styles.readyPill}><View style={styles.readyDot} /><Text style={styles.readyText}>READY</Text></View>
        </View>

        <View style={styles.intro}>
          <Text style={styles.eyebrow}>CAPTURE SUITE</Text>
          <Text style={styles.title}>Choose a workspace</Text>
        </View>

        <View style={styles.cards}>
          <WorkspaceCard
            icon="eye"
            index="01"
            title="Eye tracking"
            detail="Calibrate a rig · track gaze"
            onPress={onOpenEyeTracking}
          />
          <WorkspaceCard
            icon="camera"
            index="02"
            title="MJPEG video URL"
            detail="Stream a camera over Wi-Fi"
            onPress={onOpenMjpeg}
          />
        </View>

        <View style={styles.footer}>
          <View style={styles.footerLine} />
          <Text style={styles.footerText}>BUILT FOR LIVE CAMERA WORK</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}

function WorkspaceCard({
  icon,
  index,
  title,
  detail,
  onPress,
}: {
  icon: "eye" | "camera"
  index: string
  title: string
  detail: string
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${detail}`}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
    >
      <View style={styles.cardTop}>
        <View style={styles.iconPlate}>
          {icon === "eye" ? <EyeIcon /> : <CameraIcon />}
        </View>
        <Text style={styles.cardIndex}>{index}</Text>
      </View>
      <View style={styles.cardBottom}>
        <View style={styles.cardCopy}>
          <Text style={styles.cardTitle}>{title}</Text>
          <Text style={styles.cardDetail}>{detail}</Text>
        </View>
        <View style={styles.cardArrow}><Text style={styles.arrowGlyph}>↗</Text></View>
      </View>
    </Pressable>
  )
}

export function EyeIcon({ size = 30 }: { size?: number }) {
  return (
    <View style={[styles.eyeIcon, { width: size * 1.35, height: size * 0.82, borderRadius: size }]}>
      <View style={[styles.eyePupil, { width: size * 0.43, height: size * 0.43, borderRadius: size }]}>
        <View style={styles.eyeGlint} />
      </View>
    </View>
  )
}

export function CameraIcon({ size = 30 }: { size?: number }) {
  return (
    <View style={{ width: size * 1.28, height: size * 0.88 }}>
      <View style={[styles.cameraTop, { left: size * 0.22, width: size * 0.38, height: size * 0.18 }]} />
      <View style={[styles.cameraBody, { borderRadius: size * 0.18 }]}>
        <View style={[styles.cameraLens, { width: size * 0.48, height: size * 0.48, borderRadius: size }]} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  page: { flexGrow: 1, paddingHorizontal: 22, paddingTop: 12, paddingBottom: 28 },
  topBar: { height: 56, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  brandLockup: { flexDirection: "row", alignItems: "center", gap: 11 },
  brandImage: { width: 36, height: 36, borderRadius: 12 },
  brand: { color: colors.text, fontSize: 17, fontWeight: "600", letterSpacing: -0.25 },
  brandSub: { marginTop: 3, color: colors.muted, fontSize: 9, fontWeight: "600", letterSpacing: 1.25 },
  readyPill: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, backgroundColor: colors.surface },
  readyDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  readyText: { color: colors.muted, fontSize: 9, fontWeight: "700", letterSpacing: 0.8 },
  intro: { marginTop: 62, marginBottom: 22 },
  eyebrow: { color: colors.accent, fontSize: 10, fontWeight: "700", letterSpacing: 1.7 },
  title: { marginTop: 10, color: colors.text, fontSize: 30, fontWeight: "500", letterSpacing: -0.9 },
  cards: { gap: 12 },
  card: { minHeight: 190, padding: 18, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, justifyContent: "space-between" },
  cardPressed: { backgroundColor: colors.surfaceRaised, borderColor: colors.accent },
  cardTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between" },
  iconPlate: { width: 58, height: 58, borderRadius: 17, backgroundColor: "#1B2924", alignItems: "center", justifyContent: "center" },
  cardIndex: { color: "#606760", fontSize: 10, fontWeight: "700", letterSpacing: 1 },
  cardBottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  cardCopy: { gap: 5 },
  cardTitle: { color: colors.text, fontSize: 18, fontWeight: "600", letterSpacing: -0.25 },
  cardDetail: { color: colors.muted, fontSize: 12 },
  cardArrow: { width: 34, height: 34, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  arrowGlyph: { color: colors.accent, fontSize: 16, fontWeight: "500" },
  eyeIcon: { borderWidth: 1.6, borderColor: colors.accent, alignItems: "center", justifyContent: "center" },
  eyePupil: { backgroundColor: colors.accent },
  eyeGlint: { width: 4, height: 4, borderRadius: 2, backgroundColor: colors.surface },
  cameraTop: { position: "absolute", top: 1, borderTopLeftRadius: 3, borderTopRightRadius: 3, backgroundColor: colors.accent },
  cameraBody: { position: "absolute", bottom: 0, left: 0, right: 0, top: 5, borderWidth: 1.6, borderColor: colors.accent, alignItems: "center", justifyContent: "center" },
  cameraLens: { borderWidth: 1.5, borderColor: colors.accent, backgroundColor: "#1B2924" },
  footer: { marginTop: "auto", paddingTop: 42, flexDirection: "row", alignItems: "center", gap: 11 },
  footerLine: { width: 25, height: 1, backgroundColor: colors.accent },
  footerText: { color: "#656A65", fontSize: 9, fontWeight: "600", letterSpacing: 1.1 },
})
