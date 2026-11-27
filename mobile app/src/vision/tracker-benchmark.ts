export type PupilLabel = { visible: true; x: number; y: number; tolerancePx: number } | { visible: false }
export type PupilPoint = { x: number; y: number } | null
export type PupilGrade = "correct" | "incorrect" | "missed" | "false-positive" | "correct-absence"

export function gradePupilSample(label: PupilLabel, pupil: PupilPoint): PupilGrade {
  if (!label.visible) return pupil ? "false-positive" : "correct-absence"
  if (!pupil) return "missed"
  return Math.hypot(pupil.x - label.x, pupil.y - label.y) <= label.tolerancePx ? "correct" : "incorrect"
}

export function summarizePupilSamples(grades: PupilGrade[]) {
  return {
    correct: grades.filter((grade) => grade === "correct").length,
    incorrect: grades.filter((grade) => grade === "incorrect").length,
    missed: grades.filter((grade) => grade === "missed").length,
    falsePositive: grades.filter((grade) => grade === "false-positive").length,
    correctAbsence: grades.filter((grade) => grade === "correct-absence").length,
    labeled: grades.length,
  }
}
