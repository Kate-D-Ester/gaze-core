// Coordinates in the cockpit's design space. The same apertures mask the
// water and determine whether the fish and the player's gaze share a pane.
export function cockpit(canvas: HTMLCanvasElement, steel: HTMLImageElement) {
  const hull = document.createElement("canvas")
  const ctx = hull.getContext("2d")!
  const glass = canvas.getContext("2d")!
  let lastLight = -Infinity
  const middle = new Path2D(
    "M 260 59 Q 500 44 740 59 Q 784 62 780 108 L 751 470 Q 748 511 708 513 Q 500 522 292 513 Q 252 511 249 470 L 220 108 Q 216 62 260 59 Z"
  )
  const left = new Path2D(
    "M -150 -16 L 152 51 Q 187 60 191 98 L 220 472 Q 222 506 186 516 L -150 606 Z"
  )
  const right = new Path2D()
  right.addPath(left, new DOMMatrix([-1, 0, 0, 1, 1000, 0]))
  const windows = [left, middle, right]
  const cutouts = new Path2D()
  cutouts.rect(-150, -75, 1300, 750)
  windows.forEach((p) => cutouts.addPath(p))
  function draw() {
    const scale = Math.min(1.5, devicePixelRatio)
    lastLight = -Infinity
    hull.width = canvas.width = canvas.clientWidth * scale
    hull.height = canvas.height = canvas.clientHeight * scale
    ctx.save()
    ctx.scale(canvas.width / 1300, canvas.height / 750)
    ctx.translate(150, 75)
    const metal = ctx.createLinearGradient(0, 0, 0, 600)
    for (const [offset, color] of [
      [0, "#07131e"],
      [0.14, "#354954"],
      [0.23, "#0f1f2a"],
      [0.72, "#182a34"],
      [0.87, "#41535a"],
      [0.91, "#10202c"],
      [1, "#030b12"],
    ] as const) {
      metal.addColorStop(offset, color)
    }
    ctx.fillStyle = metal
    ctx.fill(cutouts, "evenodd")
    ctx.save()
    ctx.clip(cutouts, "evenodd")
    ctx.globalCompositeOperation = "overlay"
    ctx.drawImage(steel, -150, -75, 1300, 750)
    ctx.restore()
    const rim = ctx.createLinearGradient(0, 48, 0, 530)
    rim.addColorStop(0, "#02080e")
    rim.addColorStop(0.08, "#87a3aa")
    rim.addColorStop(0.25, "#233b48")
    rim.addColorStop(0.72, "#0a1923")
    rim.addColorStop(0.96, "#88b6c2")
    rim.addColorStop(1, "#15242d")
    for (const [index, pane] of windows.entries()) {
      ctx.save()
      ctx.clip(pane)
      const tint = ctx.createLinearGradient(0, 0, 0, 600)
      tint.addColorStop(0, "#9ad9ff3d")
      tint.addColorStop(0.34, "#9ad9ff00")
      tint.addColorStop(0.78, "#02243310")
      tint.addColorStop(1, "#03121ab0")
      ctx.fillStyle = tint
      ctx.fill(pane)
      if (index !== 1) {
        ctx.fillStyle = "#031c3838"
        ctx.fill(pane)
      }
      ctx.lineWidth = 12
      ctx.strokeStyle = "#010912"
      ctx.shadowBlur = 24 * scale
      ctx.shadowColor = "#010916"
      ctx.stroke(pane)
      ctx.restore()
      for (const [width, color] of [
        [19, "#050c12"],
        [17, rim],
        [13, "#020709"],
        [10, rim],
        [5, "#04101a"],
      ] as const) {
        ctx.lineWidth = width
        ctx.strokeStyle = color
        ctx.stroke(pane)
      }
    }
    function bolt(x: number, y: number) {
      const gradient = ctx.createRadialGradient(x - 1, y - 2, 0.1, x, y, 4.6)
      gradient.addColorStop(0, "#adc1c3")
      gradient.addColorStop(0.7, "#304752")
      gradient.addColorStop(1, "#02070d")
      ctx.fillStyle = gradient
      ctx.beginPath()
      ctx.arc(x, y, 4.6, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = "#031320"
      ctx.fillRect(x - 2, y - 0.5, 4, 1)
    }
    for (let i = 0; i < 2; i++) {
      ctx.save()
      if (i) {
        ctx.translate(1000, 0)
        ctx.scale(-1, 1)
      }
      for (let y = 90; y <= 490; y += 50) {
        bolt(205 + (y - 90) * 0.078, y)
      }
      for (let x = 36; x < 470; x += 54) {
        bolt(x, x < 205 ? x * 0.22 - 4 : 30)
        bolt(x, x < 205 ? 574 - x * 0.26 : 538)
      }
      ctx.restore()
    }
    ctx.restore()
    ctx.lineWidth = 19
  }
  let shift = 0
  let lift = 0
  return {
    draw,
    move(
      x: number,
      y: number,
      pan: number,
      tilt: number,
      seconds: number,
      swell: number
    ) {
      // Keep the close window pillars moving faster than the distant reef.
      shift = 0.15 * Math.tanh(2.7 * pan - 0.48 * x)
      lift = 0.115 * Math.tanh(3.7 * tilt + 0.44 * y)
      canvas.style.transform =
        "translate(" + shift * 100 + "vw," + lift * 100 + "dvh)"
      // Reuse the painted hull. Only the specular reflections change with the swell.
      if (Math.abs(seconds - lastLight) < 1 / 24) {
        return
      }
      lastLight = seconds
      glass.globalCompositeOperation = "copy"
      glass.drawImage(hull, 0, 0)
      glass.globalCompositeOperation = "screen"
      glass.save()
      glass.scale(canvas.width / 1300, canvas.height / 750)
      glass.translate(150, 75)
      for (const [index, pane] of windows.entries()) {
        const center =
          [108, 420, 902][index] +
          shift * 720 +
          46 * Math.sin(seconds * 0.52 + index)
        const reflection = glass.createLinearGradient(
          center - 110,
          0,
          center + 135,
          110 - index * 25
        )
        reflection.addColorStop(0, "#b5ebff00")
        reflection.addColorStop(0.4, "#b5ebff04")
        reflection.addColorStop(0.54, "#b5ebff20")
        reflection.addColorStop(0.56, "#b5ebff0a")
        reflection.addColorStop(0.61, "#b5ebff17")
        reflection.addColorStop(1, "#b5ebff00")
        glass.globalAlpha = 0.65 + 0.22 * swell
        glass.fillStyle = reflection
        glass.fill(pane)
        glass.strokeStyle = reflection
        glass.lineWidth = 15
        glass.stroke(pane)
        const glint = glass.createRadialGradient(center, 70, 0, center, 70, 175)
        glint.addColorStop(0, "#94edff99")
        glint.addColorStop(1, "#6cddff00")
        glass.strokeStyle = glint
        glass.lineWidth = 8
        glass.stroke(pane)
      }
      glass.restore()
    },
    paneAt(x: number, y: number) {
      // Invert the camera shift and the 106% design width before hit testing.
      const px = ((x + 0.03 - shift) * 1000) / 1.06
      const py = (y - lift) * 600
      return windows.findIndex(
        (path) =>
          ctx.isPointInPath(path, px, py) && !ctx.isPointInStroke(path, px, py)
      )
    },
  }
}
