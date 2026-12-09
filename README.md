# 精鹰 AIGC 短剧可视化工作台（JY Studio）

支持 **Windows x64** 与 **macOS Apple Silicon（M1 / M2 / M3 / M4）** 双平台的全流程 AIGC 短剧制作工作台：

- 剧本拆解 → 资产工坊（点击选图改词原地重做 + 旧图自动备份回滚）→ 角色质感精修对照
- 即梦实时积分同步与门禁额度可视化分配
- 导演稿与 30 秒分段提示词 + 9:16 竖屏审片
- Suno 半自动下载捕获落轨 + API 全自动配乐工作台
- **AI 导演精剪 2.0**：支持官方 OAuth CLI（Antigravity `agy` / OpenAI `codex` / Claude `claude`）与 OpenAI 协议 API，后台运行不中断，一键编译 **5/6 轨剪映专业版 12.0+ `.otioz` 草稿**（主视频变速推拉 + 可编辑字幕 + J/L-Cut 独立人声 + SFX 音效 + 反转音乐骤停）与 Premiere Pro `.xml`

## 双平台自动发版（GitHub Actions）

本仓库内置 `.github/workflows/release-dual-platform.yml`：
- 推送 `v*` 标签（如 `git tag v0.2.8 && git push origin v0.2.8`）或在 GitHub `Actions` 页点击 `Run workflow`，即可并行编译：
  - Windows x64 安装包（`*-windows-x64-setup.exe`）
  - macOS Apple Silicon 安装包（`*-macos-aarch64.dmg`）
  - 双平台统一在线更新清单（`latest.json`）
- 软件内置默认更新地址：`https://github.com/sakizu1127-stack/jy-studio-app/releases/latest/download/latest.json`，Windows 与 Mac 客户端点击「检查更新」会自动识别当前平台并下载对应安装包。
