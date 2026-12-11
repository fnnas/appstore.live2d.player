import { localize, msg, t, type Text } from '../i18n';
import { runModelCheck, type CheckReport, type ModelCheck } from './run';

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const text = (value: Text) => typeof value === 'function' ? value() : value;

export function createModelCheck<T extends object>(prepare: (owner: T) => ModelCheck, notify: (message: Text) => void) {
  const run = element<HTMLButtonElement>('check-model');
  const cancel = element<HTMLButtonElement>('cancel-model-check');
  const deep = element<HTMLInputElement>('check-model-deep');
  const copy = element<HTMLButtonElement>('copy-model-check');
  const result = element('model-check-result');
  const status = element('model-check-status');
  const unconfigured = element('model-check-unconfigured');
  const list = element('model-check-issues');
  const fallback = element<HTMLTextAreaElement>('model-check-copy-text');
  const reports = new WeakMap<T, CheckReport>();
  let owner: T | null = null;
  let active: AbortController | undefined;

  const summary = (report: CheckReport) => msg('modelCheckSummary', { count: report.count, issues: report.issues.length });
  const optional = (report: CheckReport) => () =>
    t('modelCheckUnconfigured', { items: report.unconfigured.map(text).join(' · ') });

  function render(report?: CheckReport) {
    run.disabled = deep.disabled = !owner || Boolean(active);
    cancel.hidden = !active;
    result.hidden = !report && !active;
    copy.hidden = !report || Boolean(active);
    fallback.hidden = true;
    fallback.value = '';
    list.replaceChildren();
    unconfigured.hidden = !report?.unconfigured.length;
    if (!report) return;
    localize(status, summary(report));
    if (report.unconfigured.length) localize(unconfigured, optional(report));
    for (const issue of report.issues) {
      const row = document.createElement('li');
      localize(row, () => `${text(issue.name)} — ${text(issue.detail)}`);
      list.append(row);
    }
  }

  run.onclick = async () => {
    if (!owner || active) return;
    const selected = owner;
    const controller = active = new AbortController();
    const { signal } = controller;
    render();
    try {
      const report = await runModelCheck(prepare(selected), deep.checked, signal, (done, total) => {
        if (active === controller) localize(status, msg('modelCheckProgress', { done, total }));
      });
      reports.set(selected, report);
    } catch {
      if (!signal.aborted) notify(msg('modelCheckUnavailable'));
    } finally {
      if (active === controller) {
        active = undefined;
        render(reports.get(selected));
      }
    }
  };
  cancel.onclick = () => active?.abort();
  copy.onclick = async () => {
    if (!owner) return;
    const report = reports.get(owner);
    if (!report) return;
    const revision = document.querySelector('.build-revision')?.textContent;
    const output = [
      revision ? `Live2D Player ${revision}` : 'Live2D Player',
      report.name, t(report.deep ? 'checkModelDeep' : 'checkModel'), summary(report)(),
      ...(report.unconfigured.length ? [optional(report)()] : []),
      ...report.issues.map(issue => `- ${text(issue.name)} — ${text(issue.detail)}`)
    ].join('\n');
    try {
      await navigator.clipboard.writeText(output);
      notify(msg('modelCheckCopied'));
    } catch {
      if (!owner || reports.get(owner) !== report || active) return;
      fallback.value = output;
      fallback.hidden = false;
      fallback.focus();
      fallback.select();
    }
  };

  return {
    select(next: T | null) {
      if (owner === next) return;
      active?.abort();
      active = undefined;
      owner = next;
      render(owner ? reports.get(owner) : undefined);
    }
  };
}
