import { currentLocale } from '../i18n';
import type { CurveSampler } from './types';

type Position = { time: number; value: number };
const left = 46;
const right = 10;
const top = 10;
const bottom = 22;
const cap = (value: number) => Math.max(0, Math.min(1, value));

function samples(curve: CurveSampler, duration: number, span: number) {
  const steps = Math.min(900, Math.ceil(span));
  const times = new Set(Array.from({ length: steps + 1 }, (_, index) => index / steps * duration));
  const keys: Position[] = [];
  const stride = Math.max(1, Math.ceil(curve.keyCount / 1200));
  for (let index = 0; index < curve.keyCount; index += stride) {
    const time = curve.keyTime(index);
    if (time < 0 || time > duration) continue;
    keys.push({ time, value: curve.keyValue(index) });
    times.add(time);
    // Sample just before a key so step segments have a visible vertical edge.
    if (time > 0) times.add(Math.max(0, time - Math.max(Number.EPSILON, time * Number.EPSILON)));
  }
  const positions = [...times].sort((a, b) => a - b).map(time => ({ time, value: curve.sample(time) }));
  return { positions, keys };
}

export function createMotionPlot(canvas: HTMLCanvasElement) {
  const background = document.createElement('canvas');
  let source: CurveSampler | undefined;
  let signature = '';
  let cursor = -1;
  let minimum = 0, maximum = 0;

  function draw(curve: CurveSampler, duration: number, time: number, value: number) {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const plotWidth = width - left - right, plotHeight = height - top - bottom;
    if (plotWidth <= 0 || plotHeight <= 0) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const style = getComputedStyle(canvas);
    const accent = style.getPropertyValue('--accent').trim();
    const label = style.getPropertyValue('--muted').trim();
    const border = style.getPropertyValue('--border').trim();
    const locale = currentLocale();
    const next = `${width}:${height}:${ratio}:${duration}:${accent}:${label}:${border}:${locale}`;
    const x = (at: number) => left + cap(at / duration) * plotWidth;
    const y = (value: number) => {
      const range = maximum - minimum;
      const fraction = range === 0 ? .5 : Number.isFinite(range) ? (value - minimum) / range
        : (value / 2 - minimum / 2) / (maximum / 2 - minimum / 2);
      return top + (1 - cap(fraction)) * plotHeight;
    };

    if (source !== curve || signature !== next) {
      source = curve;
      signature = next;
      cursor = -1;
      background.width = canvas.width = Math.round(width * ratio);
      background.height = canvas.height = Math.round(height * ratio);
      const ctx = background.getContext('2d')!;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const { positions, keys } = samples(curve, duration, plotWidth);
      minimum = Infinity;
      maximum = -Infinity;
      for (const point of [...positions, ...keys]) {
        if (!Number.isFinite(point.value)) continue;
        minimum = Math.min(minimum, point.value);
        maximum = Math.max(maximum, point.value);
      }
      if (!Number.isFinite(minimum)) minimum = maximum = 0;
      ctx.strokeStyle = border;
      ctx.strokeRect(left, top, plotWidth, plotHeight);
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillStyle = label;
      const numbers = new Intl.NumberFormat(locale, { maximumSignificantDigits: 4 });
      const axis = new Intl.NumberFormat(locale, { maximumFractionDigits: 3, style: 'unit', unit: 'second' });
      ctx.fillText(numbers.format(maximum), 2, top + 8, left - 6);
      if (minimum !== maximum) ctx.fillText(numbers.format(minimum), 2, top + plotHeight, left - 6);
      ctx.fillText(axis.format(0), left, height - 5);
      ctx.textAlign = 'right';
      ctx.fillText(axis.format(duration), width - right, height - 5);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      let started = false;
      for (const point of positions) {
        if (!Number.isFinite(point.value)) { started = false; continue; }
        if (started) ctx.lineTo(x(point.time), y(point.value));
        else ctx.moveTo(x(point.time), y(point.value));
        started = true;
      }
      ctx.stroke();
      ctx.fillStyle = accent;
      for (const key of keys) {
        if (Number.isFinite(key.value)) ctx.fillRect(x(key.time) - 1, y(key.value) - 1, 2, 2);
      }
    }
    if (cursor === time) return;
    cursor = time;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(background, 0, 0, width, height);
    const current = x(time);
    ctx.strokeStyle = label;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(current, top);
    ctx.lineTo(current, top + plotHeight);
    ctx.stroke();
    if (Number.isFinite(value)) {
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(current, y(value), 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function fractionAt(clientX: number) {
    return cap((clientX - canvas.getBoundingClientRect().left - canvas.clientLeft - left) /
      Math.max(1, canvas.clientWidth - left - right));
  }

  return { draw, fractionAt, clear() { source = undefined; } };
}
