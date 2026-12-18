# Beatroom · macOS 内部试验

目标是 Apple Silicon、原生 arm64 Node.js 22.14 或更高版本和桌面浏览器。使用同一份源码里的 `web/` 和 `scripts/`，程序目录可只读。此入口未签名、未公证，尚未确认 Mac 实机兼容性。暂不支持本机分轨或分析新歌。

## 打开和退出

在源码根目录打开终端，运行下面的命令。

```sh
/bin/zsh platforms/macos/Beatroom.command
```

1. 保留终端窗口。若浏览器未打开，用本机浏览器访问终端显示的地址，默认是 `http://127.0.0.1:8806/`。点击「试练过门」再按播放，切换三条音轨。校谱后保存并重开，试一次 MIDI 和 MusicXML 导出。
2. 曲库默认在 `~/Library/Application Support/Beatroom Preview/`。从曲库打开「恢复备份」，选择电脑上导出的整曲 `.beatroom`，核对曲目、修订、音轨和可选进度，再恢复为新副本。复核单和参考谱需单独保留。
3. 保存修改、关闭相关标签页，回到最先启动的终端按 Control+C 退出。再次启动会检查端口上的应用、接口版本、曲库和读写模式。相符时只打开已有服务。切换版本前先停旧服务。

可在命令末尾追加 `--no-open` 禁止自动打开浏览器，`--read-only` 只读查看已有曲库，或 `--port 8808` 更换端口。端口变化会切换浏览器中的练习记录。另选曲库可用 `--home "$HOME/Library/Application Support/Beatroom Check"`，请使用独立、本机可写的绝对路径。不要让两个服务同时写同一曲库。

## 隔离验证

安装 Python 3.10 或更高版本后，以普通用户执行 `python3 -B tests/desktop_host.py`。程序用临时 HOME、动态回环端口和合成的《夜航》，验证只读程序目录、独占锁、冲突、重开、中文路径、三轨分段读取、整曲恢复、导出和退出。两个程序目录来自同一份源码，仅演练切回原目录。

如需核对浏览器中三条音轨按 75% 速度实际前进，在独立 Python 环境中运行以下命令。

```sh
python3 -m pip install playwright==1.57.0
python3 -m playwright install chromium
python3 -B tests/desktop_host.py --browser
```

放行前还需在实体 Mac 上核对默认浏览器打开、声音输出、中文字体和跨版本回退。浏览器「打印预览」与服务生成 PDF 分开验证。服务需要可用的 Chrome 或 Edge，打印预览可直接使用浏览器的打印功能。
