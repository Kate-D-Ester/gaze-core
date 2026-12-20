import { defineConfig } from "vite"
import tailwind from "@tailwindcss/vite"
import { resolve } from "node:path"
export default defineConfig({
  plugins: [tailwind()],
  resolve: {
    alias: { "@": resolve("../web/src"), "next/link": resolve("Link.tsx") },
    dedupe: ["react", "react-dom"],
  },
  worker: { format: "es" },
  build: {
    rollupOptions: { input: ["index.html", "overlay.html"] },
    target: "es2022",
    outDir: "dist",
  },
})
