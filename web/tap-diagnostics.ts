import { localize, msg, type Text } from './i18n';

type Tap = { area?: string; group?: string; motion?: string };
type Phase = 'motion' | 'audio';
export type TapProgress = (phase: Phase, status: Text, pending?: boolean) => void;
type Result = Tap & {
  summary?: Text;
  phases: Partial<Record<Phase, { status: Text; pending: boolean }>>;
};
const value = (text: Text) => typeof text === 'function' ? text() : text;

export function createTapDiagnostics<T extends object>() {
  const summary = document.getElementById('tap-summary')!;
  const fields = document.getElementById('tap-details')!;
  const results = new WeakMap<T, Result>();
  let selected: T | null = null;

  function render() {
    const result = selected ? results.get(selected) : undefined;
    const message = result ? result.summary : msg('tapDiagnosticsIdle');
    summary.hidden = !message;
    if (message) localize(summary, message);
    const entries: [Text, Text | undefined][] = result ? [
      [msg('modelCheckHitAreas'), result.area],
      [msg('tapDiagnosticGroup'), result.group],
      [msg('parameterMotionValue'), result.motion && (() => {
        const status = result.phases.motion?.status;
        return status ? `${result.motion} · ${value(status)}` : result.motion!;
      })],
      [msg('resourceAudio'), result.phases.audio?.status]
    ] : [];
    fields.replaceChildren();
    for (const [name, status] of entries) {
      if (!status) continue;
      const term = document.createElement('dt');
      const description = document.createElement('dd');
      localize(term, name);
      localize(description, status);
      fields.append(term, description);
    }
    fields.hidden = !fields.childElementCount;
  }

  return {
    select(owner: T | null) {
      selected = owner;
      render();
    },
    begin(owner: T, tap: Tap, summary?: Text): TapProgress {
      const phases: Result['phases'] = {};
      if (tap.motion) phases.motion = { status: msg('resourceLoading'), pending: true };
      const result = { ...tap, summary, phases };
      results.set(owner, result);
      if (owner === selected) render();
      return (phase, status, pending = false) => {
        if (results.get(owner) !== result) return;
        phases[phase] = { status, pending };
        if (owner === selected) render();
      };
    },
    interrupt(owner: T) {
      const result = results.get(owner);
      if (!result) return;
      let changed = false;
      for (const phase of Object.values(result.phases)) {
        if (!phase.pending) continue;
        phase.pending = false;
        phase.status = msg('tapDiagnosticInterrupted');
        changed = true;
      }
      if (changed && owner === selected) render();
    }
  };
}
