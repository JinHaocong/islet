import React from 'react';
import { ask } from '../backend/connection';
import type { TerminalCommand } from '../backend/protocol';
import { shortPath } from '../format';
import { ConsoleButton } from '../nfc/components/ui/ConsoleButton';
import { ConsoleIcon } from '../nfc/components/ui/ConsoleIcon';
import { CopyButton, LaunchTest, Notice, Path, Toggle } from '../parts';
import { useIslet } from '../store';
import { t } from '../text';
import { SettingsGroup, SettingsPanel, SettingsRow, SettingsStatus } from './Panels';
import { SessionRows } from './Sessions';

const usages = () => [['islet-claude', t('新开会话')], ['islet-claude --resume', t('接着以前的聊天')], [t('islet-claude -p "解释这个项目"'), t('只问一句，回答完就退出')]];

/** 命令的实际情况。读取时会像新开一个终端那样运行一次 shell，可能要几秒，期间沿用上一次的结果。 */
function useCommand() {
  const [command, setCommand] = React.useState<TerminalCommand | null>(null);
  const read = React.useCallback(async () => {
    const next = await ask({ op: 'terminalCommand' }).then(reply => reply.command, () => null);
    setCommand(next);
    return next;
  }, []);
  React.useEffect(() => { void read(); }, [read]);
  return { command, read };
}

export function Terminal() {
  const { state, change, run, toast } = useIslet();
  const { command, read } = useCommand();
  const [checking, setChecking] = React.useState(false);
  const enabled = state.config.terminalCommand;
  const taken = enabled && command?.state === 'taken' ? command : null;
  const missing = enabled && command?.state === 'notFound' ? command : null;
  const problem = taken ?? missing;
  const inTerminal = state.sessions.some(item => item.place.kind === 'terminal');
  const announce = (next: TerminalCommand | null) => { if (next?.state === 'ready') toast.success(t('现在可以在终端输入 islet-claude')); };
  const toggle = async (terminalCommand: boolean) => {
    if (!await change({ terminalCommand })) return;
    const next = await read();
    if (!terminalCommand) {
      if (!next) toast.info(t('已关闭自动管理，未能核实链接状态'));
      else toast.success(next.state === 'taken' ? t('已关闭自动管理，现有链接已保留') : t('命令已移除，正在使用的会话不受影响'));
    }
    if (terminalCommand) announce(next);
  };
  const recheck = async () => { setChecking(true); announce(await read()); setChecking(false); };
  const again = <ConsoleButton size="sm" loading={checking} onClick={recheck}>{t('重新检查')}</ConsoleButton>;
  return <SettingsPanel title={t('终端')} description={t('在系统终端、iTerm、VS Code 终端里，也用这里的网络、隐藏设置和登录。')}>
    <div className="nfc-settings-groups">
      {taken && <Notice icon="terminal" title={t('已有同名文件，islet-claude 还不能用')} action={<div className="islet-actions">
        <ConsoleButton size="sm" onClick={() => run({ op: 'reveal', file: taken.file }, t('没有找到这个文件，请重新检查'))}>{t('在访达中显示')}</ConsoleButton>{again}</div>}>
        <Path>{shortPath(taken.file, state.home)}</Path> {t('不是 Islet 建的，没有改动它。移走或改名后，再重新检查。')}</Notice>}
      {missing && <Notice icon="terminal" title={t('终端还找不到 islet-claude')} action={again}>{t('把下面这一行加到终端配置里，新开一个终端就能用。')}</Notice>}
      <SettingsGroup title={t('命令')}>
        <SettingsRow label={t('在终端中使用 islet-claude')} description={!enabled ? t('打开后，在任意终端输入 islet-claude 就能用') : taken ? t('处理好同名文件后才能用') : t('使用 ~/.local/bin，关闭时只移除 Islet 创建的链接')}>
          <Toggle label={t('在终端中使用 islet-claude')} checked={enabled} onChange={toggle} /></SettingsRow>
        {missing && <SettingsRow label={t('要添加的一行')} description={t('加到 {file} 末尾。Islet 不会自动改终端配置', { file: missing.file })}>
          <Path>{missing.line}</Path><CopyButton text={missing.line} label={t('复制要添加的一行')} /></SettingsRow>}
        {enabled && !taken && <LaunchTest />}
        <SettingsRow label={t('输入 claude 时')} description={t('仍是 Mac 上原来的 Claude，不经过 Islet。以后卸载了它，可以让 claude 也指向 Islet')}><SettingsStatus>{t('不变')}</SettingsStatus></SettingsRow>
      </SettingsGroup>
      {enabled && !problem && <SettingsGroup title={t('常用写法，参数和 claude 一样')}>
        {usages().map(([text, use]) => <SettingsRow key={text} label={use}><Path>{text}</Path><CopyButton text={text} label={t('复制 {text}', { text })} /></SettingsRow>)}
      </SettingsGroup>}
      {enabled && (!problem || inTerminal) && <SettingsGroup title={t('正在终端里使用')}><SessionRows place="terminal" empty={t('现在没有')} /></SettingsGroup>}
    </div>
    <div className="nfc-settings-panel-footer"><span className="nfc-settings-footer-message"><ConsoleIcon name="info" size={15} />{t('不用打开 Islet 窗口，需要时会自动启动后台服务')}</span></div>
  </SettingsPanel>;
}
