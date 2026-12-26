"use client"

import { useState, useSyncExternalStore } from "react"
import { RigBoardTool } from "./rig-setup-board"
import type { RigBoard } from "./rig-vision.types"
import type { WearerDot, PreparedCardProps, CardEdit } from "./rig-wearer.types"

const preparedSizeChanged = "gazecore-wearer-card-size"
const key = (role: WearerDot) => `gazecore.${role}.square-mm.v1`
const serverSize = () => 0

export const wearerCards = {
  "wearer-first": "First dot · wearer alignment",
  "wearer-second": "Second dot · independent check",
} as const

export function wearerBoard(role: WearerDot, squareMm = 0): RigBoard {
  return { columns: 7, rows: 5, role, squareMm }
}

function subscribeSize(callback: () => void) {
  window.addEventListener(preparedSizeChanged, callback)
  return () => window.removeEventListener(preparedSizeChanged, callback)
}

export function usePreparedSquare(role: WearerDot) {
  return useSyncExternalStore(
    subscribeSize,
    () => {
      try {
        const value = Number(sessionStorage.getItem(key(role)))
        return Number.isFinite(value) && value > 0 ? value : 0
      } catch {
        return 0
      }
    },
    serverSize
  )
}

function PreparedCard({ role }: PreparedCardProps) {
  const prepared = usePreparedSquare(role)
  const [edited, setEdited] = useState<CardEdit | null>(null)
  function remember(board: RigBoard) {
    setEdited((previous) => ({
      initialSize: previous?.initialSize ?? prepared,
      squareMm: board.squareMm,
    }))
    try {
      sessionStorage.setItem(key(role), String(board.squareMm))
      window.dispatchEvent(new Event(preparedSizeChanged))
    } catch {
      // The ruler reading is still available in the current card controls.
    }
  }
  return (
    <RigBoardTool
      key={edited?.initialSize ?? prepared}
      board={wearerBoard(role, edited?.squareMm ?? prepared)}
      label={wearerCards[role]}
      onChange={remember}
    />
  )
}

export function WearerCardKit() {
  return (
    <details className="rounded-md border border-[var(--line)] p-3">
      <summary className="cursor-pointer text-sm font-medium">
        Prepare both wearer cards
      </summary>
      <p className="my-2 text-xs">
        Print or display each coded card at its final size and enter its ruler
        measurement. Keep both for the two wearer holds.
      </p>
      <div className="grid gap-3">
        <PreparedCard role="wearer-first" />
        <PreparedCard role="wearer-second" />
      </div>
    </details>
  )
}
