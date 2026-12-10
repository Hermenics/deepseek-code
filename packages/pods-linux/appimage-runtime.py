"""Extraction runtime embedded in the Type 2 AppImage ELF launcher."""
import os
from pathlib import Path
import signal
import struct
import subprocess
import sys
import tempfile

image = Path(sys.argv[1])
args = sys.argv[2:]
with image.open('rb') as stream:
    header = stream.read(64)
offset = struct.unpack_from('<Q', header, 40)[0]
entry, count = struct.unpack_from('<HH', header, 58)
offset += entry * count
if args == ['--appimage-offset']:
    print(offset)
    sys.exit(0)
if args == ['--appimage-version']:
    print('DeepSeek Pods Type 2 extraction runtime')
    sys.exit(0)

def extract(destination):
    subprocess.run(['/usr/bin/unsquashfs', '-processors', '2', '-no-progress', '-o', str(offset),
                    '-d', str(destination), str(image)], stdout=subprocess.DEVNULL, check=True)

if args == ['--appimage-extract']:
    destination = Path('squashfs-root')
    destination.mkdir(mode=0o700)
    extract(destination)
    sys.exit(0)

if args[:1] == ['--appimage-extract-and-run']:
    args = args[1:]
with tempfile.TemporaryDirectory(prefix='deepseek-pods-app-') as folder:
    extract(folder)
    child = subprocess.Popen([str(Path(folder)/'AppRun'), *args],
                             env={**os.environ, 'APPIMAGE': str(image), 'APPDIR': folder})
    for signum in (signal.SIGTERM, signal.SIGINT):
        signal.signal(signum, lambda sig, _: child.send_signal(sig))
    code = child.wait()
    sys.exit(code if code >= 0 else 128 - code)
