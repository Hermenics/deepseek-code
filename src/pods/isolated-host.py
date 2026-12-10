"""Launch a dedicated Pods database and all its workers in a Linux user namespace."""
import argparse
from contextlib import suppress
import datetime
import http.client
import json
import os
from pathlib import Path
import secrets
import signal
import socket
import socketserver
import stat
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler

BUN, DIST = sys.argv[1:3]
INNER = r"""
import fcntl, os, signal, sqlite3, subprocess, sys
from pathlib import Path
name, instructions, mode, *argv = sys.argv[1:]
os.umask(0o077)
Path('/etc/passwd').write_text('pod:x:1000:1000:Pod:/home/pod:/bin/sh\n')
Path('/etc/group').write_text('pod:x:1000:\n')
cli = ['/opt/bun','--env-file=/opt/app/runtime.bunfig.toml','--config=/opt/app/runtime.bunfig.toml','/opt/app/runtime.mjs','pods']
db='/state/pods.sqlite'
lock=open('/state/initialize.lock','a')
fcntl.flock(lock,fcntl.LOCK_EX)
needs_create = not Path(db).exists()
if not needs_create:
    with sqlite3.connect(db) as conn:
        initialized = conn.execute("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='capsule_single_pod'").fetchone()
        has_table = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bot_instances'").fetchone()
        has_pod = has_table and conn.execute('SELECT 1 FROM bot_instances LIMIT 1').fetchone()
        needs_create = not initialized and not has_pod
if needs_create:
    subprocess.run([*cli,'create',name,'--instructions',instructions,'--project','/workspace','--db',db],stdout=subprocess.DEVNULL,check=True)
with sqlite3.connect(db) as conn:
    rows=conn.execute('SELECT name,project_root FROM bot_instances').fetchall()
    if len(rows)!=1 or rows[0]!=(name,'/workspace'):
        sys.exit('Expected exactly one Pod in this isolated workspace.')
    conn.execute("CREATE TRIGGER IF NOT EXISTS capsule_single_pod BEFORE INSERT ON bot_instances BEGIN SELECT RAISE(ABORT,'Each isolated workspace owns one Pod'); END")
lock.close()
if Path('/provider.sock').is_socket():
    subprocess.Popen(['/usr/bin/socat','TCP4-LISTEN:8081,bind=127.0.0.1,reuseaddr,fork','UNIX-CONNECT:/provider.sock'])
if mode=='serve':
    os.environ['DEEPSEEK_BOTS_TOKEN']=Path('/panel-token').read_text()
    subprocess.Popen(['/usr/bin/socat','UNIX-LISTEN:/bridge/http.sock,fork,mode=0600','TCP4:127.0.0.1:8090'])
    argv=['serve','--web','--host','127.0.0.1','--port','8090','--no-open','--public-url',os.environ['POD_PUBLIC_ORIGIN']]
os.execv(cli[0],[*cli,*argv,'--db',db])
"""


class Provider(BaseHTTPRequestHandler):
    def handle(self):
        # Bound the full header and body read, even if bytes keep trickling in.
        self.read_deadline = threading.Timer(15, self.end_request_read)
        self.read_deadline.daemon = True
        self.read_deadline.start()
        try:
            super().handle()
        finally:
            self.read_deadline.cancel()

    def end_request_read(self):
        with suppress(OSError):
            self.connection.shutdown(socket.SHUT_RD)

    def do_POST(self):
        if self.path not in ('/v1/chat/completions', '/v1/responses'):
            self.send_error(403)
            return
        try:
            size = int(self.headers.get('Content-Length', '-1'))
        except ValueError:
            size = -1
        if not 0 <= size <= 8 * 1024 * 1024 or self.headers.get('Transfer-Encoding'):
            self.send_error(413)
            return
        try:
            payload = self.rfile.read(size)
        except OSError:
            self.close_connection = True
            return
        finally:
            self.read_deadline.cancel()
        if len(payload) != size:
            self.send_error(408)
            return
        connection = http.client.HTTPConnection('127.0.0.1', self.server.provider_port, timeout=90)
        try:
            headers = {'Content-Type': 'application/json'}
            if 'Authorization' in self.headers:
                headers['Authorization'] = self.headers['Authorization']
            connection.request('POST', self.path, payload, headers)
            upstream = connection.getresponse()
            self.send_response(upstream.status)
            self.send_header('Content-Type', upstream.getheader('Content-Type','application/json'))
            self.end_headers()
            while block := upstream.read1(65536):
                self.wfile.write(block)
                self.wfile.flush()
        except OSError:
            self.close_connection = True
        finally:
            connection.close()

    def log_message(self, *_):
        pass


class LimitedServer:
    daemon_threads = True
    def process_request(self, request, address):
        if not self.slots.acquire(False):
            request.close()
            return
        try:
            super().process_request(request,address)
        except BaseException:
            self.slots.release()
            raise
    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request,address)
        finally:
            self.slots.release()


class ProviderSocket(LimitedServer, socketserver.ThreadingUnixStreamServer):
    slots = threading.BoundedSemaphore(8)


class PanelSocket(LimitedServer, socketserver.ThreadingTCPServer):
    slots = threading.BoundedSemaphore(32)


class PanelBridge(socketserver.BaseRequestHandler):
    def handle(self):
        import selectors
        # Pin the socket inode. A guest-controlled symlink cannot redirect the host to another local service.
        try:
            fd=os.open(self.server.target,os.O_PATH|os.O_NOFOLLOW)
        except OSError:
            return
        try:
            if not stat.S_ISSOCK(os.fstat(fd).st_mode): return
            with socket.socket(socket.AF_UNIX) as upstream, selectors.DefaultSelector() as events:
                upstream.settimeout(10)
                upstream.connect('/proc/self/fd/'+str(fd))
                self.request.settimeout(10)
                events.register(self.request,selectors.EVENT_READ,upstream)
                events.register(upstream,selectors.EVENT_READ,self.request)
                while True:
                    ready=events.select(90)
                    if not ready: return
                    for key,_ in ready:
                        block=key.fileobj.recv(65536)
                        if not block: return
                        key.data.sendall(block)
        except OSError:
            # A disconnected or timed-out peer ends this bridge connection.
            pass
        finally:
            os.close(fd)


def directory(path):
    if path.is_symlink() or not path.is_dir() or path.stat().st_uid!=os.getuid() or path.stat().st_mode & 0o077:
        raise ValueError('Expected an owned private directory: '+str(path))
    return str(path)


def audit(root, event, **fields):
    fd=os.open(root/'audit.jsonl',os.O_APPEND|os.O_WRONLY|os.O_CREAT|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'a') as f:
        print(json.dumps({'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'event':event,**fields}),file=f)


def run(args):
    root = Path(args.root).absolute()
    if root.resolve()!=root:
        raise ValueError('Use a canonical private workspace path')
    if args.action=='init':
        policy={'name':args.name.strip(),'instructions':args.instructions,'limits':args.limits,'memoryMiB':args.memory_mib,'cpuPercent':args.cpu_percent,'tasks':args.tasks,'providerPort':args.provider_port}
        validate(policy)
        root.mkdir(mode=0o700)
        for name in ('state','project','home'): (root/name).mkdir(mode=0o700)
        (root/'policy.json').write_text(json.dumps(policy,indent=2)+'\n')
        audit(root,'created',limits=policy['limits'])
        return 0
    directory(root)
    if not (root/'policy.json').is_file() or (root/'policy.json').is_symlink(): raise ValueError('Missing isolation policy')
    policy=json.loads((root/'policy.json').read_text())
    validate(policy)
    policy['name'] = policy['name'].strip()
    if args.action=='show':
        print(json.dumps(policy,indent=2))
        return 0
    attached = getattr(args,'args',[])
    if args.action=='exec' and (not attached or attached[0].startswith('-') or attached[0] in ('serve','host','isolate','create','delete') or '--db' in attached):
        raise ValueError('Use a Pod command such as list, show or send; this capsule owns its database and service')
    if not (Path(DIST)/'runtime.mjs').is_file(): raise ValueError('Build the CLI before launching an isolated workspace')
    with tempfile.TemporaryDirectory(prefix='pods-isolation-') as stage:
        stage=Path(stage)
        servers=[]
        try:
            cmd=['/usr/bin/bwrap','--unshare-all','--unshare-user','--disable-userns','--new-session','--die-with-parent','--uid','1000','--gid','1000','--cap-drop','ALL','--clearenv','--ro-bind','/usr','/usr','--tmpfs','/usr/local','--symlink','usr/bin','/bin','--symlink','usr/sbin','/sbin','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64','--tmpfs','/etc','--dev','/dev','--proc','/proc','--tmpfs','/tmp','--tmpfs','/run','--ro-bind',str(Path(BUN).resolve()),'/opt/bun','--ro-bind',str(Path(DIST).resolve()),'/opt/app','--setenv','HOME','/home/pod','--setenv','PATH','/opt:/usr/bin:/bin','--setenv','LANG','C.UTF-8','--setenv','SHELL','/bin/sh','--chdir','/workspace']
            for src,dst in [('state','/state'),('home','/home/pod'),('project','/workspace')]:
                cmd.extend(['--bind',directory(root/src),dst])
            if policy['providerPort']:
                address=stage/'provider.sock'
                proxy=ProviderSocket(str(address),Provider)
                proxy.provider_port=policy['providerPort']
                servers.append(proxy)
                cmd.extend(['--ro-bind',str(address),'/provider.sock'])
            if args.action=='serve':
                panel=PanelSocket(('127.0.0.1',args.port),PanelBridge)
                bridge=stage/'bridge';bridge.mkdir(mode=0o700)
                panel.target=bridge/'http.sock'
                servers.append(panel)
                origin='http://127.0.0.1:'+str(panel.server_address[1])
                # The bootstrap secret stays out of argv, policy, audit and logs.
                token=os.environ.get('DEEPSEEK_BOTS_TOKEN') or secrets.token_hex(32)
                if len(token)<32: raise ValueError('Panel token must be at least 32 characters')
                descriptor=os.open(stage/'token',os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
                with os.fdopen(descriptor,'w') as f: f.write(token)
                cmd.extend(['--bind',str(bridge),'/bridge','--ro-bind',str(stage/'token'),'/panel-token','--setenv','POD_PUBLIC_ORIGIN',origin])
                print('Panel: '+origin,flush=True)
                if not os.environ.get('DEEPSEEK_BOTS_TOKEN'):
                    if not sys.stdout.isatty(): raise ValueError('Provide DEEPSEEK_BOTS_TOKEN for unattended use')
                    print('Local sign-in: '+origin+'/#token='+token,flush=True)
            cmd.extend(['/usr/bin/prlimit','--core=0','--nofile=1024','--fsize=1073741824','--cpu=1800','--','/usr/bin/python3','-I','-c',INNER,policy['name'],policy['instructions'],args.action,*attached])
            if policy['limits']=='group':
                cmd=['/usr/bin/systemd-run','--user','--scope','--quiet','--collect','-p','MemoryMax='+str(policy['memoryMiB'])+'M','-p','CPUQuota='+str(policy['cpuPercent'])+'%','-p','TasksMax='+str(policy['tasks']),*cmd]
            for server in servers: threading.Thread(target=server.serve_forever,daemon=True).start()
            audit(root,'start',command=args.action,limits=policy['limits'],network='provider' if policy['providerPort'] else 'none')
            proc=subprocess.Popen(cmd)
            handlers={sig:signal.signal(sig,lambda signum,_: proc.send_signal(signum)) for sig in (signal.SIGTERM,signal.SIGINT)}
            try: code=proc.wait()
            finally:
                for sig,handler in handlers.items(): signal.signal(sig,handler)
            audit(root,'exit',code=code)
            return code if code>=0 else 128-code
        finally:
            for server in servers: server.server_close()


def validate(p):
    import re
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9 _-]{0,63}',p['name']) or not isinstance(p['instructions'],str) or not p['instructions'].strip() or len(p['instructions'])>10000:
        raise ValueError('Invalid Pod name or instructions')
    if p['limits'] not in ('group','process'): raise ValueError('Unknown worker limits')
    for key,low,high in [('memoryMiB',128,65536),('cpuPercent',1,1600),('tasks',8,4096),('providerPort',0,65535)]:
        if type(p[key]) is not int or not low<=p[key]<=high: raise ValueError('Invalid '+key)


def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser(prog='deepseek pods isolate')
    subs=parser.add_subparsers(dest='action',required=True)
    init=subs.add_parser('init')
    init.add_argument('root');init.add_argument('--name',required=True);init.add_argument('--instructions',required=True)
    init.add_argument('--limits',choices=('group','process'),default='group')
    init.add_argument('--memory-mib',type=int,default=2048);init.add_argument('--cpu-percent',type=int,default=100)
    init.add_argument('--tasks',type=int,default=256);init.add_argument('--provider-port',type=int,default=0)
    for op in ('serve','exec','show'):
        sub=subs.add_parser(op);sub.add_argument('root')
        if op=='serve': sub.add_argument('--port',type=int,default=0)
        if op=='exec': sub.add_argument('args',nargs=argparse.REMAINDER)
    args=parser.parse_args(sys.argv[3:])
    try: return run(args)
    except (OSError,ValueError,KeyError,TypeError) as e:
        print('Isolated workspace: '+str(e),file=sys.stderr)
        return 1

if __name__=='__main__': sys.exit(main())
