import { currentLocale, localize, msg, t } from '../i18n';
import type { MessageKey } from '../messages';
import type { MotionFile } from './types';
import { bindMotionCurves } from './view';

function button(key: MessageKey, action: () => void) {
  const element = document.createElement('button');
  element.type = 'button';
  element.onclick = action;
  localize(element, msg(key));
  return element;
}

export function showMotionFile(file: MotionFile, target: HTMLDivElement) {
  const { duration, fps, events } = file;
  const curves = file.curveSources();
  let locale, formatter: Intl.NumberFormat;
  function timeText(time: number) {
    if (locale !== currentLocale()) {
      locale = currentLocale();
      formatter = new Intl.NumberFormat(locale, {
        style: 'unit', unit: 'second', maximumFractionDigits: 3
      });
    }
    return formatter.format(time);
  }
  const track = { time: 0, duration, curves: () => curves };
  const heading = document.createElement('h2');
  localize(heading, msg('motionCurves'));
  const summary = document.createElement('p');
  summary.className = 'control-note';
  localize(summary, () => {
    const rate = fps ? ` · ${new Intl.NumberFormat(currentLocale()).format(fps)} FPS` : '';
    const count = new Intl.NumberFormat(currentLocale()).format(curves.length);
    return `${t('motionFileSummary', { duration: timeText(duration), count })}${rate}`;
  });

  const section = document.createElement('section');
  const fields = document.createElement('div');
  fields.className = 'motion-curve-controls';
  const filter = document.createElement('input');
  filter.type = 'search';
  localize(filter, msg('motionCurveFilter'), 'aria-label');
  localize(filter, msg('motionCurveFilter'), 'placeholder');
  const select = document.createElement('select');
  localize(select, msg('motionCurveSelect'), 'aria-label');
  fields.append(filter, select);
  const status = document.createElement('p');
  status.className = 'control-note';
  status.setAttribute('role', 'status');
  const graph = document.createElement('canvas');
  graph.className = 'motion-curve-graph';
  graph.setAttribute('aria-hidden', 'true');
  const sample = document.createElement('output');
  sample.className = 'motion-curve-sample';
  sample.setAttribute('aria-live', 'off');
  section.append(fields, status, graph, sample);
  const view = bindMotionCurves(section, seek);
  const scrub = document.createElement('input');
  scrub.type = 'range';
  scrub.min = '0';
  scrub.max = String(duration);
  scrub.step = 'any';
  localize(scrub, msg('playbackPosition'), 'aria-label');
  scrub.oninput = () => seek(scrub.valueAsNumber);
  let frame = 0, origin = 0;
  const play = button('play', () => {
    if (frame) { pause(); return; }
    if (track.time >= duration) update(0);
    origin = performance.now() - track.time * 1000;
    localize(play, msg('pause'));
    frame = requestAnimationFrame(tick);
  });
  const caption = document.createElement('output');
  caption.setAttribute('aria-live', 'off');
  const toolbar = document.createElement('div');
  toolbar.className = 'project-timeline-seek';
  toolbar.append(play);
  if (fps !== undefined) {
    toolbar.append(button('previousFrame', () => {
      const index = Math.ceil(track.time * fps - 0.000001);
      seek((index - 1) / fps);
    }), button('nextFrame', () => {
      const index = Math.floor(track.time * fps + 0.000001);
      seek((index + 1) / fps);
    }));
  }
  toolbar.append(scrub, caption);

  function update(time: number) {
    track.time = Math.max(0, Math.min(time, duration));
    scrub.value = String(track.time);
    localize(caption, () => `${timeText(track.time)} / ${timeText(duration)}`);
    view.update(track);
  }
  function pause() {
    cancelAnimationFrame(frame);
    frame = 0;
    localize(play, msg('play'));
  }
  function seek(time: number) {
    if (!Number.isFinite(time)) return;
    pause();
    update(time);
  }
  function tick(now: number) {
    update(Math.max(0, (now - origin) / 1000));
    if (track.time < duration) frame = requestAnimationFrame(tick);
    else pause();
  }

  target.classList.add('standalone-motion');
  target.append(heading, summary, section, toolbar);
  if (events?.length) {
    const details = document.createElement('details');
    const title = document.createElement('summary');
    localize(title, msg('motionFileEvents', { count: events.length }));
    const items = document.createElement('div');
    items.className = 'items motion-file-events';
    const limit = 240;
    for (const { Time, Value } of events.slice(0, limit)) {
      const marker = document.createElement('button');
      marker.type = 'button';
      marker.disabled = Time < 0 || Time > duration;
      localize(marker, () => `${timeText(Time)} · ${Value}`);
      marker.onclick = () => seek(Time);
      items.append(marker);
    }
    details.append(title, items);
    if (events.length > limit) {
      const note = document.createElement('p');
      note.className = 'control-note';
      localize(note, msg('motionFileEventLimit', { shown: limit }));
      details.append(note);
    }
    target.append(details);
  }
  update(0);
  return () => {
    pause();
    view.dispose();
  };
}
