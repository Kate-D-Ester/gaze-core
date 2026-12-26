"use client"

import { useEffect, useRef, useState } from "react"
import { drawBoardPage } from "@/features/scene-eye-tracking/rig-setup-card"
import { renderRigBoard } from "@/features/scene-eye-tracking/rig-vision"
import type { RigBoard } from "@/features/scene-eye-tracking/rig-vision"

const roles = [
  "left",
  "right",
  "scene",
  "wearer-first",
  "wearer-second",
] as const

export default function CalibrationBoardPage() {
  const frame = useRef<HTMLIFrameElement>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    let active = true
    async function show() {
      const params = new URLSearchParams(window.location.search)
      const role = roles.find((value) => value === params.get("role"))
      const squareMm = Number(params.get("mm"))
      if (
        !role ||
        !Number.isFinite(squareMm) ||
        squareMm <= 0 ||
        squareMm > 100
      ) {
        throw new Error(
          "Open a measured board from Rig setup or wearer calibration."
        )
      }
      const board: RigBoard = { columns: 7, rows: 5, role, squareMm }
      const label = params.get("label")?.slice(0, 80) || "Calibration board"
      const pixels = await renderRigBoard(board)
      const doc = frame.current?.contentDocument
      if (!active || !doc) {
        return
      }
      const canvas = document.createElement("canvas")
      canvas.width = pixels.width
      canvas.height = pixels.height
      const ctx = canvas.getContext("2d")
      if (!ctx) {
        throw new Error("This browser could not draw the checkerboard.")
      }
      ctx.putImageData(pixels, 0, 0)
      document.title = label
      const image = drawBoardPage(
        doc,
        label,
        canvas.toDataURL("image/png"),
        board,
        role.startsWith("wearer-"),
        () => window.close()
      )
      if (params.get("print") === "1") {
        await image.decode()
        if (active) {
          doc.defaultView?.print()
        }
      }
    }
    void show().catch((issue) => {
      if (active) {
        setError(
          issue instanceof Error ? issue.message : "Unable to open this board."
        )
      }
    })
    return () => {
      active = false
    }
  }, [])
  return error ? (
    <p role="alert">{error}</p>
  ) : (
    <iframe
      title="Screen calibration board"
      ref={frame}
      allowFullScreen
      className="fixed inset-0 h-dvh w-full border-0 bg-white"
    />
  )
}
