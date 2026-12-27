# PRD 逐条验收表

由 `node scripts/acceptance.mjs` 从 `design/v7/draft/prd-scenes.mjs` 生成。六张确认稿的视觉基准见 [V8](../design/v8/REVIEW.md)。结果填“通过”“未通过”或“待做”，依据写测试名、截图或命令。没有依据不能写通过。

## 首次使用

| 编号 | 要求 | 阶段 | 结果 | 依据 |
| --- | --- | --- | --- | --- |
| setup-port.图 | 填写上网端口：画面与 `frames/setup-port.png` 一致 | 5 | 通过 | `frame.mjs` 的 `setup-port.png`，页面沿用已确认的 V7 对照，端口、时间和登录状态按测试数据显示 |
| setup-port.规1 | 支持 HTTP 和 SOCKS5，地址固定为本机。 | 5 | 通过 | `setup.flow.js` 切换协议，`offline.mjs` 通过本机 HTTP、SOCKS5 两组测试 |
| setup-port.规2 | 能连上才能进入下一步。 | 5 | 通过 | `setup.flow.js` 端口未监听、协议不符、代理拒绝或旧请求迟到时都不能继续 |
| setup-port.规3 | 端口范围为 1 到 65535，填错时不保存，并在输入框下说明。 | 5 | 通过 | `setup.flow.js` 空值、0、65536、70000 不保存，`config.rs` 限制为 1–65535 |
| setup-port.异1 | 连不上时说明原因，留在这一步。 | 5 | 通过 | `setup.flow.js` 端口未监听、协议不符、代理拒绝或旧请求迟到时都不能继续 |
| setup-port.验1 | 填对端口后，网页能打开。 | 5 | 通过 | `web.mjs` 通过指定 HTTP 端口打开测试页，`offline.mjs` 验证两种协议 |
| setup-port.验2 | 关掉代理软件再测试，会提示连不上。 | 5 | 通过 | `setup.flow.js` 关闭本机模拟代理，检查提示，恢复同一端口后重试 |
| setup-port-error.图 | 端口连不上：画面与 `frames/setup-port-error.png` 一致 | 5 | 通过 | `frame.mjs` 的 `setup-port-error.png`，页面沿用已确认的 V7 对照，端口、时间和登录状态按测试数据显示 |
| setup-port-error.规1 | 说明要检查什么，不提供“直接上网”的选项。 | 5 | 通过 | `setup.flow.js` 关闭本机模拟代理，检查提示，恢复同一端口后重试 |
| setup-port-error.异1 | 代理软件恢复后点“重试”，就能继续。 | 5 | 通过 | `setup.flow.js` 关闭本机模拟代理，检查提示，恢复同一端口后重试 |
| setup-port-error.验1 | 连不上时，“下一步”不能点。 | 5 | 通过 | `setup.flow.js` 端口未监听、协议不符、代理拒绝或旧请求迟到时都不能继续 |
| setup-locale.图 | 选择时区和语言：画面与 `frames/setup-locale.png` 一致 | 5 | 通过 | `frame.mjs` 的 `setup-locale.png`，页面沿用已确认的 V7 对照，端口、时间和登录状态按测试数据显示 |
| setup-locale.规1 | 时区和语言分开选，网页和 Claude 用同一份设置。 | 5 | 通过 | `settings.flow.js` 分别修改，`identity.mjs` 和 `launcher.test.mjs` 核对网页与 Claude 使用的设置 |
| setup-locale.规2 | Claude 回复用什么语言，仍由你说的语言决定。 | 5 | 待做 | 本机模拟接口只返回固定内容，实际回复语言仍需获准使用真实模型 |
| setup-locale.规3 | 命令默认用 Mac 的时区和语言，因此 git 提交时间不变。 | 5 | 通过 | `exec.rs` 核对默认时区和环境，`launcher.test.mjs` 核对命令沿用终端环境 |
| setup-locale.验1 | 网页读到的时区、语言与这里一致。 | 5 | 通过 | `identity.mjs` 主页面、框架、三类 Worker 和请求头一致 |
| setup-login.图 | 登录 Claude：画面与 `frames/setup-login.png` 一致 | 5 | 通过 | `frame.mjs` 的 `setup-login.png`，页面沿用已确认的 V7 对照，端口、时间和登录状态按测试数据显示 |
| setup-login.规1 | 官方登录页在 Islet 的标签页里打开，走指定端口。 | 5 | 通过 | 2026-12-27 从首次设置发起，用户完成网页登录。Islet 窗口显示 claude.ai，Surge 记录该应用的 HTTPS 流量，网络进程连接本机 SOCKS5 6154。本项只验网页入口与路由 |
| setup-login.规2 | 可以先跳过，只用浏览器。 | 5 | 通过 | `frame.mjs` 在实际窗口先跳过，再进入新标签页，`setup.flow.js` 确认 Claude 仍需登录 |
| setup-login.异1 | 登录中断后，可以从设置或新建会话时再次登录。 | 5 | 通过 | `setup.flow.js` 和 `newtab.flow.js` 模拟登录中断与重试 |
| setup-login.验1 | 登录后，Mac 上原来的 Claude 登录不变。 | 5 | 待做 | 2026-12-27 网页已登录，原版账号配置文件修改时间未变。Islet 后台和 `islet-claude auth status --json` 均未检测到 Claude Code 授权，仍需完成 OAuth 后复验 |
| setup-login.验2 | 两边的设备标识不同。 | 5 | 通过 | `launcher.test.mjs` 核对临时用户的两份设备标识不同 |
| setup-check.图 | 检查隔离：画面与 `frames/setup-check.png` 一致 | 5 | 通过 | `frame.mjs` 的 `setup-check.png`，页面沿用已确认的 V7 对照，端口、时间和登录状态按测试数据显示 |
| setup-check.规1 | 以后每次启动 Claude 前都会自动检查。 | 5 | 通过 | `launcher.test.mjs` 核对启动检查报告，分别模拟网络、设备、系统版本限制失效并拒绝启动 |
| setup-check.规2 | 设置里关掉的项目显示“未开启”，不算失败。 | 5 | 通过 | `setup.flow.js` 核对八项结果与未开启状态，`setup-check.png` |
| setup-check.异1 | 任何一项没通过，都不启动 Claude，浏览器可以继续用。 | 5 | 通过 | `setup.flow.js` 破坏临时技能目录，限制 Claude 后仍能访问本机测试页，`launcher.test.mjs` 核对启动拒绝 |
| setup-check.验1 | 检查结果来自实际测试，例如绕过端口去连接，确认会失败。 | 5 | 通过 | `launcher.test.mjs` 核对启动检查报告，分别模拟网络、设备、系统版本限制失效并拒绝启动 |

## 浏览网页

| 编号 | 要求 | 阶段 | 结果 | 依据 |
| --- | --- | --- | --- | --- |
| newtab.图 | 新标签页对照 V8 的 newtab 与 dark-newtab，核对主题切换、快捷入口和最近会话。 | 5 | 通过 | `tests/browser/v8.mjs` 复拍浅色与深色，`newtab.flow.js` 核对切换主题保留草稿 |
| newtab.规1 | 默认是网页，可切换到 Claude。 | 5 | 通过 | `quit.mjs` 默认显示最近两条，切换到 Claude 后接回聊天，`newtab.flow.js` 核对默认焦点 |
| newtab.规2 | 下方显示最近两个 Claude 会话。 | 5 | 通过 | `quit.mjs` 默认显示最近两条，切换到 Claude 后接回聊天，`newtab.flow.js` 核对默认焦点 |
| newtab.验1 | 输入网址或搜索词都能打开。 | 5 | 通过 | `web.mjs` 实际导航到本机代理提供的网页，搜索核对中文及特殊字符编码，模拟搜索结果 |
| newtab.验2 | ⌘T 打开这一页。 | 5 | 通过 | `frame.mjs` 在真实窗口按 ⌘T 和 ⇧⌘C |
| web.图 | 浏览网页：画面与 `frames/web.png` 一致 | 5 | 通过 | `site.mjs` 的 `web.png` 与 V7 对照，普通 HTTPS 示例页由本机提供，端口、时间和站点图标为实际窗口状态 |
| web.规1 | 示例网页列出了网站能看到的信息，用来核对设置。 | 5 | 通过 | `site.mjs` 在普通网页读取语言、时区、显卡及定位等信息，刷新后核对变化，出口 IP 明示模拟。未访问 BrowserLeaks |
| web.规2 | 时区、语言和显卡隐藏设置立即生效，提示刷新网页查看变化。 | 5 | 通过 | 2026-12-27 用户确认。`identity.mjs` 刷新前脚本读到新设置，静态文字保留，刷新后文字与五处读数一致。`settings.flow.js` 核对两处提示 |
| web.验1 | 视频、下载、上传、扩展正常。 | 5 | 通过 | `media.mjs` 四种普通视频有画面和声音，`web.mjs` 核对上传下载内容。扩展安装沿用 1.8 的 `store.mjs` 记录，未重测商店 |
| web.验2 | 能在网页中登录谷歌账号。 | 5 | 通过 | 用户已确认 1.7 的网页登录结果，本轮未接触真实账号 |
| env.图 | 当前环境对照 V8 的 env，核对状态、设置入口和重新检查。 | 5 | 通过 | `tests/browser/v8.mjs` 当前环境面板包含五行状态和设置齿轮，端口与时间取自临时环境 |
| env.规1 | 每一行都能点进对应的设置。 | 5 | 通过 | `panel.flow.js` 核对五行内容和设置路由、重新检查入口，`frame.mjs` 核对浮层开关 |
| env.规2 | 可以从这里重新检查隔离。 | 5 | 通过 | `panel.flow.js` 核对五行内容和设置路由、重新检查入口，`frame.mjs` 核对浮层开关 |
| env.异1 | 端口断开时按钮变红，浮层里改为“重试连接”。 | 5 | 通过 | `frame.mjs` 断开页按钮变红，`panel.flow.js` 显示重试连接 |
| env.验1 | 显示的内容与设置一致。 | 5 | 通过 | `panel.flow.js` 核对五行内容和设置路由、重新检查入口，`frame.mjs` 核对浮层开关 |
| menu.图 | 主菜单：画面与 `frames/menu.png` 一致 | 5 | 通过 | `frame.mjs` 真窗口截图与 V7 核对，弹层下方是新标签页，端口与时间为动态值 |
| menu.规1 | 历史、下载、书签和扩展沿用 Chromium 自带页面。 | 5 | 通过 | `frame.mjs` 逐项打开 history、downloads、bookmarks、extensions 内置页面 |
| menu.验1 | 快捷键与 Chrome 一致，只多一个新建 Claude 会话。 | 5 | 通过 | `panel.flow.js` 菜单标注，`frame.mjs` 核对 ⌘T、⌘,、⌘Q、⇧⌘C，`accelerators_cocoa.mm.patch` 新增后者 |
| offline.图 | 端口断开：画面与 `frames/offline.png` 一致 | 5 | 通过 | `frame.mjs` 的 `offline.png`，端口为临时值，失败页显示实际网址与站点状态图标 |
| offline.规1 | 网页停止加载，已打开的内容不自动刷新。 | 5 | 通过 | `web.mjs` 断开请求失败，页面标记保留，换端口后原页面读到新响应 |
| offline.规2 | 本机页面（localhost）仍能打开。 | 5 | 通过 | `offline.mjs` 代理断开前后核对 localhost 请求次数及页面标题 |
| offline.异1 | 可以重试，或去修改端口。 | 5 | 通过 | `frame.mjs` 点重试后仍断开，再从修改端口进入网络设置 |
| offline.验1 | 断开时抓包，没有任何直接连到外网的请求，包括域名查询和 WebRTC。 | 5 | 待做 | 安装版 HTTP、SOCKS5 开窗和无窗口共 4 组，在线 47 次、断线 21 次采样未见成功直连。两次系统检查各 32 次断网请求均失败，WebRTC 候选为 0。首次计数超时，复测约 14 秒强制结束，两次均缺完整统计，无法核实丢包。见 [隔离验收记录](isolation-review.md) 及 `out/boundary-review/installed/system/` 下的 `result.log` 和 `retest.log` |

## 使用 Claude

| 编号 | 要求 | 阶段 | 结果 | 依据 |
| --- | --- | --- | --- | --- |
| claude-new.图 | 新建会话对照 V8 的 claude-new，核对项目、权限、输入和历史列表。 | 4 | 通过 | `tests/browser/v8.mjs` 复拍，`newtab.flow.js` 核对项目与权限、展开和收起 |
| claude-new.规1 | 留空会直接打开 Claude Code。 | 4 | 通过 | `newtab.flow.js` 留空直接打开 |
| claude-new.规2 | 权限选项与 Claude Code 一致，默认每次询问。 | 4 | 通过 | `newtab.flow.js` 写好第一句话再开始 |
| claude-new.异1 | 项目文件夹被移走时，提示重新选择，不自动新建。 | 4 | 通过 | `newtab.flow.js` 选择其他文件夹，取消和被移走 |
| claude-new.验1 | ⇧⌘C 打开这一页。 | 4 | 通过 | `frame.mjs` 在真实窗口按 ⌘T 和 ⇧⌘C |
| claude-new.验2 | 能选择任意文件夹。 | 4 | 通过 | `folder.mjs` 在系统面板选中 /Applications，核对完整路径，再次取消仍保留原选择。没有启动会话 |
| claude-login.图 | 没有登录：画面与 `frames/claude-login.png` 一致 | 4 | 通过 | `scripts/compare.sh` 对照图 |
| claude-login.规1 | 点登录会打开官方登录页，完成后回到这里。 | 4 | 待做 | `browser/signin.mjs` 检查真实认证地址、新标签、指定端口和本机回调，`newtab.flow.js` 模拟成功返回，真实登录后回跳待验 |
| claude-login.验1 | 登录后，不用重新选择就能开始。 | 4 | 通过 | `newtab.flow.js` 没有登录：登录后不用重新选择（假登录程序） |
| claude-ask.图 | 审批对照 V8 的 claude-ask，两侧栏跟随主题，中央保留深色原生终端。 | 4 | 通过 | `tests/browser/v8.mjs` 真实 Claude Code 显示审批内容和原生命令选项，测试接口提供示例请求 |
| claude-ask.规1 | 确认框由 Claude Code 自己显示，这里是示意。 | 4 | 通过 | `chat.flow.js` 接着聊，确认框来自真实的 Claude Code |
| claude-ask.规2 | 可以点选，也可以用方向键、回车或数字键。 | 4 | 通过 | `chat.flow.js` 用鼠标点选；`interactive.test.mjs` 对话、执行命令、中断和退出 |
| claude-ask.规3 | 标签页和会话列表都有橙色圆点提醒。 | 4 | 通过 | `chat.flow.js` 接着聊，核对标签页图标和列表圆点 |
| claude-ask.验1 | 审批、中断、粘贴图片、斜杠命令和中文输入与终端一致。 | 4 | 通过 | 安装版 Islet 窗口配合临时后台与本机假接口。`commands.mjs` 验证审批、Esc、缩放，`chat.flow.js` 验证中文与斜杠命令。`installed/bitmap.log` 记录系统剪贴板的可信纯 PNG 粘贴事件，接口收到 128×128 图片，与系统 Terminal 一致，像素差为 0 |
| claude-run.图 | 正在运行：画面与 `frames/claude-run.png` 一致 | 4 | 通过 | 已确认 `scripts/compare.sh` 阶段 4 对照，输入和审批由 Claude Code 绘制 |
| claude-run.规1 | 使用 Mac 的环境变量、时区和网络。 | 4 | 通过 | `exec.rs` commands_follow_the_two_settings_about_them；`launcher.test.mjs` 完整流程 |
| claude-run.规2 | 左侧切换会话时，运行中的会话不会停。 | 4 | 通过 | `chat.flow.js` 切换会话不中断 |
| claude-run.异1 | 后台服务意外退出时自动重启，会话中断的原因会写明，可从聊天记录恢复。 | 4 | 通过 | `chat.flow.js` 后台意外退出后说明原因；`crash.test.mjs` 强制结束后自动恢复 |
| claude-run.验1 | git push、pnpm install 的结果与终端一致。 | 4 | 通过 | `commands.mjs` 对比 Islet 和 zsh，将提交推到临时本机裸仓库、离线安装本地包，提交、锁文件、模块内容和执行结果一致 |
| claude-done.图 | 完成：画面与 `frames/claude-done.png` 一致 | 4 | 通过 | 已确认 `scripts/compare.sh` 阶段 4 对照，输入和审批由 Claude Code 绘制 |
| claude-done.规1 | 聊天记录与 ~/.claude 是同一份。 | 4 | 通过 | `newtab.flow.js` 写好第一句话再开始；`launcher.test.mjs` 接着外部的聊天 |
| claude-done.规2 | 右侧详情可以收起，也可以打开项目文件夹。 | 4 | 通过 | `chat.flow.js` 用鼠标点选、收起详情；结束会话，再重新打开（访达） |
| claude-done.验1 | 在 Mac 原来的 Claude 里能找到这个聊天，并接着聊。 | 4 | 通过 | `launcher.test.mjs` 外部 Claude → Islet → 外部 Claude 双向续聊，真实程序和本机假接口 |
| claude-orca.图 | 正在 Orca 里使用：画面与 `frames/claude-orca.png` 一致 | 4 | 通过 | `orca.mjs` 在独立的 Orca 运行时打开聊天，`out/independent/orca-live.png` 核对占用提示和接回入口 |
| claude-orca.规1 | 点“在这里接着用”后，Orca 那边断开。 | 4 | 通过 | `orca.mjs` 在真实 Orca 独立运行时用临时 default 权限配置接回，原聊天只由 Islet 持有，另一聊天仍由 Orca 使用 |
| claude-orca.异1 | Mac 上原来的 claude 打开的聊天识别不了，要避免同时打开同一个。 | 4 | 通过 | `launcher.test.mjs` 直接启动原版 claude，持续对话时核对后台没有该会话。共用记录仍需避免同时编辑 |
| claude-orca.验1 | 接回后，历史内容完整。 | 4 | 通过 | `orca.mjs` 在 Islet 终端读到两轮 Orca 消息与回复，接回后下一次本机模拟请求带有完整历史 |
| claude-offline.图 | 端口断开时的会话：画面与 `frames/claude-offline.png` 一致 | 4 | 通过 | 已确认 `scripts/compare.sh` 阶段 4 对照，输入和审批由 Claude Code 绘制 |
| claude-offline.规1 | 端口恢复后，在原会话里继续。 | 4 | 通过 | `chat.flow.js` 端口断开时会话保留，恢复后继续 |
| claude-offline.规2 | 换端口不用重开会话。 | 4 | 通过 | `chat.flow.js` 端口断开时会话保留，恢复后继续，从端口 9 换回 |
| claude-offline.异1 | 断开期间不会改用 Mac 的网络。 | 4 | 通过 | `launcher.test.mjs` 端口连不上时不启动；`egress` 单元测试 |
| claude-offline.验1 | 断开再恢复后，会话还在。 | 4 | 通过 | `chat.flow.js` 端口断开时会话保留，恢复后继续 |
| claude-close.图 | 关闭运行中的会话：画面与 `frames/claude-close.png` 一致 | 4 | 通过 | `scripts/compare.sh` 对照图 |
| claude-close.规1 | 右上角关闭等于取消。 | 4 | 通过 | `chat.flow.js` 关闭运行中的会话先询问 |
| claude-close.规2 | 可在设置里改成固定选择。 | 4 | 通过 | `chat.flow.js` 关闭会话的固定选择 |
| claude-close.验1 | 放到后台后，能从会话列表重新打开并接着用。 | 4 | 通过 | `chat.flow.js` 关闭运行中的会话先询问；切换会话不中断 |
| quit.图 | 退出应用：画面与 `frames/quit.png` 一致 | 5 | 通过 | `frame.mjs` 运行中和空闲两种退出询问。等待确认时显示两种退出方式，键盘焦点有描边 |
| quit.规1 | 可以让会话在后台继续，也可以全部结束。 | 5 | 通过 | `quit.mjs` 正常启动，选择保留后退出码为 0，重开后会话编号及等待状态不变，再选择结束并退出 |
| quit.规2 | Orca 和终端里的会话不受影响。 | 5 | 通过 | `quit.mjs` 真实 CLI 的终端和模拟 Orca 两个进程均能继续收发，未使用日常 Orca |
| quit.验1 | 选择后台继续后，再次打开 Islet 能看到这些会话。 | 5 | 通过 | `quit.mjs` 正常启动，选择保留后退出码为 0，重开后会话编号及等待状态不变，再选择结束并退出 |

## 在终端中使用

| 编号 | 要求 | 阶段 | 结果 | 依据 |
| --- | --- | --- | --- | --- |
| set-terminal-on.图 | 默认就能用：画面与 `frames/set-terminal-on.png` 一致 | 3 | 通过 | `scripts/compare.sh` 对照图 |
| set-terminal-on.规1 | 默认打开，首次设置完成时把命令添加到 ~/.local/bin。 | 3 | 通过 | `setup.flow.js` 检查：实测通过后才能开始 |
| set-terminal-on.规2 | 参数和 claude 一样，原样传入。 | 3 | 通过 | `launcher.test.mjs` 完整流程 |
| set-terminal-on.规3 | 测试只检查能否启动，不发送对话。 | 3 | 通过 | `command.test.mjs` 测试启动 |
| set-terminal-on.验1 | 复制的命令能直接在终端运行。 | 3 | 通过 | `command.test.mjs` 打开、使用、关闭 |
| set-terminal.图 | 关闭终端命令：画面与 `frames/set-terminal.png` 一致 | 3 | 通过 | `scripts/compare.sh` 对照图 |
| set-terminal.规1 | 关闭时移除 ~/.local/bin 里的命令，再打开时重新添加。 | 3 | 通过 | `settings.flow.js` 终端：关闭、打开、测试启动 |
| set-terminal.规2 | 不需要管理员密码。 | 3 | 通过 | `command.test.mjs` 打开、使用、关闭 |
| set-terminal.规3 | 输入 claude 用的仍是 Mac 上原来的 Claude。 | 3 | 通过 | `command.test.mjs` 切换开关前后，临时原版 claude 的路径与输出不变 |
| set-terminal.异1 | 同名文件已经存在且不是 Islet 建的，不覆盖，提示你处理。 | 3 | 通过 | `command.test.mjs` 已有同名文件时不覆盖 |
| set-terminal.异2 | ~/.local/bin 不在终端的搜索路径里时，给出要添加的那一行，不自动改终端配置。 | 3 | 通过 | `command.test.mjs` 终端找不到命令时给出要添加的一行 |
| set-terminal.验1 | 打开后，在 macOS 系统终端和 Ghostty 中都能运行 islet-claude。 | 3 | 通过 | 按用户指定改测 Ghostty。`installed/terminal-path.log` 记录系统 Terminal。`installed/ghostty/path.log` 核对 Ghostty 1.4.0 的登录 zsh 直接解析到正式包，`islet-claude --version` 返回 2.1.358，退出 0。`installed/ghostty/native.log` 记录临时环境下的交互和异常提示，使用本机模拟接口。iTerm、VS Code 未测 |
| set-terminal.验2 | 关闭后命令消失，正在使用的会话不受影响。 | 3 | 通过 | `command.test.mjs` 打开、使用、关闭 |
| set-terminal-taken.图 | 已有同名文件：画面与 `frames/set-terminal-taken.png` 一致 | 3 | 通过 | `scripts/compare.sh` 对照图 |
| set-terminal-taken.规1 | 写明是哪个文件，可以在访达中找到它。 | 3 | 通过 | `settings.flow.js` 终端：同名文件，处理后恢复 |
| set-terminal-taken.规2 | 处理好后点“重新检查”，命令就能用。 | 3 | 通过 | `settings.flow.js` 终端：同名文件，处理后恢复 |
| set-terminal-taken.规3 | 收起“测试启动”和“常用写法”，这时运行的不会是 Islet。 | 3 | 通过 | `settings.flow.js` 终端：同名文件，处理后恢复 |
| set-terminal-taken.异1 | 终端先找到的是别处的同名程序时，也用这个提示，写明那个文件。 | 3 | 通过 | `command.test.mjs` 先命中的可执行文件会报出路径，无执行权限时跳过 |
| set-terminal-taken.异2 | 重新检查后仍有同名文件时，提示保留。 | 3 | 通过 | `settings.flow.js` 终端：同名文件，处理后恢复 |
| set-terminal-taken.异3 | 首次设置时遇到，不打断设置。 | 3 | 通过 | `command.test.mjs` 同名冲突时仍可完成设置，原文件保持可用 |
| set-terminal-taken.验1 | 打开和关闭开关，都不会改动原来的文件。 | 3 | 通过 | `command.test.mjs` 已有同名文件时不覆盖 |
| set-terminal-missing.图 | 终端找不到命令：画面与 `frames/set-terminal-missing.png` 一致 | 3 | 通过 | `scripts/compare.sh` 对照图 |
| set-terminal-missing.规1 | 给出要添加的一行和对应的配置文件，可以复制。 | 3 | 通过 | `settings.flow.js` 终端：找不到命令时给出一行 |
| set-terminal-missing.规2 | 文件和写法按你的终端决定：zsh、bash 或 fish。 | 3 | 通过 | `command.test.mjs` zsh、bash 使用真实 shell，fish 模拟名称核对配置路径和建议语句 |
| set-terminal-missing.规3 | 不自动改终端配置。 | 3 | 通过 | `settings.flow.js` 终端：找不到命令时给出一行 |
| set-terminal-missing.异1 | 读不到终端的搜索路径时不提示，以实际使用为准。 | 3 | 通过 | `command.test.mjs` PATH 不可读时不提示，恢复后可重查 |
| set-terminal-missing.验1 | 照做并新开终端后，命令能直接使用。 | 3 | 通过 | `command.test.mjs` 临时 zsh、bash 配置照提示写入，新登录 shell 能运行 --version |
| term-run.图 | 在系统终端中保留 Claude Code 原生界面，沿用终端的窗口、字体和配色。 | 3 | 通过 | 2026-12-27 用户确认保留原生界面。`terminal-native.mjs` 的实测截图见 `out/independent/terminal/term-run.png` |
| term-run.规1 | 可以试 islet-claude、islet-claude --resume、islet-claude -p "问题"，在对话里输入 /exit 退出。 | 3 | 通过 | `interactive.test.mjs` 对话、执行命令、中断和退出；`launcher.test.mjs` 接着外部的聊天 |
| term-run.规2 | 不用打开 Islet 窗口，后台服务自动启动。 | 3 | 通过 | `launcher.test.mjs` 完整流程，没有预先启动后台 |
| term-run.规3 | Claude 执行的命令使用当前终端的环境变量，例如已激活的虚拟环境。 | 3 | 通过 | `launcher.test.mjs` 完整流程，FROM_TERMINAL 变量 |
| term-run.规4 | 版本由 Islet 管理，运行 islet-claude update 时提示去设置里更新。 | 3 | 通过 | `launcher.test.mjs` 没有完成首次设置、没有登录、更新命令 |
| term-run.验1 | 对话、审批、中断、粘贴图片、调整窗口大小与 claude 一致。 | 3 | 通过 | 临时系统 Terminal 验证对话、中文审批、缩放、Esc 和 /exit。路径粘贴两端收到相同的 6655 字节 PNG，纯位图粘贴两端各收到 5712 字节 PNG，解码后像素与原图一致。原剪贴板只在内存中暂存，已逐项核实恢复，见 `installed/bitmap.log` 和 `installed/terminal-path.log` |
| term-run.验2 | 用 -p 时，输出和退出码可以用在脚本里。 | 3 | 通过 | `launcher.test.mjs` 核对 -p 成功输出和退出码，`signin.test.mjs` 未登录时标准输出为空且返回 1 |
| term-login.图 | 还没有登录：画面与 `frames/term-login.png` 一致 | 3 | 通过 | `terminal-native.mjs` 的 `term-login.png` 核对等待提示、取消后回到命令行，模拟登录。窗口样式由系统 Terminal 决定，省略稿件的演示按钮 |
| term-login.规1 | 登录页只在 Islet 里打开，不用 Mac 的默认浏览器，保证走指定端口。 | 3 | 通过 | 已验证正在运行的正式 Islet 打开认证页。安装后校正同编号应用登记，`installed/cold.log` 确认冷启动命中正式包和本机假代理。`installed/signin.log` 另核对官方认证地址与回环回调，未完成真实 OAuth |
| term-login.异1 | 取消登录后，终端回到命令行。 | 3 | 通过 | `signin.test.mjs` 登录没有完成、取消、打不开 Islet 时都回到命令行 |
| term-login.异2 | 用 -p 时不等待，直接提示并退出。 | 3 | 通过 | `signin.test.mjs` 用 -p 或在脚本里时不等待 |
| term-login.验1 | 登录后，终端自动继续，不用重新输入命令。 | 3 | 通过 | `signin.test.mjs` 在终端里：打开登录页，登录后自动继续（假登录程序） |
| term-offline.图 | 端口连不上：画面与 `frames/term-offline.png` 一致 | 3 | 通过 | `terminal-native.mjs` 的 `term-offline.png` 核对临时端口、红色首行、退出码 1 和提示符。窗口样式由系统 Terminal 决定，省略稿件的演示按钮 |
| term-offline.规1 | 不会改用 Mac 的网络。 | 3 | 通过 | `launcher.test.mjs` 端口连不上时不启动 |
| term-offline.异1 | 对话途中断开时会话保留，端口恢复后继续。 | 3 | 通过 | `interactive.test.mjs` 断开时请求失败，恢复后同一会话收到回复，旧消息仍在 |
| term-offline.验1 | 退出码不为 0，脚本能判断失败。 | 3 | 通过 | `launcher.test.mjs` 端口连不上时不启动 |
| term-blocked.图 | 隔离检查没有通过：画面与 `frames/term-blocked.png` 一致 | 3 | 通过 | `terminal-native.mjs` 的 `term-blocked.png` 核对红色首行、网络限制失败原因、退出码 1 和提示符。窗口样式由系统 Terminal 决定，省略稿件的演示按钮 |
| term-blocked.规1 | 写明哪一项没有生效。 | 3 | 通过 | `launcher.test.mjs` 限制失效时不启动，三项 |
| term-blocked.异1 | 更新 Islet 后重新运行。 | 3 | 通过 | `launcher.test.mjs` 三种启动失败均提示先更新再运行，实际更新演练见阶段 6 |
| term-blocked.验1 | 模拟限制失效时，终端里也启动不了。 | 3 | 通过 | `launcher.test.mjs` 限制失效时不启动，三项 |
| claude-terminal.图 | 会话正在终端里使用：画面与 `frames/claude-terminal.png` 一致 | 4 | 通过 | `scripts/compare.sh` 对照图 |
| claude-terminal.规1 | 同一个会话同一时间只在一处使用。 | 4 | 通过 | `chat.test.mjs` 从终端接回，再从终端打开会被拒绝 |
| claude-terminal.规2 | 点“在这里接着用”后，终端里的会退出，并提示已在 Islet 中继续。 | 4 | 通过 | `interactive.test.mjs` 在 Islet 里接着用时，终端里的退出并说明 |
| claude-terminal.异1 | Mac 上原来的 claude 打开的聊天识别不了。 | 4 | 通过 | `launcher.test.mjs` 原版 claude 收到模拟回复且进程未退出时，后台会话列表里没有该聊天 |
| claude-terminal.验1 | 接回后，历史内容完整。 | 4 | 通过 | `chat.flow.js` 在终端里使用时接回 |

## 隔离

| 编号 | 要求 | 阶段 | 结果 | 依据 |
| --- | --- | --- | --- | --- |
| isolation.图 | 隔离与隐私页列出主机别名、可读型号、受限硬件标识和命令兼容性提示。 | 4 | 通过 | `settings.flow.js` 核对新字段、取消与确认，`packaged.mjs` 核对签名包的显示和手动更换。 |
| isolation.规1 | Claude 主进程允许查询电脑与 CPU 型号，限制真实主机名、序列号、硬件 UUID 和网卡枚举，环境变量按允许列表传入。 | 4 | 通过 | `sandbox.rs` 的 `identity_hidden_models_visible_git_user_optional` 和 `probe.rs` 的硬件属性检查，`exec.rs` 对照系统型号。 |
| isolation.规2 | 系统版本、使用统计、显卡默认隐藏，可以关掉。 | 4 | 通过 | `config.rs` 默认值，`settings.flow.js` 三个开关，`identity.mjs` 核对隐藏和恢复显卡型号 |
| isolation.规3 | Git 用户名默认不隐藏，可以打开。 | 4 | 通过 | `settings.flow.js` 隔离：开关生效；`launcher.test.mjs` 打开“隐藏 Git 用户名”后不再发送 |
| isolation.规4 | 命令能看到真实信息，默认不隐藏。 | 4 | 通过 | `exec.rs` commands_follow_the_two_settings_about_them |
| isolation.规5 | HOSTNAME 使用首次启动时随机选取的英文名，旧版别名沿用到手动确认更换。系统接口仍受限，不生成虚构的硬件序列号或 UUID。 | 4 | 通过 | `host-alias.test.mjs` 验证重启、旧资料升级、重复确认、写入失败和命令环境。`handover.test.mjs` 验证运行中的会话不改变。 |
| isolation.异1 | 开启命令设备隐藏时提示 npm、pnpm 和 Xcode 等可能失败，默认关闭。 | 4 | 通过 | [命令兼容性实测](isolation-review.md#command-compatibility)，`settings.flow.js` 验证提示和开关。 |
| isolation.验1 | 修改后重新打开会话，检查结果与设置一致。 | 4 | 通过 | `launcher.test.mjs` 重新检查：设置和共用内容变化后，结果跟着变 |
| isolation-check.图 | 检查通过：画面与 `frames/isolation-check.png` 一致 | 4 | 通过 | 已确认阶段 4 对照，检查面板只覆盖网页区域 |
| isolation-check.规1 | 点“重新检查”会重新实际测试一遍。 | 4 | 通过 | `settings.flow.js` 隔离：开关生效，检查结果跟着变 |
| isolation-check.验1 | 没有隐藏的项目显示“未开启”，例如默认的 Git 用户名。 | 4 | 通过 | `settings.flow.js` 隔离：开关生效，检查结果跟着变 |
| isolation-fail.图 | 检查没有通过：画面与 `frames/isolation-fail.png` 一致 | 4 | 通过 | 已确认阶段 4 对照，检查面板只覆盖网页区域 |
| isolation-fail.规1 | 限制没有生效时不会降级运行。 | 4 | 通过 | `launcher.test.mjs` 限制失效时不启动，三项 |
| isolation-fail.异1 | 先更新 Islet，再重新检查。 | 4 | 通过 | `Isolation.tsx` 显示先更新再检查的提示，`settings.flow.js` 核对修复后重新检查 |
| isolation-fail.验1 | 模拟限制失效时，Claude 不会启动。 | 4 | 通过 | `launcher.test.mjs` 限制失效时不启动，三项 |
| claude-blocked.图 | Claude 没有启动：画面与 `frames/claude-blocked.png` 一致 | 4 | 通过 | `scripts/compare.sh` 对照图 |
| claude-blocked.规1 | 网页照常使用。 | 4 | 通过 | `setup.flow.js` 破坏临时技能目录，限制 Claude 后仍能访问本机测试页，`launcher.test.mjs` 核对启动拒绝 |
| claude-blocked.规2 | 给出原因和重新检查的入口。 | 4 | 通过 | `newtab.flow.js` 检查未通过 |
| claude-blocked.验1 | 重新检查通过后，直接恢复成可以新建会话。 | 4 | 通过 | `newtab.flow.js` 检查未通过，重新检查后恢复 |

## 设置

| 编号 | 要求 | 阶段 | 结果 | 依据 |
| --- | --- | --- | --- | --- |
| set-network.图 | 网络设置对照 V8 的 set-network，核对端口、状态和连接方式。 | 4 | 通过 | `tests/browser/v8.mjs` 实拍深浅两种主题，复用已打开的设置页 |
| set-network.规1 | 端口断开就停止上网，这一项不能关闭。 | 4 | 通过 | `Network.tsx` 只显示断网保护状态，`offline.mjs` 两种协议断开均无法联网 |
| set-network.规2 | 本机服务直接连接。 | 4 | 通过 | `offline.mjs` 代理断开前后核对 localhost 请求次数及页面标题 |
| set-network.规3 | Claude 执行的命令使用 Mac 的网络。 | 4 | 通过 | `launcher.test.mjs` 完整流程，命令里没有代理设置 |
| set-network.异1 | 端口写错时不保存。 | 4 | 通过 | `settings.flow.js` 网络：写错端口不保存 |
| set-network.验1 | 换端口后，不用重开应用。 | 4 | 通过 | `web.mjs` 断开请求失败，页面标记保留，换端口后原页面读到新响应 |
| set-locale.图 | 语言和时区：画面与 `frames/set-locale.png` 一致 | 4 | 通过 | `scripts/compare.sh` 对照图 |
| set-locale.规1 | 时区可以跟随 Mac。 | 4 | 通过 | `settings.flow.js` 语言和时区 |
| set-locale.规2 | “命令也用这里的时区和语言”默认关闭。 | 4 | 通过 | `settings.flow.js` 语言和时区 |
| set-locale.规3 | 网站的定位默认拒绝。 | 4 | 通过 | `identity.mjs` 在临时资料下读取网页定位权限为 denied |
| set-locale.验1 | 网页可立即读取新设置，刷新后显示更新。Claude 会话重新打开后生效。 | 4 | 通过 | `identity.mjs` 核对刷新前后的文字、脚本和请求头，`launcher.test.mjs` 重新打开同一聊天后日期按新时区计算 |
| set-claude.图 | Claude：画面与 `frames/set-claude.png` 一致 | 4 | 通过 | `scripts/compare.sh` 对照图 |
| set-claude.规1 | 登录、设备标识和偏好单独保存。 | 4 | 通过 | `launcher.test.mjs` 完整流程；`state.test.mjs` 退出登录只影响 Islet |
| set-claude.规2 | 项目、技能、说明、记忆和聊天记录共用。 | 4 | 通过 | `launcher.test.mjs` 完整流程；接着外部的聊天 |
| set-claude.规3 | 读取外部的 hooks 时，忽略其中的代理和密钥设置。 | 4 | 通过 | `launcher.test.mjs` 完整流程 |
| set-claude.异1 | 退出登录前先确认。 | 4 | 通过 | `settings.flow.js` Claude：退出登录前确认 |
| set-claude.验1 | 新增技能或修改记忆后，另一边能直接看到。 | 4 | 通过 | `launcher.test.mjs` 在两边分别新增技能，对侧下次请求都包含对应说明 |
| set-orca.图 | Orca：画面与 `frames/set-orca.png` 一致 | 3 | 通过 | `scripts/compare.sh` 对照图 |
| set-orca.规1 | Arguments 不用改，参数原样传入。 | 3 | 通过 | `launcher.test.mjs` 完整流程 |
| set-orca.规2 | 使用 Orca 时不需要打开 Islet 窗口。 | 3 | 通过 | `orca.mjs` 单独启动 Orca 运行时和临时 isletd，不开 Islet 窗口即可新建和接续。使用临时 shell 指向启动器和本机假接口 |
| set-orca.规3 | Orca 原有的聊天可以接着聊。 | 3 | 通过 | `orca.mjs` 先在独立 Orca 配置用原版 Claude 聊天，重启该运行时后切换到 Islet，原聊天带着旧消息继续 |
| set-orca.验1 | 在 Orca 中新建、审批、中断、切换模型、恢复聊天都正常。 | 3 | 通过 | `installed/orca.log` 验证新建、重启续聊和接回。`installed/orca-desktop.log` 核对独立 Orca 桌面的拒绝、单次允许、中断和原聊天续发。菜单从 Sonnet 5.6 切换至 Opus 5.6 后，本机模拟接口收到新模型和旧历史。测试模式为 `default`，对测试命令显式要求审批，未使用日常配置或真实额度。详见 [隔离验收记录](isolation-review.md) |
| set-look.图 | 界面显示：画面与 `frames/set-look.png` 一致 | 4 | 通过 | `scripts/compare.sh` 对照图 |
| set-look.规1 | 只影响 Islet 自己的界面，不改网页。 | 4 | 通过 | `identity.mjs` 改界面语言及主题后网页的语言、时区、深色偏好不变 |
| set-look.验1 | 切换后立即生效。 | 4 | 通过 | `settings.flow.js` 界面显示：立即生效并保留 |
| set-update.图 | 更新：画面与 `frames/set-update.png` 一致 | 6 | 通过 | `update.mjs` 本机模拟版本清单，`set-update.png` 核对版本差、查看步骤和退回入口。按钮写明“退回步骤”，不会当场替换应用 |
| set-update.规1 | 显示落后几个版本，并给出步骤。 | 6 | 通过 | `browser-version.test.mjs` 数字排序和跨页去重，`update.mjs` 核对更新命令和端口关闭后的错误状态。未访问线上版本源 |
| set-update.规2 | Claude Code 版本固定，新版本通过隔离检查后才启用。 | 6 | 通过 | `versions.test.mjs` 下载并启用新版本，不对的一律不启用（本机假下载源） |
| set-update.异1 | 更新出问题时可以退回上一版。 | 6 | 通过 | `scripts/rollback.sh` 实际交换已签名副本，`signed.log` 核对退回的程序可重开，`restore.log` 核对聊天和新设置仍在 |
| set-update.验1 | 按步骤能完成一次更新和一次退回。 | 6 | 待做 | 修复包已原地替换，仍为 159.0.8154.113。安装内容逐文件一致，回退包为原安装版，正式包专项与冷启动通过。此次在临时副本完成安装前版本 → 修复包 → 安装前版本，CLI、设置和测试聊天均正常。仍待真实跨内核及资料兼容性验证 |
