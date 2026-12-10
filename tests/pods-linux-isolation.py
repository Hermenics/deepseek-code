"""Run with python3 tests/pods-linux-isolation.py after bun run build (Linux)."""
import http.client
from http.server import BaseHTTPRequestHandler, HTTPServer
import threading
import json
import os
from pathlib import Path
import secrets
import shutil
import sqlite3
import subprocess
import tempfile
import time
import unittest
from urllib.parse import urlsplit

repo=Path(__file__).resolve().parents[1]
dist=Path(os.environ.get('PODS_TEST_DIST',repo/'dist')).resolve()
runner=[shutil.which('python3'),'-I',str(repo/'src/pods/isolated-host.py'),shutil.which('bun'),str(dist)]

class IsolatedPodTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base=Path(self.tmp.name)
        self.root=str(self.base/'capsule')
        self.env={'HOME':str(self.base),'XDG_RUNTIME_DIR':str(self.base),'PATH':'/usr/bin:/bin',
                  'DEEPSEEK_BOTS_TOKEN':secrets.token_hex(32)}
    def run_cli(self,*args,ok=True):
        return subprocess.run([*runner,*args],env=self.env,text=True,capture_output=True,timeout=30,check=ok)
    def initialize(self,*options):
        self.run_cli('init',self.root,'--name','Fixture','--instructions','A disposable Pod',*options)
    def test_config_validation_and_closed_cgroup_failure(self):
        bad=self.run_cli('init',self.root,'--name','Fixture','--instructions','fixture','--tasks','0',ok=False)
        self.assertNotEqual(bad.returncode,0)
        self.assertFalse(Path(self.root).exists())
        self.initialize()
        self.assertEqual(json.loads(self.run_cli('show',self.root).stdout)['limits'],'group')
        # There is deliberately no user systemd bus in the disposable runtime.
        self.assertNotEqual(self.run_cli('exec',self.root,'list',ok=False).returncode,0)
        self.assertFalse((Path(self.root)/'state/pods.sqlite').exists())
    def test_provider_relay_only_permits_model_routes(self):
        calls=[]
        class FakeProvider(BaseHTTPRequestHandler):
            def do_POST(self):
                calls.append((self.path,self.rfile.read(int(self.headers['Content-Length']))))
                self.send_response(200);self.end_headers();self.wfile.write(b'fixture')
            def log_message(self,*_):pass
        api=HTTPServer(('127.0.0.1',0),FakeProvider)
        thread=threading.Thread(target=api.serve_forever,daemon=True);thread.start()
        try:
            fake=self.base/'dist'
            fake.mkdir();(fake/'runtime.bunfig.toml').write_text('')
            (fake/'runtime.mjs').write_text("""
import { Database } from 'bun:sqlite'
if (process.argv.includes('create')) {
    const db=new Database('/state/pods.sqlite',{create:true})
    db.exec("CREATE TABLE bot_instances(name,project_root); INSERT INTO bot_instances VALUES('Fixture','/workspace')")
} else {
    const result=[]
    for(const path of ['/v1/chat/completions','/other-service']) {
        const response=await fetch('http://127.0.0.1:8081'+path,{method:'POST',body:'{}'})
        result.push(response.status)
    }
    console.log(JSON.stringify(result))
}
""")
            self.initialize('--limits','process','--provider-port',str(api.server_port))
            cmd=[*runner[:-1],str(fake),'exec',self.root,'list']
            self.assertEqual(json.loads(subprocess.check_output(cmd,env=self.env,timeout=15)),[200,403])
            self.assertEqual(calls,[('/v1/chat/completions',b'{}')])
        finally:api.shutdown();api.server_close();thread.join()
    def test_worker_namespace_and_mounts(self):
        fake=self.base/'dist'
        fake.mkdir()
        (fake/'runtime.bunfig.toml').write_text('')
        (self.base/'host-only').touch()
        (fake/'runtime.mjs').write_text("""
import { Database } from 'bun:sqlite'
import { readlinkSync, existsSync, readFileSync } from 'node:fs'
if (process.argv.includes('create')) {
    const db=new Database('/state/pods.sqlite',{create:true})
    db.exec("CREATE TABLE bot_instances(name,project_root); INSERT INTO bot_instances VALUES('Fixture','/workspace')")
} else {
    console.log(JSON.stringify({
        uid:process.getuid(), pid:readlinkSync('/proc/self/ns/pid'), net:readlinkSync('/proc/self/ns/net'),
        user:readlinkSync('/proc/self/ns/user'), home:process.env.HOME, token:!!process.env.DEEPSEEK_BOTS_TOKEN,
        host:existsSync(%s), privatePolicy:existsSync('/state/policy.json'), limits:readFileSync('/proc/self/limits','utf8')
    }))
}
""" % json.dumps(str(self.base/'host-only')))
        self.initialize('--limits','process')
        cmd=[*runner[:-1],str(fake),'exec',self.root,'list']
        result=json.loads(subprocess.check_output(cmd,env=self.env,text=True,timeout=15))
        for ns in ('pid','net','user'):
            self.assertNotEqual(result[ns],os.readlink('/proc/self/ns/'+ns))
        self.assertEqual((result['uid'],result['home'],result['host'],result['token'],result['privatePolicy']),
                         (1000,'/home/pod',False,False,False))
        self.assertRegex(result['limits'],r'Max open files\s+1024\s+1024')
    def test_persistent_pod_and_authenticated_bridge(self):
        self.initialize('--limits','process','--name','Fixture ')
        sqlite3.connect(Path(self.root)/'state/pods.sqlite').close()
        first=json.loads(self.run_cli('exec',self.root,'list','--json').stdout)
        self.assertEqual(len(first),1)
        self.assertEqual(first[0]['name'],'Fixture')
        self.assertEqual(first[0]['projectRoot'],'/workspace')
        self.assertEqual(json.loads(self.run_cli('exec',self.root,'list','--json').stdout),first)
        p=subprocess.Popen([*runner,'serve',self.root],env=self.env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        try:
            line=p.stdout.readline().strip()
            self.assertTrue(line.startswith('Panel: http://127.0.0.1:'))
            port=urlsplit(line.split(' ',1)[1]).port
            def request(token=None):
                conn=http.client.HTTPConnection('127.0.0.1',port,timeout=1)
                try:
                    conn.request('GET','/api/pods',headers={'Authorization':'Bearer '+token} if token else {})
                    res=conn.getresponse()
                    return res.status,res.read()
                finally:conn.close()
            for _ in range(100):
                if p.poll() is not None:self.fail(p.stderr.read())
                try:
                    status,_=request()
                    break
                except (OSError,http.client.HTTPException):time.sleep(0.1)
            else:self.fail('Private panel did not start')
            self.assertEqual(status,401)
            status,body=request(self.env['DEEPSEEK_BOTS_TOKEN'])
            self.assertEqual(status,200)
            self.assertIn(first[0]['id'].encode(),body)
        finally:
            p.terminate()
            try:p.communicate(timeout=8)
            except subprocess.TimeoutExpired:p.kill();p.communicate();raise
        self.assertNotIn(self.env['DEEPSEEK_BOTS_TOKEN'],(Path(self.root)/'audit.jsonl').read_text())

if __name__=='__main__':unittest.main()
