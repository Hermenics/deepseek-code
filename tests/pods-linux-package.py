"""Smoke-test the extracted .deb and AppImage without installing either one."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.request

def check_webkit(app_path):
    import importlib.util
    import gi
    gi.require_version('WebKit2','4.1');gi.require_version('Gtk','3.0')
    from gi.repository import GLib,Gtk,WebKit2
    spec=importlib.util.spec_from_file_location('pods_app',app_path)
    app=importlib.util.module_from_spec(spec);spec.loader.exec_module(app)
    info=app.control('attach')
    request=urllib.request.Request(info['url']+'/api/pods',data=json.dumps({
        'name':'DesktopFixture','instructions':'Disposable private display','projectRoot':os.environ['HOME']
    }).encode(),headers={'Authorization':'Bearer '+info['token'],'Content-Type':'application/json'})
    with urllib.request.urlopen(request,timeout=5) as response:assert response.status==201
    result=[]
    actions=[
        "const b=document.querySelector('.window-rail-button[aria-label=Workspace]'); if(b){b.click();return true}",
        "const b=[...document.querySelectorAll('.pod-workspace nav button')].find(b=>b.textContent.trim()==='Desktop'); if(b){b.click();return true}",
        "const b=[...document.querySelectorAll('.pod-workspace button')].find(b=>b.textContent.trim()==='Start desktop'); if(b){b.click();return true}",
        "return !!document.querySelector('.pod-workspace img[src^=blob]')?.naturalWidth"
    ]
    step=[0]
    pending=[False]
    def inspect():
        if pending[0]:return True
        windows=[w for w in Gtk.Window.list_toplevels() if w.get_title()=='DeepSeek Pods']
        if not windows:return True
        view=windows[0].get_child()
        if not isinstance(view,WebKit2.WebView):return True
        def evaluated(web,task,*_):
            pending[0]=False
            try:
                if web.evaluate_javascript_finish(task).to_boolean():
                    step[0]+=1
                    if step[0]==len(actions):result.append(True);Gtk.main_quit()
            except GLib.Error:
                # The page can still be loading. Retry on the next tick.
                pass
        js='(function(){'+actions[step[0]]+';return false})()'
        pending[0]=True
        view.evaluate_javascript(js,-1,None,None,None,evaluated,None)
        return True
    GLib.timeout_add(500,inspect)
    GLib.timeout_add_seconds(40,lambda: (Gtk.main_quit(),False)[1])
    app.desktop()
    assert result,f'Native workspace desktop stopped at step {step[0]}'

if sys.argv[1]=='--gui-child':
    check_webkit(sys.argv[2]);sys.exit(0)
packages=Path(sys.argv[1]).resolve()
image,=packages.glob('*.AppImage')
deb,=packages.glob('*.deb')
with tempfile.TemporaryDirectory() as folder:
    temp=Path(folder)
    env={'HOME':folder,'XDG_RUNTIME_DIR':folder,'XDG_DATA_HOME':folder+'/data','XDG_CONFIG_HOME':folder+'/config',
         'PATH':'/usr/bin:/bin','LANG':'C.UTF-8','GSETTINGS_BACKEND':'memory','NO_AT_BRIDGE':'1'}
    subprocess.run(['dpkg-deb','-x',deb,temp/'deb'],check=True)
    app=temp/'deb/usr/lib/deepseek-pods/app.py'
    def run(*args,timeout=45):
        return subprocess.check_output(args,env=env,text=True,timeout=timeout).strip()
    assert run(app,'--version')==run(image,'--version')
    assert int(run(image,'--appimage-offset'))>0
    for launcher in (app,image):
        try:
            run(launcher,'--start',timeout=90)
            status=json.loads(run(app,'--status'))
            assert status['running'] and status['url'].startswith('http://127.0.0.1:')
            assert urllib.request.urlopen(status['url'],timeout=5).status==200
            if launcher==app:
                run('dbus-run-session','--','xvfb-run','-a','/usr/bin/python3',str(Path(__file__).resolve()),
                    '--gui-child',str(app),timeout=55)
                run(app,'--stop')
                run(app,'--start',timeout=90)
                assert json.loads(run(app,'--status'))['running']
        finally:
            run(app,'--stop')
            for _ in range(100):
                if not (temp/'deepseek-pods-control/service.sock').exists():break
                time.sleep(0.1)
    assert (temp/'data/deepseek-pods-app/pods.sqlite').is_file()
    print('PASS: versions, ELF payload, standalone services, native authenticated workspace, stop and durable database')
