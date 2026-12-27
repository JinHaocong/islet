import { useSyncExternalStore } from 'react';
import { useWorkspaceMotionEnabled } from './nfc/hooks/useWorkspaceMotion';

const key = 'islet.ui.seaMotion';

function read() {
  try { return localStorage.getItem(key) !== 'off'; }
  catch { return false; }
}

/** storage 只通知其他标签页，写入的页面再通过同名事件更新。 */
function subscribe(notify: () => void) {
  const changed = (event: StorageEvent) => {
    if (event.key === key || event.key === null) notify();
  };
  window.addEventListener('storage', changed);
  window.addEventListener(key, notify);
  return () => {
    window.removeEventListener('storage', changed);
    window.removeEventListener(key, notify);
  };
}

export function saveSeaMotion(enabled: boolean) {
  try { localStorage.setItem(key, enabled ? 'on' : 'off'); }
  catch { return false; }
  window.dispatchEvent(new Event(key));
  return true;
}

/** 开关始终显示用户的选择，系统减少动态效果时只暂停播放。 */
export function useSeaMotionPreference() {
  return useSyncExternalStore(subscribe, read);
}

export function useSeaMotion() {
  const enabled = useSeaMotionPreference();
  const allowed = useWorkspaceMotionEnabled();
  return enabled && allowed;
}
