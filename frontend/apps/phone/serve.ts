import { resolve, sep } from "node:path"
const root = resolve(import.meta.dir, "dist")
Bun.serve({
  hostname: "127.0.0.1",
  port: 4081,
  fetch(request) {
    const url = new URL(request.url)
    const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1)
    const path = resolve(root, name)
    if (!path.startsWith(root + sep)) return new Response(null, { status: 404 })
    return new Response(Bun.file(path), {
      headers: {
        "Cache-Control": "no-store",
        "X-Frame-Options": "DENY",
        "Permissions-Policy": "microphone=()",
        "Content-Security-Policy":
          "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self' http://localhost:4000 ws://localhost:4000; img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'none'; frame-ancestors 'none'",
      },
    })
  },
})
