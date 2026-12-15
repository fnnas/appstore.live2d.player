import { sidecarType } from '../../../app/formats/sidecar/format.mjs';
import { localize, msg } from '../../i18n';
import { showDataTree } from '../data-tree';

export function showSidecar(filename: string, bytes: ArrayBuffer, target: HTMLDivElement,
  expression?: (legacy: boolean, ids: string[]) => (() => void) | undefined) {
  const kind = sidecarType(filename);
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw Error('invalid-project'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('invalid-project');
  const legacy = Array.isArray(data.params);
  const rows = legacy ? data.params : data.Parameters;
  const valid = {
    expressions: Array.isArray(rows),
    poseEffects: Array.isArray(data.Groups ?? data.parts_visible),
    physicsConfiguration: Array.isArray(data.physics_hair),
    parameterNames: [data.Parameters, data.Parts, data.ParameterGroups].some(Array.isArray),
    meshUserData: Array.isArray(data.UserData),
    motionSync: Array.isArray(data.Settings),
    vtube: Object.keys(data).length > 0
  };
  if (!kind || !valid[kind]) throw Error('invalid-project');
  const heading = document.createElement('h2');
  if (kind === 'vtube') heading.textContent = 'VTube Studio';
  else localize(heading, msg(kind));
  const search = document.createElement('input');
  search.type = 'search';
  localize(search, msg('searchNameId'), 'placeholder');
  localize(search, msg('searchNameId'), 'aria-label');
  target.append(heading, search);
  const tree = showDataTree(data, target);
  if (kind === 'expressions' && rows.every(row => typeof row?.[legacy ? 'id' : 'Id'] === 'string' &&
      Number.isFinite(row[legacy ? 'val' : 'Value']))) {
    const apply = expression?.(legacy, rows.map(row => row[legacy ? 'id' : 'Id']));
    if (apply) {
      const button = document.createElement('button');
      button.type = 'button';
      localize(button, msg('preview'));
      button.onclick = apply;
      search.before(button);
    }
  }
  const entries = Array.from(tree.querySelectorAll('li')).reverse();
  const expanded = new Set(tree.querySelectorAll('details[open]'));
  search.oninput = () => {
    const query = search.value.trim().toLowerCase();
    for (const item of entries) {
      const section = item.firstElementChild;
      if (section instanceof HTMLDetailsElement) {
        const match = Array.from(section.lastElementChild!.children).some(child => !(child as HTMLElement).hidden);
        item.hidden = !match && !section.firstElementChild!.textContent!.toLowerCase().includes(query);
        section.open = query ? match : expanded.has(section);
      } else item.hidden = !item.textContent!.toLowerCase().includes(query);
    }
  };
}
