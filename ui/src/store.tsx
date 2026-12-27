import React from 'react';
import { ask, BackendError, watch } from './backend/connection';
import type { ConfigPatch, Request, Snapshot } from './backend/protocol';
import { useConsoleToast } from './nfc/components/ui/ConsoleToast';
import { useChecks, type Isolation } from './checks';
import { setLanguage, t } from './text';

interface Islet {
  state: Snapshot;
  disconnected: boolean;
  toast: ReturnType<typeof useConsoleToast>;
  /** 保存设置。没有保存时提示原因，并返回 `false`。 */
  change: (patch: ConfigPatch) => Promise<boolean>;
  /** 执行一个操作，失败时提示 `problem`。 */
  run: (request: Request, problem: string) => Promise<boolean>;
  isolation: Isolation;
  checking: boolean;
  check: () => Promise<void>;
}
const Store = React.createContext<Islet | null>(null);

function useTheme(theme: Snapshot['config']['theme'] | undefined) {
  React.useLayoutEffect(() => {
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => document.documentElement.setAttribute('data-theme', theme === 'dark' || (theme !== 'light' && system.matches) ? 'dark' : 'light');
    apply();
    system.addEventListener('change', apply);
    return () => system.removeEventListener('change', apply);
  }, [theme]);
}

/** `quiet` 表示不自动检查，用于弹出的内容，标签页里的页面会检查。 */
export function IsletProvider({ children, lost, quiet }: { children: React.ReactNode; lost: React.ReactNode; quiet?: boolean }) {
  const toast = useConsoleToast();
  const [state, setState] = React.useState<Snapshot | null>(null);
  const [isLost, setLost] = React.useState(false);
  const { isolation, checking, check } = useChecks(state, quiet, isLost);
  React.useEffect(() => watch(next => { setState(next); setLost(false); }, () => setLost(true)), []);

  const run = React.useCallback(async (request: Request, problem: string) => {
    try { await ask(request); return true; }
    catch (error) {
      if (!(error instanceof BackendError)) throw error;
      toast.error(problem);
      return false;
    }
  }, [toast]);
  const change = React.useCallback((patch: ConfigPatch) => run({ op: 'changeConfig', patch }, t('没有保存，请再试一次')), [run]);
  useTheme(state?.config.theme);

  // 断线时保留草稿、请求号和终端中断原因。重连不能借重新挂载页面自动启动会话。
  if (isLost && (!state || !/^\/(?:newtab(?:\/claude)?|claude\/[^/]+)\/?$/.test(location.pathname))) return lost;
  if (!state) return null;
  setLanguage(state.config.uiLanguage);
  // 换语言时保留新建页的原稿、附件与取回后的修改。其他页面单独刷新。
  return <Store.Provider key={quiet ? state.config.uiLanguage : undefined} value={{ state, disconnected: isLost, toast, change, run, isolation, checking, check }}>{children}</Store.Provider>;
}

export function useIslet() {
  const value = React.useContext(Store);
  if (!value) throw new Error('IsletProvider missing');
  return value;
}

/** 显示时间的地方用，隔一会儿更新一次。 */
export function useNow(interval = 10_000) {
  const [now, setNow] = React.useState(Date.now);
  React.useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(timer);
  }, [interval]);
  return now;
}
