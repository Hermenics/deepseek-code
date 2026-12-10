import { mkdir, realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import type { BotStore } from './store.js'
import helper from './desktop-session.py' with { type: 'text' }

const MAX_SESSIONS = 4
type DesktopSlot = { ready: Promise<Desktop>; desktop?: Desktop }
const desktops = new WeakMap<BotStore, Map<string, DesktopSlot>>()
const grants = new WeakMap<BotStore, Map<string, { owner: string; slot: DesktopSlot; expires: number }>>()
const stopping = new WeakSet<BotStore>()

function sessions(store: BotStore) {
  if (!desktops.has(store)) desktops.set(store, new Map())
  return desktops.get(store)!
}

export function prunePodDesktops(store: BotStore, bots: {id:string}[]) {
  const objects = sessions(store)
  const live = new Set(bots.map(bot => bot.id))
  for (const [id, slot] of objects) if (!live.has(id)) { objects.delete(id); slot.desktop?.stop() }
  const viewers = grants.get(store)
  for (const [id, grant] of viewers ?? []) if (!live.has(id) || !live.has(grant.owner)) viewers?.delete(id)
}

export function stopPodDesktops(store: BotStore) {
  stopping.add(store)
  for (const slot of sessions(store).values()) slot.desktop?.stop()
  sessions(store).clear()
  grants.delete(store)
}

export function desktopArguments(home: string) {
  return ['/usr/bin/bwrap', '--die-with-parent', '--new-session', '--unshare-all', '--unshare-user', '--disable-userns',
    '--uid', '1000', '--gid', '1000', '--cap-drop', 'ALL', '--clearenv', '--ro-bind', '/usr', '/usr', '--tmpfs', '/usr/local',
    '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/sbin', '/sbin', '--symlink', 'usr/lib', '/lib',
    '--symlink', 'usr/lib64', '/lib64', '--tmpfs', '/etc', '--ro-bind-try', '/etc/fonts', '/etc/fonts',
    '--ro-bind-try', '/etc/alternatives', '/etc/alternatives', '--proc', '/proc', '--dev', '/dev',
    '--tmpfs', '/tmp', '--tmpfs', '/run', '--bind', home, '/home/pod', '--chdir', '/home/pod',
    '--setenv', 'HOME', '/home/pod', '--setenv', 'USER', 'pod', '--setenv', 'PATH', '/usr/bin:/bin',
    '--setenv', 'LANG', 'C.UTF-8', '--setenv', 'SHELL', '/bin/sh', '--setenv', 'DISPLAY', ':1',
    '--setenv', 'XAUTHORITY', '/tmp/authority', '--setenv', 'XDG_RUNTIME_DIR', '/tmp/runtime',
    '/bin/sh', '-ec', 'umask 077; mkdir -p /tmp/runtime; printf "%s\\n" "pod:x:1000:1000:Pod:/home/pod:/bin/sh" > /etc/passwd; printf "%s\\n" "pod:x:1000:" > /etc/group; dbus-uuidgen > /etc/machine-id; exec 3>&1; exec dbus-run-session -- "$@" >&2', 'session',
    '/usr/bin/python3', '-I', '-u', '-c', helper]
}

class Desktop {
  private reply?: { resolve(value: unknown): void; reject(error: Error): void }
  private queued = 0
  private closed = false
  private tail = Promise.resolve()
  private readonly child
  readonly ready: Promise<unknown>
  constructor(home: string, onExit: () => void) {
    const child = Bun.spawn(desktopArguments(home), {env: {}, stdin:'pipe',stdout:'pipe',stderr:'ignore'})
    this.child = child
    this.ready = this.wait()
    const lines = createInterface({input: Readable.fromWeb(child.stdout as unknown as Parameters<typeof Readable.fromWeb>[0])})
    lines.on('line', line => {
      const pending = this.reply
      if (!pending) return
      try {
        const data = JSON.parse(line)
        if (data.error) pending.reject(new Error('Desktop action failed'))
        else pending.resolve(data.ready ?? data.result)
      } catch { pending.reject(new Error('Invalid display response')); this.stop() }
    })
    void child.exited.finally(() => {
      this.close()
      lines.close()
      onExit()
    })
  }
  private wait() {
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => { this.reply?.reject(new Error('Private display timed out')); this.stop() }, 10_000)
      const done = () => { clearTimeout(timer); this.reply = undefined }
      this.reply = { resolve: data => { done(); resolve(data) }, reject: error => { done(); reject(error) } }
    })
  }
  request(data: object, allowed?: () => boolean) {
    if (this.queued >= 8) throw new Error('Display is busy')
    this.queued++
    const next = this.tail.then(() => this.exchange(data, allowed)).finally(() => { this.queued-- })
    this.tail = next.then(() => {}, () => {})
    return next
  }
  private async exchange(data: object, allowed?: () => boolean) {
    await this.ready
    if (allowed && !allowed()) return null
    if (this.closed || this.child.exitCode !== null) throw new Error('Private display exited')
    if (this.reply) throw new Error('Display is busy')
    const response = this.wait()
    try { this.child.stdin.write(JSON.stringify(data)+'\n'); await this.child.stdin.flush() }
    catch { this.stop() }
    return response
  }
  private close() {
    this.closed = true
    this.reply?.reject(new Error('Private display exited. Check the Linux desktop dependencies and namespace support.'))
  }
  stop() { this.close(); this.child.kill('SIGKILL') }
}

async function privateHome(store: BotStore, botId: string) {
  const root = await realpath(dirname(resolve(store.store.path)))
  if (!/^[0-9a-f-]{36}$/.test(botId)) throw new Error('Invalid desktop owner')
  const home = join(root, 'actors', botId, 'desktop-home')
  for (const path of [dirname(dirname(home)), dirname(home), home]) {
    await mkdir(path,{recursive:true,mode:0o700})
    if (await realpath(path) !== path) throw new Error('Redirected desktop directory')
  }
  return home
}

/** Call only after the panel's normal operator authentication and origin checks. */
export async function podDesktopRoute(store: BotStore, req: Request, parts: string[]): Promise<Response | undefined> {
  if (parts[0]!=='api' || parts[1]!=='pods' || parts[3]!=='desktop' || parts.length>5) return
  const url = new URL(req.url), action = parts[4] ?? 'status'
  const json = (value: unknown, status = 200) => Response.json(value, {status,headers:{'cache-control':'no-store'}})
  if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname)) return json({error:'Private displays require loopback access'},403)
  if (req.method !== 'GET' && req.headers.get('origin') !== url.origin && !req.headers.get('authorization')?.startsWith('Bearer ')) return json({error:'Invalid desktop origin'},403)
  const bot = store.getBot(parts[2]!), objects = sessions(store)
  if (!grants.has(store)) grants.set(store,new Map())
  const viewers = grants.get(store)!
  const grant = viewers.get(bot.id)
  if (grant && grant.expires <= Date.now()) viewers.delete(bot.id)
  const granted = viewers.get(bot.id)
  if (req.method === 'GET' && action === 'status') return json({running:objects.has(bot.id),sharedFrom:granted?.owner ?? null, viewers:[...viewers].filter(([,g])=>g.owner===bot.id && g.expires>Date.now()).map(([id])=>id)})
  if (req.method === 'GET' && action==='frame') {
    const owner = url.searchParams.get('from') ?? bot.id
    const slot = objects.get(owner)
    const allowed = () => owner === bot.id || Boolean(granted && granted.owner === owner && granted.slot === slot &&
      viewers.get(bot.id) === granted && objects.get(owner) === slot && granted.expires > Date.now())
    if (!allowed()) return json({error:'Display is not shared'},403)
    if (!slot) return json({error:'Display is stopped'},409)
    const session = await slot.ready
    const frame = await session.request({op:'frame'}, allowed)
    if (!allowed()) return json({error:'Display is not shared'},403)
    if (typeof frame !== 'string') throw new Error('Invalid desktop frame')
    return new Response(Buffer.from(frame,'base64'), {headers:{'content-type':'image/jpeg','cache-control':'no-store','x-content-type-options':'nosniff'}})
  }
  if (req.method!=='POST') return json({error:'Unknown desktop action'},404)
  if (action==='start') {
    if (process.platform!=='linux') return json({error:'Private desktops require Linux'},409)
    if (stopping.has(store)) return json({error:'The desktop service is stopping'},409)
    let slot = objects.get(bot.id)
    if (!slot) {
      if (objects.size>=MAX_SESSIONS) return json({error:'Four desktops are already active'},409)
      const pending: DesktopSlot = {
        ready: privateHome(store,bot.id).then(async home => {
          if (objects.get(bot.id) !== pending) throw new Error('Desktop startup was cancelled')
          const desktop = new Desktop(home, () => {
            if (objects.get(bot.id) === pending) objects.delete(bot.id)
            for (const [viewer, grant] of viewers) if (grant.slot === pending) viewers.delete(viewer)
          })
          pending.desktop = desktop
          await desktop.ready
          return desktop
        }).catch(error => {
          if (objects.get(bot.id) === pending) objects.delete(bot.id)
          throw error
        }),
      }
      objects.set(bot.id,pending)
      slot = pending
    }
    await slot.ready
    if (objects.get(bot.id) !== slot) return json({error:'Desktop startup was cancelled'},409)
    return json({running:true})
  }
  if (action==='stop') {
    const slot = objects.get(bot.id)
    objects.delete(bot.id)
    slot?.desktop?.stop()
    for(const [id,g] of viewers) if(g.owner===bot.id) viewers.delete(id)
    return json({running:false})
  }
  const slot = objects.get(bot.id)
  if (!slot?.desktop) return json({error:'Start the desktop first'},409)
  if (action==='share' || action==='revoke') {
    const input = await req.json()
    if (objects.get(bot.id) !== slot) return json({error:'Display is stopped'},409)
    if (typeof input.target!=='string') return json({error:'Select a viewer Pod'},400)
    const target=store.getBot(input.target).id
    if (target===bot.id) return json({error:'Select another Pod'},400)
    if (action==='share') viewers.set(target,{owner:bot.id,slot,expires:Date.now()+15*60_000})
    else if(viewers.get(target)?.owner===bot.id) viewers.delete(target)
    return json({ok:true})
  }
  if (!['app','pointer','key','text'].includes(action)) return json({error:'Unknown desktop action'},404)
  if (url.searchParams.has('from')) return json({error:'Shared displays are view only'},403)
  const input = await req.json()
  await slot.desktop.request({...input,op:action})
  return json({ok:true})
}
