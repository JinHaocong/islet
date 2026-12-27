<a id="top"></a>

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/images/islet-dark.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/islet-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/islet-dark.gif">
  <img src="docs/images/islet-light.gif" width="100%" alt="Islet · 灯塔旁，两只海豚跃出海面">
</picture>

<div align="center">

**Islet · 为 Apple 芯片 Mac 打造的独立浏览器与 Claude Code 工作区**

**[下载 macOS 预览版 ↓](https://github.com/JinHaocong/islet/releases/download/v0.1.0-preview.1/Islet-159.0.8154.113-arm64.dmg)**　·　[版本说明](https://github.com/JinHaocong/islet/releases/tag/v0.1.0-preview.1)　·　[SHA256SUMS](https://github.com/JinHaocong/islet/releases/download/v0.1.0-preview.1/SHA256SUMS)

<sub>v0.1.0-preview.1 · Apple 芯片 · macOS 13 及以上 · 仅本机临时签名，未经 Apple 公证</sub>

[开始使用](#start)　·　[终端与 Orca](#clients)　·　[隔离范围](#isolation)　·　[构建与测试](#build)　·　[源码导航](#source)　·　[设计致谢](#credits)

</div>

<details>
<summary>English · Overview and quick start</summary>

**Islet** brings Chromium tabs and the native Claude Code terminal into one macOS window. Pick a project, start a conversation, then look up documentation while a test runs. The new tab page shows which session needs your approval.

[Download the preview and checksum](https://github.com/JinHaocong/islet/releases/tag/v0.1.0-preview.1) for Apple silicon Macs running macOS 13 or later. This build is ad hoc signed and has not been notarized by Apple. Verify the DMG with `shasum -a 256 -c SHA256SUMS` in the folder containing both files, then drag Islet to Applications.

Open `Islet.app`, select a local HTTP or SOCKS5 proxy, set the language and time zone, then complete the isolation checks. You can skip Claude sign-in and browse first. Run `islet-claude` in a terminal or copy the launcher path from **Settings → Orca** into Orca’s Claude **Command** field.

Islet keeps its browser profile and Claude sign-in separate. Claude skills, project history and memory are shared with the regular CLI. **Shell commands run on the Mac with its network and environment by default.** See [build instructions](#build) and [verification notes](docs/isolation-review.md).

The UI and animated seascape draw inspiration from [Sharkode](https://github.com/challmy/Sharkode). Islet is an independent project.

</details>

## 从一条报错到一次命令审批

在新标签页查一个分页问题。想让 Claude 看看项目时，切到 **Claude**，刚才输入的文字可以直接接着写。选好项目目录，拖入截图，或者用 `@` 引用文件。

> 文章列表翻到第二页时，第一页的内容又出现了。帮我检查分页参数，修好后跑一下相关测试。

Claude 开始工作后，你可以切回网页继续查文档。需要批准命令时，新标签页会把会话标成 **等你确认**。点开就能在原生终端里检查命令，决定是否执行。

![Islet 会话页。左侧按项目分组，中间是 Claude Code 的命令审批，右侧显示权限、网络和当前目录。](docs/images/session.png)

| 想做什么 | 在哪里操作 |
| --- | --- |
| 看一眼上次聊到哪儿 | 在最近会话中按 <kbd>空格</kbd> 速览，用 <kbd>↑</kbd> <kbd>↓</kbd> 切换会话。 |
| 写一段多行提问 | <kbd>Shift</kbd> + <kbd>Enter</kbd> 换行，多行内容用 <kbd>⌘</kbd> + <kbd>Enter</kbd> 发送。 |
| 多留些空间给终端 | 拖动两侧分隔线或收起侧栏。下次打开会恢复分栏宽度。 |
| 关掉标签页，让命令继续跑 | 在关闭确认框选 **放到后台**，稍后从会话列表重新打开。 |
| 查看当前的代理和时区 | 点地址栏右侧的环境按钮，可以直接重新检查隔离状态。 |

| 深色主题下的活跃会话 | 本地代理与连接测试 |
| :---: | :---: |
| [![深色新标签页，显示等待确认的会话和最近项目](docs/images/new-tab.png)](docs/images/new-tab.png) | [![网络设置，显示代理协议、端口、测试连接和例外](docs/images/network.png)](docs/images/network.png) |

<sub>截图来自 Islet 的真实窗口，使用临时项目、模拟账号和本机测试接口。图中的端口仅用于演示。</sub>

<a id="start"></a>

## 开始使用

准备一台 **Apple 芯片 Mac** 和一个在本机 `127.0.0.1` 监听的 **HTTP 或 SOCKS5 代理**。从[预览版发布页](https://github.com/JinHaocong/islet/releases/tag/v0.1.0-preview.1)将 DMG 和 `SHA256SUMS` 下载到同一文件夹，在该文件夹中运行以下命令。

```sh
shasum -a 256 -c SHA256SUMS
```

看到 `Islet-159.0.8154.113-arm64.dmg: OK` 后，打开镜像，[将 Islet 拖进「应用程序」](docs/installer.png)，复制完成后推出镜像，再打开 Islet。已有安装请先看[原地更新与回退](docs/update.md)。

> [!WARNING]
> 预览版仅使用本机临时签名，未使用 Developer ID 签名，也未经过 Apple 公证。macOS 可能阻止首次打开。校验值只能确认文件与发布包一致，请先确认来源可信。

1. **上网端口**　选择代理协议，填写代理软件的本机端口。连接测试通过后再继续。
2. **时区和语言**　为网页和 Claude 选择环境。Mac 的系统设置保持原样。
3. **登录 Claude**　按提示安装并授权官方 Claude Code。只想浏览网页时，选 **先跳过**，之后可以从 **设置 → Claude** 登录。
4. **检查隔离**　查看每项实测结果。检查失败时仍可使用浏览器，修复并重新检查后才能启动 Claude。

> [!TIP]
> 网页脚本能立即读取更新后的语言、时区和显卡设置。已经显示的内容可能需要刷新网页。正在运行的 Claude 会话要重新打开才会采用新的语言和时区。

<a id="clients"></a>

## 在终端和 Orca 里继续

### Terminal 与 Ghostty

在 **设置 → 终端** 打开 `islet-claude`。启动器放在 `~/.local/bin/`，原来的 `claude` 命令保持不变。进入项目目录后，按需要选择一条命令。

```sh
islet-claude                       # 新建交互会话
islet-claude --resume              # 选择之前的会话
islet-claude -p "解释这个项目"     # 打印一次回答，适合脚本
```

终端找不到命令时，先试 `~/.local/bin/islet-claude --version`，再按 **设置 → 终端** 的提示检查 `PATH`。Islet 不会覆盖已有的同名程序，也不会自动编辑 shell 启动文件。

### Orca 原生聊天

1. 在 Islet 的 **设置 → Orca** 复制 **Command** 显示的完整路径。
2. 打开 Orca 的 Claude 设置，记下原来的命令，粘贴新路径。保留原有 **Arguments**。
3. 新建或重新打开一个 Claude 聊天。以后可以直接从 Orca 启动，无需保持 Islet 窗口开启。要恢复原来的入口，把 **Command** 改回去即可。

聊天记录沿用原有项目历史。同一会话一次只能在一处操作。在 Islet 选择 **在这里接着用** 后，原入口会断开，其他会话继续运行。

<a id="isolation"></a>

## 哪些内容独立，哪些仍然共享

| 对象 | 实际行为 |
| --- | --- |
| 浏览器 | 使用独立的 Chromium 用户资料。网页对外请求走指定代理，端口中断时停止访问外网。 |
| Claude Code | 单独保存登录、设备标识和偏好。登录凭据由 macOS 钥匙串管理，专用配置目录为 `~/.islet/claude/`。每次启动前检查隔离。 |
| 技能与历史 | 复用 `~/.claude/skills/`、`~/.claude/CLAUDE.md`、`~/.claude/projects/` 等已有内容。两边能看到同一份项目记忆和聊天记录。 |
| 项目与命令 | 使用原来的项目文件夹。命令默认沿用 Mac 的网络、工具链、语言和时区。从终端启动时还会沿用该终端的环境。 |
| 本机服务 | `localhost`、Orca 及本机 MCP 服务可以直接通信。Islet 的代理设置不会修改系统代理。 |

> [!IMPORTANT]
> **代理断开不会阻止本机命令联网。** 例如 `git push` 和 `npm install` 仍可通过 Mac 的网络运行。命令也能读取当前用户有权访问的文件，输出可能回到会话中。请在批准前检查命令和项目来源。

在 **设置 → 隔离与隐私** 查看主机别名。每份新资料首次启动会从 96 个英文名中随机选一个，例如 `Hazel`。重启、升级和切换项目时保持不变。已有旧版别名的资料会保留原值。点 **重新生成 → 确认更换** 后会选一个与当前值不同的名字，原有会话不受影响。

新会话通过 `HOSTNAME` 获得别名。Islet 同时配置 Claude Code 的远程会话自动命名前缀，不会启用远程控制。别名与 Mac 的主机名、硬件 UUID 和 Claude 的设备标识相互独立。详见[标识的用途与实测](docs/isolation-review.md#claude-identifiers)。

Claude 主进程可以查询电脑和 CPU 型号。沙箱继续限制系统主机名、序列号、硬件 UUID 和网卡枚举。**对命令也隐藏设备信息** 默认关闭。开启后 Shell 命令也使用别名，并限制真实主机名和系统版本等查询，可能导致 npm、pnpm、Xcode 等工具失败。详见[命令兼容性实测](docs/isolation-review.md#command-compatibility)。

<a id="build"></a>

## 构建与测试

仓库保存 Chromium 补丁、原生资源、Rust 程序、React 界面和验收资料。安装镜像和校验清单通过 [GitHub Releases](https://github.com/JinHaocong/islet/releases) 分发。完整 Chromium 源码、编译产物和个人资料不纳入 Git 版本管理。

| 组件 | 本项目的构建基准 |
| --- | --- |
| 平台 | macOS arm64，完整 Xcode 和命令行工具 |
| 浏览器内核 | [Chromium 159.0.8154.113](chromium/version) |
| 后台程序 | [Rust 1.101.0](rust-toolchain.toml)，通过 rustup 选择工具链 |
| 界面 | Node.js 22、pnpm 11、[React + TypeScript + Vite](ui/package.json) |
| 集成测试 | [Claude Code 2.1.358](tests/claude-version)，需有有效的官方签名 |

### 准备工作区

```sh
git clone https://github.com/JinHaocong/islet.git
cd islet
export ISLET_ROOT="$PWD"
export PATH="$HOME/.cargo/bin:$PATH"
pnpm --dir ui install --frozen-lockfile
cargo fetch --locked --target aarch64-apple-darwin
```

只检查界面和 Rust 代码时，无需下载 Chromium。先编译整个工作区，确保命令执行测试能找到 `islet-exec`。

```sh
pnpm --dir ui typecheck
cargo build --workspace --locked
cargo test --workspace --locked
```

集成测试默认查找 `~/.islet/versions/<测试版本>/claude`。如果已在其他位置安装相同版本，请将 `ISLET_TEST_CLAUDE` 设为对应可执行文件的绝对路径。自检使用临时资料和本机模拟接口。

```sh
node tests/test-program.mjs
scripts/test.sh
```

<details>
<summary><strong>已有匹配的 Islet.app，更新界面、Rust 程序或安装窗口</strong></summary>

准备好上面的依赖及测试程序，再指定已验收的底包。

```sh
scripts/update.sh lite /Applications/Islet.app
```

脚本会核对内核、原生输入和 Mojo 绑定，在 `dist/` 下生成新的应用、DMG 和校验清单。现有安装保持原样。这条路径不需要 `~/chromium/src`。如果提示内核不匹配，请核对底包或执行完整构建。

</details>

<details>
<summary><strong>首次从源码构建，或修改了 Chromium 和 Mojo 接口</strong></summary>

需要联网下载内核与依赖。先前一次本机构建的源码和产物合计约 40 GB，建议为工具、临时文件和打包另留空间。以下命令在仓库根目录执行，已有 `~/chromium/depot_tools` 时跳过克隆步骤。

```sh
mkdir -p "$HOME/chromium"
git clone https://chromium.googlesource.com/chromium/tools/depot_tools.git "$HOME/chromium/depot_tools"
version=$(cat chromium/version)
scripts/update.sh build "$version"
scripts/update.sh check "out/update/$version/Islet.app"
scripts/dmg.sh "out/update/$version/Islet.app"
```

完整构建在 `out/update/<版本>/` 内创建独立快照。当前个人构建使用本机临时签名，未做 Developer ID 签名或 Apple 公证。安装、续编和回退步骤见[更新指南](docs/update.md)。

</details>

<details>
<summary><strong>界面验收、真实窗口测试和待验证项</strong></summary>

- `scripts/test-ui.sh all` 使用 ego lite 验证界面交互，依赖已安装的 `ego-browser`。
- `scripts/test-browser.sh` 在已有的开发版 Chromium 工作区中重新打包并运行真实 Islet 窗口测试。完整构建也会执行这一组测试。
- Terminal、Ghostty 和独立 Orca 的测试覆盖新建、续聊、审批、中断等流程。Orca 的模型切换通过本机模拟请求验证。
- 真实 Claude Code 授权回跳、付费模型回复、系统级断网抓包的完整统计和跨内核升级回退，仍需单独验证。详见[逐条验收表](docs/acceptance.md)。

</details>

<a id="source"></a>

## 源码导航

| 想了解什么 | 从这里读起 |
| --- | --- |
| 标签页、地址栏与内核修改 | [原生实现](chromium/files/chrome/browser/islet/) · [Chromium 补丁](chromium/patches/) |
| 新标签页、会话与设置 | [React 界面](ui/src/) · [交互测试](ui/tests/) · [V8 设计稿](design/v8/REVIEW.md) |
| 登录、代理和会话交接 | [后台服务 isletd](crates/isletd/src/) · [共享配置与沙箱](crates/islet-core/src/) |
| 终端入口与本机命令 | [islet-claude](crates/islet-claude/src/) · [islet-exec](crates/islet-exec/src/) |
| 打包与验收 | [构建脚本](scripts/) · [集成测试](tests/) · [更新与回退](docs/update.md) |

<a id="credits"></a>

## 设计与致谢

**Islet 的 UI 设计和交互动效借鉴了 [Sharkode](https://github.com/challmy/Sharkode)。** 特别感谢 Sharkode 团队在界面留白、明暗主题和[字符海洋动画](https://github.com/challmy/Sharkode/blob/main/Shared/SharkWater.swift)上的设计。在 Islet 的新标签页，海面会在你开始输入时渐渐隐去，让注意力回到问题本身。

Islet 用灯塔、朱橙色落日和两只海豚呈现这片海。页头取自项目的[岛屿插画](ui/src/assets/island.png)与[海面绘制代码](ui/src/sea/ocean.ts)。在 **设置 → 界面显示** 可以关闭海豚动画，系统开启「减少动态效果」时也会暂停。

基础界面组件与样式沿用了 `nas-file-center`。感谢 [Chromium](https://www.chromium.org/)、[xterm.js](https://xtermjs.org/)、[Lucide](https://lucide.dev/) 和 [Manrope](ui/licenses/Manrope.txt) 等项目。Islet 独立开发，与 Sharkode、Anthropic 和 Google 无官方隶属关系。

<div align="center"><a href="#top">回到顶部 ↑</a></div>
