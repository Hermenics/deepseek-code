// A humpback seen from just below the surface. The x-axis follows its spine.
import * as THREE from 'three'

const TAU = 2 * Math.PI
const breathPeriod = 6.8
const lapSeconds = 14
const strokeSeconds = 1.85
// Longitudinal stations: x, spine height, half-height, half-width.
const stations = [
  [-3.25, 0.19, 0.035, 0.045],
  [-3, 0.16, 0.12, 0.14],
  [-2.5, 0.12, 0.17, 0.19],
  [-1.9, 0.1, 0.26, 0.3],
  [-1.25, 0.09, 0.45, 0.48],
  [-0.6, 0.09, 0.65, 0.68],
  [0.1, 0.08, 0.78, 0.78],
  [0.85, 0.1, 0.77, 0.8],
  [1.48, 0.13, 0.64, 0.73],
  [1.95, 0.17, 0.43, 0.58],
  [2.25, 0.19, 0.23, 0.4],
  [2.42, 0.2, 0.025, 0.055],
]
const profile = new THREE.SplineCurve(stations.map(([x, y, h]) => new THREE.Vector2(x, h)))
const widths = new THREE.SplineCurve(stations.map(([, y, , w]) => new THREE.Vector2(y, w)))

function surface(t, angle) {
  const { x, y: height } = profile.getPoint(t)
  const { x: spine, y: width } = widths.getPoint(t)
  return new THREE.Vector3(x, spine + height * Math.sin(angle), width * Math.cos(angle))
}

// Emit in bursts from the blowhole. Gravity fans the narrow jet out into falling drops.
function blowholeSpray() {
  const count = 100
  const drops = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 7, 5),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.88, depthWrite: false }),
    count,
  )
  drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  drops.frustumCulled = false
  drops.position.copy(surface(0.76, Math.PI / 2))
  const pose = new THREE.Object3D()
  const up = new THREE.Vector3(0, 1, 0),
    direction = new THREE.Vector3()
  const particles = Array.from({ length: count }, (_, i) => {
    const angle = i * 2.39996
    const spread = 0.42 + 0.88 * (((i * 47) % 97) / 97)
    drops.setColorAt(i, new THREE.Color().setHSL(0.53, 0.46, 0.72 + 0.24 * ((i % 9) / 8)))
    return {
      delay: (0.72 * i) / count,
      vx: Math.cos(angle) * spread,
      vz: Math.sin(angle) * spread,
      vy: 3 + 1.25 * (((i * 13) % 37) / 36),
      radius: 0.014 + 0.015 * ((i % 5) / 4),
    }
  })
  return {
    drops,
    update(phase) {
      drops.visible = phase < 2.4
      if (!drops.visible) return
      particles.forEach(({ delay, vx, vy, vz, radius }, i) => {
        const age = phase - delay,
          height = vy * age - 2.65 * age * age
        if (age <= 0 || height <= 0) {
          pose.scale.setScalar(0)
        } else {
          pose.position.set(vx * age, height, vz * age)
          direction.set(vx, vy - 5.3 * age, vz)
          pose.quaternion.setFromUnitVectors(up, direction.normalize())
          const size = radius * Math.min(1, height * 7)
          pose.scale.set(size, size * (age < 0.45 ? 4 : 1.65), size)
        }
        pose.updateMatrix()
        drops.setMatrixAt(i, pose.matrix)
      })
      drops.instanceMatrix.needsUpdate = true
    },
  }
}

function humpback() {
  const whale = new THREE.Group()
  const geometry = new THREE.BufferGeometry()
  const vertices = [],
    colors = [],
    indices = []
  const back = new THREE.Color('#5489af'),
    belly = new THREE.Color('#d3e2df')
  for (let ring = 0; ring <= 56; ring++) {
    const t = ring / 56
    for (let j = 0; j < 64; j++) {
      const a = (TAU * j) / 64
      vertices.push(...surface(t, a).toArray())
      const throat = THREE.MathUtils.smoothstep(t, 0.26, 0.66)
      const pale = THREE.MathUtils.smoothstep(-Math.sin(a), 0.12, 0.47) * throat
      colors.push(...back.clone().lerp(belly, pale).toArray())
      const i = ring * 64 + j,
        next = ring * 64 + ((j + 1) % 64)
      if (ring < 56) indices.push(i, i + 64, next, next, i + 64, next + 64)
    }
  }
  geometry.setIndex(indices)
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  const skin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.74, side: THREE.DoubleSide })
  whale.add(new THREE.Mesh(geometry, skin))

  // The flukes and pectorals are double-curved blades with thickness along their leading edges.
  function blade(start, leading, tip, trailing, color, camber) {
    const v = [],
      idx = []
    const root = new THREE.Vector3(...start),
      end = new THREE.Vector3(...tip)
    const front = new THREE.QuadraticBezierCurve3(root, new THREE.Vector3(...leading), end)
    const rear = new THREE.QuadraticBezierCurve3(root, new THREE.Vector3(...trailing), end)
    for (let i = 0; i <= 24; i++) {
      const t = i / 24,
        a = front.getPoint(t),
        b = rear.getPoint(t)
      for (let j = 0; j <= 8; j++) {
        const u = j / 8,
          p = a.clone().lerp(b, u)
        p.y += camber * Math.sin(Math.PI * t) * Math.sin(Math.PI * u)
        v.push(...p.toArray())
        const n = i * 9 + j
        if (i < 24 && j < 8) idx.push(n, n + 9, n + 1, n + 1, n + 9, n + 10)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
    g.setIndex(idx)
    g.computeVertexNormals()
    const mesh = new THREE.Mesh(
      g,
      new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.72 }),
    )
    return mesh
  }
  const flukes = new THREE.Group()
  flukes.position.set(-3.06, 0.17, 0)
  for (const side of [-1, 1]) {
    flukes.add(
      blade(
        [0.15, 0, 0],
        [-0.12, 0.12, side * 0.98],
        [-0.92, 0.22, side * 1.32],
        [-0.65, -0.06, side * 0.38],
        '#669ab6',
        0.12,
      ),
    )
  }
  whale.add(flukes)
  const fins = []
  for (const side of [-1, 1]) {
    const fin = blade(
      [0.16, 0.05, 0],
      [0.45, -0.34, side * 0.54],
      [-0.95, -0.93, side * 1.22],
      [-0.62, -0.55, side * 0.62],
      '#b5d3d9',
      0.12,
    )
    fin.position.set(0.45, -0.22, side * 0.56)
    whale.add(fin)
    fins.push(fin)
  }
  whale.add(blade([-0.31, 0.65, 0], [-0.69, 0.91, 0], [-0.96, 0.99, 0], [-0.91, 0.56, 0], '#6992af', 0.035))

  function stroke(points, color) {
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color }),
    )
    const far = line.clone()
    far.scale.z = -1
    whale.add(line, far)
  }
  for (let i = 0; i < 6; i++) {
    const pts = []
    for (let j = 0; j <= 32; j++) {
      const t = j / 32,
        p = surface(0.55 + 0.42 * t, -0.47 - 0.16 * i + Math.sin(t * Math.PI) * 0.12)
      p.z += 0.012
      pts.push(p)
    }
    stroke(pts, '#849fa9')
  }
  const jaw = []
  for (let j = 0; j <= 32; j++) {
    const t = j / 32,
      p = surface(0.77 + 0.225 * t, -0.2 + 0.22 * t)
    p.z += 0.016
    jaw.push(p)
  }
  stroke(jaw, '#385972')
  function eye(radius, color, x, y, z) {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 16, 12),
      new THREE.MeshBasicMaterial({ color }),
    )
    mesh.position.set(x, y, z)
    whale.add(mesh)
  }
  const eyePos = surface(0.735, 0.03)
  for (const side of [-1, 1]) {
    eye(0.083, '#adc3c5', eyePos.x, eyePos.y, side * (eyePos.z - 0.028))
    eye(0.063, '#102638', eyePos.x, eyePos.y, side * (eyePos.z + 0.016))
    eye(0.017, '#eefafd', eyePos.x + 0.017, eyePos.y + 0.023, side * (eyePos.z + 0.07))
  }
  const spray = blowholeSpray()
  whale.add(spray.drops)
  return {
    whale,
    animate(stroke, breathPhase) {
      spray.update(breathPhase)
      const positions = geometry.attributes.position
      for (let i = 0; i < positions.count; i += 64) {
        const x = vertices[i * 3],
          bend = THREE.MathUtils.smoothstep(-x, 0.55, 3.1)
        const offset = 0.36 * bend * Math.sin(stroke + x * 0.55)
        for (let j = i; j < i + 64; j++) positions.setY(j, vertices[j * 3 + 1] + offset)
      }
      positions.needsUpdate = true
      flukes.position.y = 0.17 + 0.36 * Math.sin(stroke - 3.06 * 0.55)
      flukes.rotation.x = 0.48 + 0.08 * Math.sin(stroke * 0.5)
      flukes.rotation.z = -0.21 * Math.cos(stroke - 1.68)
      fins.forEach((fin, i) => {
        fin.rotation.x = (i ? 1 : -1) * 0.12 * Math.sin(stroke * 0.5 + 0.6)
      })
    },
  }
}

export function swim(host) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
  renderer.setClearColor(0, 0)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
  const scene = new THREE.Scene(),
    camera = new THREE.OrthographicCamera(-8, 8, 5, -5, 0.1, 80)
  camera.position.z = 16
  scene.add(new THREE.HemisphereLight(0xe8f5ff, 0x527899, 2))
  const key = new THREE.DirectionalLight(0xe7f9ff, 2.3)
  key.position.set(2, 5, 4)
  scene.add(key)
  const { whale, animate } = humpback()
  scene.add(whale)
  // Perspective-spaced horizontal wave contours stretch beyond both viewport edges.
  const rows = 41,
    steps = 112
  const water = new THREE.BufferGeometry(),
    coords = new Float32Array(rows * steps * 3),
    colors = [],
    segments = []
  const horizon = new THREE.Color('#426078'),
    near = new THREE.Color('#5fb2c5')
  for (let r = 0; r < rows; r++) {
    const d = r / (rows - 1),
      c = horizon.clone().lerp(near, 0.25 + 0.65 * d)
    for (let j = 0; j < steps; j++) {
      colors.push(...c.toArray())
      if (j) segments.push(r * steps + j - 1, r * steps + j)
    }
  }
  const positions = new THREE.BufferAttribute(coords, 3).setUsage(THREE.DynamicDrawUsage)
  water.setAttribute('position', positions)
  water.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  water.setIndex(segments)
  const waves = new THREE.LineSegments(
    water,
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.76 }),
  )
  waves.frustumCulled = false
  scene.add(waves)
  let halfWidth = 8,
    halfHeight = 5,
    frame = 0,
    time = 0,
    last = 0,
    nextDraw = 0
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  function draw() {
    const t = time
    const k = Math.min(1.13, halfWidth * 0.21)
    const stroke = TAU * t / strokeSeconds
    // A tail downstroke adds forward speed; the following glide carries it through the turn.
    const course = TAU * t / lapSeconds + 0.034 * Math.sin(stroke - 1.68)
    const across = Math.sin(course), near = Math.cos(course)
    const radius = halfWidth * 0.49
    const depth = Math.min(radius * 0.72, 2.5)
    const heading = Math.atan2(depth * across, radius * near)
    whale.scale.setScalar(k * (0.88 + 0.12 * near))
    whale.position.set(
      radius * across + 0.48 * k * Math.cos(heading),
      k * (-0.39 + 0.45 * Math.cos(((t - 0.65) * TAU) / breathPeriod) + 0.38 * (1 - near)),
      depth * near - depth + 0.45,
    )
    whale.rotation.set(
      -0.26 + 0.09 * across,
      heading - 0.21,
      0.08 + 0.055 * Math.sin(stroke - 0.4),
    )
    animate(stroke, t % breathPeriod)
    for (let r = 0; r < rows; r++) {
      const d = r / (rows - 1),
        depth = 0.016 * d + 1.08 * d * d
      for (let j = 0; j < steps; j++) {
        const x = ((j / (steps - 1)) * 2 - 1) * halfWidth * 1.025
        const wake =
          Math.exp(-((x - whale.position.x) ** 2) / (2 * k * k) - (d - 0.3) ** 2 * 55) *
          Math.sin(40 * d - t * 1.35)
        const swell =
          wake + 0.78 * Math.sin(x * 0.8 + d * 8 - t * 0.68) + 0.4 * Math.sin(x * 1.53 - d * 12 + t * 0.44)
        positions.setXYZ(
          r * steps + j,
          x,
          halfHeight * (-depth + swell * (0.002 + 0.028 * d)),
          r < 13 ? -3 : 2.8 + d,
        )
      }
    }
    positions.needsUpdate = true
    renderer.render(scene, camera)
  }
  function tick(now) {
    frame = 0
    if (document.hidden || reduced.matches) return
    if (now + 0.5 >= nextDraw) {
      time += (now - last) / 1000
      last = now
      nextDraw = Math.max(nextDraw + 1000 / 30, now)
      draw()
    }
    frame = requestAnimationFrame(tick)
  }
  function sync() {
    cancelAnimationFrame(frame)
    frame = 0
    nextDraw = last = performance.now()
    if (!document.hidden && !renderer.getContext().isContextLost()) {
      draw()
      if (!reduced.matches) frame = requestAnimationFrame(tick)
    }
  }
  function resize() {
    const { width, height } = host.getBoundingClientRect()
    if (!width || !height) return
    halfHeight = 5
    halfWidth = (5 * width) / height
    Object.assign(camera, { left: -halfWidth, right: halfWidth, top: halfHeight, bottom: -halfHeight })
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
    sync()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  const canvas = renderer.domElement
  host.append(canvas)
  resize()
  host.dataset.rendered = ''
  function lost(event) {
    event.preventDefault()
    cancelAnimationFrame(frame)
    delete host.dataset.rendered
    canvas.hidden = true
  }
  function restored() {
    canvas.hidden = false
    host.dataset.rendered = ''
    resize()
  }
  canvas.addEventListener('webglcontextlost', lost)
  canvas.addEventListener('webglcontextrestored', restored)
  document.addEventListener('visibilitychange', sync)
  reduced.addEventListener('change', sync)
  return () => {
    cancelAnimationFrame(frame)
    observer.disconnect()
    document.removeEventListener('visibilitychange', sync)
    reduced.removeEventListener('change', sync)
    canvas.removeEventListener('webglcontextlost', lost)
    canvas.removeEventListener('webglcontextrestored', restored)
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) obj.dispose()
      obj.geometry?.dispose()
      obj.material?.dispose()
    })
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()
    delete host.dataset.rendered
  }
}
