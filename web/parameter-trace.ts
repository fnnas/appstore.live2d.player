import { localize, msg, t } from './i18n';

export type ParameterSample = {
  time: number;
  motion: number;
  interaction: number;
  lips: number;
  physics: number;
  final: number;
};
const series = [
  ['motion', 'parameterMotionValue', '#4899f6'],
  ['interaction', 'parameterInteractionValue', '#b691ef'],
  ['lips', 'parameterLipValue', '#29ad92'],
  ['physics', 'parameterPhysicsValue', '#f4a548'],
  ['final', 'parameterFinalValue', '#e76577']
] as const;
export const traceWindow = 10_000;

export function createParameterTrace() {
  const canvas = document.getElementById('parameter-graph') as HTMLCanvasElement;
  const legend = document.getElementById('parameter-legend')!;
  const override = document.getElementById('parameter-override-state')!;
  const values = new Map<typeof series[number][0], HTMLElement>();
  for (const [key, label, color] of series) {
    const item = document.createElement('span');
    const value = document.createElement('output');
    const caption = document.createElement('small');
    localize(caption, msg(label));
    item.style.borderInlineStartColor = color;
    value.dataset.traceValue = key;
    item.append(caption, value);
    values.set(key, value);
    legend.append(item);
  }

  function draw(samples: readonly ParameterSample[], manual: boolean) {
    const last = samples.at(-1);
    for (const [key, value] of values) value.textContent = last ? last[key].toFixed(3) : '—';
    override.hidden = !manual;
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(canvas.clientWidth * ratio), height = Math.round(canvas.clientHeight * ratio);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!last) return;
    let min = Infinity, max = -Infinity;
    for (const sample of samples) {
      for (const [key] of series) {
        min = Math.min(min, sample[key]);
        max = Math.max(max, sample[key]);
      }
    }
    const range = max - min || 1;
    const left = 44 * ratio, bottom = 23 * ratio, top = 8 * ratio, plot = Math.max(1, width - left - 6 * ratio);
    const plotHeight = Math.max(1, height - bottom - top);
    ctx.font = `${10 * ratio}px system-ui, sans-serif`;
    ctx.fillStyle = getComputedStyle(canvas).color;
    ctx.fillText(max.toFixed(2), 2 * ratio, top + 7 * ratio);
    ctx.fillText(min.toFixed(2), 2 * ratio, height - bottom);
    ctx.fillText('−10 s', left, height - 6 * ratio);
    ctx.textAlign = 'right';
    ctx.fillText(t('parameterNow'), width - 4 * ratio, height - 6 * ratio);
    ctx.textAlign = 'left';
    ctx.strokeStyle = getComputedStyle(canvas).borderColor;
    ctx.strokeRect(left, top, plot, plotHeight);
    for (const [key, , color] of series) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5 * ratio;
      ctx.beginPath();
      for (const [index, sample] of samples.entries()) {
        const x = left + Math.max(0, 1 - (last.time - sample.time) / traceWindow) * plot;
        const fraction = max === min ? .5 : (sample[key] - min) / range;
        const y = top + (1 - fraction) * plotHeight;
        if (index) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
  }
  return { draw };
}
