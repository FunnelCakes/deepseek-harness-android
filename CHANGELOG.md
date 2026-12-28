# 更新记录 / Changelog

## v1.1.0 · 2026-12-28

Android/Termux 安装器默认安装 `@deepseek-ai/dsh@0.4.0-rc.1`。有旧版工作区的用户请先停止对应的服务，并将 `~/.dsh` 备份到私有目录。安装、校验与回退版本的步骤见 [README](README.md)。

- [#6](https://github.com/FunnelCakes/deepseek-harness-android/issues/6) · 按 Android 架构编译 `node-addon-require-builtin`，安装时验证内部加载器并在隔离目录中启动一次 Web 服务。发布包附带经 SHA-256 校验的上游源码。
- [#7](https://github.com/FunnelCakes/deepseek-harness-android/issues/7) · 同时检查 `rename` 调用和 `node:fs/promises` 导入。补回缺失项，保留 `lstat`、别名和多行导入。补丁可以重复执行。
- [#8](https://github.com/FunnelCakes/deepseek-harness-android/issues/8) · 处理 Android 硬链接被拒、会话独占锁、附件去重、图片读写、PTY、权限预设和本机多实例端口冲突。保留 npm 入口和已有用户配置，激活失败时恢复原安装。新增 `doctor.sh`。
- [#5](https://github.com/FunnelCakes/deepseek-harness-android/pull/5) · 通过 Android 平台路径调用 Termux 的 `rg`。适配 `0.1.1-rc.2` 静态资源缓存和 Cordis 依赖。新版保留上游 ETag 逻辑，旧的历史记录优化只应用于匹配的 `0.1.x` 文件。
- 移动端普通回车换行，Ctrl/Cmd + Enter 发送。支持通过 Android 查看器打开本机文件，通过系统文件管理器定位共享存储目录。

### Verification

On the Android 12 x86_64 emulator, the installer was exercised with DSH `0.1.0-rc.7`, `0.1.1-rc.2`, `0.2.0-rc.2`, `0.2.2-rc.5`, `0.3.0-rc.5` and `0.4.0-rc.1`. The default runtime preserved a two-turn Web conversation across a restart with a local test endpoint. ARM64 runtime checks used translated execution and cross-compiled modules. Physical phones and live paid model requests were not tested.

### Release archives

The ZIP and tar.gz use the same tracked files and include the unmodified [upstream addon source](https://github.com/deepseek-ai/dsh-node-addon-require-builtin/tree/3f5cb21f502d5bba1869da55d38958ecab32499e) with its MIT license. The installer verifies the source digest before compiling. A Git checkout downloads the same source as needed. To rebuild the release from this tag, run from the checkout with Python 3 and Git installed.

```bash
curl -fL https://codeload.github.com/deepseek-ai/dsh-node-addon-require-builtin/tar.gz/3f5cb21f502d5bba1869da55d38958ecab32499e -o narb.tar.gz
python3 scripts/package.py --ref v1.1.0 --source narb.tar.gz --out dist
```
