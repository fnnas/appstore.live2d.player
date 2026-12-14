import { cacheUsage } from './asset-cache';
import { localize, t } from './i18n';

export function cachePanel(current: () => Set<string>) {
  const panel = document.querySelector<HTMLDetailsElement>('#asset-cache')!;
  const limit = document.querySelector<HTMLSelectElement>('#cache-limit')!;
  const usage = document.getElementById('cache-usage')!;
  async function refresh(action?: Set<string> | 'all' | 'trim') {
    const result = await cacheUsage(action, action === 'trim' ? parseInt(limit.value) : undefined).catch(() => undefined);
    if (!result) { localize(usage, '—'); return; }
    limit.value = `${result.limit} MiB`;
    localize(usage, () => `${(result.bytes / 1048576).toFixed(2)} MiB · ${t('cacheHits')} ${result.rate}`);
  }
  panel.ontoggle = () => { if (panel.open) void refresh(); };
  document.getElementById('performance-section')!.addEventListener('click', () => {
    if (panel.open) void refresh();
  });
  limit.onchange = () => void refresh('trim');
  document.getElementById('cache-model')!.onclick = () => void refresh(current());
  document.getElementById('cache-all')!.onclick = () => void refresh('all');
}
