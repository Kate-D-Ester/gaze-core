import type { PropsWithChildren } from "react"
import { Eye } from "lucide-react"
import "./workspace-loading.css"

export function WorkspaceLoading({ children }: PropsWithChildren) {
  return (
    <main className="workspace-loading" role="status">
      <Eye size={24} aria-hidden="true" />
      {children}
    </main>
  )
}
