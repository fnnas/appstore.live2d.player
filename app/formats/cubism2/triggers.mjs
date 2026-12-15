export function legacyTriggers(source, model) {
  if (!Array.isArray(source)) return;
  const groups = new Map(model.motions.map(group => [group.name, group]));
  const triggers = [];
  for (const item of source.slice(0, 128)) {
    if (!['click', 'stroke'].includes(item?.actionType) || !Array.isArray(item.action) ||
        !model.hitAreas.some(area => area.id === item.id)) continue;
    const names = item.action.slice(0, 16).filter(name => groups.has(name));
    if (!names.length) continue;
    const text = typeof item.dialogue === 'string' ? item.dialogue.trim().slice(0, 2000) : '';
    triggers.push({ id: item.id, swipe: item.actionType === 'stroke', names, text });
  }
  if (triggers.length) model.triggers = triggers;
}

export function triggeredMotion(spec, id, swipe) {
  const trigger = spec.triggers?.find(item => item.id === id && item.swipe === swipe);
  if (!trigger) return;
  for (const name of trigger.names) {
    const group = spec.motions.find(item => item.name === name);
    if (group?.entries.length) return { group, text: trigger.text };
  }
  const unavailable = spec.unavailableMotionGroups?.find(item => trigger.names.includes(item.name));
  return { unavailable };
}
