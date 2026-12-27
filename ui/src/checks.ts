import React from 'react';
import { ask } from './backend/connection';
import type { Checked, CheckItem, Snapshot } from './backend/protocol';

const required: CheckItem[] = ['network', 'device', 'osVersion', 'gitUser', 'locale', 'identity', 'shared', 'commands'];
export type Isolation = 'pending' | 'failed' | 'error' | 'passed';

/** 只接受与本次配置相符的完整结果。未启用仅适用于两个可选的隐藏项。 */
function complete(items: Checked[], state: Snapshot) {
  return items.length === required.length && required.every(key => {
    const outcome = items.find(row => row.item === key)?.outcome;
    const off = (key === 'gitUser' || key === 'osVersion') && !state.config.hide[key];
    return off ? outcome === 'off' : outcome === 'pass' || outcome === 'fail';
  });
}

function scope({ config, macTimezone }: Snapshot) {
  return JSON.stringify([config.proxy, config.hide, config.commands, config.hostAlias, config.language,
    config.timezone, config.timezone === 'system' ? macTimezone : null]);
}

/** check 答复与 watch 分属两条连接。等待快照追上答复，避免把上次通过当作本次结果。 */
export function useChecks(state: Snapshot | null, quiet: boolean | undefined, lost: boolean) {
  const current = React.useRef(state);
  current.current = state;
  const key = state ? scope(state) : '';
  const request = React.useRef<AbortController>();
  const [attempt, setAttempt] = React.useState<{ key: string; after: number; waiting?: number; error?: boolean }>();
  const check = React.useCallback(async () => {
    const before = current.current;
    if (!before) return;
    request.current?.abort();
    const controller = request.current = new AbortController();
    const token = { key: scope(before), after: before.checkedAt };
    setAttempt(token);
    try {
      const result = await ask({ op: 'check' }, AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]));
      if (!controller.signal.aborted) {
        setAttempt(result.at && complete(result.items, before) ? { ...token, waiting: result.at } : { ...token, error: true });
      }
    } catch { if (!controller.signal.aborted) setAttempt({ ...token, error: true }); }
    finally { if (request.current === controller) request.current = undefined; }
  }, []);
  const missing = !!state && !state.checkError && !state.checked.length;
  const requested = React.useRef('');
  React.useLayoutEffect(() => {
    requested.current = '';
    setAttempt(undefined);
    return () => { request.current?.abort(); request.current = undefined; };
  }, [key, lost]);
  React.useEffect(() => {
    // 其他窗口手动检查时也可能暂时推空结果；每个配置只在首次发现缺失时自动补一次。
    if (lost || quiet || !key || requested.current === key) return;
    requested.current = key;
    if (missing && !request.current) void check();
  }, [lost, quiet, key, missing, check]);
  const pending = attempt?.key === key ? attempt : undefined;
  React.useEffect(() => {
    if (!state || !pending?.waiting) return;
    if (state.checkedAt >= pending.waiting || state.checkError) { setAttempt(undefined); return; }
    const timer = window.setTimeout(() => setAttempt({ key, after: pending.after, error: true }), 5000);
    return () => clearTimeout(timer);
  }, [key, pending, state?.checkedAt, state?.checkError]);
  React.useEffect(() => {
    // 别的页面复检时，后台可能先推送空快照。本页不重复请求，久等无结果则允许手动重试。
    if (!missing || pending || quiet || lost) return;
    const timer = window.setTimeout(() => setAttempt({ key, after: 0, error: true }), 30_000);
    return () => clearTimeout(timer);
  }, [key, missing, pending, quiet, lost]);
  function status(): Isolation {
    if (!state || lost) return 'error';
    if (pending && !pending.error && !pending.waiting) return 'pending';
    if (state.checkError || (pending?.error && state.checkedAt <= pending.after)) return 'error';
    if (missing || (pending?.waiting && state.checkedAt < pending.waiting)) return 'pending';
    if (!state.checkedAt || !complete(state.checked, state)) return 'error';
    return state.checked.some(item => item.outcome === 'fail') ? 'failed' : 'passed';
  }
  const isolation = status();
  return { check, isolation, checking: isolation === 'pending' };
}
