import path from "node:path"

// Limit automatic class discovery to source. The shared stylesheet explicitly
// scans packages/ui/src as well.
export default {
  plugins: {
    "@tailwindcss/postcss": { base: path.resolve(import.meta.dirname, "src") },
  },
}
