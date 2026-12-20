import { cp, rm } from "node:fs/promises"
await rm("public", { recursive: true, force: true })
for (const path of [
  "models/remote-eye-tracking",
  "vision-runtime/gaze-direction",
  "vision-runtime/LICENSE",
]) {
  await cp("../web/public/" + path, "public/" + path, { recursive: true })
}
