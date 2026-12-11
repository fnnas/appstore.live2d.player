import { currentLocale, localize, msg, t, type Text } from '../i18n';
import type { MessageKey } from '../messages';
import type { countModelStatistics } from './count.mjs';

type Statistics = ReturnType<typeof countModelStatistics>;
const count = (value: number) => new Intl.NumberFormat(currentLocale()).format(value);
const memory = (bytes: number) => `${new Intl.NumberFormat(currentLocale(), { maximumFractionDigits: 2 })
  .format(bytes / (1024 * 1024))} MiB`;

export function createModelStatistics<T extends object>(read: (actor: T) => Statistics,
  showTexture: (actor: T, slot: number) => void, showPart: (actor: T, part: number) => void) {
  const panel = document.getElementById('model-statistics') as HTMLDetailsElement;
  const content = document.getElementById('model-statistics-content')!;
  const values = new WeakMap<T, Statistics>();
  let owner: T | null = null;

  function section(title: MessageKey) {
    const group = document.createElement('div');
    const heading = document.createElement('h3');
    localize(heading, msg(title));
    group.append(heading);
    return group;
  }
  function row(parent: HTMLElement, label: Text, value: Text, action?: () => void) {
    const term = document.createElement('dt');
    const data = document.createElement('dd');
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      localize(button, label);
      button.onclick = action;
      term.append(button);
    } else localize(term, label);
    localize(data, value);
    parent.append(term, data);
  }
  function fields(parent: HTMLElement) {
    const list = document.createElement('dl');
    list.className = 'diagnostic-fields';
    parent.append(list);
    return list;
  }
  const geometry = (meshes: number, triangles: number) =>
    `${t('meshStatistics', { count: count(meshes) })} · ${t('triangleStatistics', { count: count(triangles) })}`;

  function render() {
    content.replaceChildren();
    const actor = owner;
    if (!actor || !panel.open) return;
    let stats = values.get(actor);
    if (!stats) {
      stats = read(actor);
      values.set(actor, stats);
    }
    const totals = fields(content);
    for (const [key, value] of [
      ['parameters', stats.parameters], ['parts', stats.parts], ['statisticsMeshes', stats.meshes],
      ['statisticsVertices', stats.vertices], ['statisticsTriangles', stats.triangles],
      ['statisticsMaskedMeshes', stats.maskedMeshes], ['statisticsMaskSources', stats.maskSources],
      ['statisticsMaskSets', stats.maskSets], ['statisticsOffscreens', stats.offscreens],
      ['statisticsMaskedOffscreens', stats.maskedOffscreens]
    ] as const) row(totals, msg(key), () => count(value));
    row(totals, msg('statisticsTextureMemory'), () => memory(stats.textureBytes));

    const textures = section('statisticsAtlases');
    const slots = fields(textures);
    for (const texture of stats.textures) {
      row(slots, () => `${t('resourceTexture')} #${texture.slot}`,
        () => `${texture.width} × ${texture.height} px · ${memory(texture.bytes)} · ${geometry(texture.meshes, texture.triangles)}`,
        () => showTexture(actor, texture.slot));
    }
    content.append(textures);

    if (!stats.largest.length) return;
    const largest = section('statisticsLargestMeshes');
    const meshes = fields(largest);
    for (const mesh of stats.largest) {
      row(meshes, mesh.id, () => `${t('vertexStatistics', { count: count(mesh.vertices) })} · ${
        t('triangleStatistics', { count: count(mesh.triangles) })}`,
      mesh.part >= 0 ? () => showPart(actor, mesh.part) : undefined);
    }
    content.append(largest);
  }
  panel.addEventListener('toggle', render);
  return {
    select(actor: T | null) {
      if (actor === owner) return;
      owner = actor;
      render();
    }
  };
}
