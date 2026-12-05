// Pure view math for InfiniteCanvas.

/** What a wheel event over the canvas should do: 'zoom', 'pan' or 'scroll' (leave it to the page). */
export function wheelIntent(event, fullscreen = false) {
  if (event.ctrlKey || event.metaKey) return 'zoom'
  return fullscreen ? 'pan' : 'scroll'
}

// Below this width the automatic fit keeps cards readable instead of shrinking the
// whole bracket to a quarter of its size; the rest is reached by panning.
export const NARROW_WIDTH = 640
export const READABLE_SCALE = 0.6

/**
 * Transform that fits `content` into `container`. Mode 'all' shows everything (never
 * above 100 %); mode 'readable' does the same on wide screens, but on narrow ones it
 * stops at READABLE_SCALE and anchors the bracket to the top-left corner.
 *
 * With `freeHeight` the container is not given a height: the fit follows the width
 * only and the result also carries the `height` the container should take (the
 * fitted content plus padding, at least `minHeight`), with the content centred in
 * it. A CSS transform does not shrink the layout box, so without this the canvas
 * stays as tall as the unscaled bracket and empty bands remain above and below.
 */
export function fitTransform(container, content, { mode = 'readable', padding = 40, minScale = 0.1, freeHeight = false, minHeight = 0 } = {}) {
  if (!container?.width || (!freeHeight && !container?.height) || !content?.width || !content?.height) return null
  const narrow = container.width < NARROW_WIDTH
  const pad = narrow ? 12 : padding
  const widthFit = (container.width - pad * 2) / content.width
  const fit = freeHeight ? Math.min(widthFit, 1) : Math.min(widthFit, (container.height - pad * 2) / content.height, 1)
  const floor = mode === 'readable' && narrow ? READABLE_SCALE : minScale
  const scale = Math.max(fit, floor, minScale)
  const overflowsX = content.width * scale > container.width - pad * 2
  const translateX = overflowsX ? pad : (container.width - content.width * scale) / 2
  if (freeHeight) {
    const height = Math.ceil(Math.max(content.height * scale + pad * 2, minHeight || 0))
    return { scale, translateX, translateY: (height - content.height * scale) / 2, height }
  }
  const overflowsY = content.height * scale > container.height - pad * 2
  return {
    scale,
    translateX,
    translateY: overflowsY ? pad : (container.height - content.height * scale) / 2,
  }
}
