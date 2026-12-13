import { localize, t } from './i18n';

const transfers = new WeakMap<AbortSignal, { receive: (bytes: number) => void; finish: () => void }>();
export function trackLoading(signal: AbortSignal, total: number, target: HTMLElement) {
  const start = performance.now();
  let received = 0, done = 0, last = 0;
  function display(force: boolean) {
    const now = performance.now();
    if (signal.aborted || (!force && now - last < 120)) return;
    last = now;
    const size = received / 1048576;
    const rate = size * 1000 / Math.max(1, now - start);
    localize(target, () => `${t('resourceLoading')} ${done}/${total} · ${size.toFixed(2)} MiB · ${rate.toFixed(2)} MiB/s`);
  }
  transfers.set(signal, {
    receive(bytes) { received += bytes; display(false); },
    finish() { done++; display(true); }
  });
  display(true);
  return () => transfers.delete(signal);
}
export function completeAsset(signal: AbortSignal) { transfers.get(signal)?.finish(); }
export function monitored(response: Response, signal: AbortSignal) {
  const transfer = transfers.get(signal);
  if (!transfer || !response.ok || !response.body) return response;
  const body = response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      transfer.receive(chunk.byteLength);
      controller.enqueue(chunk);
    }
  }));
  return new Response(body, { headers: response.headers });
}
