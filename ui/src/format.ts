import type { Snapshot } from './backend/protocol';
import { dateLanguage, t } from './text';

export const LANGUAGES: Record<string, string> = { 'en-US': '英语（美国）', 'zh-CN': '简体中文', 'ja-JP': '日语', 'en-GB': '英语（英国）' };
const ZONES: Record<string, string> = {
  'America/Los_Angeles': '洛杉矶', 'America/New_York': '纽约', 'Asia/Tokyo': '东京', 'Asia/Singapore': '新加坡', 'Europe/London': '伦敦',
};
/** 只在跟随 Mac 时用到。 */
const MORE_CITIES: Record<string, string> = { 'Asia/Shanghai': '上海', 'Asia/Hong_Kong': '香港', 'Asia/Taipei': '台北', 'Asia/Urumqi': '乌鲁木齐' };

export const city = (zone: string) => {
  const name = ZONES[zone] ?? MORE_CITIES[zone];
  return name ? t(name) : zone.split('/').at(-1)!.replaceAll('_', ' ');
};
/** 设置里的时区，跟随 Mac 时换成实际的名称。 */
export const zoneOf = (state: Snapshot) => state.config.timezone === 'system' ? state.macTimezone ?? 'UTC' : state.config.timezone;

/** 选项里保留当前值，它可能是直接改设置文件填的。 */
export function zoneOptions({ config, macTimezone }: Snapshot) {
  const { timezone } = config;
  const listed = [...Object.keys(ZONES), ...timezone === 'system' || timezone in ZONES ? [] : [timezone]];
  return { ...Object.fromEntries(listed.map(zone => [zone, city(zone)])), system: t('{city}（跟随 Mac）', { city: city(macTimezone ?? 'UTC') }) };
}
export const languageName = (tag: string) => LANGUAGES[tag] ? t(LANGUAGES[tag]) : tag;
export const languageOptions = (current: string) =>
  Object.fromEntries([...new Set([...Object.keys(LANGUAGES), current])].map(tag => [tag, languageName(tag)]));

/** 24 小时制，例如 `03:17`。 */
export const timeIn = (now: number, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(now);

export const fullTime = (now: number, timeZone: string) =>
  new Intl.DateTimeFormat(dateLanguage(), { timeZone, dateStyle: 'full', timeStyle: 'short' }).format(now);

const MINUTE = 60_000, HOUR = 60 * MINUTE;
/** 过去的时间。按 Mac 的时区分“今天”和“昨天”，和用户看到的钟一致。 */
export function ago(at: number, now: number, macTimezone: string | null) {
  const timeZone = macTimezone ?? 'UTC', language = dateLanguage();
  if (now - at < MINUTE) return t('刚刚');
  if (now - at < HOUR) return t('{count} 分钟前', { count: Math.floor((now - at) / MINUTE) });
  const day = (time: number) => Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone }).format(time)) / (24 * HOUR);
  const days = day(now) - day(at);
  const time = new Intl.DateTimeFormat(language, { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(at);
  if (days === 0) return t('今天 {time}', { time });
  if (days === 1) return t('昨天');
  const date = new Intl.DateTimeFormat(language, days < 7 ? { timeZone, weekday: 'short' } : { timeZone, month: 'long', day: 'numeric' }).format(at);
  // 数字和汉字之间留空格，与其他文字一致。
  return date.replace(/(\d)(?=[月日])/g, '$1 ').replace(/月(?=\d)/, '月 ');
}

/** 用 `~` 代替用户目录。 */
export const shortPath = (path: string, home: string) => path === home || path.startsWith(home + '/') ? '~' + path.slice(home.length) : path;
export const folderName = (path: string) => path.split('/').at(-1) || path;
