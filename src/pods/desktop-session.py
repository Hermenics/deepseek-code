"""Private X11 session. The supervisor is the only reader/writer of the control pipe."""
import base64
import io
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import time

from PIL import ImageGrab

WIDTH, HEIGHT = 1280, 800
children = []
# Keep desktop and D-Bus diagnostics off the control pipe.
os.set_inheritable(3, False)
protocol = os.fdopen(3, "w")


def launch(*argv):
    child = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    children.append(child)
    return child


def xdo(*args):
    subprocess.run(["xdotool", *args], check=True, timeout=2, stdout=subprocess.DEVNULL)


def handle(data):
    op = data["op"]
    if op == "frame":
        image = ImageGrab.grab(xdisplay=os.environ["DISPLAY"])
        output = io.BytesIO()
        image.convert("RGB").save(output, "JPEG", quality=65)
        return base64.b64encode(output.getvalue()).decode("ascii")
    if op == "app":
        app = {"terminal": ["xterm", "-ls"], "files": ["nemo", "--no-desktop", "/home/pod"]}[data["app"]]
        child = launch(*app)
        try:
            code = child.wait(timeout=0.4)
        except subprocess.TimeoutExpired:
            return True
        if code:
            raise subprocess.CalledProcessError(code, app)
    elif op == "pointer":
        x, y, button = data["x"], data["y"], data["button"]
        if type(x) is not int or type(y) is not int or not 0 <= x < WIDTH or not 0 <= y < HEIGHT or button not in (1, 2, 3, 4, 5):
            raise ValueError("Invalid pointer event")
        if "endX" in data or "endY" in data:
            end_x, end_y = data["endX"], data["endY"]
            if button != 1 or type(end_x) is not int or type(end_y) is not int or not 0 <= end_x < WIDTH or not 0 <= end_y < HEIGHT:
                raise ValueError("Invalid drag")
            xdo("mousemove", str(x), str(y), "mousedown", "1", "mousemove", str(end_x), str(end_y), "mouseup", "1")
        else:
            xdo("mousemove", str(x), str(y), "click", str(button))
    elif op == "key":
        key = data["key"]
        if not re.fullmatch(r"(?:(?:ctrl|alt|shift|super)\+){0,4}(?:[A-Za-z0-9_]{1,22})", key):
            raise ValueError("Invalid key")
        xdo("key", "--clearmodifiers", key)
    elif op == "text":
        text = data["text"]
        if not isinstance(text, str) or len(text) > 2000 or "\x00" in text:
            raise ValueError("Invalid text")
        xdo("type", "--clearmodifiers", "--delay", "0", "--", text)
    else:
        raise ValueError("Unknown desktop action")
    return True


def respond(data):
    print(json.dumps(data, separators=(",", ":")), file=protocol, flush=True)


def main():
    os.umask(0o077)
    for name in ("Xvfb", "xauth", "xset", "xdotool", "metacity", "xterm", "nemo"):
        if not shutil.which(name):
            raise RuntimeError("Missing desktop dependency: " + name)
    os.makedirs("/tmp/runtime", mode=0o700, exist_ok=True)
    authority = os.environ["XAUTHORITY"]
    with open(authority, "xb"):
        pass
    subprocess.run(["xauth", "-q", "-f", authority], input="add :1 . " + secrets.token_hex(16) + "\n", text=True, check=True)
    display = launch("Xvfb", ":1", "-nolisten", "tcp", "-auth", authority, "-screen", "0", f"{WIDTH}x{HEIGHT}x24")
    for _ in range(80):
        if display.poll() is not None:
            raise RuntimeError("Private display failed to start")
        if subprocess.run(["xset", "q"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
            break
        time.sleep(0.05)
    else:
        raise RuntimeError("Private display is unavailable")
    launch("metacity", "--no-composite")
    launch("xterm", "-title", "Pod terminal")
    xdo("search", "--sync", "--onlyvisible", "--name", "^Pod terminal$", "windowfocus")
    respond({"ready": True})
    for line in sys.stdin:
        try:
            children[:] = [child for child in children if child.poll() is None]
            data = json.loads(line)
            respond({"result": handle(data)})
        except (KeyError, ValueError, TypeError, OSError, subprocess.SubprocessError):
            respond({"error": "Desktop action failed"})


if __name__ == "__main__":
    try:
        main()
    finally:
        for child in reversed(children):
            if child.poll() is None:
                child.terminate()
