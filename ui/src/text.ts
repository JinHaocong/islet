import { english } from './english';

const REMEMBERED = 'islet-language';
/** 连不上后台时读不到设置，用上次的语言说明情况。 */
let language: 'zh' | 'en' = localStorage.getItem(REMEMBERED) === 'en' ? 'en' : 'zh';
export const setLanguage = (next: 'zh' | 'en') => {
  if (next !== language) localStorage.setItem(REMEMBERED, next);
  language = next;
  document.documentElement.lang = next === 'en' ? 'en' : 'zh-CN';
};
/** 日期和时间按界面语言显示。 */
export const dateLanguage = () => language === 'en' ? 'en-US' : 'zh-CN';

/** 界面文字直接写中文，英文在 `english.ts` 里按中文查找。`{name}` 会换成给出的值。 */
export function t(text: string, values: Record<string, string | number> = {}) {
  const found = language === 'en' ? english[text] ?? text : text;
  return found.replace(/\{(\w+)\}/g, (whole, name: string) => name in values ? String(values[name]) : whole);
}
