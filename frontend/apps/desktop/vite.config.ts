import { defineConfig } from "vite"
import tailwind from "@tailwindcss/vite"
import { resolve } from "node:path"
import config from "./src-tauri/tauri.conf.json"
export default defineConfig({
  define: {
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(config.version),
  },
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
