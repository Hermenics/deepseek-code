// The same archive is installed beside the bundled CLI and the source server.
let assets: Promise<Map<string, File>> | undefined
const contentPolicy = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' blob: data:", "img-src 'self' data: blob:", "font-src 'self' data:",
  "media-src 'self' blob:", "worker-src 'self' blob:", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'",
].join('; ')

export async function servePodPanel(pathname: string): Promise<Response> {
  const key = pathname === '/' ? 'index.html' : pathname.slice('/pods-web/'.length)
  assets ??= Bun.file(new URL('./pods-web.tar.gz', import.meta.url)).arrayBuffer().then(buffer => new Bun.Archive(buffer).files()).catch(error => {
    assets = undefined
    throw error
  })
  const file = (await assets).get(key)
  if (!file) return new Response('Not found', { status: 404 })
  const type = Bun.file(key).type
  return new Response(file, { headers: { 'content-type': type, 'content-security-policy': contentPolicy } })
}
