import { localize, msg } from './i18n';

type Source = { data: Blob; url: string; audio: HTMLAudioElement };

export function waveform(pause: () => void, seek: (time: number) => void) {
  const section = document.querySelector<HTMLDetailsElement>('#waveform')!;
  const canvas = document.querySelector<HTMLCanvasElement>('#sound-wave')!;
  const status = document.getElementById('wave-status')!;
  const audition = document.querySelector<HTMLAudioElement>('#audition')!;
  const ctx = canvas.getContext('2d')!;
  const { width, height } = canvas;
  let active: Source | undefined, peaks: Float32Array | undefined;
  let generation = 0;

  async function load() {
    const ticket = ++generation;
    audition.pause();
    audition.removeAttribute('src');
    audition.load();
    ctx.clearRect(0, 0, width, height);
    peaks = undefined;
    localize(status, '');
    if (!section.open || !active) return;
    audition.src = active.url;
    const { data, audio } = active;
    if (!Number.isFinite(audio.duration)) {
      audio.addEventListener('loadedmetadata', () => { if (generation === ticket) void load(); }, { once: true });
      return;
    }
    localize(status, `${audio.duration.toFixed(2)} s`);
    if (audio.duration > 300 || data.size > 32 * 1024 * 1024) return;
    try {
      const decoder = new OfflineAudioContext(1, 1, 16000);
      const decoded = await decoder.decodeAudioData(await data.arrayBuffer());
      if (ticket !== generation) return;
      peaks = new Float32Array(width);
      for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
        const samples = decoded.getChannelData(channel);
        for (let i = 0; i < samples.length; i++) {
          const x = Math.floor(i * width / samples.length);
          peaks[x] = Math.max(peaks[x], Math.abs(samples[i]));
        }
      }
      tick();
    } catch {
      if (ticket === generation) localize(status, msg('audioDecodeFailed'));
    }
  }

  function tick() {
    if (!active || !section.open) return;
    if (!active.audio.paused && !audition.paused) audition.pause();
    if (!peaks) return;
    const audio = audition.paused ? active.audio : audition;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#539ad9';
    for (let x = 0; x < width; x++) {
      const h = Math.max(1, peaks[x] * height);
      ctx.fillRect(x, (height - h) / 2, 1, h);
    }
    ctx.fillStyle = '#f48b33';
    ctx.fillRect(audio.currentTime / audio.duration * width, 0, 3, height);
  }
  audition.onplay = pause;
  section.ontoggle = load;
  canvas.onclick = event => {
    if (!active || !peaks) return;
    audition.pause();
    seek(active.audio.duration * event.offsetX / canvas.clientWidth);
  };
  return { tick, bind(source?: Source) {
    if (source === active) return;
    active = source;
    section.hidden = !source;
    void load();
  } };
}
