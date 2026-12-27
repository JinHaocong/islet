import React from 'react';
import { createRoot } from 'react-dom/client';
import './nfc-styles';
import './islet.css';
import './added.css';
import './theme.css';
import { ClaudePage } from './claude';
import { replaceRoute, route, useRoute } from './navigate';
import { NewTabPage } from './NewTab';
import { ConsoleToastProvider } from './nfc/components/ui/ConsoleToast';
import { PanelPage } from './Panel';
import { SettingsPage } from './settings';
import { SetupPage } from './Setup';
import { IsletProvider, useIslet } from './store';
import { t } from './text';

/** 外框由浏览器负责，这里只有标签页下方的内容。类名沿用稿件，样式才能直接用。 */
function Shell({ page, children }: { page: string; children: React.ReactNode }) {
  return <div className="islet-window" data-page={page}><div className="islet-content">
    <div className="nfc-app-shell nfc-v2-shell nfc-studio nfc-file-space-shell islet-shell"><div className="nfc-app-main nfc-v2-main">
      <div className="nfc-workspace-frame"><main className="nfc-page-content nfc-v2-page-content">{children}</main></div></div></div></div></div>;
}

/** 首次设置完成之前，除了设置页，打开哪里都先做设置。 */
function Page() {
  const { state } = useIslet();
  const { place: [page, rest], visit } = useRoute();
  const localized = `${visit}-${state.config.uiLanguage}`;
  const setup = page === 'welcome' || !state.config.setupDone;
  // 地址栏也显示成首次设置。
  React.useLayoutEffect(() => { if (setup && page !== 'settings') replaceRoute('welcome'); }, [setup, page]);
  if (page === 'settings') return <Shell page="settings"><SettingsPage key={localized} /></Shell>;
  if (setup) return <Shell page="setup"><SetupPage key={localized} /></Shell>;
  if (page === 'claude' && rest) return <Shell page="claude"><ClaudePage key={visit} chat={rest} /></Shell>;
  return <Shell page="new"><NewTabPage key={visit} claude={rest === 'claude'} /></Shell>;
}

const Lost = () => <Shell page=""><div className="islet-halt is-page"><h1>{t('Islet 的后台服务没有启动')}</h1><p>{t('请检查 ~/.islet/config.json 是否损坏，修复后会自动重新连接。')}</p></div></Shell>;

const panel = route()[0] === 'panel';
if (panel) document.documentElement.dataset.panel = '';
createRoot(document.getElementById('root')!).render(<React.StrictMode><ConsoleToastProvider>
  {panel ? <PanelPage /> : <IsletProvider lost={<Lost />}><Page /></IsletProvider>}
</ConsoleToastProvider></React.StrictMode>);
