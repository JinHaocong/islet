# Islet V8 界面基准

2026 年 12 月 27 日确认。原稿在 `frames/`，1440 × 900 逻辑尺寸，按 2 倍像素密度导出。新标签页、Claude 会话、环境面板和网络设置以本版为准。V7 继续记录原有功能、交互和异常处理。其他页面沿用 V8 色板及控件样式。

| 场景 | 原稿 | 验收重点 |
| --- | --- | --- |
| 新标签页 | [浅色](frames/newtab.png) · [深色](frames/dark-newtab.png) | 字标、灯塔、网页和 Claude 切换、四个快捷入口、两条最近会话、主题按钮 |
| 新建会话 | [原稿](frames/claude-new.png) | 保留项目和权限，默认四条记录，更多时可展开 |
| 会话与审批 | [原稿](frames/claude-ask.png) | 两侧栏随主题切换，终端保持深色。提示与命令确认均由 Claude Code 提供 |
| 当前环境 | [原稿](frames/env.png) | 当前网络、时区、语言、设备、登录和重新检查入口 |
| 网络设置 | [原稿](frames/set-network.png) | 保留所有设置分区及保存行为，编辑未生效时禁用连接测试 |

使用临时资料和本机模拟接口执行 `node tests/browser/v8.mjs out/v8/frames` 复拍。脚本使用本机构建好的开发版 Islet.app，也可通过 `ISLET_CHROMIUM` 指向候选包内的 `Contents/MacOS/Islet`。原生窗口的焦点、标签、端口、时间、排列顺序、会话状态和终端原文按实际运行显示。内部页保留原有书签限制，普通网页可添加书签。
