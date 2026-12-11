import { localize, msg, t, type Text } from './i18n';
import type { MessageKey } from './messages';

export type Asset = { id: number; name: string; reference?: string; type: string; required: boolean; bytes?: number;
  error?: string; cacheKey?: string };
const kinds: Record<string, MessageKey> = {
  moc: 'resourceGeometry', texture: 'resourceTexture', motion: 'motions', expression: 'expressions',
  physics: 'physics', pose: 'pose', displayInfo: 'parameterNames', audio: 'resourceAudio', motionSync: 'motionSync',
  userData: 'meshUserData'
};
export const resourceKind = (type: string) => kinds[type] ?? 'inspectResources';
const contentErrors = new Set(['invalid-json', 'motion-invalid', 'texture-invalid', 'audio-decode-failed']);

export function inspectResources(assets: Asset[], explain: (code: string) => Text) {
  type State = 'resourceLoading' | 'resourceLoaded' | 'resourcePending' | 'resourceReady';
  const rows = new Map<number, { entry: Asset; status: HTMLElement; kind: HTMLElement; timing: HTMLElement;
    state?: State; error?: string; request?: number; decode?: number; bytes?: number }>();
  const fragment = document.createDocumentFragment();
  for (const entry of assets) {
    const row = document.createElement('div');
    row.className = 'inspect-row';
    const title = document.createElement('span');
    title.textContent = entry.name;
    const kind = document.createElement('small');
    const status = document.createElement('small');
    const timing = document.createElement('small');
    status.dataset.assetStatus = String(entry.id);
    rows.set(entry.id, { entry, kind, status, timing });
    row.append(title, kind, status, timing);
    fragment.append(row);
  }
  function update(id: number, state?: State, error?: string) {
    const row = rows.get(id);
    if (!row) return;
    row.state = state;
    row.error = error;
    localize(row.kind, msg(resourceKind(row.entry.type)));
    localize(row.status, error || row.entry.error ? explain(error ?? row.entry.error!) :
      msg(state ?? 'resourcePending'));
    localize(row.timing, () => [
      row.bytes === undefined ? '' : `${(row.bytes / 1024).toFixed(1)} KiB`,
      row.request === undefined ? '' : `${t('assetRequestTime')} ${row.request.toFixed(0)} ms`,
      row.decode === undefined ? '' : `${t('textureDecodeTime')} ${row.decode.toFixed(0)} ms`
    ].filter(Boolean).join(' · '));
  }
  return {
    fragment,
    update,
    inventory: () => assets.slice(),
    contentError(id: number) {
      const error = rows.get(id)?.error;
      return error && contentErrors.has(error) ? error : undefined;
    },
    audioAssets: () => [...rows.values()].filter(row => row.entry.type === 'audio').map(row => ({
      id: row.entry.id, state: row.state, error: row.error ?? row.entry.error
    })),
    audioChecked: (id: number, error?: string) => {
      const row = rows.get(id);
      if (row && !row.state && !row.error) update(id, 'resourceReady', error);
    },
    cacheKey: (id: number) => rows.get(id)?.entry.cacheKey,
    record: (id: number, value: { bytes?: number; request?: number; decode?: number }) => {
      const row = rows.get(id);
      if (!row) return;
      Object.assign(row, value);
      update(id, row.state, row.error);
    },
    refresh: () => {
      for (const [id, row] of rows) update(id, row.state, row.error);
    }
  };
}

export function measurePreview(start: number, manifest: number) {
  const frames: number[] = [];
  let slow = 0;
  let firstFrame: number | undefined;
  return {
    manifest,
    decode: 0,
    upload: 0,
    get firstFrame() { return firstFrame; },
    frame(time: number, interval: number, ready: boolean) {
      if (!ready) return;
      if (firstFrame === undefined) { firstFrame = time - start; return; }
      if (!(interval > 0)) return;
      if (frames.length === 120) frames.shift();
      frames.push(interval);
      if (interval > 50) slow++;
    },
    frames() {
      const average = frames.length ? frames.reduce((sum, value) => sum + value, 0) / frames.length : 0;
      return { average, slow };
    }
  };
}
