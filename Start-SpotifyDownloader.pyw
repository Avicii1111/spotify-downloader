"""Open the installed Spotify launcher without a console window."""
from pathlib import Path
import ctypes
import subprocess
import traceback

root = Path(__file__).resolve().parent
logs = root / "Logs"
logs.mkdir(exist_ok=True)
try:
    with (logs / "desktop-launcher.log").open("a", encoding="utf-8") as output:
        result = subprocess.run(
            ["node.exe", str(root / "Start-SpotifyDownloader.js")],
            cwd=root,
            stdin=subprocess.DEVNULL,
            stdout=output,
            stderr=output,
            creationflags=subprocess.CREATE_NO_WINDOW,
            timeout=45,
            check=True,
        )
except Exception:
    with (logs / "desktop-launcher.log").open("a", encoding="utf-8") as output:
        traceback.print_exc(file=output)
    ctypes.windll.user32.MessageBoxW(
        None,
        f"Spotify 启动失败。详细信息已保存到 {logs}。",
        "Spotify 下载增强",
        0x10,
    )
