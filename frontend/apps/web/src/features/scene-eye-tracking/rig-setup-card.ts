import { FIXATION_DOT_SQUARE_RATIO } from "./calibration-card-sizes"
import type { RigBoard } from "./rig-vision"

/** Keep the printed paper and on-screen target in the same outer-grid coordinate system. */
export function drawBoardPage(
  doc: Document,
  label: string,
  dataUrl: string,
  board: RigBoard,
  fixation: boolean,
  closeTarget = () => doc.defaultView?.close()
) {
  const { columns, rows, squareMm } = board
  const widthMm = (columns + 2) * squareMm
  const heightMm = (rows + 2) * squareMm
  const landscape = widthMm > 190
  const fitsA4 = landscape ? widthMm <= 281 && heightMm <= 180 : heightMm <= 260
  const orientation = landscape ? "landscape" : "portrait"
  const paperSize = fitsA4 ? `size:A4 ${orientation};` : ""
  doc.title = label
  doc.body.replaceChildren()
  doc.head.querySelector("[data-card-style]")?.remove()
  const style = doc.createElement("style")
  style.setAttribute("data-card-style", "")
  style.textContent = `
    *{box-sizing:border-box} body{margin:0;background:#e9e9e9;color:#171717;font:16px system-ui,sans-serif}
    nav{display:flex;gap:.65rem;align-items:center;flex-wrap:wrap;padding:.8rem}
    button{font:inherit;padding:.4rem .9rem;cursor:pointer} main{min-height:75vh;display:grid;place-items:center}
    figure{margin:0;position:relative;outline:1px dashed #666;background:white;color:black;line-height:1;font-family:Arial,sans-serif}
    .print-label{display:none}img{position:absolute;display:block;image-rendering:pixelated}
    .label{position:absolute;text-align:center;white-space:nowrap;left:0;right:0}
    .corner{position:absolute;font-weight:bold}.origin{left:3%;top:9%}.x{right:3%;top:9%}.y{left:3%;bottom:9%}
    [data-fixation]{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);background:#df181c;border-radius:100%}
    @page{${paperSize}margin:7mm} @media print{html,body{background:white}nav{display:none}main{min-height:0;display:block}
      .print-label{display:block;margin:0 0 4mm;font:700 15pt system-ui,sans-serif}.print-label small{display:block;font:9pt system-ui,sans-serif;margin:.8mm 0}figure{margin:1mm;break-inside:avoid;print-color-adjust:exact;-webkit-print-color-adjust:exact}}
  `
  doc.head.append(style)
  const nav = doc.createElement("nav")
  const heading = doc.createElement("strong")
  heading.textContent = label
  nav.append(heading)
  for (const [title, run] of [
    [
      "Full screen",
      () => doc.documentElement.requestFullscreen?.().catch(() => {}),
    ],
    ["Print card", () => doc.defaultView?.print()],
    ["Close", closeTarget],
  ] as const) {
    const button = doc.createElement("button")
    button.type = "button"
    button.textContent = title
    button.onclick = run
    nav.append(button)
  }
  const main = doc.createElement("main")
  const figure = doc.createElement("figure")
  figure.setAttribute("aria-label", label + " calibration card")
  figure.style.width = `${(columns + 2) * squareMm}mm`
  figure.style.height = `${(rows + 2) * squareMm}mm`
  figure.style.fontSize = `${squareMm * 0.31}mm`
  const img = doc.createElement("img")
  img.alt = "Coded checkerboard"
  img.src = dataUrl
  img.style.width = `${columns * squareMm}mm`
  img.style.height = `${rows * squareMm}mm`
  img.style.left = img.style.top = `${squareMm}mm`
  figure.append(img)
  const addText = (className: string, text: string) => {
    const span = doc.createElement("span")
    span.className = className
    span.textContent = text
    figure.append(span)
    return span
  }
  addText("label", label).style.top = "3%"
  addText("corner origin", "O")
  addText("corner x", "X")
  addText("corner y", "Y")
  addText(
    "label",
    `${columns} × ${rows} · ${squareMm} mm nominal`
  ).style.bottom = "3%"
  if (fixation) {
    const dot = doc.createElement("span")
    dot.dataset.fixation = ""
    dot.setAttribute("aria-label", "Fixation point")
    dot.style.width =
      dot.style.height = `${squareMm * FIXATION_DOT_SQUARE_RATIO}mm`
    figure.append(dot)
  }
  const printLabel = doc.createElement("div")
  printLabel.className = "print-label"
  printLabel.textContent = label
  const key = doc.createElement("small")
  key.textContent = fitsA4
    ? "Print at actual size. Measure the checker pattern from O to X. Keep the white border."
    : "Use paper large enough for this card and print at actual size. Measure the checker pattern from O to X."
  printLabel.append(key)
  main.append(printLabel, figure)
  doc.body.append(nav, main)
  return img
}
