import type { ComponentProps } from "react"
export default function Link({
  prefetch: _,
  href,
  ...props
}: ComponentProps<"a"> & { prefetch?: boolean }) {
  return (
    <a
      {...props}
      href={
        new URL(href!, import.meta.env.VITE_SITE_URL || "http://localhost:4001")
          .href
      }
      target="_blank"
      rel="noreferrer"
    />
  )
}
