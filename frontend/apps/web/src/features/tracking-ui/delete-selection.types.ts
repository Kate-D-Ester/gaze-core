export type DeleteSelectionProps = {
  kind: "profiles" | "recordings"
  items: { id: string; name: string; description?: string }[]
  disabled?: boolean
  remove: (ids: string[]) => void | Promise<void>
}
