import React from 'react';
import { IsletIsland } from './Brand';
import { fullTime, zoneOf } from './format';
import { go } from './navigate';
import { ConsoleButton } from './nfc/components/ui/ConsoleButton';
import { ConsoleIcon } from './nfc/components/ui/ConsoleIcon';
import { DataPanel } from './nfc/components/ui/DataPanel';
import { SettingsGroup, SettingsRow, SettingsStatus } from './nfc/components/settings/SettingsRows';
import { CheckList, LanguageSelect, Path, PortField, testProxy, ZoneSelect } from './parts';
import { SignInButton } from './session';
import { accountLabel, authorized } from './status';
import { useIslet, useNow } from './store';
import { useTab } from './tab';
import { t } from './text';
import './setup.css';

/** 端口有人监听不代表代理可用。切换端口、协议或步骤后，旧请求的结果不能放行。 */
function useSetupPort(active: boolean) {
  const { state, toast } = useIslet();
  const { kind, port } = state.config.proxy;
  const [saved, setSaved] = React.useState(true);
  const [status, setStatus] = React.useState<'pending' | 'testing' | 'connected' | 'failed'>('pending');
  const attempt = React.useRef(0);
  const probe = React.useCallback(async (notify = false) => {
    const id = ++attempt.current;
    setStatus('testing');
    const usable = await testProxy();
    if (id !== attempt.current) return false;
    setStatus(usable ? 'connected' : 'failed');
    if (notify && usable) toast.success(t('端口 {port} 可以使用', { port }));
    if (notify && !usable) toast.error(t('端口 {port} 连不上，请检查代理软件', { port }));
    return usable;
  }, [port, toast]);
  React.useLayoutEffect(() => {
    if (!active || !saved) setStatus('pending');
    else if (!state.online) setStatus('failed');
    else void probe();
    return () => { attempt.current++; };
  }, [active, saved, state.online, kind, probe]);
  return { setSaved, status, probe };
}

function Port({ setSaved, status, probe }: ReturnType<typeof useSetupPort>) {
  const connected = status === 'connected', failed = status === 'failed';
  return <SettingsGroup title={t('代理软件的端口')}>
    <SettingsRow label={t('地址和端口')} description={t('填写代理软件在这台 Mac 上的端口')}><PortField onSavedChange={setSaved} /></SettingsRow>
    <SettingsRow label={t('连接状态')} description={failed ? t('连不上这个端口，请确认代理软件正在运行，端口没有写错') : undefined}>
      <SettingsStatus tone={connected ? 'success' : failed ? 'danger' : 'neutral'}>
        {connected ? t('已连接') : failed ? t('连不上') : status === 'pending' ? t('未保存') : t('检查中')}
      </SettingsStatus>
      <ConsoleButton size="sm" disabled={status === 'pending'} loading={status === 'testing'} onClick={() => probe(true)}>
        {failed ? t('重试') : t('测试连接')}
      </ConsoleButton>
    </SettingsRow>
  </SettingsGroup>;
}

function Locale() {
  const { state } = useIslet();
  const now = useNow();
  return <SettingsGroup title={t('用于网页和 Claude')}>
    <SettingsRow label={t('时区')} description={t('现在是 {time}', { time: fullTime(now, zoneOf(state)) })}><ZoneSelect /></SettingsRow>
    <SettingsRow label={t('语言')} description={t('网站据此决定显示哪种语言。Claude 仍按你说的语言回复')}><LanguageSelect /></SettingsRow>
    <SettingsRow label={t('Claude 执行的命令')} description={t('仍用 Mac 的时区和语言，git 提交时间不变')}><SettingsStatus>{t('不变')}</SettingsStatus></SettingsRow>
  </SettingsGroup>;
}

function SignIn() {
  const { state } = useIslet();
  return <SettingsGroup title="Claude">
    <SettingsRow label={t('登录')} description={t('在 Islet 的标签页里打开官方登录页，走刚才的端口')}>
      <SettingsStatus tone={authorized(state) ? 'success' : 'neutral'}>{accountLabel(state)}</SettingsStatus>
      {!authorized(state) && <SignInButton />}</SettingsRow>
    <SettingsRow label={t('登录和设备标识')} description={t('单独一份，不影响 Mac 上的 Claude')}><Path>~/.islet/claude</Path></SettingsRow>
    <SettingsRow label={t('技能、说明、记忆和聊天记录')} description={t('直接使用现有的，不复制')}><Path>~/.claude</Path></SettingsRow>
  </SettingsGroup>;
}

/** 首次设置。没做完之前不能启动 Claude，也不会添加终端命令。 */
export function SetupPage() {
  const { state, change, checking, check, isolation } = useIslet();
  const [step, setStep] = React.useState(0);
  const port = useSetupPort(step === 0);
  const failed = step === 3 && isolation === 'failed';
  const incomplete = step === 3 && isolation === 'error';
  const skipping = step === 2 && !authorized(state);
  useTab(t('开始使用'), 'sliders');
  const steps = [
    { name: t('上网端口'), title: t('从哪个端口上网'), text: t('网页和 Claude 只走这个端口。端口断开时会停止上网，不会改用 Mac 的网络。'), content: <Port {...port} /> },
    { name: t('时区和语言'), title: t('网站和 Claude 看到的时区和语言'), text: t('可以和 Mac 不同，以后随时能改。'), content: <Locale /> },
    { name: t('登录 Claude'), title: t('登录 Claude'), text: t('登录只保存在 Islet 里。技能、说明、记忆和聊天记录直接用 Mac 上现有的。'), content: <SignIn /> },
    { name: t('检查'), title: t('检查隔离是否生效'), text: t('全部通过后才能启动 Claude，以后每次启动都会检查。'), content: <CheckList /> },
  ];
  const next = async () => {
    if (step === 0 && !await port.probe()) return;
    // 登录或跳过后按当前环境检查，不能沿用打开向导时的结果。
    if (step === 2) void check();
    setStep(step + 1);
  };
  const finish = async () => { if (!checking && !incomplete && await change({ setupDone: true })) await go('newtab'); };
  const { title, text, content } = steps[step];
  return <div className="islet-setup nfc-settings-redesign nfc-v2-settings">
    <header className="islet-setup-heading"><div><h1>{t('开始使用 Islet')}</h1><p>{t('四步就好，之后都能在设置里改。')}</p></div><IsletIsland /></header>
    <ol className="islet-steps">{steps.map(({ name }, index) => <li key={index} aria-current={index === step ? 'step' : undefined} data-done={index < step || undefined}>
      <span>{index < step ? <ConsoleIcon name="check" size={13} /> : index + 1}</span>{name}</li>)}</ol>
    <div className="nfc-settings-grid"><DataPanel title={title} description={text}>
      <div className="nfc-settings-groups">{content}</div>
      <div className="nfc-settings-panel-footer">
        <span className="nfc-settings-footer-message">{skipping ? t('可以先跳过，只用浏览器') : incomplete ? t('检查没有完成，请再试一次') : failed ? t('限制没有生效，Claude 不会启动') : ''}</span>
        <div className="islet-actions">
          {step > 0 && <ConsoleButton onClick={() => setStep(step - 1)}>{t('上一步')}</ConsoleButton>}
          {(failed || incomplete) && <ConsoleButton onClick={check}>{t('重新检查')}</ConsoleButton>}
          {step < 3 ? <ConsoleButton variant="primary" disabled={step === 0 && port.status !== 'connected'} onClick={next}>{skipping ? t('先跳过') : t('下一步')}</ConsoleButton>
            : <ConsoleButton variant="primary" disabled={checking || incomplete} onClick={finish}>{failed ? t('只用浏览器') : t('开始使用')}</ConsoleButton>}
        </div>
      </div>
    </DataPanel></div>
  </div>;
}
