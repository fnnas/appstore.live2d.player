import { localize, t } from './i18n';
import type { MessageKey } from './messages';
import type { PlayerModel } from './renderer';

export function shortcuts(current: () => PlayerModel | null, seek: (time: number) => void, focus: (on: boolean) => void) {
  const el = (id: string) => document.getElementById(id)!;
  const dialog = el('shortcuts') as HTMLDialogElement;
  const click = (id: string) => () => el(id).click();
  const help = () => dialog.showModal();
  el('show-shortcuts').onclick = help;
  const keys: [string, string, MessageKey[], (time: number, duration: number) => void][] = [
    [' ', 'Space', ['play', 'pause'], click('pause')],
    ['arrowleft', '←', ['previousFrame'], click('previous-frame')],
    ['arrowright', '→', ['nextFrame'], click('next-frame')],
    ['shift+arrowleft', 'Shift + ← (−1 s)', ['seekExact'], time => seek(time - 1)],
    ['shift+arrowright', 'Shift + → (+1 s)', ['seekExact'], time => seek(time + 1)],
    ['home', 'Home', ['motionStart'], () => seek(0)],
    ['end', 'End', ['motionEnd'], (_, duration) => seek(duration)],
    ['pageup', 'PageUp', ['prevMotion'], click('queue-prev')],
    ['pagedown', 'PageDown', ['nextMotion'], click('queue-next')],
    ['f', 'F', ['fullscreen'], () => document.fullscreenElement ? click('exit-focus')() : click('fullscreen')()],
    ['h', 'H', ['focusMode'], () => focus(el('stage').closest<HTMLElement>('.workspace')!.dataset.focusView !== 'true')],
    ['r', 'R', ['resetView'], click('reset-view')],
    ['b', 'B', ['showHitboxes'], click('show-hitboxes')],
    ['m', 'M', ['playMotionSound'], click('motion-sound')],
    ['?', '?', ['shortcuts'], help]
  ];
  for (const [, key, labels] of keys) {
    const row = document.createElement('div');
    const code = document.createElement('kbd');
    code.textContent = key;
    const label = document.createElement('span');
    localize(label, () => labels.map(name => t(name)).join(' / '));
    row.append(code, label);
    el('shortcut-list').append(row);
  }
  document.addEventListener('keydown', event => {
    const model = current();
    if (!model || event.defaultPrevented || event.isComposing || event.metaKey || event.altKey || event.ctrlKey ||
        document.querySelector('dialog[open]')) return;
    const target = event.target as HTMLElement;
    if (target.isContentEditable || target.closest('input,textarea,select,[role="textbox"]') ||
        (event.key === ' ' && target.closest('button,summary,a'))) return;
    const key = (event.shiftKey && event.key.startsWith('Arrow') ? 'shift+' : '') + event.key.toLowerCase();
    const action = keys.find(([id]) => id === key);
    if (!action) return;
    event.preventDefault();
    if (!event.repeat || key.includes('arrow')) action[3](model.track?.time ?? 0, model.track?.duration ?? 0);
  });
}
