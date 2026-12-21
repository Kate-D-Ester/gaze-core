import type { ReactNode } from "react"
import "@workspace/ui/globals.css"

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>
}
