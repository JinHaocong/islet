# Islet 隔离与稳定性修复验收

2026 年 12 月 27 日 · macOS · Chromium 159.0.8154.113 · Claude Code 2.1.358

本次按本机审查报告的 21 项逐条修复。候选包位于 `out/boundary-review/Islet.app`，使用本机 ad hoc 签名。未替换日常应用、修改 Orca 默认配置、卸载原版程序或改变系统代理。签名候选包在临时资料下做了专项检查，不能与已安装版本混用后台。

## 使用边界

- 浏览器和受限 Claude 进程限制直接外连。本机服务仍可用。浏览器未确认代理时拒绝外部访问，后台失联时保留最后有效出口并显示失联。端口有监听、代理握手成功和隔离检查通过是三个独立结论。
- 命令和允许的本机 hooks 仍沿用 Mac 的文件权限、环境与网络。设备隐藏开关不改变命令的网络权限。工作目录用于选取项目，不限制本机命令能访问的所有文件。说明、技能、记忆、历史等资料错误修改会影响两边。
- 后台按同用户、内核提供的进程信息、同一安装目录及会话归属授权。信任应用自身、操作系统及其安装目录的完整性。调试测试驱动仅用于临时环境。工具权限仍受各入口的启动参数和各自审批机制影响。
- 本地记录、CLI 授权和模型额度分开判断。登录进程必须成功，官方 CLI 在独立配置下确认 OAuth 后才报告成功。本地状态查询不能证明套餐有效。测试没有使用真实订阅。

## 逐项结果

| 编号 | 改动与预期 | 主要证据 |
| --- | --- | --- |
| S01 | 启动时先禁止向未经确认的代理发送请求。配置损坏、已设置却缺代理、非法协议与端口均停止。保留本机页和修复后重连。 | `config.rs` 配置测试、`proxy-state.mjs` 六种临时启动情形 |
| S02 | 从读头、握手、首批写入到双向转发都监听代理版本变更。快速切回旧值也取消旧连接。 | `egress.rs` HTTP、SOCKS5 挂起握手及已建立隧道回归 |
| S03 | 手动检查用专用子进程管道，其他报告绑定启动连接、配置代次与请求序号。只接受完整八项，复检失败清空过期结果。增加 IPv6、地区变量和独立目录检查，界面按探测范围显示。 | `checks.rs`、`sandbox.rs`、`state.test.mjs`、`boundaries.flow.js` |
| S04 | 登录失败或超时不得沿用旧记录报成功。区分未登录、已验证、授权失效和无法确认，模型额度另验。 | `signin.test.mjs` 旧记录加登录失败、`checks.rs` 认证输出解析、`boundaries.flow.js` |
| S05 | 接回先锁定原会话，实测代理与启动条件，检查历史、目录和终端。重复请求、取消及预检失败保留原端。仅在启动登记、会话事件和本地终端连接都确认后报告成功。 | `handover.test.mjs`、`chat.test.mjs`、`interactive.test.mjs`、独立 `orca.mjs` |
| S06 | 旧标签跟随收紧后的权限。手选完全访问时确认，未知权限不展示成已确认。历史权限缺失或不认识时按 `default` 恢复。 | `handover.test.mjs`、`boundaries.flow.js`、`settings.flow.js` |
| S07 | 独立构建快照包含两张必需测试图，下载前检查测试依赖，在签名后实测候选包。 | `update.test.mjs` 独立快照与续跑，`packaged.mjs` 同版签名包 |
| S08 | 切语言保留聊天实例和当前编号。长断线和退出后保留中断状态，等待用户主动恢复。 | `chat.flow.js`、`boundaries.flow.js` |
| S09 | 区分服务同步、端口监听和握手状态，保存会话启动时的地区与隐藏配置。并发页面各收自己的实测结果。 | `proxy-state.mjs --shown`、`state.test.mjs`、`handover.test.mjs` |
| S10 | 终端回放期间禁止剪贴板写入和旁路按键，限制复制长度，处理非法内容。 | `boundaries.flow.js` 使用模拟剪贴板 |
| S11 | 检查程序是否存在、可执行且签名有效。缺失时引导安装，断链或损坏时提供重新安装。 | `versions.test.mjs`、`packaged.mjs` |
| S12 | 仅修改或删除由应用创建且身份匹配的链接，保留用户同名文件、同目标软链接和不能确认来源的旧链接。 | `command.test.mjs`、`command.rs` |
| S13 | 切换聊天先完成占用校验，成功后才发布终端映射。 | `handover.test.mjs` 两个活动终端之间的 `/resume` 冲突 |
| S14 | 长期未知回执可找回内存原稿并核对历史，禁止自动重发。刷新后只保留待核实编号。 | `receipts.test.mjs`、`compose.flow.js` |
| E01 | 浏览器、启动器、命令助手与服务相互核验。启动登记绑定进程，助手核对会话进程关系，界面不能代交报告。 | `peer.rs`、`state.test.mjs`、`proxy-state.mjs`、签名包正反向连接测试 |
| E02 | 限制外部选项和环境变量。命令行与文件传入的设置共用允许列表，兼容必要 hooks，固定代理和独立配置。 | `claude.rs` 合并与过滤测试、`launcher.test.mjs`、独立 Orca 运行时 |
| E03 | 纯检查不写会话设置。恢复时用进程号、启动时间和文件身份核实遗留配置。旧文件身份无法确认时保留，避免影响活跃会话。 | `sessions.rs`、`crash.test.mjs`、`command.test.mjs` |
| E04 | 历史列表、速览、恢复统一检查普通文件及目录，拒绝跟随不应读取的链接。 | `history.rs`、`peek.test.mjs` |
| E05 | Mojo 分片逐个确认，限制待写字节与帧数，原生分块写，后台限制控制、助手和转发连接并发。 | `network-observation.test.mjs`、`pipe-load.mjs` 三页大帧慢读和取消 |
| E06 | 测试使用经官方验签的独立固定版本或显式指定的程序，移除测试对 Homebrew 固定路径的依赖。 | `test-program.mjs`、`versions.test.mjs`、签名包本地版本检查 |
| E07 | 校准系统采样，递归枚举后代，单独校验 WebRTC 候选和 WebGPU 可用性。采样工具失败、结果缺失不能计为通过。 | `network-observation.test.mjs`、`offline.mjs`、`identity.mjs` |

## 复验与尚未覆盖的范围

Rust 和 Node 测试分别使用 `cargo test --workspace --locked` 和 `node --test --test-concurrency=3 tests/*.test.mjs`。先运行 `cargo build --workspace --locked`，确保配套助手同版。临时用户、假账号和假接口与日常资料分离。UI 使用 `scripts/test-ui.sh all`，原生浏览器使用 `scripts/test-browser.sh`，正式助手和签名包验证用 `tests/browser/packaged.mjs`。原生测试需要临时用户资料、模拟钥匙串和本机服务。

| 本轮复验 | 结果 | 本机记录 |
| --- | --- | --- |
| Rust、Node | 项目脚本通过 69 项 Rust 和 70 项 Node 测试。调试和发布配置的 Clippy、格式与 TypeScript 检查均通过。 | `out/boundary-review/test-script-final.log` |
| ego lite | 25 组共 125 项通过。后台变更后另复验向导、会话入口、代理和设置相关场景。 | `out/boundary-review/ui-verified.log` |
| 原生浏览器 | 全量运行 29 组中 28 组直接通过。外框组首次出现快捷键等待超时，补充窗口就绪条件后单独重跑整组 9 项通过。 | `out/browser.BmWYiQ/`、`out/boundary-review/frame-final.log` |
| 网络 | HTTP、SOCKS5 在有窗口和无窗口下均通过。已校准进程连接采样，四组在断开前后共计 64 次有效采样。未见成功直连。 | `out/browser.BmWYiQ/` 下的四组断网日志 |
| 独立 Orca | 临时运行时新建、恢复、接回和另一个聊天保持通过。 | `out/boundary-review/orca-repeat.log` |
| 发布候选 | 本机签名与包结构验证通过。同包通信、独立启动器、拒绝非应用连接以及安装修复入口通过。 | `out/boundary-review/pack-final.log`、`out/boundary-review/packaged-final.log` |

交接的预检失败和交接中途启动失败分别处理。原端退出后如果本地进程意外失败，只能从保存的历史恢复，不能恢复原进程内尚未保存的任务。共用资料、本机命令权限和签名信任范围维持前述边界。

本轮没有进行系统级抓包、真实账号 OAuth 或付费模型验证。独立 Orca 使用临时配置和本机假接口，核对新建、续聊、接回、另一会话保持和历史分离。临时项目命令由运行时放行，日常桌面审批、中断与模型切换尚待验证。未执行真实跨内核资料迁移，系统位图剪贴板和其他终端的既有待验项仍以 `docs/acceptance.md` 为准。

## 2026 年 12 月 27 日安装复验

本节是上面候选包验收后的正式安装记录。通过 `scripts/update.sh install` 原地更新 `out/v8-icon/Islet.app`。正式包和候选包的 370 个文件、342 个目录及 5 个链接一致。本机包签名识别值从 `33d6b2c6bbb2` 更新为 `424441234869`。`out/v8-icon/.Islet.previous.app` 保存上一版，轮换前的旧备份另存为 `out/boundary-review/installed/prior-backup.zip`。安装没有改系统代理、默认浏览器或日常 Orca 配置，也未卸载外部 Claude Code。

安装后发现同一应用编号默认指向开发副本。已从启动服务取消本项目开发包和候选包的重复登记，保留其文件，再登记正式安装路径。`open -b app.islet.browser` 使用临时资料、模拟钥匙串和本机假代理冷启动，进程路径与正式安装一致。日常终端链接指向正式包内助手。重新运行开发包可能使 macOS 再次登记副本。

本轮记录在 `out/boundary-review/installed/`。`packaged.log` 记录同包 release 后台与助手、独立程序验签及安装修复入口。网络、页面和交互专项使用安装版浏览器配合临时测试后台。`proxy-state.log` 六种情形通过，`access.log` 和 `identity.log` 核对页面边界、时区、语言、定位和显卡。HTTP 与 SOCKS5 的四份断网日志共 68 次有效采样，系统级抓包单独记录。

`bitmap.log` 记录经用户授权的纯位图测试。真实系统 Terminal 输入 Ctrl+V，Islet 窗口收到系统剪贴板产生的可信粘贴事件，事件只有 `image/png`。两个入口的本机假接口分别收到 5712 字节的 PNG。编码和原文件不同，解码后均为 128×128，像素差为 0。原有剪贴板内容仅在内存暂存，每次结束后均核实恢复，记录中只保留测试结果。`image.log` 和 `terminal-path.log` 另验证两端图片路径粘贴均得到 6655 字节原图。`orca.log` 记录隔离的 Orca 测试运行时新建、恢复、交接和保留另一聊天。未使用真实模型或订阅。

`rollback-rehearsal.log` 记录同内核的真实签名包演练。仅在临时目录对上一版副本执行更新和退回。三次启动同一临时资料下的正式后台与独立 Claude Code 2.1.358 均正常，设置和样例聊天逐字节一致。实际安装仍为修复版，已安装包和回退包签名复验通过。

### 2026 年 12 月 27 日系统断网计数

`offline.验1` 保持待做。正式安装包与同包后台使用临时资料、模拟钥匙串和本机假代理。按测试进程及专属 DNS 标记筛选，只保留计数，无报文文件。原始结果在 `out/boundary-review/installed/system/result.log`。

HTTP、SOCKS5 各测有窗口和无窗口两种情况。四组各 8 次断开后的请求均失败，无超时或意外成功，WebRTC 候选和局域网测试端口命中均为 0。回环对照共 72 次，专属 DNS 回环对照共 16 次。可识别的记录中未见匹配的非回环外发或专属 DNS 外泄。

首次检查的 20 秒停止机制未按期结束三个计数进程。经用户再次授权停止，进程在本地时间约 20:12 至 20:16 间存续约 4 分钟，实际采集时长无法确定。日志的 `seconds:20` 是计划值，`finished:0` 是外层命令退出码。三路均为 `done:0`、`unknown:1`，缺少可核实的结束统计，`drops:0` 仅为默认值，不能证明零丢包。复查时三个计数进程、临时 Islet 窗口和测试后台均已退出，`/dev/bpf0` 至 `/dev/bpf7` 仍为 `root:wheel 0600`。未更改系统权限。

#### 20:27 单次复测

经用户另行授权，复测改用独立计时器，在第 12 秒请求停止、第 14 秒强制结束。先以普通用户的模拟进程验证正常退出、忽略信号、暂停三种情况，再用模拟数据验证计数解析。记录见同目录 `supervisor-final.log` 和 `filter-test.log`。

复测将回环对照和非回环外发合并为一路，另一路只匹配专属 DNS 标记。四组断网请求合计 32 次均失败，未超时，WebRTC 候选和局域网测试端口命中均为 0。30 次核对中未发现临时进程名单变化。识别到 165 次进程回环对照和 48 次 DNS 回环对照，已识别计数中未见非回环外发或专属 DNS 外泄。

两路均未正常退出。计时器强制停止并回收进程，用时分别为 14.042 秒和 14.041 秒。`retest.log` 中两路均为 `status:137`、`started:0`、`unknown:5`、`reported:0`、`drops:null`。未识别出完整的起止统计，无法判断丢包，不能据此确认无直连。四组临时资料和后台已回收，复查未见抓包进程或临时 Islet 实例。没有保存报文或修改系统权限。此次单次复测已结束。

### 2026 年 12 月 27 日 Orca 桌面联动

`set-orca.验1` 通过。`out/boundary-review/installed/orca.log` 记录独立运行时新建、重启后续聊和交接。本次补测使用已安装的 Orca 桌面程序、临时用户资料和项目、调试版 `islet-claude` 与 `isletd`、真实 Claude Code 可执行文件及本机模拟接口。核实窗口和临时服务进程归属后操作，未改日常 Orca 配置，未调用付费模型。复核结果保存在 `out/boundary-review/installed/orca-desktop.log`。

- 临时入口去掉 `--dangerously-skip-permissions`，指定 `default`，并给 `Bash(touch:*)` 添加询问规则。两次操作在审批前均未落文件。点击“拒绝”后回执报拒绝，文件不存在。点击“允许”后同一请求的回执成功，只生成允许的测试文件。日常配置下是否出现询问取决于权限规则。
- 模拟接口持续发送未完成的回复。点击“停止智能体”后界面显示已中断，接口在未发送完成事件时断开，Claude Code 历史写入用户中断标记。下一条消息在原聊天中正常收到回复。
- 桌面模型菜单由 Sonnet 5.6 切至 Opus 5.6。下一次主请求携带之前的测试历史，模型由 `claude-sonnet-5-6` 变为 `claude-opus-5-6`。独立命令行运行时另测了 `/model` 双向切换。以上只确认请求参数和消息路径。
- 两轮额外对照里，每轮先发送主请求，再携带主回复请求后续提问建议。Orca 和 Claude Code 聊天各有相同的 8 条用户测试消息，未重复显示。测试实例退出后已确认临时目录及后台清理完成。

### 2026 年 12 月 27 日 Ghostty 终端

用户指定在本机 Ghostty 中复验终端入口。系统 Terminal 原有结果保留，iTerm 和 VS Code 未测试。`set-terminal.验1` 按系统 Terminal 和 Ghostty 两个入口验收通过。记录位于 `out/boundary-review/installed/ghostty/`。

- `path.log` 核实 Ghostty 1.4.0 的实际终端及进程归属。登录交互式 zsh 从系统基础 PATH 启动并加载用户的 shell 配置，`command -v islet-claude` 命中 `~/.local/bin/islet-claude`，指向正式安装包。使用临时 HOME、同包正式后台和独立版本目录，`islet-claude --version` 输出 `2.1.358 (Claude Code)`，退出码为 0。
- `native.log` 记录 `node tests/terminal-native.mjs --ghostty --paste-image` 的四个场景。调试版启动器和后台使用临时资料、真实 Claude Code、本机模拟接口和模拟登录。代理断开与隔离自检失败时，显示错误并返回 1。登录等待可用 Ctrl+C 取消。中文审批完成后能执行测试命令，调整窗口时终端从 38 行 126 列变为 26 行 90 列。Esc 中断长命令，`/exit` 返回 zsh，退出码为 0。
- 通过括号粘贴协议传入图片路径，模拟接口收到的 PNG 与原图 6655 字节完全一致。未读写系统剪贴板，未测 Ghostty 的纯位图粘贴。测试窗口单独启用程序调整尺寸，未改日常 Ghostty 配置或使用真实模型。

### 2026 年 12 月 27 日轻量打包与首次启动

复制签名应用后首次启动，6 次对照中有 5 次 macOS 报告的是 Chromium 签名副本的可执行路径。对应的原路径和副本具有相同设备号和文件编号。后台原先只接受同安装目录的原路径，导致部分新副本显示后台未启动。单纯延长页面等待时间仍然失败。

轻量构建中的 `isletd` 保留原路径检查。仅对浏览器主程序的备用路径，同时核对当前用户的签名副本目录、硬链接文件身份以及 `NSRunningApplication` 返回的原始可执行位置。缺少证据时拒绝连接。启动器、命令助手、同用户和会话归属判断保持原样。

修改后 6 个新副本全部通过，其中 3 次观察到签名副本路径。单元测试覆盖其他目录、不同文件、普通硬链接、缺失文件及符号链接。实际镜像复制件通过正式后台的非应用连接拒绝测试、同包自检和独立 CLI 版本查询。安装包产出到 `dist/`，未切换日常使用的应用。

<a id="command-compatibility"></a>

### 2026 年 12 月 28 日　设备信息与命令兼容性

**结论**　命令设备隐藏继续默认关闭。Claude 主进程和开启设备隐藏的命令都允许通过 `hw.model`、`machdep.cpu.brand_string` 查询电脑与 CPU 型号。系统主机名、序列号、硬件 UUID 及网卡枚举仍受限制。Xcode 与 Node.js 的实测结果说明，仅放行型号无法恢复所有工具。遇到失败时不会自动降低限制重试。

| 临时命令环境 | 通过项数 | 观察结果 |
| --- | ---: | --- |
| 关闭隐藏 | 16 / 16 | 用作对照 |
| 原安装版开启隐藏 | 4 / 16 | Git、简单 Node.js 脚本、Java 8、ripgrep 通过 |
| 允许读取电脑和 CPU 型号 | 4 / 16 | 签名候选包重复测试结果相同 |
| 对照实验中再允许读取系统版本 | 11 / 16 | 仍有 Node.js `os`、npm、pnpm、Python `platform`、Swift 编译失败 |
| 对照实验中再允许读取系统主机名 | 16 / 16 | 可读真实主机名，未采用这一放宽方案 |

在 Apple 芯片 Mac 上运行临时示例工程。16 项分别为 Git 本地操作、Python 3 基本模块和 `platform`、Node.js 22 脚本和 `os`、npm 和 pnpm 离线脚本、`xcodebuild -version`、`xcrun` 获取 SDK、Clang、Swift、rustc、Cargo、Java 8、Java 27 编译运行，以及 ripgrep 搜索。另测 `tsc` 与 Vite 的版本查询，命令隐藏开启后两者均在 Node.js 获取系统信息时失败。未运行完整 Xcode 工程、联网安装或 Go 编译。主机名、系统版本、机型、CPU 的读取结果单独核对，不计入分母。

**别名的范围**　后台在新资料或尚无别名的旧资料首次启动时，通过系统随机源从 96 个英文名中选一个，保存至 `~/.islet/config.json` 的 `hostAlias` 字段。保持这份配置时，重启、普通设置更新和版本更新会保留别名。清空资料后创建的是新配置。旧版 `islet-` 加十六进制的别名继续沿用。手动更换前需要确认，后台核对旧值并排除当前名字，写入成功后才更新内存并重新检查隔离。已运行会话继续使用原别名。更换别名不会修改硬件、macOS 系统设置、Claude 登录或 Claude 的设备标识。

`HOSTNAME` 只提供给读取环境变量的程序。`gethostname()`、`sysctl` 和 IOKit 查询不会返回别名。`IOPlatformSerialNumber` 和 `IOPlatformUUID` 均测试了属性是否可读，未保存实际值。默认命令仍继承本机环境，输出可能包含真实设备信息。命令隐藏开启时，后台固定 `HOSTNAME` 并去除调用方的 `HOST`，网络仍按本机命令处理。

**复验**　`tests/host-alias.test.mjs` 覆盖旧资料、重启、重复确认、保存失败、真实官方 CLI 经本机假接口执行 `printenv HOSTNAME`，以及更换别名后 Claude 身份保持不变。`tests/handover.test.mjs` 核对已启动会话与新会话的区别。`ui/tests/settings.flow.js` 覆盖取消、确认、重开及复检。`tests/browser/packaged.mjs` 使用临时资料、模拟钥匙串和同包发布程序，实际更换测试别名并检查新值。未使用真实订阅或用户的聊天内容。


<a id="claude-identifiers"></a>

### Claude Code 中几种标识的用途

| 标识 | 适用范围 | 在 Islet 中的处理 |
| --- | --- | --- |
| 主机名 | [Remote Control](https://code.claude.com/docs/en/remote-control) 可以用主机名为未指定名称的远程会话自动命名。 | 把英文名写入 `HOSTNAME` 和 `CLAUDE_REMOTE_CONTROL_SESSION_NAME_PREFIX`。只指定自动命名的默认前缀，不开启远程控制，不修改系统主机名。 |
| Mac 硬件 UUID | [OpenTelemetry 主机属性](https://code.claude.com/docs/en/monitoring-usage#identify-the-machine-a-session-ran-on) 默认不包含主机名和机器标识。启用监控并设置 `OTEL_RESOURCE_INCLUDE_HOST=1` 时，macOS 的 `host.id` 可取自 `IOPlatformUUID`。 | 限制 IOKit 属性读取。无法读取时，官方文档说明会省略机器标识。 |
| Mac 序列号 | 在本次核对的官方说明和本机普通对话请求中，均未确认有读取或上报序列号的用途。 | 继续阻止读取 `IOPlatformSerialNumber`。生成一个独立的随机字符串不会改变系统接口的返回值。 |
| Claude 本地资料标识 | [监控文档](https://code.claude.com/docs/en/monitoring-usage#standard-attributes) 说明 `user.id` 在首次运行时随机生成。本机测试中请求里的 `device_id` 对应临时 Claude 配置中的 `userID`。 | 在独立的 Claude 资料内保存，手动更换主机别名不会重置该值。 |
| 会话编号 | 本次模拟请求的 `session_id` 与会话请求头一致。 | 新建会话使用新编号，恢复旧会话沿用原编号。 |

**证据范围**　使用 Claude Code 2.1.358、临时用户资料和本机模拟接口对比普通对话、新建、恢复及更换别名后的请求。未记录标识原值，未访问真实账号，没有验证真实 OAuth、在线监控导出、远程控制或服务端处理。普通请求中未见对应字段，不能推断其他路径永远不会读取。运行在命令沙箱外的工具仍可能在输出中带回真实信息。
