import type { PlayerModel } from './renderer';

export function localLip(context: () => AudioContext, pause: () => void) {
  const panel = document.querySelector<HTMLDetailsElement>('#local-lip')!;
  const input = panel.querySelector('input')!;
  const audio = panel.querySelector('audio')!;
  let owner: PlayerModel | null = null;
  let analyser: AnalyserNode | undefined;
  const samples = new Float32Array(1024);
  function clear() {
    if (owner) owner.localLipLevel = undefined;
    audio.pause();
    if (audio.src) URL.revokeObjectURL(audio.src);
    audio.removeAttribute('src');
    audio.load();
    audio.hidden = true;
    input.value = '';
  }
  panel.ontoggle = () => { if (!panel.open) clear(); };
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    clear();
    audio.src = URL.createObjectURL(file);
    audio.hidden = false;
  };
  audio.onplay = () => {
    pause();
    const ctx = context();
    if (!analyser) {
      analyser = ctx.createAnalyser();
      analyser.fftSize = samples.length;
      ctx.createMediaElementSource(audio).connect(analyser).connect(ctx.destination);
    }
    void ctx.resume();
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) audio.pause(); });
  return {
    bind(next: PlayerModel | null) {
      if (next !== owner) clear();
      owner = next;
      panel.hidden = !owner?.lipIds.length;
    },
    tick() {
      if (!owner || !analyser) return;
      if (!owner.paused) audio.pause();
      if (audio.paused) { owner.localLipLevel = undefined; return; }
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      owner.localLipLevel = Math.min(1, 4 * Math.sqrt(sum / samples.length));
    }
  };
}
