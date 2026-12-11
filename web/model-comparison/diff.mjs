/**
 * Match named items regardless of declaration order. Keep the original order
 * of both sets for display and avoid turning model-supplied names into keys on an object.
 * @template T
 * @param {T[]} left
 * @param {T[]} right
 * @param {(item: T, index: number) => string} key
 * @param {(a: T, b: T) => boolean} equal
 */
function changes(left, right, key, equal) {
  const pairs = new Map();
  left.forEach((a, index) => {
    const id = key(a, index);
    pairs.set(id, { id, a, b: undefined });
  });
  right.forEach((b, index) => {
    const id = key(b, index);
    const pair = pairs.get(id);
    if (pair) pair.b = b;
    else pairs.set(id, { id, a: undefined, b });
  });
  return [...pairs.values()].filter(({ a, b }) => !a || !b || !equal(a, b));
}

export function compareModelDefinitions(a, b) {
  return {
    parameters: changes(a.parameters, b.parameters, field => field.id,
      (left, right) => left.min === right.min && left.max === right.max && left.defaultValue === right.defaultValue),
    parts: changes(a.parts, b.parts, part => part.id, (left, right) => left.defaultValue === right.defaultValue),
    motions: changes(a.motions, b.motions, group => group.name, (left, right) =>
      left.files.length === right.files.length && left.files.every((file, index) => file === right.files[index])),
    textures: changes(a.textures, b.textures, (_, index) => String(index + 1),
      (left, right) => left.width === right.width && left.height === right.height)
  };
}
