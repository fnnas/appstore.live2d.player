import { localize, msg, type Text } from './i18n';
import type { MessageKey } from './messages';

type Asset = { id: number; name: string; type: string; required: boolean; bytes?: number; error?: string };
const kinds: Record<string, MessageKey> = {
  moc: 'resourceGeometry', texture: 'resourceTexture', motion: 'motions', expression: 'expressions',
  physics: 'physics', pose: 'pose', displayInfo: 'parameterNames', audio: 'resourceAudio', motionSync: 'motionSync'
};

export function inspectResources(assets: Asset[], explain: (code: string) => Text) {
  type State = 'resourceLoading' | 'resourceLoaded' | 'resourcePending';
  const rows = new Map<number, { entry: Asset; status: HTMLElement; kind: HTMLElement; state?: State; error?: string }>();
  const fragment = document.createDocumentFragment();
  for (const entry of assets) {
    const row = document.createElement('div');
    row.className = 'inspect-row';
    const title = document.createElement('span');
    title.textContent = entry.name;
    const kind = document.createElement('small');
    const status = document.createElement('small');
    status.dataset.assetStatus = String(entry.id);
    rows.set(entry.id, { entry, kind, status });
    row.append(title, kind, status);
    fragment.append(row);
  }
  function update(id: number, state?: State, error?: string) {
    const row = rows.get(id);
    if (!row) return;
    row.state = state;
    row.error = error;
    localize(row.kind, msg(kinds[row.entry.type] ?? 'inspectResources'));
    localize(row.status, error || row.entry.error ? explain(error ?? row.entry.error!) :
      msg(state ?? 'resourcePending'));
  }
  return { fragment, update, refresh: () => {
    for (const [id, row] of rows) update(id, row.state, row.error);
  } };
}
