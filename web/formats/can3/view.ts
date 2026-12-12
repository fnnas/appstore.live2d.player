import { localize, msg } from '../../i18n';
import { sampleCurve, type Scene } from './animation';
import type { modelPreview } from './model-preview';

export function showTimeline(scenes: Scene[], target: HTMLDivElement, preview?: ReturnType<typeof modelPreview>,
  autoplay = false) {
  const sceneSelect = document.createElement('select');
  const trackSelect = document.createElement('select');
  const curveSelect = document.createElement('select');
  const controls = document.createElement('div');
  controls.className = 'project-timeline-controls';
  localize(sceneSelect, msg('motions'), 'aria-label');
  localize(trackSelect, msg('playbackAssets'), 'aria-label');
  localize(curveSelect, msg('parameters'), 'aria-label');
  controls.append(sceneSelect, trackSelect);
  const play = document.createElement('button');
  play.type = 'button';
  const timeline = document.createElement('input');
  timeline.type = 'range';
  timeline.min = '0';
  timeline.step = '1';
  localize(timeline, msg('playbackPosition'), 'aria-label');
  const caption = document.createElement('output');
  const seek = document.createElement('div');
  seek.className = 'project-timeline-seek';
  seek.append(play, timeline, caption);
  const graph = document.createElement('canvas');
  graph.className = 'project-curve';
  graph.width = 900;
  graph.height = 300;
  const display = graph.getContext('2d')!;
  const plot = document.createElement('canvas');
  plot.width = graph.width;
  plot.height = graph.height;
  const context = plot.getContext('2d')!;
  let details: HTMLDetailsElement | undefined;
  if (preview) {
    const curves = document.createElement('details');
    details = curves;
    curves.ontoggle = () => { if (curves.open) drawGraph(); };
    const summary = document.createElement('summary');
    localize(summary, msg('parameters'));
    curves.append(summary, curveSelect, graph);
    target.append(controls, seek, curves);
  } else {
    controls.append(curveSelect);
    target.append(controls, graph, seek);
  }
  const options = (select: HTMLSelectElement, values: string[]) => {
    select.replaceChildren(...values.map((label, index) => new Option(label || String(index + 1), String(index))));
    select.disabled = !values.length;
  };
  options(sceneSelect, scenes.map(scene => scene.name));
  const scene = () => scenes[sceneSelect.selectedIndex];
  const track = () => scene().tracks[trackSelect.selectedIndex];
  const curve = () => track()?.curves[curveSelect.selectedIndex];
  let active = false, frame = 0, start = 0;

  let plotDirty = true;
  function drawGraph() {
    if (details && !details.open) return;
    const { width, height } = graph;
    const clip = scene();
    const current = track();
    const selected = curve();
    const scale = Math.max(1, clip.duration - 1);
    if (plotDirty && selected) {
      context.clearRect(0, 0, width, height);
      const samples = Array.from({ length: width }, (_, index) =>
        sampleCurve(selected.keys, index * scale / (width - 1) - current.start + current.offset));
      const low = Math.min(...samples), high = Math.max(...samples);
      const y = (value: number) => height / 2 - (value - (high + low) / 2) * (height - 32) / Math.max(0.00001, high - low);
      context.beginPath();
      samples.forEach((sample, x) => x ? context.lineTo(x, y(sample)) : context.moveTo(x, y(sample)));
      context.strokeStyle = '#4797fb';
      context.lineWidth = 2;
      context.stroke();
      context.fillStyle = '#4797fb';
      for (const key of selected.keys) {
        const x = (key.frame + current.start - current.offset) * (width - 1) / scale;
        context.fillRect(x - 2, y(key.value) - 2, 4, 4);
      }
      plotDirty = false;
    }
    display.clearRect(0, 0, width, height);
    if (selected) display.drawImage(plot, 0, 0);
    display.fillStyle = '#dc883c';
    display.fillRect(timeline.valueAsNumber / scale * (width - 2), 0, 2, height);
  }

  function paint() {
    const clip = scene();
    const current = track();
    const selected = curve();
    const time = timeline.valueAsNumber;
    const localFrame = time - (current?.start ?? 0) + (current?.offset ?? 0);
    const sampled = selected ? ` · ${sampleCurve(selected.keys, localFrame).toFixed(3)}` : '';
    drawGraph();
    caption.textContent = `${time + 1} / ${clip.duration} · ${(time / clip.fps).toFixed(2)} s · ${clip.fps} FPS${sampled}`;
    preview?.show(current, time);
  }

  const stop = () => {
    active = false;
    cancelAnimationFrame(frame);
    localize(play, msg('play'));
  };
  function tick(now: number) {
    if (!active || !target.isConnected) { stop(); return; }
    const clip = scene();
    const next = Math.max(0, Math.min(clip.duration - 1, Math.floor((now - start) * clip.fps / 1000)));
    if (next !== timeline.valueAsNumber) {
      timeline.value = String(next);
      paint();
    }
    if (timeline.valueAsNumber < clip.duration - 1) frame = requestAnimationFrame(tick);
    else stop();
  }
  function chooseCurve() {
    plotDirty = true;
    paint();
  }
  function chooseTrack() {
    options(curveSelect, track()?.curves.map(curve => curve.name) ?? []);
    chooseCurve();
  }
  function chooseScene() {
    stop();
    const clip = scene();
    timeline.max = String(clip.duration - 1);
    timeline.value = '0';
    options(trackSelect, clip.tracks.map(track => track.name));
    if (preview) {
      const matching = clip.tracks.findIndex(track => preview.matches(track));
      if (matching >= 0) {
        trackSelect.selectedIndex = matching;
        timeline.value = String(Math.max(0, clip.tracks[matching].start));
      }
    }
    chooseTrack();
  }
  play.onclick = () => {
    if (active) { stop(); return; }
    const clip = scene();
    if (timeline.valueAsNumber >= clip.duration - 1) {
      timeline.value = '0';
      paint();
    }
    active = true;
    start = performance.now() - timeline.valueAsNumber * 1000 / clip.fps;
    localize(play, msg('pause'));
    frame = requestAnimationFrame(tick);
  };
  sceneSelect.onchange = chooseScene;
  trackSelect.onchange = chooseTrack;
  curveSelect.onchange = chooseCurve;
  timeline.oninput = () => { stop(); paint(); };
  if (preview) {
    const matching = scenes.findIndex(scene => scene.tracks.some(track => preview.matches(track)));
    if (matching >= 0) sceneSelect.selectedIndex = matching;
  }
  chooseScene();
  if (autoplay && track() && preview?.matches(track())) play.click();
  return () => { stop(); preview?.clear(); };
}
