import { MotionOrder } from './motion-order';
import type { PlayerModel } from './renderer';

type Owner = { model: PlayerModel; motionRequest: number; motion?: any };
type State = { order: MotionOrder; group: string; gap: number; idle: boolean; running: boolean;
  wait: number; index: number; remaining: number; failures: number; pending: boolean; entries: any[] };

export function createPlaylist<T extends Owner>(play: (entry: any, owner: T) => Promise<void>, idle: (owner: T) => void) {
  const states = new WeakMap<T, State>();
  const group = document.querySelector<HTMLSelectElement>('#queue-group')!;
  const order = document.querySelector<HTMLSelectElement>('#queue-order')!;
  const gap = document.querySelector<HTMLInputElement>('#queue-gap')!;
  const resume = document.querySelector<HTMLInputElement>('#queue-idle')!;
  const start = document.querySelector<HTMLButtonElement>('#queue-start')!;
  const stop = document.querySelector<HTMLButtonElement>('#queue-stop')!;
  const position = document.querySelector<HTMLOutputElement>('#queue-position')!;
  let selected: T | null = null;
  function render() {
    const state = selected && states.get(selected);
    start.disabled = !state?.entries.length || state.running;
    stop.disabled = !state?.running;
    position.textContent = state?.running ? `${state.index + 1} / ${state.entries.length}` : '';
  }
  function cancel(actor: T) {
    const state = states.get(actor);
    if (!state?.running) return;
    state.running = false;
    state.pending = false;
    state.wait = 0;
    actor.motionRequest++;
    if (actor === selected) render();
  }
  async function advance(actor: T, step = 0) {
    const state = states.get(actor);
    if (!state?.entries.length) return;
    const count = state.entries.length;
    if (!state.running) {
      state.index = step ? state.entries.indexOf(actor.motion) : -1;
      state.running = true;
      state.failures = 0;
      state.order.reset(state.order.mode);
      state.remaining = count;
      actor.model.setLoop(false);
      if (actor === selected) document.querySelector<HTMLInputElement>('#loop')!.checked = false;
    }
    state.wait = 0;
    state.pending = true;
    if (step || state.order.mode === 'sequence') {
      const delta = step || 1;
      const from = state.index < 0 ? (delta < 0 ? 0 : -1) : state.index;
      state.index = (from + delta + count) % count;
    } else state.index = state.order.next(count);
    state.remaining = step && !state.failures ? count - 1 : state.remaining - 1;
    if (actor === selected) render();
    const previous = actor.model.track;
    const request = actor.motionRequest + 1;
    await play(state.entries[state.index], actor);
    if (actor.motionRequest !== request || !state.running) return;
    state.pending = false;
    if (actor.model.track === previous) {
      if (++state.failures >= count || state.remaining <= 0) cancel(actor);
      else void advance(actor, 1);
    } else state.failures = 0;
  }
  function tick(actor: T, now: number) {
    const state = states.get(actor);
    if (!state?.running || state.pending) return;
    const { track, paused } = actor.model;
    if (!track || track.time < track.duration) { state.wait = 0; return; }
    if (paused) return;
    if (!state.wait) state.wait = now + state.gap * 1000;
    if (now < state.wait) return;
    if (state.remaining > 0) void advance(actor);
    else {
      cancel(actor);
      if (state.idle) idle(actor);
    }
  }
  function bind(actor: T | null) {
    selected = actor;
    group.querySelectorAll('[data-group]').forEach(item => item.remove());
    if (!actor) { render(); return; }
    const groups = actor.model.spec.motions;
    if (!states.has(actor)) {
      const sequence = new MotionOrder();
      sequence.reset('sequence');
      states.set(actor, { order: sequence, group: '', gap: 0, idle: true, running: false, wait: 0,
        index: -1, remaining: 0, failures: 0, pending: false, entries: groups.flatMap((g: any) => g.entries) });
    }
    const state = states.get(actor)!;
    groups.forEach((item: any, index: number) => {
      const option = new Option(item.name, String(index));
      option.dataset.group = '';
      group.add(option);
    });
    group.value = state.group;
    order.value = state.order.mode;
    gap.value = String(state.gap);
    resume.checked = state.idle;
    render();
  }
  group.onchange = order.onchange = () => {
    if (!selected) return;
    cancel(selected);
    const state = states.get(selected)!;
    state.group = group.value;
    state.order.reset(order.value);
    const groups = selected.model.spec.motions;
    state.entries = state.group ? groups[Number(state.group)].entries : groups.flatMap((g: any) => g.entries);
    render();
  };
  gap.onchange = () => {
    const value = Math.min(60, Math.max(0, Number(gap.value) || 0));
    gap.value = String(value);
    if (selected) states.get(selected)!.gap = value;
  };
  resume.onchange = () => { if (selected) states.get(selected)!.idle = resume.checked; };
  start.onclick = () => { if (selected) void advance(selected); };
  stop.onclick = () => document.getElementById('stop-motion')!.click();
  document.getElementById('queue-prev')!.onclick = () => { if (selected) void advance(selected, -1); };
  document.getElementById('queue-next')!.onclick = () => { if (selected) void advance(selected, 1); };
  return { bind, cancel, tick };
}
