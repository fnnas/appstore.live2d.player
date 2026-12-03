import { base, finishAuth } from './auth';
import { useBrowserLocale } from './i18n';

useBrowserLocale(new URLSearchParams(window.location.search).get('lang'));
try {
  if (!finishAuth()) window.location.replace(`${base}/`);
} catch {
  window.location.replace(`${base}/`);
}
