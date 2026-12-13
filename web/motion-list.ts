import { normalizeMotion } from './formats/motion3/normalize.mjs';
import { legacyMotion } from './formats/cubism2/animation';
import { localize, msg, t, type Text } from './i18n';
import type { Asset } from './inspection';

type Entry = { name: string; asset: number; text?: string; sound?: number; fadeIn?: number; fadeOut?: number };
function parse(bytes: ArrayBuffer, legacy: boolean, entry: Entry) {
  if (legacy) {
    const parsed = legacyMotion(bytes, entry);
    const curves = parsed.curveSources();
    return { duration: parsed.duration, fps: parsed.fps, curves, events: 0,
      points: curves.reduce((n, c) => n + c.open().keyCount, 0), fadeIn: parsed.fadeIn, fadeOut: parsed.fadeOut };
  }
  const { bytes: normalized } = normalizeMotion(bytes);
  const { Meta, Curves, UserData, FadeInTime, FadeOutTime } = JSON.parse(new TextDecoder().decode(normalized));
  return { duration: Meta.Duration, fps: Meta.Fps, points: Meta.TotalPointCount, events: UserData?.length ?? 0,
    fadeIn: entry.fadeIn ?? FadeInTime ?? Meta.FadeInTime, fadeOut: entry.fadeOut ?? FadeOutTime ?? Meta.FadeOutTime,
    curves: Curves.map((c: any) => ({ id: c.Id, target: c.Target })) };
}
const info = new WeakMap<Entry, ReturnType<typeof parse>>();
export function motionList(container: HTMLElement, groups: { name: string; entries: Entry[] }[], inventory: Asset[],
  legacy: boolean, load: (entry: Entry, signal: AbortSignal) => Promise<ArrayBuffer>, play: (entry: Entry) => void,
  reveal: (kind: 'parameters' | 'parts', id: string) => void, explain: (error: unknown) => Text) {
  const files = new Map(inventory.map(asset => [asset.id, asset.name]));
  const search = document.querySelector<HTMLInputElement>('#motion-search')!;
  const kind = document.querySelector<HTMLSelectElement>('#motion-kind')!;
  const seconds = document.querySelector<HTMLInputElement>('#motion-min')!;
  const rows: { entry: Entry; row: HTMLElement; text: string; heading: HTMLElement }[] = [];
  const owner = new AbortController();
  let scan: AbortController | undefined;
  search.value = seconds.value = kind.value = '';
  async function read(entry: Entry, signal: AbortSignal) {
    let data = info.get(entry);
    if (!data) {
      data = parse(await load(entry, signal), legacy, entry);
      info.set(entry, data);
    }
    return data;
  }
  for (const group of groups) {
    const heading = document.createElement('h3');
    heading.textContent = group.name;
    container.append(heading);
    for (const entry of group.entries) {
      const row = document.createElement('div');
      row.className = 'motion-row';
      const button = document.createElement('button');
      button.textContent = entry.name;
      button.dataset.asset = String(entry.asset);
      button.onclick = () => play(entry);
      const toggle = document.createElement('button');
      toggle.className = 'quiet';
      toggle.textContent = 'ⓘ';
      localize(toggle, msg('viewPartDetails'), 'aria-label');
      localize(toggle, msg('viewPartDetails'), 'title');
      const details = document.createElement('div');
      details.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      toggle.onclick = async () => {
        details.hidden = !details.hidden;
        toggle.setAttribute('aria-expanded', String(!details.hidden));
        if (details.hidden || details.childElementCount) return;
        const line = (text: Text) => {
          const p = document.createElement('p');
          localize(p, text);
          details.append(p);
        };
        line(msg('resourceLoading'));
        try {
          const data = await read(entry, owner.signal);
          if (owner.signal.aborted) return;
          details.replaceChildren();
          line(`${group.name} · ${files.get(entry.asset) ?? entry.name}`);
          line(() => `${t('motionFileSummary', { duration: `${data.duration} s`, count: data.curves.length })} · ${data.fps ?? '—'} FPS`);
          line(() => `${t('motionPoints')} ${data.points} · ${t('motionFileEvents', { count: data.events })}`);
          line(() => `${t('motionFades')} ${data.fadeIn ?? '—'} / ${data.fadeOut ?? '—'} s`);
          if (entry.sound != null) line(() => `${t('resourceAudio')} · ${files.get(entry.sound!) ?? '—'}`);
          if (entry.text) line(entry.text);
          for (const curve of data.curves) {
            if (curve.target === 'Model') continue;
            const link = document.createElement('button');
            link.textContent = curve.id;
            link.onclick = () => reveal(curve.target === 'PartOpacity' ? 'parts' : 'parameters', curve.id);
            details.append(link);
          }
        } catch (error) {
          details.replaceChildren();
          if (!owner.signal.aborted) line(explain(error));
        }
      };
      row.append(button, toggle, details);
      container.append(row);
      rows.push({ entry, row, heading, text: [entry.name, group.name, files.get(entry.asset), entry.text].join(' ').toLowerCase() });
    }
  }
  const status = document.createElement('p');
  container.append(status);
  async function filter() {
    scan?.abort();
    scan = new AbortController();
    const { signal } = scan;
    const term = search.value.trim().toLowerCase();
    const min = seconds.valueAsNumber || 0;
    const candidates = rows.filter(({ entry, text }) => text.includes(term) &&
      (!kind.value || ({ audio: entry.sound != null, silent: entry.sound == null,
        text: Boolean(entry.text), unspoken: !entry.text })[kind.value]));
    for (const { heading, row } of rows) heading.hidden = row.hidden = true;
    status.hidden = false;
    localize(status, msg('resourceLoading'));
    let count = 0;
    for (const { entry, row, heading } of candidates) {
      if (min > 0) {
        try { if ((await read(entry, signal)).duration < min) continue; }
        catch { if (signal.aborted) return; continue; }
        if (signal.aborted) return;
      }
      heading.hidden = row.hidden = false;
      count++;
    }
    status.hidden = count > 0;
    localize(status, msg('noMatchingFields'));
  }
  search.oninput = kind.onchange = seconds.onchange = filter;
  status.hidden = true;
  return () => { owner.abort(); scan?.abort(); search.oninput = kind.onchange = seconds.onchange = null; };
}
