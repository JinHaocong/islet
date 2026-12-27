# 在这台 Mac 上更新和退回 Islet

只适用于自己从受信源码编译的 Islet。更新分为生成候选应用和替换已安装应用两步。生成候选时可以继续使用旧版。替换和退回都要求先关闭应用与后台，脚本不会自动结束会话，也不会改写用户资料或日常 Orca 配置。

打开“设置 → 更新”只显示当前版本。在“浏览器内核 → 查看步骤”中点“检查新版本”，后台才通过指定端口查询 Apple 芯片 Mac 的稳定版历史。只有全部分页都有效时，才统计比当前内核更新的不同四段版本号。如果有新版本，可以在步骤里复制对应命令。检查失败时不沿用上次的版本差和替换命令。

Claude Code 单独管理。已有上一版时可以点“切换版本”，确认后重新打开会话。当前会话继续使用原程序。若上一版文件缺失或签名不符，当前程序保持不变。

## 日常改动用轻量打包

只修改 React 界面、Rust 后台或安装窗口时，在项目根目录运行以下命令。

```zsh
cd ~/MyProject/islet
scripts/update.sh lite
```

默认复用本机 `out/v8-icon/Islet.app`。该路径不存在时使用 `/Applications/Islet.app`。要使用其他位置的已验收底包，可以执行 `scripts/update.sh lite "/路径/Islet.app"`。直接调用 `scripts/bundle.sh --lite` 效果相同。

每次在 `dist/` 下创建独立目录，内含 `Islet.app`、保留 V8 安装窗口的 DMG 和 `SHA256SUMS`。进入该目录后运行 `shasum -a 256 -c SHA256SUMS` 可核验镜像。轻量打包不会安装新版本或轮换回退包。确认采用新包时，按下文第 2、3 步将本次输出的 `Islet.app` 更新到原安装位置。

脚本在临时副本中重建三个 Rust 发布程序、执行 TypeScript 检查和 Vite 构建、更新字体及离线页，再完成本机签名、同包启动自检和镜像校验。使用已安装的 macOS 开发工具、Node、`ui/node_modules`、固定的 Rust 工具链及 Cargo 离线缓存。自检需要 `tests/claude-version` 指定的官方 CLI，使用临时用户、模拟钥匙串和本机接口，不调用真实模型。

轻量模式不下载 Chromium，也不运行 `siso`。`scripts/installer/kernel.json` 记录已验收的浏览器框架、内核版本、`chromium/` 下的原生输入和 `ui/src/browser/page.mojom-webui.ts` 的摘要。同版本的其他构建也可能不兼容。检查失败时先核对底包和文件。改了原生代码、图标资源、补丁、编译参数或 Mojo 接口时，执行完整构建。

完整构建验收后，先将相应项目快照中的原生改动、版本和生成绑定同步到当前项目，再用 `scripts/update.sh check "/路径/Islet.app"` 验签，运行 `node scripts/lite-kernel.mjs --describe "/路径/Islet.app"` 查看新摘要。核对来源与版本后再更新 `scripts/installer/kernel.json`。轻量构建不会自动改写这份基准。

## 封装已有应用或在新机器上安装

已有本机签名的 Apple 芯片版 `Islet.app` 时，可在项目根目录执行以下命令。输出目录默认是 `dist/`，也可像下面这样指定为“下载”。脚本保留原签名，遇到同名镜像会停止。

```zsh
scripts/dmg.sh out/v8-icon/Islet.app "$HOME/Downloads"
```

脚本使用现成的应用、项目里的灯塔插画、`scripts/installer/` 的访达布局及 Swift 绘图代码，不依赖 `~/chromium/src`。当前个人版使用本机临时签名，未做 Developer ID 签名或 Apple 公证。镜像不含账号、聊天、浏览器资料或独立的 Claude Code 可执行文件。

![Islet 安装窗口实拍](installer.png)

首次安装时，将 Islet 拖到“应用程序”，复制完成后推出磁盘映像，再从“应用程序”启动。全新用户需要在 Islet 内联网安装 Claude Code 并单独授权。已有安装时请先核对原安装位置，避免两份同名应用导致登录回跳、终端命令和后台指向不同位置。本机当前使用 `out/v8-icon/Islet.app`，无需为了清理源码而重复安装。

删除 Chromium 源码和编译目录后，可继续使用已打包的应用。保留 `~/chromium/depot_tools`、项目中的 `chromium/`、`ui/` 和其余项目文件。下次编译内核时需按下文重新下载并构建，不能直接用已清理的目录进行增量编译。

## 1. 合并、编译和检查

在项目目录运行。把 `version` 设为准备采用的 Chromium 四段版本号。下面默认使用项目固定的版本，可用于重新编译同一内核。

```zsh
cd ~/MyProject/islet
version=$(cat chromium/version)
scripts/update.sh build "$version"
scripts/update.sh check "out/update/$version/Islet.app"
```

- 沿用本机 `~/chromium/depot_tools`、Rust、Node 和已安装的 `ui/node_modules`。下载源码和依赖会联网，编译在本地完成。首次构建的空间占用和用时见 `docs/plan.md`。
- 测试版本由 `tests/claude-version` 指定，默认从 `~/.islet/versions/<测试版本>/claude` 取得。其他位置可用 `ISLET_TEST_CLAUDE` 指定绝对路径。`node tests/test-program.mjs` 先核对官方签名，再在临时目录核对版本。下载内核前会运行这个检查，无需安装 Homebrew 版 Claude Code。
- 新建快照时会带上 `design/v8/frames` 下两张附件测试图。续跑旧快照时会检查素材完整性，报告缺失时应在快照内补齐。
- `out/update/<版本>/project` 保存当次项目快照，`chromium/src` 位于同一版本目录下。日常 Chromium 工作区、项目原有补丁和 `chromium/version` 不会被切换。
- 先用 `git apply --check` 检查整组补丁。冲突时查看报错中的源文件，只修改当次快照下的 `project/chromium/patches`，再运行 `scripts/update.sh build "$version" --resume`。已经应用过补丁的构建中断后会沿用当次源码继续，原项目后来发生的修改不会自动合入快照。
- `scripts/build.sh`、`scripts/test.sh` 和 `scripts/test-browser.sh` 成功后，脚本把 release 版后台与界面放进候选包，再做本机 ad-hoc 签名并验证。`tests/browser/packaged.mjs` 在发布候选包之前验证同包通信、独立启动器和安装修复入口。测试用临时用户、模拟钥匙串和本机假接口。签名可以检查文件完整性，不能证明第三方来源可信。请勿安装别人提供的候选包。
- 候选包已有同名文件时停止，不覆盖。准备新的同版本构建前，先另存需要保留的构建目录。

新版会验证后台和调用程序的身份。改变安装位置后，不要混用不同安装目录的程序和后台。首次升级后，旧版创建的 `islet-claude` 链接若没有文件身份记录，指向正确时可继续用，关闭终端开关时会保留并提示，避免删除用户自建链接。

## 2. 关闭会话和后台

先保存工作，结束所有使用此安装路径的 Islet、终端和 Orca 会话，再退出 Islet。若仍有正式版后台，请先核对 `launchctl print "gui/$(id -u)/app.islet.daemon"` 中的程序路径。仅当它指向本次要替换的应用，且已经没有运行中的会话时，执行以下命令停止服务。重新打开应用时会再次登记并启动。

```zsh
launchctl bootout "gui/$(id -u)/app.islet.daemon"
```

未登记的测试副本跳过此步。不要强制杀掉其他安装位置的程序。替换前请备份需要保留的浏览器资料。不同 Chromium 版本对个人资料的兼容性需要单独验证，退回应用不会撤销数据格式迁移。

## 3. 替换或退回

仅在已安装且确认要替换的路径运行。第一次安装和钥匙串授权单独完成。下例以 `/Applications/Islet.app` 为已安装位置。

```zsh
scripts/update.sh install "out/update/$version/Islet.app" /Applications/Islet.app
```

脚本验证当前应用、上次备份和复制到目标卷的候选包，拒绝错误的应用编号、损坏的签名、包外链接、缺失的组件和旧内核。应用仍在使用或目录不可写时停止。通过检查后，在目标卷上原子交换应用目录，把替换前的版本放到同一目录的 `.Islet.previous.app`。再次成功更新时会轮换该备份，只保留紧邻的上一版。若写入备份失败，会尝试立即交换回原版。若磁盘出错或替换期间被中断，请保留终端输出中的 `.Islet.stage.*` 目录，先核对各副本再处理。

打开 Islet，核对版本、隔离检查、时区和最近的聊天。遇到问题时重复第 2 步，再执行以下命令，完成后手动重开应用。

```zsh
scripts/rollback.sh /Applications/Islet.app
```

退回时完整验证上一版，并与当前应用交换。当前版资源损坏但仍能识别为 Islet 时也可以恢复。退回后损坏的那份会位于备份路径，后续更新前需先检查并另存损坏副本。`~/.islet`、`~/.claude` 和浏览器资料均不参与交换。Claude Code 版本由设置页单独管理，退回应用不会连带切换 Claude Code。

## 验收记录

2026-12-27 在临时目录完成以下验证，没有替换 `/Applications` 中的应用。

| 检查 | 实际结果 |
| --- | --- |
| `node --test tests/update.test.mjs` | 3 项通过。下载和编译使用本机夹具，实际检查补丁冲突、修复续跑、模拟 158 到 159 的本机签名包更新、再次更新轮换、退回，以及拒绝篡改、使用中和链接目标 |
| `out/independent/update/rehearsal.log` | 两份 159.0.8154.113 开发版副本，候选副本增加资源标记。真实签名、替换和退回通过，修改签名覆盖的页面后候选被拒绝，当前应用和备份均保留 |
| `out/independent/update/restore.log` | 分别运行副本自带的 `isletd`。更新前、更新后和退回后都读到同一份临时聊天与时区，更新后改成深色，退回后仍为深色 |
| `out/independent/update/signed.log` | 由 159.0.8154.113 开发版副本更新到同内核、使用 release 后台的本机签名包，再退回。核对两份后台程序摘要不同，更新后和退回后都重新打开应用并以临时测试后台复验网页参数 |
| `out/independent/update/history.log` | 本机模拟代理验证默认不联网、分页去重及中途失败，正式地址只核对隧道目标，未向外网转发 |
| `out/browser.2QftQh/update.log` | 在实际窗口核对版本差、构建与退回命令、端口断开、不存在的 Claude Code 上一版和取消操作。测试清单里的新版本号仅为示例 |
| `out/boundary-review/installed/dmg/check2/` | `Islet-159.0.8154.113-arm64.dmg` 只读挂载后核对原包、镜像和复制件的 370 个文件、342 个目录及 5 个包内链接。移开并清理内核源码树后，复制件和现用安装版均能打开完整窗口并通过隔离自检。复制件的独立 CLI 版本查询通过。使用临时资料、模拟钥匙串和本机接口 |
| `out/lite-review/` | 2026-12-27 在没有 `~/chromium/src` 的环境中从正式版轻量打包，实际耗时 32.75 秒。只读挂载后复制并推出镜像，再检查签名、启动同包后台和完整窗口、验证隔离、CLI、本机网页与时区。Chromium 框架逐文件一致。更新脚本 5 项测试覆盖重复打包、输入不匹配、失败清理和原有更新流程 |

仍待验证从前一个真实 Chromium 版本下载、完整编译、升级并退回，以及已安装版重启、真实钥匙串和浏览器资料兼容性。同版副本测试没有执行跨内核迁移。

2026-12-27 生成的安装镜像 SHA-256 为 `78316dfbde0213fa044f0d1d3d4f33857bcb0424f1137ecce4b522b12a19a304`。测试中另加 `sandbox-exec` 限制时 Chromium 辅助进程异常退出，该次不计通过。最终复验直接移开和删除 `~/chromium/src`，使用正常启动方式，详见 `no-src.log` 和 `after-cleanup.log`。

清理前已在 `~/chromium/Islet-source-159.0.8154.113-20261227.tar.gz` 留存项目和 Chromium 改动副本，逐文件核对备份及可执行权限。归档中 `islet/` 是重建所需的项目文件，`chromium-changes/` 是本机变更文件副本，`manifest.json` 记录上游提交与文件摘要。归档不包含上游完整源码、编译产物或用户资料。
