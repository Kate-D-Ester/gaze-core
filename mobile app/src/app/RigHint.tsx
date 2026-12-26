import { useState } from "react"
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native"
import { EyeIcon } from "./HomeScreen"
import { colors, spacing } from "../theme/tokens"

type HintProps = { label: string; text: string }

// A touchable eye and a native overlay, separate from the camera preview.
export function RigHint({ label, text }: HintProps) {
  const [visible, show] = useState(false)
  const dismiss = () => show(false)
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={"Help with " + label}
        accessibilityState={{ expanded: visible }}
        style={styles.trigger}
        onPress={() => show(true)}
      >
        <EyeIcon size={18} />
      </Pressable>
      {visible && (
        <Modal
          animationType="fade"
          transparent
          visible
          onRequestClose={dismiss}
        >
          <View style={styles.backdrop}>
            <Pressable
              accessible={false}
              onPress={dismiss}
              style={StyleSheet.absoluteFill}
            />
            <View
              style={styles.bubble}
              accessibilityViewIsModal
              onAccessibilityEscape={dismiss}
            >
              <Text accessibilityRole="header" style={styles.heading}>
                {label}
              </Text>
              <ScrollView>
                <Text style={styles.description}>{text}</Text>
              </ScrollView>
              <Pressable
                accessibilityRole="button"
                style={styles.close}
                onPress={dismiss}
              >
                <Text style={styles.action}>Got it</Text>
              </Pressable>
            </View>
          </View>
        </Modal>
      )}
    </View>
  )
}
const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 4 },
  label: { fontWeight: "600", fontSize: 15, color: colors.text, flexShrink: 1 },
  trigger: {
    width: 44,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  backdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#0008",
    padding: spacing.lg,
  },
  bubble: {
    width: "100%",
    maxWidth: 360,
    maxHeight: "85%",
    padding: spacing.md,
    gap: spacing.sm,
    backgroundColor: colors.surfaceRaised,
    borderRadius: 16,
    borderColor: colors.border,
    borderWidth: 1,
  },
  heading: { color: colors.accent, fontSize: 17, fontWeight: "700" },
  description: { color: colors.text, fontSize: 16, lineHeight: 24 },
  close: {
    alignSelf: "flex-end",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: colors.accent,
  },
  action: { color: colors.background, fontWeight: "700" },
})
