import React from 'react';
import { IsletWordmark } from '../Brand';
import { ConsoleIcon, type ConsoleIconName } from '../nfc/components/ui/ConsoleIcon';
import { replaceRoute, route } from '../navigate';
import { useTab } from '../tab';
import { t } from '../text';
import { Appearance } from './Appearance';
import { Claude } from './Claude';
import { Isolation } from './Isolation';
import { Locale } from './Locale';
import { Network } from './Network';
import { Orca } from './Orca';
import { Terminal } from './Terminal';
import { Update } from './Update';
import './settings.css';

type Section = 'network' | 'locale' | 'isolation' | 'claude' | 'terminal' | 'orca' | 'appearance' | 'update';
const sections = (): [Section, string, ConsoleIconName][] => [
  ['network', t('网络'), 'wifi'], ['locale', t('语言和时区'), 'clock'], ['isolation', t('隔离与隐私'), 'shield-check'], ['claude', 'Claude', 'user'],
  ['terminal', t('终端'), 'terminal'], ['orca', 'Orca', 'link'], ['appearance', t('界面显示'), 'sun'], ['update', t('更新'), 'refresh'],
];

/** 窄窗将导航移到顶部，直接打开深层设置时也要能看到当前分区。 */
function useHorizontalNav(section: Section) {
  const [media] = React.useState(() => window.matchMedia('(max-width: 760px)'));
  const [horizontal, setHorizontal] = React.useState(media.matches);
  React.useEffect(() => {
    const update = () => setHorizontal(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [media]);
  React.useLayoutEffect(() => {
    if (horizontal) document.getElementById('settings-tab-' + section)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [section, horizontal]);
  return horizontal;
}

export function SettingsPage() {
  const list = sections();
  useTab(t('设置'), 'settings');
  const [[section, detail], setPlace] = React.useState<[Section, string]>(() => {
    const [name, rest = ''] = route()[1].split('/');
    return [list.find(([id]) => id === name)?.[0] ?? 'network', rest];
  });
  // 定向入口只消费一次。清掉查询参数后，再次从同一入口进入也能定位。
  const [target, setTarget] = React.useState(() => new URLSearchParams(location.search).get('focus'));
  React.useLayoutEffect(() => {
    if (!target) return;
    const url = new URL(location.href);
    url.searchParams.delete('focus');
    history.replaceState(history.state, '', url);
  }, [target]);
  const frame = React.useRef<HTMLDivElement>(null);
  const horizontal = useHorizontalNav(section);
  const show = (next: Section) => {
    setTarget(null);
    setPlace([next, '']);
    replaceRoute(`settings/${next}`);
    frame.current?.scrollIntoView({ block: 'start' });
  };
  const move = (event: React.KeyboardEvent, index: number) => {
    const offset = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, Home: -index, End: list.length - 1 - index }[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    const next = list[(index + offset + list.length) % list.length][0];
    show(next);
    document.getElementById('settings-tab-' + next)?.focus();
  };
  const panels: Record<Section, React.ReactNode> = {
    network: <Network locate={target === 'port'} />, locale: <Locale target={target} />, isolation: <Isolation open={detail === 'check' || detail === 'recheck'} recheck={detail === 'recheck'} />, claude: <Claude />,
    terminal: <Terminal />, orca: <Orca />, appearance: <Appearance />, update: <Update />,
  };
  return <div className="islet-settings" ref={frame}>
    <div className="islet-settings-layout">
      <aside className="islet-settings-sidebar">
        <header className="islet-settings-title"><IsletWordmark /><span className="islet-settings-divider" aria-hidden="true" /><h1>{t('设置')}</h1></header>
        <div className="nfc-settings-section-nav" role="tablist" aria-label={t('设置分区')} aria-orientation={horizontal ? 'horizontal' : 'vertical'}>
          {list.map(([id, label, icon], index) => <button type="button" role="tab" key={id} id={'settings-tab-' + id}
            data-divider={id === 'claude' || id === 'appearance' || undefined} aria-selected={section === id} aria-controls="islet-settings-panel"
            tabIndex={section === id ? 0 : -1} onKeyDown={event => move(event, index)} onClick={() => show(id)}>
            <ConsoleIcon name={icon} size={17} strokeWidth={1.75} />{label}</button>)}
        </div>
      </aside>
      <div className="nfc-settings-grid" role="tabpanel" id="islet-settings-panel" aria-labelledby={'settings-tab-' + section} key={section}>{panels[section]}</div>
    </div>
  </div>;
}
