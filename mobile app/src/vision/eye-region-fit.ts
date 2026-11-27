type Region = { x: number; y: number; width: number; height: number }

/** Preserve a saved crop where possible; recover a useful region on a smaller camera. */
export function fitEyeRegion(region: Region, width: number, height: number): Region {
  if (![width, height, region.x, region.y, region.width, region.height].every(Number.isFinite) || width < 24 || height < 24) return region
  const left = Math.max(0, Math.round(region.x))
  const top = Math.max(0, Math.round(region.y))
  const right = Math.min(width, Math.round(region.x + region.width))
  const bottom = Math.min(height, Math.round(region.y + region.height))
  const overlapWidth = Math.max(0, right - left)
  const overlapHeight = Math.max(0, bottom - top)
  if (overlapWidth >= 24 && overlapHeight >= 24 && overlapWidth * overlapHeight >= region.width * region.height * 0.5) {
    return { x: left, y: top, width: overlapWidth, height: overlapHeight }
  }
  const x = Math.round(width * 0.05)
  const y = Math.round(height * 0.05)
  return { x, y, width: width - 2 * x, height: height - 2 * y }
}
