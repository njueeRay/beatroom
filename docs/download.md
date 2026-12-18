# 在 Windows 上打开 Beatroom

## Windows 桌面版 v0.10.0

从[正式发布页](https://github.com/njueeRay/beatroom/releases/tag/v0.10.0)的 Assets 下载 **Beatroom-v0.10.0-windows-x64.zip** 和 **SHA256SUMS.txt**。程序未签名。下载后在同目录打开 PowerShell，比较以下两行显示的 SHA-256，忽略大小写。若不一致，停止并重新下载。

```powershell
(Get-FileHash .\Beatroom-v0.10.0-windows-x64.zip -Algorithm SHA256).Hash
Get-Content .\SHA256SUMS.txt
```

完整解压到本机可写的 NTFS 新目录，保留整个 `App` 目录和其中的 `portable` 标记。首次使用直接双击 **`App/Beatroom.exe`**。无需另装 Flutter、Node 或浏览器。打开《夜航》或 71 条基本功即可[开始跟练](../README.md)。自己的 MP3 和 WAV 需[配置分析引擎](analysis.md)。

### 从旧版本升级

- **Flutter 便携版**　先保存草稿，正常关闭旧窗口。首次启动新版前，复制旧版整份 `Library` 到新目录，和 `App` 并列。若目标已有曲库，改用全新目录，避免合并文件。只复制程序会漏掉音轨、修订和练习进度。
- **Web 版**　先在原浏览器中保存修改，逐曲[导出整曲包并携带进度](transfer.md)。在桌面曲库恢复整曲包。复核资料、浏览器设置和未保存草稿不会自动迁移。
- **检查与回退**　核对歌曲数量、三轨播放、修订、歌词、书签和续练位置。旧版整目录留作回退。需要回退时先另外备份新版改动，退出新版，再打开旧目录中的程序。两套目录的后续练习不会相互同步。

## 旧版 Web v0.8.0

以下命令只适用于浏览器版本。[下载发布包](https://github.com/njueeRay/beatroom/releases) · [从两拍开始](practice.md) · [分析自己的歌](analysis.md) · [English](english.md)

## 选对文件

选择同一发行版本的 **Beatroom-版本号-windows-x64.zip** 和 **SHA256SUMS.txt**。GitHub 另列的 Source code 是源码，需要自己准备 Node.js。下方命令以 v0.8.0 为例，校验其他版本时请替换为实际文件名。

准备 Windows x64、桌面 Chrome 或 Edge、一个本机可写的 NTFS 文件夹。便携包内含 Node.js，无需管理员权限。启动脚本没有代码签名。首次解压前，在下载目录打开 PowerShell 执行以下命令，逐字比较两行摘要，忽略大小写。若不相同，请停止并重新下载。

```powershell
(Get-FileHash .\Beatroom-v0.8.0-windows-x64.zip -Algorithm SHA256).Hash
Get-Content .\SHA256SUMS.txt
```

## 第一次跟练

1. 完整解压到新文件夹，建议使用较短的路径。不要在压缩包里直接运行，也不要覆盖旧目录。保存修订需要硬链接，请避开 exFAT 和 FAT32 移动盘。
2. 双击 **Beatroom.cmd**。保留终端窗口，浏览器会打开 `http://127.0.0.1:8793/`。若没有自动打开，确认终端已显示这个地址，再手动访问。看到端口占用提示时先检查是否开着旧版。
3. 点「试练过门」，按播放，数「四、和、一」。切到「去鼓伴奏」，自己接上第 5 小节。也可以打开「基本功」，从手脚配合开始。两条路线均可离线使用。
4. 保存修改，在终端按 Ctrl+C 结束服务。关闭浏览器标签页后，服务仍可能运行。

新歌分离、节拍定位和鼓谱识别需[单独安装分析组件](analysis.md)。先在「我的曲库」查看诊断，缺少模型也能使用示范和基本功。浏览器界面为中文。

## 留住你的谱和练习进度

- 曲库、音轨和已保存的修订放在当前解压目录中。浏览器另存书签、练习位置和显示偏好。源码默认端口 8791 和便携版端口 8793 有各自的浏览器记录。
- **升级前**，在旧版保存修改，逐曲导出[整曲备份](transfer.md)，按需带上练习进度。轻量备份需要已有音轨。草稿、识别候选、复核单和参考谱不随包迁移。请另存复核单和参考文件，恢复新曲目后[重新核对](cross-check.md)。
- 关闭所有旧标签页并停止旧服务。解压新版到另一个目录，启动后先检查备份内容，再恢复为独立副本。核对音轨、歌词、书签和修订后再决定是否保留旧版。同一浏览器中相同端口的不同安装会共享网站存储。
- 要回退，先备份新版中已做的修改，停止新版并关闭标签页，再从保留的旧目录启动。旧版不保证能读取新版产生的全部数据。

## 复核发行包

`BUILD.txt` 记录版本、源提交和运行时。`MANIFEST.sha256` 列出包内其余文件的 SHA-256。`runtime/LICENSE` 收录 Node.js 及随附组件的许可。Beatroom 的许可与声明在根目录。

复建已发布的 v0.8.0 时，请使用该标签自带的构建器、Git、Python 3.10 或更新版本和[官方 Node.js 22.24.0 发行文件](https://nodejs.org/dist/v22.24.0/)。在干净的对应标签检出中，确认 `git rev-parse HEAD` 与 `git rev-parse "v0.8.0^{commit}"` 相同，再在仓库根目录运行下方命令。使用新目录，完成后对照发行页的 SHA256SUMS.txt。

```sh
python scripts/package-windows.py v0.8.0 node-v22.24.0-win-x64.zip dist
```

### 构建开发分支的候选包

当前构建器只读取已冻结提交的清单和 Git 对象。请确保本地标签齐全，检出干净，CHANGELOG 的 Unreleased 留空，紧接着记录当前版本的变更。正式版须有同名带注释标签指向 HEAD。尚未打标签的预发布版须传入事先记录的完整提交号。已存在的标签优先核对，不能用参数覆盖。源码测试、构建器、个人数据、模型和本机设置均不随包分发。

以下命令在同一 Python 和压缩库环境中连续构建两次。按提示输入实际的候选版本和已冻结的 40 位提交号。构建器校验官方运行时压缩包，逐文件回读，第二次还会比对首个 ZIP 及其摘要文件。

```powershell
$version = Read-Host '候选版本，含 v 前缀'
$commit = Read-Host '冻结的完整提交号'
$archive = 'node-v22.24.0-win-x64.zip'
python scripts/package-windows.py $version $archive dist/one --candidate-sha $commit
if ($LASTEXITCODE) { throw '首次构建失败' }
python scripts/package-windows.py $version $archive dist/two --candidate-sha $commit --compare dist/one
```

也可以手动运行 Checks，在所选分支或标签上填写相同的版本和提交号。工作流只做复建核对，发布附件需单独处理。

[常见问题](../SUPPORT.md) · [数据位置](runtime.md) · [上游组件](attribution.md)
