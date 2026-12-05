# Windows 安装

1. 安装 [Spotify 官网桌面版](https://www.spotify.com/download/windows/) 并登录。单曲资料通过桌面版内附的 `spotify_cli.exe` 读取。
2. 安装 [Spicetify](https://spicetify.app/docs/getting-started)、[Node.js](https://nodejs.org/) 22 或更新版、[Python](https://www.python.org/downloads/windows/) 3.12–3.14 和 [FFmpeg](https://ffmpeg.org/download.html)。确认 `spicetify`、`node`、`python`、`ffmpeg` 和 `ffprobe` 可在 PowerShell 中运行。首次使用 Spicetify 时，先运行 `spicetify backup`。
3. 从仓库的 **Code → Download ZIP** 下载并解压到固定目录，或使用 Git 克隆。退出 Spotify 后，在插件目录运行以下命令。已有旧版下载后台时，先退出旧后台，确保端口 `3001` 可用。

   ```powershell
   .\Install.ps1
   node .\Start-SpotifyDownloader.js
   ```

   安装脚本创建独立 Python 环境、生成 `config.json` 并注册 Spicetify 扩展。已有本地配置会继续使用。启用扩展后建议始终用启动脚本打开 Spotify，以便同时启动下载后台。
4. 在 Spotify 右键歌曲选择“下载”，在右下角“下载中心”查看进度。文件默认放在用户目录的 `Music\Spotify Downloads`。可在 `config.json` 中设置 `downloadDirectory`。相对路径以插件目录为基准，Windows 绝对路径可写成 `D:/Music/Spotify Downloads`。

## 可选的 YouTube 登录

部分 YouTube 音源会要求登录。可将自己的 Netscape 格式 Cookie 文件导入本地 `Private` 目录。用同一 Windows 账号运行下载器，凭据保存在解压目录中，请保管好该目录。

```powershell
.\spotdl-venv\Scripts\python.exe .\Import-YouTubeCookies.py 'C:\path\to\youtube-export.txt'
```

也可在 Chrome 的扩展管理页加载本仓库的 `chrome-youtube-sync` 目录，在 PowerShell 7 运行 `./Pair-YouTubeSync.ps1 -ExtensionId <扩展ID>`，再将生成的配对密钥粘贴到扩展设置中并保存。扩展只与此电脑的 `127.0.0.1:3001` 下载后台同步。

## 排查

- 安装阶段如提示 Spotify 尚无 Spicetify 备份，请按 [Spicetify 命令文档](https://spicetify.app/docs/cli/commands) 初始化后重试。
- 后台正常时，`Invoke-RestMethod http://127.0.0.1:3001/health` 的 `status` 为 `ok`。启动和后台日志位于插件目录下的 `Logs`。
- Spotify 更新后，可用 `spicetify apply` 重新注入扩展。只启动本地后台可以运行 `node .\Start-SpotifyDownloader.js --server-only`。
