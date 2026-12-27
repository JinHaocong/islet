import { Monitor, Moon, Sun } from 'lucide-react';

/** 两个入口共用顺序与名字。渲染时再按当前界面语言翻译。 */
export const themeChoices = [
  { theme: 'light', icon: Sun, label: '浅色' },
  { theme: 'dark', icon: Moon, label: '深色' },
  { theme: 'system', icon: Monitor, label: '跟随系统' },
] as const;
