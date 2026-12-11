import { currentLocale, localize, msg, t, type Text } from '../i18n';
import type { MessageKey } from '../messages';
import { createMotionPlot } from './plot';
import type { CurveSampler, MotionCurve } from './types';

type Track = { time: number; duration: number; curves(): MotionCurve[] };
type Selection = { filter: string; index?: number };
const targetName: Record<MotionCurve['target'], MessageKey> = {
  Model: 'model', Parameter: 'parameters', PartOpacity: 'motionCurvePartOpacity'
};
const optionLimit = 240;

export function bindMotionCurves(root: HTMLElement, seek: (time: number) => void) {
  const filter = root.querySelector<HTMLInputElement>('input[type=search]')!;
  const select = root.querySelector('select')!;
  const status = root.querySelector<HTMLElement>('[role=status]')!;
  const canvas = root.querySelector('canvas')!;
  const value = root.querySelector('output')!;
  const plot = createMotionPlot(canvas);
  const selections = new WeakMap<Track, Selection>();
  let track: Track | null = null;
  let curves: MotionCurve[] = [];
  let sampler: CurveSampler | undefined;
  let selection: Selection | undefined;
  let lastTime = NaN, lastValue = NaN;

  function paint() {
    if (!track || !sampler || !canvas.clientWidth) return;
    const { time, duration } = track;
    const sample = sampler.sample(time);
    plot.draw(sampler, duration, time, sample);
    if (time === lastTime && Object.is(sample, lastValue)) return;
    lastTime = time;
    lastValue = sample;
    localize(value, () => {
      const locale = currentLocale();
      const time = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(lastTime);
      const number = new Intl.NumberFormat(locale, { maximumSignificantDigits: 7 });
      return t('motionCurveSample', { time, value: Number.isFinite(lastValue) ? number.format(lastValue) : '—' });
    });
  }

  function choose(index?: number) {
    if (!selection) return;
    selection.index = index;
    lastTime = lastValue = NaN;
    sampler = index === undefined ? undefined : curves[index]?.open();
    canvas.hidden = value.hidden = !sampler;
    plot.clear();
    paint();
  }

  function options() {
    if (!selection) return;
    const wanted = selection.filter.trim().toLowerCase();
    const matches: number[] = [];
    let count = 0;
    for (const [index, curve] of curves.entries()) {
      if (wanted && !curve.id.toLowerCase().includes(wanted)) continue;
      count++;
      if (matches.length < optionLimit) matches.push(index);
    }
    const next = selection.index !== undefined && matches.includes(selection.index)
      ? selection.index : matches.find(index => curves[index].target === 'Parameter') ?? matches[0];
    select.replaceChildren(...matches.map(index => {
      const curve = curves[index];
      const option = new Option('', String(index));
      localize(option, () => `${t(targetName[curve.target])} · ${curve.id}`);
      return option;
    }));
    if (next !== undefined) select.value = String(next);
    select.disabled = next === undefined;
    let note: Text | undefined;
    if (!curves.length) note = msg('motionCurveEmpty');
    else if (!count) note = msg('noMatchingFields');
    else if (count > optionLimit) note = msg('motionCurveLimit', { count, shown: optionLimit });
    status.hidden = !note;
    if (note) localize(status, note);
    choose(next);
  }

  function refresh() {
    if (!track) {
      curves = [];
      sampler = selection = undefined;
      select.replaceChildren();
      plot.clear();
      return;
    }
    selection = selections.get(track) ?? { filter: '' };
    selections.set(track, selection);
    filter.value = selection.filter;
    curves = track.curves();
    filter.disabled = !curves.length;
    options();
  }

  filter.oninput = () => {
    if (!selection) return;
    selection.filter = filter.value;
    options();
  };
  select.onchange = () => choose(select.selectedIndex < 0 ? undefined : Number(select.value));
  canvas.onclick = event => {
    if (track && sampler) seek(plot.fractionAt(event.clientX) * track.duration);
  };
  const size = new ResizeObserver(paint);
  size.observe(canvas);
  const appearance = new MutationObserver(paint);
  appearance.observe(document.documentElement, { attributes: true, attributeFilter: ['lang', 'data-theme'] });

  return {
    dispose() {
      size.disconnect();
      appearance.disconnect();
    },
    update(next: Track | null) {
      if (track !== next) {
        track = next;
        refresh();
      } else paint();
    }
  };
}

export function createMotionCurves(seek: (time: number) => void) {
  const panel = document.querySelector<HTMLDetailsElement>('#motion-curves')!;
  const view = bindMotionCurves(panel, seek);
  let track: Track | null = null;
  const refresh = () => view.update(panel.open ? track : null);
  panel.addEventListener('toggle', refresh);
  return {
    update(next: Track | null) {
      track = next;
      panel.hidden = !track;
      refresh();
    }
  };
}
