import React from 'react';
import { ask } from './backend/connection';
import type { CheckItem, Checked } from './backend/protocol';
import { languageOptions, zoneOptions } from './format';
import { ConsoleButton } from './nfc/components/ui/ConsoleButton';
import { ConsoleIcon, type ConsoleIconName } from './nfc/components/ui/ConsoleIcon';
import { SettingsRow, SettingsStatus } from './nfc/components/settings/SettingsRows';
import { StatusBadge } from './nfc/components/ui/StatusBadge';
import { FieldTarget } from './settings/FieldTarget';
import { proxyFailed } from './status';
import { useIslet } from './store';
import { t } from './text';

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (next: boolean) => void }) {
  return <label className="nfc-settings-toggle">
    <input type="checkbox" role="switch" aria-label={label} aria-checked={checked} checked={checked}
      onChange={event => onChange(event.target.checked)} />
    <span aria-hidden="true" />
  </label>;
}

/** 系统下拉的箭头会紧贴右边框，位置也调不了，所以隐藏它，自己画一个。 */
export function Select<Value extends string>({ label, value, options, onChange, plain }: {
  label: string; value: Value; options: Record<Value, string>; onChange: (next: Value) => void; plain?: boolean;
}) {
  return <span className="islet-select" data-plain={plain || undefined}>
    <select className={plain ? undefined : 'nfc-settings-select'} aria-label={label} value={value} onChange={event => onChange(event.target.value as Value)}>
      {Object.entries<string>(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
    <ConsoleIcon name="chevron-down" size={14} />
  </span>;
}

export function ZoneSelect() {
  const { state, change } = useIslet();
  return <Select label={t('时区')} value={state.config.timezone} options={zoneOptions(state)} onChange={timezone => change({ timezone })} />;
}

export function LanguageSelect() {
  const { state, change } = useIslet();
  return <Select label={t('语言')} value={state.config.language} options={languageOptions(state.config.language)} onChange={language => change({ language })} />;
}

const validPort = (text: string) => /^\d{1,5}$/.test(text) && Number(text) > 0 && Number(text) < 65536;
/** 停下输入这么久后保存。 */
const TYPING = 800;

/** 首次设置和网络页共用。保存请求依次执行，失焦、回车、自动保存合用同一个结果。 */
export function usePortDraft() {
  const { state, change } = useIslet();
  const { kind, port } = state.config.proxy;
  const [draft, setDraft] = React.useState(String(port));
  const [protocol, setProtocol] = React.useState(kind);
  const pending = React.useRef<{ kind: typeof kind; port: number; result: Promise<boolean> }>();
  const valid = validPort(draft);
  const saved = valid && Number(draft) === port && protocol === kind;
  const save = React.useCallback((nextKind = protocol) => {
    if (!validPort(draft)) return Promise.resolve(false);
    const next = Number(draft);
    const previous = pending.current;
    if (previous?.kind === nextKind && previous.port === next) return previous.result;
    if (!previous && next === port && nextKind === kind) return Promise.resolve(true);
    const result = Promise.resolve(previous?.result).then(() => change({ proxy: { kind: nextKind, port: next } }));
    pending.current = { kind: nextKind, port: next, result };
    void result.then(ok => { if (!ok && pending.current?.result === result) pending.current = undefined; });
    return result;
  }, [draft, protocol, kind, port, change]);
  // 不让较早提交的值盖掉继续输入的数字。外部修改则以新快照为准。
  React.useLayoutEffect(() => {
    const submitted = pending.current;
    if (submitted) {
      if (submitted.port === port && submitted.kind === kind) pending.current = undefined;
      return;
    }
    setDraft(String(port)); setProtocol(kind);
  }, [port, kind]);
  React.useEffect(() => {
    if (saved || !valid) return;
    const timer = window.setTimeout(() => { void save(); }, TYPING);
    return () => clearTimeout(timer);
  }, [save, saved, valid]);
  const chooseKind = (next: typeof kind) => {
    setProtocol(next);
    if (valid) void save(next);
  };
  return { draft, setDraft, protocol, chooseKind, valid, saved, save };
}

export function PortInput({ field, locate = false, onEnter }: {
  field: ReturnType<typeof usePortDraft>; locate?: boolean; onEnter?: () => void;
}) {
  const { protocol, chooseKind, draft, setDraft, valid, save } = field;
  return <span className="islet-port">
    <Select label={t('代理类型')} value={protocol} options={{ http: 'HTTP', socks5: 'SOCKS5' }} onChange={chooseKind} />
    <label className="nfc-settings-number-field" data-invalid={!valid || undefined}>127.0.0.1 :
      <FieldTarget active={locate}>
        <input aria-label={t('端口')} inputMode="numeric" autoComplete="off" value={draft} aria-invalid={!valid} onChange={event => setDraft(event.target.value)}
          onBlur={() => { void save(); }} onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat) return;
            event.preventDefault();
            if (onEnter) onEnter(); else void save();
          }} />
      </FieldTarget>
    </label>
    {!valid && <span className="islet-field-error" role="alert">{t('填写 1 到 65535 的数字，还没有保存')}</span>}
  </span>;
}

export function PortField({ onSavedChange }: { onSavedChange?: (saved: boolean) => void }) {
  const field = usePortDraft();
  React.useLayoutEffect(() => { onSavedChange?.(field.saved); }, [field.saved, onSavedChange]);
  return <PortInput field={field} />;
}

/** 通过所选协议实际建立一次代理连接。 */
export const testProxy = () => ask({ op: 'testProxy' }).then(reply => reply.usable, () => false);

/** 断开时按钮叫“重试”，做的是同一件事。 */
export function PortTest({ primary, disabled }: { primary?: boolean; disabled?: boolean } = {}) {
  const { state, toast } = useIslet();
  const [busy, setBusy] = React.useState(false);
  const { port } = state.config.proxy;
  const test = async () => {
    setBusy(true);
    const usable = await testProxy();
    setBusy(false);
    if (usable) toast.success(t(!proxyFailed(state) ? '端口 {port} 可以使用' : '端口已恢复，可以继续使用', { port }));
    else toast.error(t('端口 {port} 连不上，请检查代理软件', { port }));
  };
  return <ConsoleButton size="sm" variant={primary ? 'primary' : 'secondary'} disabled={disabled} loading={busy} onClick={test}>{proxyFailed(state) ? t('重试') : t('测试连接')}</ConsoleButton>;
}

export function Notice({ icon = 'info', title, children, action }: {
  icon?: ConsoleIconName; title: string; children?: React.ReactNode; action?: React.ReactNode;
}) {
  return <div className="nfc-file-workspace-refresh-notice islet-notice" role="status">
    <ConsoleIcon name={icon} size={18} />
    <div><strong>{title}</strong>{children && <p>{children}</p>}</div>
    {action}
  </div>;
}

export const Path = ({ children }: { children: string }) => <code className="islet-path">{children}</code>;

export function CopyButton({ text, label, primary }: { text: string; label?: string; primary?: boolean }) {
  const { toast } = useIslet();
  return <ConsoleButton size="sm" variant={primary ? 'primary' : undefined} aria-label={label} leadingIcon={<ConsoleIcon name="copy" size={14} />} onClick={async () => {
    try { await navigator.clipboard.writeText(text); toast.success(t('命令已复制')); }
    catch { toast.info(t('当前页面不允许自动复制，请手动选中命令')); }
  }}>{t('复制')}</ConsoleButton>;
}

/** 按真实的启动步骤走一遍。不能启动时，说明与终端里看到的一样。 */
export function LaunchTest() {
  const [test, setTest] = React.useState<'idle' | 'busy' | string[]>('idle');
  const problem = Array.isArray(test) && test.length > 0;
  const start = async () => {
    setTest('busy');
    setTest(await ask({ op: 'testLaunch' }).then(reply => reply.problem, () => [t('测试没有完成，请再试一次')]));
  };
  return <SettingsRow label={t('测试启动')} description={problem ? test.join(' ') : t('只检查能否启动，不发送对话')}>
    {Array.isArray(test) && <SettingsStatus tone={problem ? 'danger' : 'success'}>{problem ? t('不能启动') : t('可以启动')}</SettingsStatus>}
    <ConsoleButton size="sm" loading={test === 'busy'} onClick={start}>{t('测试')}</ConsoleButton>
  </SettingsRow>;
}

const badges = { pass: ['completed', '通过'], fail: ['failed', '未通过'], off: ['cancelled', '未开启'] } as const;

/** 首次设置和设置页共用同一组检查，结果来自后台的实际测试。 */
export function CheckList() {
  const { state, checking, isolation } = useIslet();
  const texts: Record<CheckItem, { title: string; pass: string; fail: string }> = {
    network: { title: t('直连探测'), pass: t('本次直连探测已被拦截，代理可用性单独测试'), fail: t('直连探测未被完全拦截') },
    device: { title: t('读不到真实主机名、序列号、硬件 UUID 和网卡'), pass: t('系统读取已受限，电脑和 CPU 型号可正常读取'), fail: t('设备信息检查未通过') },
    osVersion: { title: t('看不到系统版本'), pass: t('只显示 Darwin，没有版本号'), fail: t('限制没有生效，能读到版本号') },
    gitUser: { title: t('看不到 Git 用户名'), pass: t('提交代码时仍用你原来的名字'), fail: t('限制没有生效，能读到用户名') },
    locale: { title: t('时区和语言环境'), pass: t('已检查进程环境值和相关系统设置文件'), fail: t('时区或语言环境检查未通过') },
    identity: { title: t('外部身份文件保护'), pass: t('探测未读到外部身份文件，登录状态单独核验'), fail: t('外部身份文件保护未通过') },
    shared: { title: t('能读取技能、说明和记忆'), pass: t('直接使用 ~/.claude'), fail: t('读不到 ~/.claude 里的内容') },
    commands: { title: t('命令能在 Mac 上执行'), pass: t('本机测试命令已执行'), fail: t('测试命令没有执行成功') },
  };
  const outcome = (item: CheckItem): Checked['outcome'] | undefined => checking || isolation === 'error' ? undefined : state.checked.find(line => line.item === item)?.outcome;
  return <ul className="islet-checks">
    {(Object.keys(texts) as CheckItem[]).map(item => {
      const { title, ...details } = texts[item], result = outcome(item);
      return <li key={item}>
        <div><strong>{title}</strong><small>{result === 'off' ? t('没有隐藏，可以在设置里打开') : result && details[result]}</small></div>
        {isolation === 'error' ? <StatusBadge status="blocked" label={t('无法确认')} /> : checking || !result ? <StatusBadge status="running" label={t('检查中')} />
          : <StatusBadge status={badges[result][0]} label={t(badges[result][1])} />}
      </li>;
    })}
  </ul>;
}
