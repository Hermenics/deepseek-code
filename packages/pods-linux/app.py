#!/usr/bin/python3
"""DeepSeek Pods desktop and the private, per-user service controller."""
import argparse
import fcntl
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import signal
import socket
import struct
import subprocess
import sys
import threading
import time
from urllib.parse import urlsplit

APP = Path(__file__).resolve().parent
ID = 'org.deepseekcode.Pods'
SERVICE_READY_SECONDS = 20
SERVICE_SHUTDOWN_SECONDS = 30


def private_dir(path):
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    info=path.lstat()
    if path.resolve()!=path or info.st_uid!=os.getuid() or info.st_mode & 0o077:
        raise RuntimeError('Desktop storage must be a private directory owned by this user.')
    return path


def state():
    return private_dir(Path(os.environ.get('XDG_DATA_HOME',Path.home()/'.local/share'))/'deepseek-pods-app')


def runtime():
    # XDG_RUNTIME_DIR is optional for terminals without a desktop session.
    return private_dir(Path(os.environ.get('XDG_RUNTIME_DIR',state()))/'deepseek-pods-control')


def control(action):
    with socket.socket(socket.AF_UNIX) as peer:
        peer.settimeout(3)
        peer.connect(str(runtime()/'service.sock'))
        _,uid,_=struct.unpack('3i',peer.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
        if uid!=os.getuid(): raise RuntimeError('Untrusted local service')
        peer.sendall((action+'\n').encode())
        with peer.makefile('rb') as f: reply=f.readline(8192)
        if not reply: raise ConnectionResetError('The Pods service closed its control connection.')
        data=json.loads(reply)
        if data.get('error'): raise RuntimeError(data['error'])
        return data


def service():
    root=runtime()
    lock=open(root/'service.lock','a')
    try: fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError: return 0
    token=secrets.token_hex(32)
    engine=APP/'bin/bun'; dist=APP/'dist'
    cfg=str(dist/'runtime.bunfig.toml')
    child=subprocess.Popen([str(engine),'--env-file='+cfg,'--config='+cfg,str(dist/'runtime.mjs'),'pods','serve','--web','--no-open','--host','127.0.0.1','--port','0','--db',str(state()/'pods.sqlite')],env={**os.environ,'DEEPSEEK_BOTS_TOKEN':token,'NO_COLOR':'1'},stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=sys.stderr,text=True)
    stopping=threading.Event();ready=threading.Event()
    origin=[]
    def read():
        for line in child.stdout:
            match=re.search(r'http://127\.0\.0\.1:\d+',line)
            if match and not origin:
                origin.append(match.group());ready.set()
        ready.set()
    threading.Thread(target=read,daemon=True).start()
    def stop(*_):
        stopping.set()
        if child.poll() is None: child.terminate()
    for sig in (signal.SIGINT,signal.SIGTERM): signal.signal(sig,stop)
    endpoint=root/'service.sock'
    try:
        if not ready.wait(SERVICE_READY_SECONDS) or not origin or child.poll() is not None: raise RuntimeError('The local Pods service did not become ready.')
        endpoint.unlink(missing_ok=True)
        with socket.socket(socket.AF_UNIX) as server:
            server.bind(str(endpoint));os.chmod(endpoint,0o600);server.listen(8);server.settimeout(0.4)
            while child.poll() is None and not stopping.is_set():
                try: peer,_=server.accept()
                except socket.timeout: continue
                with peer:
                    try:
                        _,uid,_=struct.unpack('3i',peer.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
                        if uid!=os.getuid(): continue
                        peer.settimeout(1)
                        with peer.makefile('rb') as f: op=f.readline(32).strip()
                        reply={'running':True,'url':origin[0]}
                        if op==b'attach': reply['token']=token
                        elif op==b'stop': stop()
                        elif op!=b'status': reply={'error':'Unknown service action'}
                        peer.sendall(json.dumps(reply).encode()+b'\n')
                    except OSError:
                        continue
        return 0 if stopping.is_set() else child.wait()
    finally:
        stop()
        # The service waits up to 10 seconds for workers before settling deliveries and releasing its lease.
        try: child.wait(SERVICE_SHUTDOWN_SECONDS)
        except subprocess.TimeoutExpired: child.kill();child.wait()
        endpoint.unlink(missing_ok=True)
        lock.close()


def ensure():
    # Re-exec the installed launcher or the AppImage, not a temporary extraction path.
    executable=os.environ.get('APPIMAGE') or str(APP/'app.py')
    deadline=time.monotonic()+SERVICE_SHUTDOWN_SECONDS+SERVICE_READY_SECONDS+5
    proc=None
    next_launch=0
    while time.monotonic()<deadline:
        try: return control('attach')
        except (FileNotFoundError,ConnectionRefusedError,ConnectionResetError,TimeoutError): pass
        if proc is not None and proc.poll() not in (None,0): break
        if (proc is None or proc.returncode==0) and time.monotonic()>=next_launch:
            proc=subprocess.Popen([executable,'--service'],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,start_new_session=True)
            next_launch=time.monotonic()+1
        time.sleep(0.1)
    raise RuntimeError('Could not start the local Pods service.')


def autostart(enable):
    unit=Path(os.environ.get('XDG_CONFIG_HOME',Path.home()/'.config'))/'systemd/user/deepseek-pods-app.service'
    if enable:
        unit.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
        exe=Path(os.environ.get('APPIMAGE') or APP/'app.py').resolve()
        if any(c in str(exe) for c in '\r\n'): raise ValueError('Invalid executable path')
        escaped=str(exe).replace('\\','\\\\').replace('"','\\"').replace('%','%%').replace('$','$$')
        body=(APP/'deepseek-pods-app.service.in').read_text().replace('@EXEC@',escaped)
        if unit.exists() and '# Managed by DeepSeek Pods' not in unit.read_text(): raise ValueError('Existing unit is managed outside this app')
        unit.write_text(body)
        subprocess.run(['systemctl','--user','daemon-reload'],check=True)
        subprocess.run(['systemctl','--user','enable',unit.name],check=True)
    else:
        if not unit.exists(): return
        if '# Managed by DeepSeek Pods' not in unit.read_text(): raise ValueError('Existing unit is managed outside this app')
        subprocess.run(['systemctl','--user','disable',unit.name],check=True)
        unit.unlink()
        subprocess.run(['systemctl','--user','daemon-reload'],check=True)


def update_status():
    version=(APP/'version').read_text().strip()
    result=subprocess.run(['apt-cache','policy','deepseek-pods'],env={**os.environ,'LC_ALL':'C'},capture_output=True,text=True,check=True)
    candidate=re.search(r'^\s*Candidate:\s*(\S+)',result.stdout,re.M)
    if candidate and candidate[1]!='(none)' and subprocess.run(['dpkg','--compare-versions',candidate[1],'gt',version]).returncode==0:
        return 'Version '+candidate[1]+' is available from your configured package manager.'
    return 'Installed version '+version+'. No newer version is listed in the local package cache.'


def desktop():
    import gi
    gi.require_version('Gtk','3.0');gi.require_version('WebKit2','4.1');gi.require_version('Notify','0.7')
    from gi.repository import Gtk,WebKit2,Notify,GLib
    Gtk.init(None);Notify.init('DeepSeek Pods')
    info=ensure()
    view=WebKit2.WebView.new_with_context(WebKit2.WebContext.new_ephemeral())
    window=Gtk.Window(title='DeepSeek Pods');window.set_wmclass('deepseek-pods',ID)
    window.set_default_size(1100,760);window.add(view)
    icon=APP/'pods.svg';window.set_icon_from_file(str(icon))
    def attach(details):
        nonlocal info
        info=details
        view.load_uri(info['url']+'/#token='+info['token'])
    reconnecting=False
    def reconnect():
        nonlocal reconnecting
        if reconnecting: return
        reconnecting=True
        def complete(details,error):
            nonlocal reconnecting
            reconnecting=False
            if error: Notify.Notification.new('DeepSeek Pods',error,None).show()
            else: attach(details)
            return False
        def work():
            try: details=ensure()
            except (OSError,ValueError,RuntimeError,subprocess.SubprocessError) as error:
                GLib.idle_add(complete,None,str(error))
            else: GLib.idle_add(complete,details,None)
        threading.Thread(target=work,daemon=True).start()
    def decide(_view,decision,kind):
        if kind==WebKit2.PolicyDecisionType.NEW_WINDOW_ACTION:
            decision.ignore();return True
        if kind==WebKit2.PolicyDecisionType.NAVIGATION_ACTION:
            uri=decision.get_navigation_action().get_request().get_uri()
            u=urlsplit(uri); allowed=urlsplit(info['url'])
            if (u.scheme,u.netloc)!=(allowed.scheme,allowed.netloc) and uri!='about:blank':
                decision.ignore();return True
        return False
    view.connect('decide-policy',decide)
    menu=Gtk.Menu()
    def item(label,fn):
        action=Gtk.MenuItem(label=label)
        def click(*_):
            try:
                message=fn()
                if isinstance(message,str): Notify.Notification.new('DeepSeek Pods',message,None).show()
            except Exception as error: Notify.Notification.new('DeepSeek Pods',str(error),None).show()
        action.connect('activate',click);menu.append(action)
    item('Open workspace',lambda:(window.show_all(),window.present()))
    item('Start or reconnect service',reconnect)
    item('Stop service',lambda:control('stop'))
    item('Enable service at login',lambda:autostart(True))
    item('Disable service at login',lambda:autostart(False))
    item('Check local package updates',update_status)
    item('Quit desktop',Gtk.main_quit);menu.show_all()
    tray=Gtk.StatusIcon.new_from_file(str(icon));tray.set_title('DeepSeek Pods');tray.set_visible(True)
    tray.connect('activate',lambda *_:(window.show_all(),window.present()))
    tray.connect('popup-menu',lambda _,button,stamp:menu.popup(None,None,None,None,button,stamp))
    header=Gtk.HeaderBar(title='DeepSeek Pods',show_close_button=True)
    button=Gtk.MenuButton(label='Service');button.set_popup(menu);header.pack_end(button);window.set_titlebar(header)
    window.connect('destroy',lambda *_:Gtk.main_quit())
    previous=[None]; busy=threading.Lock()
    def poll():
        if not busy.acquire(False): return True
        def work():
            connection=None
            try:
                current=info
                connection=http.client.HTTPConnection('127.0.0.1',urlsplit(current['url']).port,timeout=2)
                connection.request('GET','/api/workspace/unread',headers={'Authorization':'Bearer '+current['token']})
                response=connection.getresponse()
                if response.status==200:
                    rows=json.loads(response.read(1024*1024))
                    total=sum(int(r.get('count',0)) for r in rows)
                    if previous[0] is not None and total>previous[0]:
                        GLib.idle_add(lambda: (Notify.Notification.new('DeepSeek Pods','New workspace activity',None).show(),False)[1])
                    previous[0]=total
            except (OSError,ValueError,TypeError):
                # Keep the last unread count until a poll succeeds.
                pass
            finally:
                if connection: connection.close()
                busy.release()
        threading.Thread(target=work,daemon=True).start()
        return True
    GLib.timeout_add_seconds(15,poll)
    attach(info);window.show_all();Gtk.main()
    return 0


def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser()
    group=parser.add_mutually_exclusive_group()
    for flag in ('service','start','stop','status','version','updates'):
        group.add_argument('--'+flag,action='store_true')
    group.add_argument('--autostart',choices=('enable','disable'))
    args=parser.parse_args()
    if args.version: print((APP/'version').read_text().strip());return 0
    if args.service: return service()
    if args.start: ensure();print('Service ready.');return 0
    if args.stop: control('stop');return 0
    if args.status: print(json.dumps(control('status')));return 0
    if args.updates: print(update_status());return 0
    if args.autostart: autostart(args.autostart=='enable');return 0
    return desktop()

if __name__=='__main__':
    try: sys.exit(main())
    except (OSError,ValueError,RuntimeError,subprocess.SubprocessError) as e:
        print('DeepSeek Pods: '+str(e),file=sys.stderr);sys.exit(1)
