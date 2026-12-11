const invalid = () => Error('physics-config-invalid');
const finite = value => Number.isFinite(value) ? value : null;
const text = value => typeof value === 'string' ? value : '';
const vector = value => ({ x: finite(value?.X), y: finite(value?.Y) });
const range = value => ({
  minimum: finite(value?.Minimum), defaultValue: finite(value?.Default), maximum: finite(value?.Maximum)
});

function mapping(value, field) {
  return {
    parameter: text(value?.[field]?.Id),
    type: text(value?.Type),
    weight: finite(value?.Weight),
    reflect: typeof value?.Reflect === 'boolean' ? value.Reflect : null
  };
}

function physics3Configuration(definition) {
  if (definition?.Version !== 3 || !Array.isArray(definition.PhysicsSettings)) throw invalid();
  const meta = definition.Meta;
  const names = new Map();
  if (Array.isArray(meta?.PhysicsDictionary)) {
    for (const entry of meta.PhysicsDictionary) {
      if (text(entry?.Id) && text(entry.Name)) names.set(entry.Id, entry.Name);
    }
  }
  let entries = 0;
  const groups = definition.PhysicsSettings.map(setting => {
    if (!text(setting?.Id) || !Array.isArray(setting.Input) || !Array.isArray(setting.Output) ||
        !Array.isArray(setting.Vertices)) throw invalid();
    entries += 1 + setting.Input.length + setting.Output.length + setting.Vertices.length;
    if (entries > 32768) throw Error('too-large');
    return {
      id: setting.Id, name: names.get(setting.Id) ?? '',
      inputs: setting.Input.map(value => mapping(value, 'Source')),
      outputs: setting.Output.map(value => ({
        ...mapping(value, 'Destination'), vertex: finite(value?.VertexIndex), scale: finite(value?.Scale)
      })),
      particles: setting.Vertices.map(value => ({
        ...vector(value?.Position), mobility: finite(value?.Mobility), delay: finite(value?.Delay),
        acceleration: finite(value?.Acceleration), radius: finite(value?.Radius)
      })),
      position: range(setting.Normalization?.Position),
      angle: range(setting.Normalization?.Angle)
    };
  });
  return {
    groups, fps: finite(meta?.Fps),
    gravity: vector(meta?.EffectiveForces?.Gravity), wind: vector(meta?.EffectiveForces?.Wind)
  };
}

export function readPhysics3(bytes) {
  let definition;
  try { definition = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw invalid(); }
  return physics3Configuration(definition);
}
