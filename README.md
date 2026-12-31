# DeepSeek Harness for Android/Termux

[![MITNC-1.0 - No Claude](https://img.shields.io/badge/MITNC--1.0-No%20Claude-red.svg)](LICENSE)

**v1.1.0** · 默认安装 / Default runtime **`@deepseek-ai/dsh@0.4.0-rc.1`**

在 Android 的 Termux 中运行 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)，从手机浏览器进入本机 Web 界面。部署包包含脚本、补丁和经校验的原生模块源码，安装时还需联网下载依赖并在本机编译。没有独立 APK。

[下载部署包 / Downloads](https://github.com/FunnelCakes/deepseek-harness-android/releases/tag/v1.1.0) · [更新记录 / Changes](CHANGELOG.md) · [问题反馈 / Issues](https://github.com/FunnelCakes/deepseek-harness-android/issues)

<details open>
<summary><b>中文说明</b></summary>

## 安装前

- 使用 [F-Droid](https://f-droid.org/packages/com.termux/) 或 [Termux 官方发布页](https://github.com/termux/termux-app/releases) 提供的 64 位 Termux。支持 Android arm64 和 x86_64，无需 root。请在 Termux 私有主目录下安装，避免共享存储的执行权限限制。
- 安装器会安装编译工具和 npm。默认 DSH 版本需要 Node.js `^24.22.3` 或 `>=26.13.1`。已有 Termux Node.js LTS 时会继续用 LTS。
- **升级前**请先备份 `~/.dsh` 到私有目录。它可能包含密钥。停止要升级的服务后再安装。v1.0.0 的停止脚本会匹配所有 DSH 进程，同机多实例时请单独停止目标实例。

> [!WARNING]
> 启动脚本只监听 `127.0.0.1`。为让 bash 在缺少 Linux 沙箱的 Android 上工作，Web 模式沿用 `danger-full-access` 默认值，Agent 可不经审批在 Termux 权限范围内执行命令。请仅在个人设备、可信项目中使用。不要转发端口或分享登录链接、完整日志及配置。

## 安装或升级

在 Termux 粘贴以下命令，下载并校验本次发布的压缩包。初次编译需要几分钟。

```bash
pkg update -y && pkg install -y curl tar
base=https://github.com/FunnelCakes/deepseek-harness-android/releases/download/v1.1.0
file=deepseek-harness-android-v1.1.0.tar.gz
dir=$(mktemp -d "$HOME/dsh-install.XXXXXXXX") &&
cd "$dir" &&
curl -fL --retry 2 "$base/$file" -o "$file" &&
curl -fL --retry 2 "$base/SHA256SUMS.txt" -o SHA256SUMS.txt &&
grep "  $file$" SHA256SUMS.txt | sha256sum -c - &&
tar -xzf "$file" &&
cd deepseek-harness-android-v1.1.0 &&
bash setup.sh
```

也可以通过 Git 安装。在新的目录中执行以下命令。

```bash
pkg update -y && pkg install -y git
git clone --depth 1 --branch v1.1.0 https://github.com/FunnelCakes/deepseek-harness-android.git
cd deepseek-harness-android && bash setup.sh
```

`setup.sh` 在临时目录安装并自检，成功后替换 npm 全局的 `@deepseek-ai/dsh` 和启动器。它不会写入你的 `~/.dsh` 配置、凭据和会话。DSH 本身可能在首次启动时更新配置或迁移数据。更换 Node.js 后请重新运行安装器。

## 启停和登录

```bash
bash ~/dsh/start_dsh.sh          # 启动并打开浏览器
bash ~/dsh/start_dsh.sh --url    # 显示当前实例的私有登录链接
bash ~/dsh/restart_dsh_now.sh    # 重启当前实例
bash ~/dsh/stop_dsh.sh           # 停止当前实例
bash ~/dsh/doctor.sh             # 在临时目录检查组件和 Web 启动
```

在浏览器里登录 DeepSeek 或添加 API Key，再选择工作区。新版 DSH 使用带令牌的本机入口，直接访问端口可能返回 401。若没有自动跳转，请复制 `--url` 打印的完整地址到本机浏览器。普通回车换行，点发送按钮或按 Ctrl/Cmd + Enter 发送。

| 需要 | 操作 |
|---|---|
| 3080 已被其他程序占用 | `DSH_PORT=3084 bash ~/dsh/start_dsh.sh`，端口变更前先停掉本脚本管理的旧实例 |
| 不自动打开浏览器 | `DSH_NO_OPEN=1 bash ~/dsh/start_dsh.sh` |
| 尝试有沙箱的模式 | `DSH_PERMISSION_MODE=workspace-write bash ~/dsh/start_dsh.sh`。设备不支持沙箱时 bash 工具可能报 `SANDBOX_UNAVAILABLE` |
| 原机器需要使用指定版本 | 在解压目录运行 `DSH_VERSION=0.2.0-rc.2 bash setup.sh`。降级前须备份数据，旧版可能无法读取新版会话 |
| 启动失败 | 运行 `bash ~/dsh/doctor.sh`，检查 `~/dsh/storage/dsh.log` 和 `~/.dsh/logs/`，反馈前移除密钥、路径隐私及登录信息 |
| 旧脚本只替换了 `rename` 调用 | 停止服务后在本项目目录执行 `node patches/patch-dsh-android-link.js`，再重启。若同时缺少原生模块，请运行完整安装 |
| 权限预设冲突 | 检查 `~/.dsh/profiles/web/cordis.patch.yml` 是否单独覆盖了 sandbox 或 approval。先备份再合并配置，参见 [配置示例](config/cordis.patch.yml) |
| 在系统里打开产物 | 用系统查看器打开单个文件。共享存储目录需要 Termux 已有访问权限，私有目录请在系统文件管理器中选择 Termux |

## 兼容性与验证

- `v1.1.0` 在 Android 12 模拟器的 Termux 0.118.3、Node.js 26.15.1、x86_64 环境中测试。已验证 `0.1.0-rc.7`、`0.1.1-rc.2`、`0.2.0-rc.2`、`0.2.2-rc.5`、`0.3.0-rc.5` 和 `0.4.0-rc.1`。其他候选版本可通过 `DSH_VERSION` 尝试，安装器会对不匹配的关键补丁报错。
- arm64 在模拟器的 ARM 转译环境中验证了交叉编译的模块、Web 和文件读写，尚未在实体手机上跑完整安装。不同 ROM 的后台进程管理和存储权限可能影响使用。
- 安装后可在本项目目录运行 `bash test/termux.sh` 测试图片、文件防覆盖、会话保存与重开、搜索和终端，不需要模型密钥。开发环境可运行 `node --test test/*.test.cjs`。
- 旧版项目在华为 Mate 60、HarmonyOS 4.2 上的测试记录只适用于当时的版本。

</details>

<details>
<summary><b>English</b></summary>

## Install in Termux

This project installs DeepSeek Harness in 64-bit Termux (arm64 or x86_64). It ships deployment scripts and Android patches. The release archives include verified addon source. Building requires an internet connection and takes a few minutes. No root or separate APK is needed.

Use [F-Droid](https://f-droid.org/packages/com.termux/) or the [official Termux releases](https://github.com/termux/termux-app/releases). Work under the Termux home directory. The default DSH needs Node.js `^24.22.3` or `>=26.13.1`. Setup keeps an existing Termux LTS package.

> [!WARNING]
> The launcher binds only to `127.0.0.1`. Web mode defaults to `danger-full-access` to run shell commands on Android devices without a compatible sandbox. The agent can run commands with Termux's permissions without approval. Use trusted projects on a personal device. Keep the port, private login URL, credentials and logs private.

Before upgrading, back up `~/.dsh` in private storage and stop the instance you intend to replace. The v1.0.0 stop script matches all local DSH processes, so stop the target individually if you have several. Download, verify and install the release with the following commands.

```bash
pkg update -y && pkg install -y curl tar
base=https://github.com/FunnelCakes/deepseek-harness-android/releases/download/v1.1.0
file=deepseek-harness-android-v1.1.0.tar.gz
dir=$(mktemp -d "$HOME/dsh-install.XXXXXXXX") &&
cd "$dir" &&
curl -fL --retry 2 "$base/$file" -o "$file" &&
curl -fL --retry 2 "$base/SHA256SUMS.txt" -o SHA256SUMS.txt &&
grep "  $file$" SHA256SUMS.txt | sha256sum -c - &&
tar -xzf "$file" &&
cd deepseek-harness-android-v1.1.0 &&
bash setup.sh
```

For a source checkout, use `git clone --depth 1 --branch v1.1.0 https://github.com/FunnelCakes/deepseek-harness-android.git`, then `cd deepseek-harness-android && bash setup.sh`.

Setup builds in a staging directory and verifies the CLI, native modules and local Web endpoint before activating the global npm package. It leaves existing credentials, profile settings and sessions alone. DSH can update or migrate these on first launch. Re-run setup after changing Node.js.

## Start and sign in

```bash
bash ~/dsh/start_dsh.sh          # Start and open the browser
bash ~/dsh/start_dsh.sh --url    # Show the private login URL
bash ~/dsh/restart_dsh_now.sh    # Restart this instance
bash ~/dsh/stop_dsh.sh           # Stop this instance
bash ~/dsh/doctor.sh             # Check an isolated Web boot and the native modules
```

Sign in to DeepSeek or add your API key, then choose a workspace. Recent versions require the complete login URL. An unauthenticated request to the bare port may return 401. Use the send button or Ctrl/Cmd + Enter to send. Enter inserts a line break.

| Situation | Action |
|---|---|
| Port 3080 is in use | `DSH_PORT=3084 bash ~/dsh/start_dsh.sh`. Stop your managed instance first if changing ports. |
| No automatic browser launch wanted | `DSH_NO_OPEN=1 bash ~/dsh/start_dsh.sh` |
| Use a restricted mode | `DSH_PERMISSION_MODE=workspace-write bash ~/dsh/start_dsh.sh`. Commands may fail with `SANDBOX_UNAVAILABLE` on Android. |
| Need a specific version | `DSH_VERSION=0.2.0-rc.2 bash setup.sh`. Back up data before downgrading. Older versions may not read newer sessions. |
| Startup fails | Run `bash ~/dsh/doctor.sh` and check `~/dsh/storage/dsh.log` and `~/.dsh/logs/`. Remove credentials and login URLs before sharing. |
| A prior patch missed the `rename` import | Stop DSH and run `node patches/patch-dsh-android-link.js` from the checkout. Use full setup for missing native modules. |
| Permission preset error | Check for conflicting overrides in `~/.dsh/profiles/web/cordis.patch.yml`. Back up before merging [this example](config/cordis.patch.yml). |
| Open a deliverable | Use a system viewer for files and Android Files for accessible shared directories. Browse private directories through the Termux entry in Files. |

## Compatibility and tests

The Android 12 x86_64 emulator ran Termux 0.118.3 with Node.js 26.15.1. Versions tested include `0.1.0-rc.7`, `0.1.1-rc.2`, `0.2.0-rc.2`, `0.2.2-rc.5`, `0.3.0-rc.5` and `0.4.0-rc.1`. Critical patch mismatches stop installation. ARM64 checks used cross-compiled native modules under emulation. A complete physical-phone install remains unverified.

After installation, run `bash test/termux.sh` from the checkout to check image storage, exclusive file creation, session persistence, ripgrep and terminal output without a model key. Run `node --test test/*.test.cjs` for host-side patch tests.

</details>

## References

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) · [Android deployment](https://github.com/deepseek-ai/deepseek-harness/discussions/136) · [Hard links on Android](https://github.com/deepseek-ai/deepseek-harness/discussions/248)
- [Termux](https://github.com/termux/termux-app) · [node-addon-require-builtin](https://github.com/deepseek-ai/dsh-node-addon-require-builtin/tree/3f5cb21f502d5bba1869da55d38958ecab32499e)

## License

[MITNC-1.0 (MIT + NO CLAUDE)](LICENSE) · FunnelCakes. The [crypto.randomUUID contribution](THIRD_PARTY_NOTICES.md) remains under MIT. The bundled upstream addon archive retains its own MIT license.
