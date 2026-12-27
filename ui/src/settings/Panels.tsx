import type { ReactNode } from 'react';
import { IsletIsland } from '../Brand';
import { DataPanel } from '../nfc/components/ui/DataPanel';

export { SettingsRow, SettingsStatus } from '../nfc/components/settings/SettingsRows';

/** 隔离检查等分区的操作占用插画位置，给说明文字留出足够空间。 */
export function SettingsPanel({ title, description, action, children }: {
  title: string; description: string; action?: ReactNode; children: ReactNode;
}) {
  return <DataPanel className="nfc-panel-flush" title={title} description={description}
    action={action ?? <div className="islet-settings-scene" aria-hidden="true"><IsletIsland /></div>}>
    {children}
  </DataPanel>;
}

/** 标题在边框外，组内各行共用缩进和分隔线。 */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return <section className="nfc-settings-group" aria-label={title}>
    <header className="nfc-settings-group-heading"><h3>{title}</h3></header>
    <div className="islet-settings-rows">{children}</div>
  </section>;
}
