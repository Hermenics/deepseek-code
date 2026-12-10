import { test,expect } from 'bun:test'
import { mkdtemp,rm,readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BotStore } from '../src/pods/store'
import { podDesktopRoute,stopPodDesktops } from '../src/pods/desktop'

test.skipIf(process.platform!=='linux' || !Bun.which('Xvfb') || !Bun.which('bwrap') || !Bun.which('nemo'))('opens independent private displays with scoped, revocable read-only access',async()=>{
  const root=await mkdtemp(join(tmpdir(),'pods-x11-')), store=new BotStore({path:join(root,'fixture.db')})
  const [a,b]=['owner','viewer'].map(name=>store.createBot({name,projectRoot:root,instructions:'Local fixture'}))
  const call=(id:string,action:string,body?:object,query='')=>{
    const url='http://127.0.0.1/api/pods/'+id+'/desktop/'+action+query
    return podDesktopRoute(store,new Request(url,body===undefined?{}:{method:'POST',headers:{origin:'http://127.0.0.1'},body:JSON.stringify(body)}),['api','pods',id,'desktop',action]) as Promise<Response>
  }
  try {
    expect((await call(a!.id,'status')).status).toBe(200)
    const cancelledStart = call(a!.id,'start',{})
    expect(await (await call(a!.id,'stop',{})).json()).toEqual({running:false})
    await expect(cancelledStart).rejects.toThrow('Desktop startup was cancelled')
    expect((await call(a!.id,'start',{})).status).toBe(200)
    const marker = join(root,'actors',a!.id,'desktop-home','persistent.txt')
    for(let attempt=0;attempt<15;attempt++) {
      await Bun.sleep(200)
      await call(a!.id,'text',{text:"printf retained > persistent.txt"})
      await call(a!.id,'key',{key:'Return'})
      if(await Bun.file(marker).exists()) break
    }
    expect(await readFile(marker,'utf8')).toBe('retained')
    expect((await call(a!.id,'app',{app:'terminal'})).status).toBe(200)
    expect((await call(a!.id,'app',{app:'files'})).status).toBe(200)
    expect((await call(b!.id,'frame',undefined,'?from='+a!.id)).status).toBe(403)
    await call(a!.id,'share',{target:b!.id})
    const frame=await call(b!.id,'frame',undefined,'?from='+a!.id)
    expect(frame.headers.get('content-type')).toBe('image/jpeg')
    expect([...new Uint8Array(await frame.arrayBuffer()).slice(0,2)]).toEqual([255,216])
    expect((await call(b!.id,'start',{})).status).toBe(200)
    const denied = await call(b!.id,'key',{key:'Return'},'?from='+a!.id)
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual({error:'Shared displays are view only'})
    await call(a!.id,'revoke',{target:b!.id})
    expect((await call(b!.id,'frame',undefined,'?from='+a!.id)).status).toBe(403)
    await call(a!.id,'stop',{})
    expect(await (await call(a!.id,'status')).json()).toMatchObject({running:false})
    expect((await call(a!.id,'start',{})).status).toBe(200)
    expect(await readFile(marker,'utf8')).toBe('retained')
    stopPodDesktops(store)
    expect((await call(a!.id,'start',{})).status).toBe(409)
  } finally {stopPodDesktops(store);store.close();await rm(root,{recursive:true,force:true})}
},30000)
