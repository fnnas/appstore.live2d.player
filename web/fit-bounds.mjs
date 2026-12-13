// Only constrain axes where scenery extends far beyond both canvas edges.
// A one-sided extension can be a prop that belongs in the fitted view.
function surrounds(center, span, origin, size) {
  return span >= 4 * size && Math.abs(center - origin) <= (span - 3 * size) / 2;
}

export function fitBounds(bounds, canvas) {
  if (!canvas) return bounds;
  const { CanvasWidth, CanvasHeight, CanvasOriginX, CanvasOriginY, PixelsPerUnit: unit } = canvas;
  const width = CanvasWidth / unit, height = CanvasHeight / unit;
  const x = (CanvasWidth / 2 - CanvasOriginX) / unit;
  const y = (CanvasOriginY - CanvasHeight / 2) / unit;
  if (![unit, x, y, width, height].every(Number.isFinite) || unit <= 0 || width <= 0 || height <= 0) return bounds;
  const wide = surrounds(bounds.x, bounds.width, x, width);
  const tall = surrounds(bounds.y, bounds.height, y, height);
  if (!wide && !tall) return bounds;
  return {
    x: wide ? x : bounds.x, width: wide ? width : bounds.width,
    y: tall ? y : bounds.y, height: tall ? height : bounds.height
  };
}
