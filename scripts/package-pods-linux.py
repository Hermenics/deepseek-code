#!/usr/bin/python3
"""Build native packages offline from the production CLI and matching Linux Bun runtime."""
import argparse
import json
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[1]
src = repo/'packages/pods-linux'
parser = argparse.ArgumentParser()
parser.add_argument('out', type=Path)
parser.add_argument('--dist', type=Path, default=repo/'dist')
parser.add_argument('--bun', type=Path, default=shutil.which('bun'))
parser.add_argument('--bun-license', type=Path, help='Upstream license and notices for a different Bun release')
args = parser.parse_args()
version = json.loads((repo/'package.json').read_text())['version']
arch = subprocess.check_output(['dpkg', '--print-architecture'], text=True).strip()
if arch not in ('amd64','arm64'):
    parser.error('Only native 64-bit little-endian Linux builds are supported')
out = args.out.resolve()
out.mkdir(parents=True, exist_ok=True)
deb = out / f'deepseek-pods_{version}_{arch}.deb'
image = out / f'DeepSeek-Pods-{version}-{arch}.AppImage'
if deb.exists() or image.exists():
    parser.error('Choose an output directory without existing packages of this version')
if not args.bun or not (args.dist/'runtime.mjs').is_file():
    parser.error('Build the CLI and provide its matching Bun executable')
bun_version = subprocess.check_output([args.bun, '--version'], text=True).strip()
bun_license = args.bun_license or src/'BUN-LICENSE.md'
if not bun_license.is_file() or args.bun_license is None and bun_version != '1.4.3':
    parser.error('Provide the upstream license and notices for the selected Bun release with --bun-license')
with tempfile.TemporaryDirectory(dir=out) as folder:
    temp = Path(folder)
    tree = temp/'root'
    app = tree/'usr/lib/deepseek-pods'
    (app/'bin').mkdir(parents=True)
    shutil.copy2(args.bun, app/'bin/bun')
    shutil.copytree(args.dist, app/'dist')
    for name in ('app.py','pods.svg','deepseek-pods-app.service.in'):
        shutil.copy2(src/name, app/name)
    (app/'app.py').chmod(0o755)
    (app/'version').write_text(version+'\n')
    shutil.copy2(repo/'LICENSE',app/'LICENSE')
    shutil.copy2(bun_license,app/'BUN-LICENSE.md')
    (tree/'usr/bin').mkdir()
    (tree/'usr/bin/deepseek-pods').symlink_to('../lib/deepseek-pods/app.py')
    desktop = 'org.deepseekcode.Pods.desktop'
    for name, dest in [(desktop,'applications/'+desktop),('pods.svg','icons/hicolor/scalable/apps/org.deepseekcode.Pods.svg')]:
        target=tree/'usr/share'/dest
        target.parent.mkdir(parents=True,exist_ok=True)
        shutil.copy2(src/name,target)
    meta=tree/'DEBIAN'; meta.mkdir()
    (meta/'control').write_text(f"""Package: deepseek-pods
Version: {version}
Architecture: {arch}
Maintainer: DeepSeek Code contributors
Depends: python3, python3-gi, gir1.2-gtk-3.0, gir1.2-webkit2-4.1, gir1.2-notify-0.7
Recommends: bubblewrap, xvfb, xterm, nemo, metacity, python3-pil, xdotool, xauth, x11-xserver-utils, dbus-daemon, socat, util-linux, systemd
Description: Local desktop and service for the DeepSeek Pods workspace
""")
    for path in [tree, *tree.rglob('*')]:
        if not path.is_symlink():
            path.chmod(0o755 if path.is_dir() or path.stat().st_mode & 0o111 else 0o644)
    subprocess.run(['dpkg-deb','--threads-max=2','-Zzstd','-z3','--root-owner-group','--build',tree,temp/'package.deb'], check=True)
    shutil.rmtree(meta)
    (tree/'AppRun').symlink_to('usr/bin/deepseek-pods')
    (tree/desktop).symlink_to('usr/share/applications/'+desktop)
    (tree/'org.deepseekcode.Pods.svg').symlink_to('usr/lib/deepseek-pods/pods.svg')
    (tree/'.DirIcon').symlink_to('org.deepseekcode.Pods.svg')
    subprocess.run(['mksquashfs',tree,temp/'payload','-noappend','-all-root','-processors','2','-comp','zstd','-Xcompression-level','3','-quiet','-no-progress'],check=True)
    # A small ELF entry point gets its canonical path even when invoked through a symlink.
    runtime = json.dumps((src/'appimage-runtime.py').read_text())
    c = '''#include <limits.h>
#include <stdlib.h>
#include <unistd.h>
int main(int argc, char **argv) {
    char path[PATH_MAX + 1];
    ssize_t n = readlink("/proc/self/exe", path, PATH_MAX);
    if (n <= 0 || n == PATH_MAX) return 1;
    path[n] = 0;
    char **a = calloc(argc + 5, sizeof(char *));
    if (!a) return 1;
    a[0] = "/usr/bin/python3"; a[1] = "-I"; a[2] = "-c";
    a[3] = RUNTIME; a[4] = path;
    for (int i = 1; i < argc; i++) a[i+4] = argv[i];
    execv(a[0], a);
    return 1;
}'''
    subprocess.run(['cc','-x','c','-Os','-s','-o',temp/'elf','-'],input=c.replace('RUNTIME',runtime),text=True,check=True)
    elf=bytearray((temp/'elf').read_bytes())
    size,count=struct.unpack_from('<HH',elf,58)
    if elf[:6]!=b'\x7fELF\x02\x01' or struct.unpack_from('<Q',elf,40)[0]+size*count!=len(elf):
        parser.error('Unsupported ELF layout')
    elf[8:11]=b'AI\x02'
    with (temp/'image').open('wb') as stream, (temp/'payload').open('rb') as payload:
        stream.write(elf); shutil.copyfileobj(payload,stream)
    (temp/'image').chmod(0o755)
    (temp/'package.deb').chmod(0o644)
    (temp/'image').rename(image); (temp/'package.deb').rename(deb)
    print(image,deb,sep='\n')
