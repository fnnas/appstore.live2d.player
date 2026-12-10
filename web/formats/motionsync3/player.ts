import { LogLevel } from '@cubism/live2dcubismframework';
import type { CubismModel } from '@cubism/model/cubismmodel';
import { base } from '../../auth';

const rate = 48000;
export const maxMotionSyncSeconds = 180;
let core: Promise<void> | undefined;

function loadCore() {
  core ??= (async () => {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `${base}/vendor/live2dcubismmotionsynccore.min.js`;
      script.onload = () => resolve();
      script.onerror = () => reject(Error('motion-sync-unavailable'));
      document.head.append(script);
    });
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        const engine = (globalThis as any).Live2DCubismMotionSyncCore.CubismMotionSyncEngine;
        if (engine.csmMotionSyncGetEngineVersion()) return;
      } catch {
        // The script can finish loading before its WebAssembly module is ready.
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('motion-sync-unavailable');
  })();
  return core;
}

function configuration(buffer: ArrayBuffer, mapping?: string) {
  const json = JSON.parse(new TextDecoder().decode(buffer));
  if (json?.Version !== 1 || !Array.isArray(json.Settings) || !json.Settings.length || json.Settings.length > 32) {
    throw Error('invalid-json');
  }
  const dictionary = Array.isArray(json.Meta?.Dictionary) ? json.Meta.Dictionary : [];
  const name = dictionary.find(item => item?.Name === mapping)?.Id ?? mapping;
  const setting = json.Settings.find(item => item?.AnalysisType === 'CRI' && (!name || item.Id === name));
  if (!setting) throw Error('motion-sync-unavailable');
  const selected = { ...json, Meta: { ...json.Meta, SettingCount: 1,
    Dictionary: dictionary.filter(item => item?.Id === setting.Id) }, Settings: [setting] };
  return new TextEncoder().encode(JSON.stringify(selected)).buffer;
}

export async function prepareMotionSync(model: CubismModel, config: ArrayBuffer, blob: Blob, mapping: string | undefined,
  active: () => boolean) {
  const definition = configuration(config, mapping);
  const decoder = new OfflineAudioContext(1, 1, rate);
  const [, audio] = await Promise.all([loadCore(), blob.arrayBuffer().then(bytes => decoder.decodeAudioData(bytes))]);
  const { CubismMotionSync } = await import('@motionsync/live2dcubismmotionsync');
  if (!active()) throw new DOMException('Canceled', 'AbortError');
  if (audio.duration > maxMotionSyncSeconds) throw Error('motion-sync-unavailable');
  if (!CubismMotionSync.isStarted()) {
    CubismMotionSync.startUp({ logFunction: () => {}, loggingLevel: LogLevel.LogLevel_Off, engineConfig: null });
    CubismMotionSync.initialize();
  }
  const samples = new Float32Array(audio.length);
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const source = audio.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) samples[i] += source[i] / audio.numberOfChannels;
  }
  function create() {
    const value = CubismMotionSync.create(model, definition, definition.byteLength, rate);
    if (!value) throw Error('motion-sync-unavailable');
    return value;
  }
  let engine: ReturnType<typeof create> | undefined = create();
  let cursor = 0;
  let last = -1;
  function release() {
    const previous = engine;
    engine = undefined;
    previous?.release();
  }
  return {
    apply(time: number) {
      if (!engine || time < 0 || time >= audio.duration) return false;
      const sample = Math.floor(time * rate);
      const seek = last < 0 || sample < last || sample - last > rate / 8;
      if (seek) {
        if (last >= 0) {
          release();
          engine = create();
        }
        cursor = Math.max(0, sample - 2400);
      }
      const limit = Math.min(samples.length, sample + 1920);
      const slice = samples.subarray(cursor, limit);
      engine.setSoundBuffer(0, slice as unknown as number[], 0);
      engine.updateParameters(model, seek ? .05 : (sample - last) / rate);
      const processed = engine.getLastTotalProcessedCount(0);
      if (!Number.isFinite(processed) || processed < 0 || processed > slice.length) throw Error('motion-sync-unavailable');
      cursor += processed;
      last = sample;
      return true;
    },
    release
  };
}
