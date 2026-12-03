import de from './locales/de-DE.json';
import en from './locales/en.json';
import fr from './locales/fr-FR.json';
import ko from './locales/ko-KR.json';
import ru from './locales/ru-RU.json';
import es from './locales/es-ES.json';
import it from './locales/it-IT.json';
import ja from './locales/ja-JP.json';
import zhCN from './locales/zh-CN.json';
import zhTW from './locales/zh-TW.json';

// Calling codes are internal keys. Use language tags in the SDK and in URLs.
export const localeCodes = {
  'de-DE': 49, en: 1, 'fr-FR': 33, 'ko-KR': 82, 'ru-RU': 7,
  'es-ES': 34, 'it-IT': 39, 'ja-JP': 81, 'zh-CN': 86, 'zh-TW': 886
} as const;
export type Locale = keyof typeof localeCodes;
export type MessageKey = keyof typeof en;

export const catalogs = {
  [localeCodes['de-DE']]: de,
  [localeCodes.en]: en,
  [localeCodes['fr-FR']]: fr,
  [localeCodes['ko-KR']]: ko,
  [localeCodes['ru-RU']]: ru,
  [localeCodes['es-ES']]: es,
  [localeCodes['it-IT']]: it,
  [localeCodes['ja-JP']]: ja,
  [localeCodes['zh-CN']]: zhCN,
  [localeCodes['zh-TW']]: zhTW
} satisfies Record<typeof localeCodes[Locale], Record<MessageKey, string>>;
