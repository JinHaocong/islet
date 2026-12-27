import type { Snapshot } from './backend/protocol';
import { ago } from './format';
import { t } from './text';

/** 本地记录、CLI 认证、模型额度分别判断。旧后台没有核验字段，不能据旧记录确认身份。 */
export const authorized = (state: Snapshot) => state.authState === 'signedIn' && state.signedIn;
export function accountLabel(state: Snapshot) {
  if (authorized(state)) return t('已登录');
  switch (state.authState) {
    case 'signedOut': return t('未登录');
    case 'expired': return t('授权已失效，请重新登录');
    case 'unverified': return t('已保存，授权未确认');
    default: return t('暂时无法确认登录状态');
  }
}

export const proxyFailed = (state: Snapshot) => !state.online || state.proxyUsable === false;
export function proxyLabel(state: Snapshot) {
  if (!state.online) return t('已停止');
  if (state.proxyUsable === false) return t('代理测试失败');
  if (state.proxyUsable === true && state.proxyTestedAt) return t('代理测试通过');
  return t('端口有监听，代理未测试');
}
export function proxyTime(state: Snapshot, now: number) {
  return state.proxyTestedAt && typeof state.proxyUsable === 'boolean'
    ? t('上次测试 · {time}', { time: ago(state.proxyTestedAt, now, state.macTimezone) }) : '';
}
