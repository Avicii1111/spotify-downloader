# Spotify 下载增强

这是 Windows 版 Spotify 的 Spicetify 扩展和本地下载后台。Spotify 提供歌曲资料，后台从 YouTube Music、YouTube、SoundCloud 和 Bandcamp 匹配可用音源。下载中心可查看队列、进度、失败原因和来源链接。单曲匹配有歧义时，可以手动选择录音版本。

## 安装

按 [Windows 安装说明](INSTALL.md) 安装依赖，然后在解压目录运行 `./Install.ps1`。从 `node ./Start-SpotifyDownloader.js` 打开 Spotify，右键歌曲即可下载。

下载服务运行在本机 `127.0.0.1:3001`。请仅下载你有权保存的内容。实际录音取决于匹配到的音源，可能与 Spotify 的版本有差异。

## 测试

```powershell
node --test test-download-center.cjs test_source_queue.cjs test-youtube-session.cjs
.\spotdl-venv\Scripts\python.exe -m unittest test_recording_sources test_source_fallback test_spotify_covers
```

基于 [DoorBlox/spicetify-enhanced-downloader](https://github.com/DoorBlox/spicetify-enhanced-downloader) 修改，沿用 [MIT 许可证](LICENSE)。
