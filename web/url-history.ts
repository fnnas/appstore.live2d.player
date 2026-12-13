import { localize, msg } from './i18n';

type Change = { action: 'add'; session: string } | { action: 'remove'; url: string } | { action: 'clear' };

export function createUrlHistory(request: (change?: Change) => Promise<string[]>, fill: (url: string) => void, fail: () => void) {
  const section = document.getElementById('url-history')!;
  const list = document.getElementById('history-list')!;
  let queue = Promise.resolve();
  function update(change?: Change) {
    if (!change) section.hidden = true;
    queue = queue.then(async () => {
      const urls = await request(change);
      const field = document.querySelector<HTMLInputElement>('#model-url')!;
      if (change?.action === 'clear' || (change?.action === 'remove' && field.value === change.url)) fill('');
      section.hidden = !urls.length;
      list.replaceChildren();
      for (const url of urls) {
        const row = document.createElement('div');
        const choose = document.createElement('button');
        const remove = document.createElement('button');
        choose.type = remove.type = 'button';
        choose.className = remove.className = 'quiet';
        const parsed = new URL(url);
        choose.textContent = parsed.origin + parsed.pathname + (parsed.search ? '?…' : '');
        choose.title = choose.textContent;
        choose.onclick = () => fill(url);
        localize(remove, msg('remove'));
        remove.onclick = () => update({ action: 'remove', url });
        row.append(choose, remove);
        list.append(row);
      }
    }).catch(fail);
    return queue;
  }
  document.getElementById('clear-history')!.onclick = () => update({ action: 'clear' });
  return update;
}
