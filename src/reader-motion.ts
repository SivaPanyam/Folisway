export function startReadingScroll(surface: Window | HTMLElement, pixelsPerSecond: number, onEnd: () => void) {
  let frame: number
  let previous: number | undefined
  let remaining = 0
  function tick(time: number) {
    const delta = previous === undefined ? 0 : Math.min(time - previous, 45)
    previous = time
    remaining += pixelsPerSecond * delta / 1000
    const distance = Math.floor(remaining)
    if (distance) {
      remaining -= distance
      const position = 'scrollY' in surface ? surface.scrollY : surface.scrollTop
      surface.scrollBy({ top: distance, behavior: 'instant' })
      if (position === ('scrollY' in surface ? surface.scrollY : surface.scrollTop)) {
        onEnd()
        return
      }
    }
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(frame)
}
