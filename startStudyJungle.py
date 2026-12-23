"""Start Study Jungle on its original port without replacing an unrelated service."""
import json
from pathlib import Path
import socket
import subprocess
import sys
import threading
import time
import webbrowser

import httpx
import uvicorn

ROOT = Path(__file__).resolve().parent
URL = "http://127.0.0.1:8000/"
OLD = ROOT.parent / "Canvas-API-to-Readibility"


def available():
    with socket.socket() as sock:
        try:
            sock.bind(("127.0.0.1", 8000))
        except OSError as exc:
            if exc.winerror != 10048:
                raise
            return False
        return True


def ready():
    try:
        with httpx.Client(trust_env=False, timeout=2) as client:
            page = client.get(URL)
            return (page.status_code == 200 and "<title>Study Jungle" in page.text
                    and all(client.get(URL + "static/" + name).is_success
                            for name in ("study.js", "app.js", "styles.css")))
    except httpx.HTTPError:
        return False


def owner():
    query = """
    $ErrorActionPreference = 'Stop'
    $listener = Get-NetTCPConnection -LocalPort 8000 -State Listen |
        Where-Object { $_.LocalAddress -in @('127.0.0.1','0.0.0.0') }
    if (@($listener).Count -ne 1) { exit 2 }
    $proc = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $listener.OwningProcess)
    $parent = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $proc.ParentProcessId)
    [PSCustomObject]@{pid=$proc.ProcessId; name=$proc.Name; cmd=$proc.CommandLine;
      parent=$parent.CommandLine; started=$proc.CreationDate.ToFileTimeUtc()} | ConvertTo-Json -Compress
    """
    result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", query],
                            capture_output=True, text=True, timeout=15)
    if result.returncode or not result.stdout.strip():
        raise RuntimeError("Windows could not identify the program on port 8000. Nothing was stopped.")
    return json.loads(result.stdout)


def old_canvas(proc):
    if proc["name"].lower() not in ("python.exe", "pythonw.exe"):
        return False
    args = (proc["cmd"] or "").replace("/", chr(92)).lower()
    parent = (proc["parent"] or "").replace("/", chr(92)).lower()
    if "canvas mcp server" in args or "canvas mcp server" in parent:
        return False
    for folder, files in [(OLD, ("Canvas API to Readability.py", "web_app.py")), (ROOT, ("web_app.py",))]:
        python = str(folder / ".venv" / "Scripts" / "python.exe").lower()
        for name in files:
            script = str(folder / name).lower()
            if script in args or (name.lower() in args and (python in args or python in parent)):
                return True
    return False


def main():
    if not available():
        if ready():
            webbrowser.open(URL)
            return
        proc = owner()
        print(f"Port 8000 is occupied by {proc['name']} (PID {proc['pid']}).")
        if not old_canvas(proc):
            raise RuntimeError("Could not confirm this is the old Canvas app. Close its server first and retry.")
        if input("Stop this Canvas server and start Study Jungle? [y/N] ").strip().lower() != "y":
            return
        if owner() != proc:
            raise RuntimeError("The port owner changed. Retry the launcher.")
        subprocess.run(["taskkill.exe", "/PID", str(proc["pid"]), "/F"], check=True)
        for _ in range(50):
            if available():
                break
            time.sleep(.1)
        else:
            raise RuntimeError("Port 8000 is still busy. No other programs were stopped.")

    from web_app import create_web_app
    app = create_web_app()

    def open_when_ready():
        for _ in range(40):
            if ready():
                webbrowser.open(URL)
                return
            time.sleep(.25)
        print("Study Jungle did not pass its startup check. See server messages above.")

    threading.Thread(target=open_when_ready, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=8000)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, subprocess.SubprocessError) as exc:
        sys.exit(str(exc))
