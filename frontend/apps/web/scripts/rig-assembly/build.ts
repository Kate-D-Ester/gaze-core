import { join } from "node:path"
import { renderBoardPixels } from "../../src/features/scene-eye-tracking/rig-vision-cv"

// Extract the 5×5 payloads from the same dictionary used for the printed PDFs.
async function markers(role: "left" | "right" | "scene") {
  const board = await renderBoardPixels({
    columns: 7,
    rows: 5,
    squareMm: 4,
    role,
  })
  const codes: number[] = []
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 7; col++) {
      if ((row + col) % 2 === 0) {
        continue
      }
      let code = 0
      for (let bit = 0; bit < 25; bit++) {
        const x = 100 * col + 30 + (bit % 5) * 10
        const y = 100 * row + 30 + Math.floor(bit / 5) * 10
        code = code * 2 + Number(board.data[4 * (y * board.width + x)] > 128)
      }
      codes.push(code)
    }
  }
  return codes
}

export async function prepareRigAssembly(destination: string) {
  const patterns = {
    left: await markers("left"),
    right: await markers("right"),
    scene: await markers("scene"),
  }
  const compiled = await Bun.build({
    entrypoints: [join(import.meta.dir, "guide.js")],
    define: { CARD_BITS: JSON.stringify(patterns) },
    minify: true,
    format: "iife",
    target: "browser",
  })
  if (!compiled.success) {
    throw new AggregateError(compiled.logs)
  }
  const script = (await compiled.outputs[0].text()).replaceAll(
    /<\/script/gi,
    "<\\/script"
  )
  const license = await Bun.file(
    join(import.meta.dir, "../../node_modules/three/LICENSE")
  ).text()
  const html = await Bun.file(
    join(import.meta.dir, "guide.template.html")
  ).text()
  await Bun.write(
    join(destination, "assembly.html"),
    html.replace("/* BUNDLE */", () => "/*" + license + "*/" + script)
  )
}

if (import.meta.main) {
  await prepareRigAssembly(join(import.meta.dir, "../../public/calibration"))
}
