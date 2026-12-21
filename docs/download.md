# 在 Windows 上打开 Beatroom

## 想试 0.98.0 Alpha，又想随时回到稳定版？

在[发布列表](https://github.com/njueeRay/beatroom/releases)找到 **0.98.0 Alpha**，下载 `Beatroom-v0.98.0-windows-x64.zip` 和同一条发布里的校验文件。按下方步骤校验，命令中的版本号换成 `0.98.0`。

1. 保存练习并退出 Beatroom。把 Alpha 解压到新文件夹。
2. **复制**旧版整个 `Library` 到新目录，和 `App` 并排。打开新版，检查最近练过的歌和上次停下的小节。
3. 想退回去时，退出 Alpha，打开旧目录里的程序。两份练习进度各自保存。请留好新版曲库，旧版重新保存可能丢失新增的力度和奏法。

## 下载稳定版

## 1. 选对下载文件

打开[最新正式版](https://github.com/njueeRay/beatroom/releases/latest)，在 Assets 中选择文件。下文以 v0.13.0 为例，请使用同一版本的文件。

| 文件 | 用途 |
| --- | --- |
| **Beatroom-v0.13.0-windows-x64.zip** | Windows 64 位桌面程序。Source code 是源代码 |
| **SHA256SUMS.txt** | 用来核对下载的 ZIP |
| beatroom-practice.zip | 可选。给支持 Skill 的助手使用，自己练鼓无需下载 |

## 2. 校验并解压

程序未签名。下载后在同目录打开 PowerShell，将第一条命令的 SHA-256 与校验清单中同名 ZIP 的摘要比较，忽略大小写。若不一致，停止并重新下载。

```powershell
(Get-FileHash .\Beatroom-v0.13.0-windows-x64.zip -Algorithm SHA256).Hash
Get-Content .\SHA256SUMS.txt
```

完整解压到本机可写的 NTFS 新目录，保留整个 `App` 目录和其中的 `portable` 标记。**升级用户先不要启动**，请先按下节迁移曲库。

首次使用直接双击 **`App/Beatroom.exe`**。无需另装 Flutter、Node 或浏览器。打开《夜航》或 71 条基本功即可[开始跟练](../README.md)。自己的 MP3 和 WAV 需[配置分析引擎](analysis.md)。

## 3. 从旧版本升级

- **Flutter 便携版**　先保存草稿，正常关闭旧窗口。首次启动新版前，复制旧版整份 `Library` 到新目录，和 `App` 并列。若目标已有曲库，改用全新目录，避免合并文件。只复制程序会漏掉音轨、修订和练习进度。
- **Web 版**　先在原浏览器中保存修改，逐曲[导出整曲包并携带进度](transfer.md)。在桌面曲库恢复整曲包。复核资料、浏览器设置和未保存草稿不会自动迁移。
- **检查与回退**　核对歌曲数量、三轨播放、修订、歌词、书签和续练位置。旧版整目录留作回退。需要回退时先另外备份新版改动，退出新版，再打开旧目录中的程序。两套目录的后续练习不会相互同步。

[从源码构建桌面版](../platforms/flutter/README.md)
