import { t } from './i18n';
import type { PlayerModel } from './renderer';

const panel = document.getElementById('perf-overlay')!;
const toggle = document.querySelector<HTMLInputElement>('#perf-enabled')!;
let start = 0, frames = 0, cpu = 0;

export const monitor = {
  get enabled() { return toggle.checked; },
  reset() {
    start = frames = cpu = 0;
    panel.hidden = true;
  },
  sample(time: number, elapsed: number, actors: { model: PlayerModel }[]) {
    if (!start || time - start > 2000) {
      this.reset();
      start = time;
      return;
    }
    frames++;
    cpu += elapsed;
    if (time - start < 500) return;
    let meshes = 0, triangles = 0;
    const textures = new Map<WebGLTexture, number>();
    for (const { model } of actors) {
      for (const texture of model.textureUsage) textures.set(texture.handle, texture.bytes);
      if (!model.visible) continue;
      const core = model.getModel();
      const count = core.getDrawableCount();
      meshes += count;
      for (let i = 0; i < count; i++) triangles += core.getDrawableVertexIndices(i).length / 3;
    }
    const bytes = [...textures.values()].reduce((sum, size) => sum + size, 0);
    panel.textContent = `${(frames * 1000 / (time - start)).toFixed(1)} FPS · CPU ${(cpu / frames).toFixed(2)} ms\n` +
      `${t('statisticsMeshes')} ${meshes} · ${t('statisticsTriangles')} ${triangles}\n` +
      `${t('statisticsTextureMemory')} ${(bytes / 1048576).toFixed(1)} MiB`;
    panel.hidden = false;
    start = time;
    frames = cpu = 0;
  }
};
toggle.onchange = () => monitor.reset();
