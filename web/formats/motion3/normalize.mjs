const targets = ['Model', 'Parameter', 'PartOpacity'];
export const segmentWidths = [2, 6, 2, 2];
const invalid = () => Error('motion-invalid');

export function normalizeMotion(buffer) {
  let definition;
  try { definition = JSON.parse(new TextDecoder().decode(buffer)); }
  catch { throw invalid(); }
  const meta = definition?.Meta;
  const curves = definition?.Curves;
  if (!Number.isFinite(meta?.Duration) || meta.Duration <= 0 || !Array.isArray(curves)) throw invalid();

  let pointCount = 0;
  let segmentCount = 0;
  let isOrdered = true;
  let previousTarget = 0;
  const groups = targets.map(() => []);
  for (const curve of curves) {
    const target = targets.indexOf(curve?.Target);
    const segments = curve?.Segments;
    if (target < 0 || typeof curve.Id !== 'string' || !curve.Id || !Array.isArray(segments) ||
        segments.length < 5 || !segments.every(Number.isFinite)) throw invalid();
    isOrdered &&= previousTarget <= target;
    previousTarget = target;
    groups[target].push(curve);
    pointCount++;
    for (let index = 2; index < segments.length;) {
      const width = segmentWidths[segments[index]];
      if (!width || index + width >= segments.length) throw invalid();
      pointCount += width / 2;
      segmentCount++;
      index += width + 1;
    }
  }

  const events = definition.UserData ?? [];
  if (!Array.isArray(events) || events.some(event =>
    !Number.isFinite(event?.Time) || typeof event.Value !== 'string')) throw invalid();

  // The SDK allocates from the declared counts and reads curves in target order.
  if (isOrdered && meta.CurveCount === curves.length && meta.TotalSegmentCount === segmentCount &&
      meta.TotalPointCount === pointCount && (meta.UserDataCount ?? 0) === events.length) {
    return { definition, bytes: buffer };
  }
  const bytes = new TextEncoder().encode(JSON.stringify({
    ...definition,
    Meta: { ...meta, CurveCount: curves.length, TotalSegmentCount: segmentCount, TotalPointCount: pointCount,
      UserDataCount: events.length },
    Curves: groups.flat()
  }));
  return { definition, bytes: bytes.buffer };
}
