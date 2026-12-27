# Islet 交互稿 V7

在已确认的 V6 上补两个终端设置画面，用户于 2026-12-26 确认。其余 36 个场景沿用 V6。从这一版起作为还原基准。制作于 2026-12-26。

- 仓库目录为 `design/v7/`。当前视觉以 [V8 确认稿](../v8/REVIEW.md) 为准。
- `compare.html`：两个新画面与 V6 原稿的对照。
- `index.html`：完整 PRD，含五个文档页和 38 个可直接点击的场景。用 `#场景键` 可直达。
- `try.html`：单独的界面原型，用 `?scene=场景键&theme=light|dark` 打开。
- `frames/`：每个场景的截图。`dark/` 和 `narrow/` 是两个新画面的深色和窄窗口。

## 相比 V6

- `set-terminal-taken`：已有同名文件。写明文件，不改动它，处理后重新检查。终端先找到别处的同名程序时，也用这个画面。
- `set-terminal-missing`：终端找不到命令。给出要添加的一行和对应的配置文件，不自动修改。
- `set-terminal`、`set-terminal-on` 重新截图，与 V6 比对像素，只有地址栏里的时间不同。

## 界面来源

组件和样式取自 `nas-file-center`，main，`d1999a98`，原仓库没有改动。设置页、三栏布局、弹窗、右侧抽屉、按钮、状态标签和提示都用原组件。标签栏、地址栏、终端和首次设置是新增的，样式已打包在 `try.html`。

## 演示数据

- 会话、项目、出口 IP 和检查结果都是虚构的。时间用打开时的真实时间，按所选时区换算。
- 不联网，不启动 Claude，不修改 Mac 上的任何设置。网页和官方登录页用占位内容代替。
- 终端内容由 Claude Code 自己显示，实际样子以它为准。
- 历史、下载、书签、扩展沿用 Chromium 自带页面，没有单独画。

## 查看和复拍

在本地打开 `index.html` 阅读 PRD，或打开 `try.html` 操作原型。仓库保留验收表使用的 `draft/prd-scenes.mjs` 和相关许可，省略旧原型的开发环境和临时源码。

原始截图使用 ego lite，窗口 1280 × 800，浅色，缩放 1，地址为 `try.html?embed=1&scene=场景键`。

## 已检查

- 28 项点击流程通过（`draft/flow-check.js`），其中 2 项是新画面。
- PRD 的 43 个页面都能打开，没有横向溢出。
- 两个新画面在 1280 × 800 浅色、深色和 820 × 760 浅色下没有横向溢出。其余场景的截图沿用 V6，没有重拍。

## 尚未验证

- 真实终端里的显示、中断和粘贴图片，以及命令能否沿用当前终端的环境变量。
- Claude Code 是否读取 Mac 的系统语言。
- Chromium 的单独时区和语言、断网保护、谷歌登录。

## 确认记录

| 场景键 | 名称 | 状态 |
| --- | --- | --- |
| setup-port | 首次使用 · 填写上网端口 | 已确认（V6） |
| setup-port-error | 首次使用 · 端口连不上 | 已确认（V6） |
| setup-locale | 首次使用 · 选择时区和语言 | 已确认（V6） |
| setup-login | 首次使用 · 登录 Claude | 已确认（V6） |
| setup-check | 首次使用 · 检查隔离 | 已确认（V6） |
| newtab | 浏览网页 · 新标签页 | 已确认（V6） |
| web | 浏览网页 · 浏览网页 | 已确认（V6） |
| env | 浏览网页 · 查看当前环境 | 已确认（V6） |
| menu | 浏览网页 · 主菜单 | 已确认（V6） |
| offline | 浏览网页 · 端口断开 | 已确认（V6） |
| claude-new | 使用 Claude · 新建会话 | 已确认（V6） |
| claude-login | 使用 Claude · 没有登录 | 已确认（V6） |
| claude-ask | 使用 Claude · 等你确认 | 已确认（V6） |
| claude-run | 使用 Claude · 正在运行 | 已确认（V6） |
| claude-done | 使用 Claude · 完成 | 已确认（V6） |
| claude-orca | 使用 Claude · 正在 Orca 里使用 | 已确认（V6） |
| claude-offline | 使用 Claude · 端口断开时的会话 | 已确认（V6） |
| claude-close | 使用 Claude · 关闭运行中的会话 | 已确认（V6） |
| quit | 使用 Claude · 退出应用 | 已确认（V6） |
| set-terminal-on | 在终端中使用 · 默认就能用 | 已确认（V6） |
| set-terminal | 在终端中使用 · 关闭终端命令 | 已确认（V6） |
| set-terminal-taken | 在终端中使用 · 已有同名文件 | 已确认（V7） |
| set-terminal-missing | 在终端中使用 · 终端找不到命令 | 已确认（V7） |
| term-run | 在终端中使用 · 在终端里运行 | 已确认（V6） |
| term-login | 在终端中使用 · 还没有登录 | 已确认（V6） |
| term-offline | 在终端中使用 · 端口连不上 | 已确认（V6） |
| term-blocked | 在终端中使用 · 隔离检查没有通过 | 已确认（V6） |
| claude-terminal | 在终端中使用 · 会话正在终端里使用 | 已确认（V6） |
| isolation | 隔离 · 隔离与隐私 | 已确认（V6） |
| isolation-check | 隔离 · 检查通过 | 已确认（V6） |
| isolation-fail | 隔离 · 检查没有通过 | 已确认（V6） |
| claude-blocked | 隔离 · Claude 没有启动 | 已确认（V6） |
| set-network | 设置 · 网络 | 已确认（V6） |
| set-locale | 设置 · 语言和时区 | 已确认（V6） |
| set-claude | 设置 · Claude | 已确认（V6） |
| set-orca | 设置 · Orca | 已确认（V6） |
| set-look | 设置 · 界面显示 | 已确认（V6） |
| set-update | 设置 · 更新 | 已确认（V6） |
