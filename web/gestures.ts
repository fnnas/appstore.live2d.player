const clean = (name: string) => name.toLowerCase().replace(/[\s_-]/g, '');

export function gestureGroup(spec: any, area: string | undefined, direction: string | undefined, inside: boolean) {
  const names = direction ? [`flick${direction}`, 'flick'] : ['tap'];
  const candidates = area ? names.flatMap(name => [name + '@' + clean(area), name + clean(area)]) : [];
  if (inside || area) candidates.push(...names);
  for (const key of candidates) {
    const matches = (group: { name: string }) => clean(group.name) === key;
    const group = spec.motions.find(matches);
    const unavailable = spec.unavailableMotionGroups?.find(matches);
    if (group || unavailable) return { group, unavailable };
  }
  return {};
}

export function flickDirection(dx: number, dy: number) {
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'down' : 'up';
}
