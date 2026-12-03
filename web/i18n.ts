import { catalogs, localeCodes, type Locale, type MessageKey } from './messages';

const localeByLanguage: Partial<Record<string, Locale>> = {
  de: 'de-DE', en: 'en', fr: 'fr-FR', ko: 'ko-KR', ru: 'ru-RU', es: 'es-ES', it: 'it-IT', ja: 'ja-JP'
};
type Values = Record<string, string | number>;
export type Text = string | (() => string);

const bindings = [
  ['text', 'data-i18n'],
  ['title', 'data-i18n-title'],
  ['aria-label', 'data-i18n-aria-label'],
  ['placeholder', 'data-i18n-placeholder']
] as const;
type Attribute = typeof bindings[number][0];
const dynamic = new WeakMap<HTMLElement, Partial<Record<Attribute, Text>>>();
let locale: Locale = 'en';

function normalizeLocale(language: unknown): Locale | undefined {
  if (typeof language !== 'string') return;
  try {
    const tag = new Intl.Locale(language.trim().replaceAll('_', '-'));
    if (tag.language === 'zh') {
      if (tag.script === 'Hant') return 'zh-TW';
      if (tag.script === 'Hans') return 'zh-CN';
      return ['TW', 'HK', 'MO'].includes(tag.region ?? '') ? 'zh-TW' : 'zh-CN';
    }
    return localeByLanguage[tag.language];
  } catch {}
}

export function currentLocale() { return locale; }

export function isMessageKey(key: string): key is MessageKey {
  return Object.hasOwn(catalogs[localeCodes.en], key);
}

export function t(key: MessageKey, values: Values = {}) {
  return catalogs[localeCodes[locale]][key].replace(/\{(\w+)\}/g, (match, name) => String(values[name] ?? match));
}

export const msg = (key: MessageKey, values?: Values) => () => t(key, values);

function paint(element: HTMLElement, attribute: Attribute, value: Text) {
  const text = typeof value === 'function' ? value() : value;
  if (attribute === 'text') {
    if (element.textContent !== text) element.textContent = text;
  } else if (element.getAttribute(attribute) !== text) {
    element.setAttribute(attribute, text);
  }
}

export function localize(element: HTMLElement, value: Text, attribute: Attribute = 'text') {
  const attributes = dynamic.get(element) ?? {};
  attributes[attribute] = value;
  dynamic.set(element, attributes);
  element.setAttribute('data-i18n-dynamic', '');
  paint(element, attribute, value);
}

function applyLocale(next: Locale) {
  locale = next;
  document.documentElement.lang = locale;
  const selector = bindings.map(([, data]) => `[${data}]`).join(',');
  for (const element of document.querySelectorAll<HTMLElement>(`${selector},[data-i18n-dynamic]`)) {
    const attributes = dynamic.get(element);
    for (const [attribute, data] of bindings) {
      const key = element.getAttribute(data);
      const value = attributes?.[attribute] ?? (key && isMessageKey(key) ? msg(key) : undefined);
      if (value !== undefined) paint(element, attribute, value);
    }
  }
}

export function useBrowserLocale(preferred?: string | null) {
  const browserLocale = (navigator.languages?.length ? navigator.languages : [navigator.language])
    .map(normalizeLocale).find(Boolean);
  applyLocale(normalizeLocale(preferred) ?? browserLocale ?? 'en');
}

export function useSystemLocale(language: unknown) {
  if (typeof language !== 'string' || !language.trim()) return false;
  const next = normalizeLocale(language) ?? 'en';
  if (next !== locale) applyLocale(next);
  return true;
}
