import { localize, msg, t } from '../../i18n';
import type { MessageKey } from '../../messages';
import { readPhysics3 } from './definition.mjs';
import { flag, number, physicsTable } from './table';

type Configuration = ReturnType<typeof readPhysics3>;
type Group = Configuration['groups'][number];
const groupLabel = ({ name, id }: Group) => name && name !== id ? `${name} · ${id}` : id;
const optionLimit = 240;
const mappingType = (type: string) => type === 'Angle' ? msg('physicsNormalizedAngle') : type || '—';

function groupDetails(group: Group) {
  const inputs = physicsTable('physicsInput', [
    ['physicsParameterId', row => row.parameter || '—'],
    ['physicsMappingType', row => mappingType(row.type)],
    ['physicsMappingWeight', row => () => number(row.weight)],
    ['physicsMappingReflect', row => flag(row.reflect)]
  ], group.inputs);
  const outputs = physicsTable('physicsOutput', [
    ['physicsParameterId', row => row.parameter || '—'],
    ['physicsMappingType', row => mappingType(row.type)],
    ['physicsMappingWeight', row => () => number(row.weight)],
    ['physicsMappingReflect', row => flag(row.reflect)],
    ['physicsParticleIndex', row => () => number(row.vertex)],
    ['physicsOutputScale', row => () => number(row.scale)]
  ], group.outputs);
  const limits = physicsTable('physicsNormalization', [
    ['physicsMappingType', row => msg(row.label)],
    ['physicsMinimum', row => () => number(row.range.minimum)],
    ['physicsDefault', row => () => number(row.range.defaultValue)],
    ['physicsMaximum', row => () => number(row.range.maximum)]
  ], [
    { label: 'physicsNormalizedPosition' as const, range: group.position },
    { label: 'physicsNormalizedAngle' as const, range: group.angle }
  ]);
  const particles = physicsTable('physicsParticles', [
    ['physicsParticleIndex', (_row, index) => () => number(index)],
    ['physicsX', row => () => number(row.x)],
    ['physicsY', row => () => number(row.y)],
    ['physicsMobility', row => () => number(row.mobility)],
    ['physicsDelay', row => () => number(row.delay)],
    ['physicsAcceleration', row => () => number(row.acceleration)],
    ['physicsRadius', row => () => number(row.radius)]
  ], group.particles);
  return [inputs, outputs, limits, particles];
}

export function createPhysicsFileView(bytes: ArrayBuffer) {
  const { groups, fps, gravity, wind } = readPhysics3(bytes);
  const view = document.createElement('div');
  view.className = 'physics-view';
  const info = document.createElement('p');
  info.className = 'control-note';
  localize(info, () => {
    const totals = t('physicsGroupCount', { count: number(groups.length) });
    return fps === null ? totals : `${totals} · ${number(fps)} FPS`;
  });
  const forces = document.createElement('dl');
  forces.className = 'diagnostic-fields';
  for (const [key, force] of [
    ['gravityX', gravity.x], ['gravityY', gravity.y], ['windX', wind.x], ['windY', wind.y]
  ] satisfies [MessageKey, number | null][]) {
    const name = document.createElement('dt');
    const value = document.createElement('dd');
    localize(name, msg(key));
    localize(value, () => number(force));
    forces.append(name, value);
  }
  view.append(info, forces);
  if (!groups.length) {
    const empty = document.createElement('p');
    empty.className = 'control-note';
    localize(empty, msg('physicsNoGroups'));
    view.append(empty);
    return view;
  }
  const controls = document.createElement('div');
  controls.className = 'motion-curve-controls physics-group-controls';
  const search = document.createElement('input');
  search.type = 'search';
  localize(search, msg('physicsGroupSearch'), 'aria-label');
  localize(search, msg('physicsGroupSearch'), 'placeholder');
  const select = document.createElement('select');
  localize(select, msg('physicsGroup'), 'aria-label');
  controls.append(search, select);
  const note = document.createElement('p');
  note.className = 'control-note';
  note.setAttribute('role', 'status');
  const details = document.createElement('div');
  details.className = 'physics-group-details';
  view.append(controls, note, details);
  let selected: number | undefined;

  function show(index?: number) {
    if (index === selected) return;
    selected = index;
    details.replaceChildren(...(index === undefined ? [] : groupDetails(groups[index])));
  }
  function filter() {
    const term = search.value.trim().toLowerCase();
    const options: HTMLOptionElement[] = [];
    let matches = 0;
    const contains = (value: string) => value.toLowerCase().includes(term);
    const matchesParameter = ({ parameter }: Group['inputs'][number]) => contains(parameter);
    for (const [index, group] of groups.entries()) {
      if (term && !contains(group.id) && !contains(group.name) &&
          !group.inputs.some(matchesParameter) && !group.outputs.some(matchesParameter)) continue;
      if (++matches <= optionLimit) options.push(new Option(groupLabel(group), String(index)));
    }
    select.replaceChildren(...options);
    select.disabled = !options.length;
    if (options.some(option => option.value === String(selected))) select.value = String(selected);
    note.hidden = matches > 0 && matches <= optionLimit;
    if (matches === 0) localize(note, msg('noMatchingFields'));
    if (matches > optionLimit) localize(note, () => t('physicsGroupLimit', {
      shown: number(optionLimit), count: number(matches)
    }));
    show(select.disabled ? undefined : Number(select.value));
  }
  search.oninput = filter;
  select.onchange = () => show(Number(select.value));
  filter();
  return view;
}
