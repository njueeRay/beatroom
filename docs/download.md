# 在 Windows 上打开 Beatroom

## 1. 选一个版本

| Windows x64 便携版 | [0.13.0 稳定版](https://github.com/njueeRay/beatroom/releases/tag/v0.13.0) | [0.99.0 Beta](https://github.com/njueeRay/beatroom/releases) |
| --- | --- | --- |
| 下载文件 | `Beatroom-v0.13.0-windows-x64.zip` | `Beatroom-v0.99.0-windows-x64.zip` |
| 离线练《夜航》和基本功 | 支持 | 支持 |
| 分析自己的录音 | 手动配置 | [从曲库设置](analysis.md)，另需基础工具和至少 6 GiB 空间 |
| 助手首练 | 打开桌面示范曲 | [用 learn-demo 建独立练习](../skills/beatroom-practice/references/first.md) |
| 命令行诊断 | 检查桌面程序和配置文件是否存在 | 还会检查分析工具、依赖和模型 |
| 后台回放和专项复听 | 使用桌面播放 | 支持 playback 和 coach |

在所选版本的 **Assets** 中下载表里的 ZIP 和 `SHA256SUMS.txt`。需要外部助手时再下载同一页的 `beatroom-practice.zip`。Source code 供开发者使用。新版功能以包内命令为准。

找不到 Beta 附件时，请继续用稳定版或[上一版 Alpha](https://github.com/njueeRay/beatroom/releases/tag/v0.98.0)。Alpha 的引擎需要手动配置。

## 2. 校验并解压

程序未签名。将同一版本的下载文件放进单独的文件夹，在里面打开 PowerShell，逐项比对文件名与 SHA-256，忽略大小写。若有不一致，停止并重新下载。

```powershell
Get-FileHash .\*.zip -Algorithm SHA256 | Format-List Path,Hash
Get-Content .\SHA256SUMS.txt
```

完整解压到本机可写的 NTFS 新目录，保留整个 `App` 目录和其中的 `portable` 标记。**升级用户先不要启动**，请先按下节迁移曲库。

首次使用直接双击 **`App/Beatroom.exe`**。无需另装 Flutter、Node 或浏览器。打开《夜航》或 71 条基本功即可[开始跟练](../README.md)。自己的 MP3 和 WAV 需[配置分析引擎](analysis.md)。

## 3. 从旧版本升级

- **Flutter 便携版**　先保存草稿，正常关闭旧窗口。首次启动新版前，复制旧版整份 `Library` 到新目录，和 `App` 并列。若目标已有曲库，改用全新目录，避免合并文件。只复制程序会漏掉音轨、修订和练习进度。
- **Web 版**　先在原浏览器中保存修改，逐曲[导出整曲包并携带进度](transfer.md)。在桌面曲库恢复整曲包。复核资料、浏览器设置和未保存草稿不会自动迁移。
- **检查与回退**　核对歌曲数量、三轨播放、修订、歌词、书签和续练位置。旧版整目录留作回退。需要回退时先另外备份新版改动，退出新版，再打开旧目录中的程序。两套目录的后续练习不会相互同步。请保留 Beta 曲库，旧版重新保存时可能丢失新增的力度和奏法。

[从源码构建桌面版](../platforms/flutter/README.md)
