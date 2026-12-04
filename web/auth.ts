import TrimApp from '@trimjs/web-app';
import { currentLocale, localize, msg, t } from './i18n';

export const base = '/app/appstore-live2d-player';
export const appName = 'appstore.live2d.player';
export const trim = new TrimApp();
const sidebarGroup = ['myFiles', 'otherShare', 'favorites'] as const;
const channelName = (state: string) => `${appName}.authorization.${state}`;

export async function pickFolder(directory: string | null, title = t('pickerTitle')): Promise<string | null> {
  if (!trim.isStandaloneWeb) {
    if (directory) {
      const result = await trim.authorizeUserFile(directory);
      if (!result || result.code !== 0) throw Error('picker');
      return result.data === true || Array.isArray(result.data) && result.data.length ? directory : null;
    }
    const result = await trim.pickUserFile({
      directory: true, title, sidebarGroup: [...sidebarGroup]
    });
    if (result && result.code !== 0) throw Error('picker');
    return result?.data?.[0] ?? null;
  }
  const popup = window.open('about:blank', '_blank', 'popup,width=750,height=630');
  if (!popup) throw Error('popup-blocked');
  const state = Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2, '0')).join('');
  const channel = new BroadcastChannel(channelName(state));
  const method = directory ? 'authorizeUserFile' : 'pickUserFile';
  const common = { appName, state, redirectUri: `${base}/callback.html?lang=${currentLocale()}` };
  let timer = 0;
  let closedTimer = 0;
  try {
    const url = directory
      ? await trim.buildAppAuthUrl('authorizeUserFile', { ...common, path: directory })
      : await trim.buildAppAuthUrl('pickUserFile', { ...common, directory: true, sidebarGroup: [...sidebarGroup] });
    const outcome = new Promise<string | null>(resolve => {
      channel.onmessage = ({ data }) => {
        if (data?.state !== state || data.method !== method || data.appName !== appName) return;
        resolve(data.status === 'success' ? directory || data.path?.[0] || null : null);
      };
      timer = window.setTimeout(() => resolve(null), 120_000);
      closedTimer = window.setInterval(() => { if (popup.closed) resolve(null); }, 1000);
    });
    popup.location.replace(url);
    return await outcome;
  } finally {
    clearTimeout(timer);
    clearInterval(closedTimer);
    channel.close();
    if (!popup.closed) popup.close();
  }
}

export function finishAuth() {
  const result = trim.parseAppAuthCallback(window.location.href);
  if (!result.state || !/^[a-f0-9]{48}$/.test(result.state) || result.appName !== appName ||
      !['pickUserFile', 'authorizeUserFile'].includes(result.method ?? '')) return false;
  const channel = new BroadcastChannel(channelName(result.state));
  channel.postMessage(result);
  channel.close();
  localize(document.getElementById('callback-status')!, msg('authorizationFinished'));
  window.setTimeout(() => window.close(), 200);
  return true;
}
