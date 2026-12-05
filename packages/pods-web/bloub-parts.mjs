// Pin the paint slots to Bloub 0.7.0. A changed renderer must be checked before shipping.
function replaceOnce(source, anchor, replacement, id) {
  if (source.split(anchor).length !== 2) throw new Error(`Bloub avatar hook no longer matches ${id}`)
  return source.replace(anchor, () => replacement)
}

export function bloubParts() {
  return {
    name: 'deepseek-pods-bloub-parts',
    transform(source, id) {
      if (!id.includes('/@norbert_bodziony/bloub')) return
      const patch = (anchor, replacement) => { source = replaceOnce(source, anchor, replacement, id) }
      if (id.endsWith('/chunks/BloubBot-RRilvzPQ.js')) {
        // Use the actual projected contour, including the engine's drift and shape morph.
        patch('get bodyPath() {', 'get podContour() { return ke(b, t); },\n\t\t\tget bodyPath() {')
        const body = 'var e = Fn(), t = e.firstChild, n = t.nextSibling, i = n.firstChild;'
        patch('var J = On(),', 'const insertPodLayer = i;\n\tvar J = On(),')
        patch(body, body + `
          const contour = () => j().podContour;
          const eyes = () => _e().map(eye => { const [, , , , x, y] = Cn(eye.matrix) ?? []; return { x, y }; });
          const rear = document.createElementNS(e.namespaceURI, "g");
          const front = document.createElementNS(e.namespaceURI, "g");
          e.prepend(rear); e.append(front);
          insertPodLayer(rear, () => b.podLayers?.rear(contour));
          insertPodLayer(front, () => b.podLayers?.front(contour, eyes));`)
        return source
      }
      if (id.endsWith('/plush.js')) {
        patch('\t\t\tcontext: e,\n', '\t\t\tcontext: e,\n\t\t\tget podLayers() { return n.podLayers; },\n')
        // The same before/after passage drives the visible sprite and the attachment sockets.
        const body = 'return x(h, y(Te, {'
        patch(body, `const radii = M(() => (i().corps === "avant" ? e.passage.avant : e.passage.apres).radii);
          const contour = M(() => radii().map((r, index, all) => {
            const angle = index * 2 * Math.PI / all.length;
            return { x: 100 * r * Math.cos(angle), y: 100 * r * Math.sin(angle) };
          }));
          const eyes = () => n().map((eye, index) => {
            const [, , , , x, y] = it(eye.matrix);
            const pad = e.pads[index] ?? e.pads[0];
            return { x: x + pad.dx * 100 + (d()?.[index]?.x ?? 0), y: y + pad.dy * 100 + (d()?.[index]?.y ?? 0) };
          });
          x(h, () => e.podLayers?.rear(contour), _);
          ` + body)
        const afterEyes = '\t}), v), x(m, y(A, {'
        patch(afterEyes, '\t}), v), x(h, () => e.podLayers?.front(contour, eyes), v), x(m, y(A, {')
        return source
      }
    },
  }
}
