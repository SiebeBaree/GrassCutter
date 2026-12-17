import {
  CanvasTexture,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  DoubleSide,
  LatheGeometry,
  PlaneGeometry,
  PointLight,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  SRGBColorSpace,
  Vector3,
} from 'three'
import type { Assets } from './assets'
import { bake } from './bake'
import { mulberry32, type Vec2 } from './field'
import { FARMER, STALL } from './layout'
import { createMower, tube, engineGrey, hubMetal, cable } from './mower'
import { createRider } from './rider'
import { drawWood, timber, signPanel } from './sign'
import { createTrimmer } from './trimmer'
import { createHandTool } from './viewmodel'

// The farmer's stall: a market stand with the tools on show, and the farmer behind the counter who
// talks you into buying them. The stall is built in its own frame, front toward +z, then turned to
// face where you start.

const FONT = '"Avenir Next", "Futura", "Trebuchet MS", system-ui, sans-serif'
/** Characters per second as the farmer talks. */
const TALK_RATE = 32
/** Seconds a line stays up once fully said. */
const LINE_HOLD = 3.2
/** Seconds of quiet between lines. */
const LINE_GAP = 6
/** He only talks to you within this distance. */
const EARSHOT = 15

function canvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void, maxAnisotropy: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (ctx) draw(ctx)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = maxAnisotropy
  return texture
}

function turned(profile: [number, number][], segments: number) {
  return new LatheGeometry(
    profile.map(([r, y]) => new Vector2(r, y)),
    segments
  )
}

function shopPaint(maxAnisotropy: number, assets: Assets, time: { value: number }) {
  const rand = mulberry32(0x5711)
  const stripes = canvasTexture(
    1024,
    512,
    (ctx) => {
      for (let i = 0; i < 16; i++) {
        ctx.fillStyle = i % 2 ? '#cabea3' : '#9a3929'
        ctx.fillRect(i * 64, 0, 64, 512)
        ctx.fillStyle = 'rgba(24,16,6,0.28)'
        ctx.fillRect(i * 64, 0, 2, 512)
        ctx.fillStyle = 'rgba(255,244,218,0.37)'
        ctx.fillRect(i * 64 + 2, 0, 1, 512)
      }
      ctx.globalCompositeOperation = 'multiply'
      ctx.globalAlpha = 0.27
      ctx.drawImage(assets.metal.image, 0, 0, 1024, 512)
      ctx.globalCompositeOperation = 'source-over'
      for (let x = 0; x < 1024; x += 2) {
        ctx.fillStyle = `rgba(255,240,217,${rand() * 0.32})`
        ctx.fillRect(x, 0, 1, 512)
      }
      for (let y = 0; y < 512; y += 2) {
        ctx.fillStyle = `rgba(47,25,11,${0.04 + rand() * 0.16})`
        ctx.fillRect(0, y, 1024, 1)
      }
      for (let i = 0; i < 16; i++) {
        const fade = ctx.createLinearGradient(64 * i, 0, 64 * i + 64, 0)
        fade.addColorStop(0, 'rgba(39,20,7,0.46)')
        fade.addColorStop(0.13, 'rgba(75,34,11,0)')
        fade.addColorStop(0.75, 'rgba(81,44,21,0.03)')
        fade.addColorStop(1, 'rgba(52,30,7,0.29)')
        ctx.fillStyle = fade
        ctx.fillRect(i * 64, 0, 64, 512)
      }
      ctx.fillStyle = 'rgba(28,16,10,0.32)'
      ctx.fillRect(0, 475, 1024, 8)
      ctx.fillStyle = '#c9ae80'
      for (let x = 0; x < 1024; x += 4) ctx.fillRect(x, 479, 2, 2)
    },
    maxAnisotropy
  )
  const canvas = new MeshStandardMaterial({ map: stripes, bumpMap: stripes, bumpScale: 0.00052, roughness: 0.96, side: DoubleSide })
  // Only the loose hem moves. The sewn edge of the roof stays on the cross beam.
  canvas.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time
    shader.vertexShader =
      'uniform float uTime;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        float hem=1.0-smoothstep(2.03,2.24,position.y);
        float wind=sin(position.x*3.1+uTime*2.7)+0.4*sin(position.x*8.6-uTime*3.1);
        transformed.z+=hem*0.016*wind;
        transformed.y+=hem*0.004*abs(wind);
      `
      )
  }
  const board = new MeshStandardMaterial({
    map: canvasTexture(
      1024,
      256,
      (ctx) => {
        drawWood(ctx, 1024, 256, 1, assets.wood.image)
        ctx.fillStyle = '#f6e9c9'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.shadowColor = 'rgba(20, 8, 0, 0.55)'
        ctx.shadowOffsetY = 4
        ctx.shadowBlur = 6
        ctx.font = `800 150px ${FONT}`
        ctx.fillText('Farm Shop', 512, 136)
      },
      maxAnisotropy
    ),
    roughness: 0.8,
  })
  board.bumpMap = board.map
  board.bumpScale = 0.0014
  const chalk = new MeshStandardMaterial({
    map: canvasTexture(
      512,
      640,
      (ctx) => {
        ctx.fillStyle = '#17221e'
        ctx.fillRect(0, 0, 512, 640)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.05)'
        for (let i = 0; i < 9000; i++) ctx.fillRect(rand() * 512, rand() * 640, rand() * 39, 1)
        ctx.globalCompositeOperation = 'multiply'
        ctx.globalAlpha = 0.43
        ctx.drawImage(assets.metal.image, 0, 0, 512, 640)
        ctx.globalAlpha = 1
        ctx.globalCompositeOperation = 'source-over'
        ctx.fillStyle = '#f4f1e8'
        ctx.textAlign = 'center'
        ctx.font = `700 86px ${FONT}`
        ctx.fillText('Robots', 256, 190)
        ctx.fillText('in stock', 256, 300)
        ctx.font = `600 54px ${FONT}`
        ctx.fillStyle = '#ffd36b'
        ctx.fillText('they mow,', 256, 440)
        ctx.fillText('you relax', 256, 510)
      },
      maxAnisotropy
    ),
    roughness: 0.95,
  })

  return { canvas, chalk, board }
}

/** The stand itself plus everything on show, baked into a few draw calls. */
function buildStall(maxAnisotropy: number, assets: Assets, time: { value: number }) {
  const wood = new MeshStandardMaterial({ map: assets.wood, normalMap: assets.woodNormal, roughness: 0.85 })
  const darkWood = new MeshStandardMaterial({ map: assets.wood, normalMap: assets.woodNormal, roughness: 0.9, color: '#8a7766' })
  const trim = new MeshStandardMaterial({ color: '#789580', map: assets.wood, normalMap: assets.woodNormal, roughness: 0.79 })
  const iron = new MeshStandardMaterial({ color: '#615246', metalness: 0.67, roughness: 0.64, map: assets.metal })
  const zinc = new MeshStandardMaterial({ color: '#a5aaac', metalness: 0.72, roughness: 0.41, map: assets.metal, side: DoubleSide })
  const rand = mulberry32(0x6528)
  const { canvas, chalk, board } = shopPaint(maxAnisotropy, assets, time)
  const stall = new Group()
  // A soft contact patch at each prop survives the low-resolution shadows on phones.
  const contact = new MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    map: canvasTexture(
      64,
      64,
      (ctx) => {
        const fade = ctx.createRadialGradient(32, 32, 1, 32, 32, 31)
        fade.addColorStop(0, 'rgba(16,8,2,0.82)')
        fade.addColorStop(0.5, 'rgba(16,8,2,0.38)')
        fade.addColorStop(1, 'rgba(16,8,2,0)')
        ctx.fillStyle = fade
        ctx.fillRect(0, 0, 64, 64)
      },
      1
    ),
  })
  function shadow(x: number, y: number, z: number, w: number, d: number) {
    const patch = new Mesh(new PlaneGeometry(w, d).rotateX(-Math.PI / 2), contact)
    patch.position.set(x, y + 0.002, z)
    stall.add(patch)
  }
  shadow(-1.16, 0, 1.155, 1.05, 0.867)
  shadow(1.23, 0, 1.175, 0.842, 0.842)
  shadow(1.22, 1.044, 0.378, 0.668, 0.427)
  shadow(-0.35, 0, 1.449, 1.22, 0.791)
  // Weatherboard cladding on a timber frame. Bolts, tie plates and a sill keep the joints visible.
  const nail = new CylinderGeometry(0.01, 0.01, 0.009, 6).rotateX(Math.PI / 2)
  function pin(x: number, y: number, z: number, scale = 1) {
    const bolt = new Mesh(nail, iron)
    bolt.position.set(x, y, z)
    bolt.rotation.z = rand()
    bolt.scale.setScalar(scale)
    stall.add(bolt)
  }
  stall.add(timber(3.19, 0.943, 0.58, darkWood, 0, 0.467, 0.45))
  for (let n = 0; n < 4; n++) {
    const plank = timber(3.41, 0.082, 0.213, darkWood, 0, 1.003, 0.098 + n * 0.215, 0.008)
    stall.add(plank)
  }
  for (let i = 0; i < 19; i++) {
    const x = (i - 9) * 0.168
    const z = 0.756 + rand() * 0.006
    stall.add(timber(0.164, 0.887, 0.047, wood, x, 0.49, z))
    for (const y of [0.193, 0.798]) pin(x, y, z + 0.026)
  }
  for (const y of [0.099, 0.898]) {
    stall.add(timber(3.217, 0.126, 0.061, trim, 0, y, 0.81))
    for (let i = -3; i <= 3; i++) pin(i * 0.454, y, 0.842, 1.34)
  }
  for (const side of [-1, 1]) {
    const x = 1.6 * side
    const brace = timber(0.082, 0.64, 0.075, wood, side * 1.422, 2.084, 0.8)
    brace.rotation.z = side * 0.76
    const strut = timber(0.1, 0.09, 2.09, wood, x, 2.412, 0.12)
    strut.rotation.x = 0.17
    stall.add(
      brace,
      strut,
      timber(0.13, 2.32, 0.13, trim, x, 1.16, 0.8, 0.007),
      timber(0.112, 2.553, 0.11, trim, x, 1.276, -0.78),
      timber(0.092, 2.334, 0.08, darkWood, side * 0.684, 1.16, -0.82),
      timber(0.154, 0.225, 0.154, iron, x, 0.113, 0.8),
      timber(0.145, 0.114, 0.14, iron, x, 0.898, 0.8),
      timber(0.154, 0.15, 0.047, iron, x, 2.167, 0.858),
      timber(0.084, 0.739, 0.062, trim, side * 0.541, 0.492, 0.804)
    )
    for (const y of [0.08, 0.168, 0.888, 2.121, 2.216]) pin(x, y, y > 2 ? 0.884 : 0.878, 1.45)
    // Slatted wings and return along the sides leave the view through to the meadow.
    for (let k = 0; k < 12; k++) {
      const slat = timber(0.962, 0.182, 0.044, wood, side * 1.116, 0.16 + k * 0.192, -0.882)
      slat.rotation.x = -0.08
      stall.add(slat)
    }
    for (let k = 0; k < 5; k++) stall.add(timber(0.052, 0.165, 1.448, wood, side * 1.597, 0.163 + k * 0.177, 0.01))
    stall.add(timber(0.078, 0.067, 1.49, trim, side * 1.599, 1, 0.014))
    const support = timber(0.071, 0.419, 0.047, trim, side * 1.31, 1.03, -0.636)
    support.rotation.x = 0.77
    stall.add(support)
  }
  stall.add(
    timber(3.355, 0.123, 0.098, trim, 0, 2.259, 0.825),
    timber(3.352, 0.133, 0.115, darkWood, 0, 2.46, -0.78),
    timber(3.255, 0.056, 0.348, darkWood, 0, 1.15, -0.667),
    timber(3.285, 0.07, 0.036, wood, 0, 1.17, -0.507)
  )
  // Three narrow battens follow the pitch of the striped canvas.
  for (const x of [-0.86, 0, 0.86]) {
    const batten = timber(0.06, 0.069, 2.092, wood, x, 2.407, 0.116)
    batten.rotation.x = 0.17
    stall.add(batten)
  }
  // Fabric hangs lower between the rafters. The valance folds at each stitched seam.
  const roof = new PlaneGeometry(3.7, 2.12, 160, 14).rotateX(-Math.PI / 2)
  const flap = new PlaneGeometry(3.7, 0.214, 160, 6)
  for (const panel of [roof, flap]) {
    const v = panel.getAttribute('position')
    const uv = panel.getAttribute('uv')
    for (let n = 0; n < v.count; n++) {
      const u = uv.getX(n)
      const t = 1 - uv.getY(n)
      const folds = Math.sin(u * 16 * Math.PI)
      const sag = 0.032 * Math.sin(u * 4 * Math.PI) ** 2
      if (panel === roof) v.setY(n, 2.66 - t * 0.36 - sag - 0.037 * Math.sin(t * Math.PI) + 0.009 * folds * folds)
      else {
        v.setY(n, 2.3 - 0.174 * t - sag - 0.075 * t * folds * folds + 0.009 * folds * folds)
        v.setZ(n, 1.18 + t * (0.014 + 0.026 * Math.sin(32 * Math.PI * u)) + Math.sin(t * 7 + u * 50) * 0.005)
      }
    }
    panel.computeVertexNormals()
    const cover = new Mesh(panel, canvas)
    if (panel === roof) cover.position.z = 0.12
    stall.add(cover)
  }
  // The posts for the painted board sit on a cross rail below the roof.
  const sign = signPanel(2.2, 0.55, 1, board, wood, iron)
  sign.position.set(0, 2.95, -0.1)
  stall.add(
    sign,
    timber(2.32, 0.075, 0.185, trim, 0, 3.257, -0.106),
    timber(2.35, 0.02, 0.206, zinc, 0, 3.299, -0.103),
    timber(2.259, 0.044, 0.113, trim, 0, 2.658, -0.091),
    timber(2.12, 0.09, 0.082, darkWood, 0, 2.375, -0.174)
  )
  for (const x of [-0.972, 0.972]) {
    stall.add(timber(0.102, 0.867, 0.085, darkWood, x, 2.79, -0.18))
    const diagonal = timber(0.048, 0.52, 0.046, iron, x, 2.678, -0.38)
    diagonal.rotation.x = 0.83
    stall.add(diagonal)
  }
  function crate(x: number, y: number, z: number, angle: number, size: number) {
    const bin = new Group()
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) bin.add(timber(0.038, 0.34, 0.038, darkWood, side * 0.239, 0.17, end * 0.184))
      for (let k = 0; k < 3; k++) {
        bin.add(timber(0.54, 0.09, 0.021, wood, 0, k * 0.112 + 0.055, side * 0.211, 0.003))
        bin.add(timber(0.021, 0.09, 0.404, wood, side * 0.265, k * 0.112 + 0.055, 0, 0.003))
      }
    }
    bin.add(timber(0.52, 0.023, 0.4, darkWood, 0, 0.022, 0))
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const head = new Mesh(nail, iron)
        head.position.set(side * 0.238, 0.056 + i * 0.112, 0.222)
        bin.add(head)
      }
    }
    bin.scale.setScalar(size)
    bin.position.set(x, y, z)
    bin.rotation.y = angle
    stall.add(bin)
    return bin
  }
  crate(-1.16, 0, 1.155, -0.07, 1)
  const fruit = crate(-1.11, 0.338, 1.17, 0.18, 0.88)

  // Heirloom apples, tucked into the upper crate at different angles.
  const skins = ['#962012', '#ba4621', '#89942c'].map(
    (color) => new MeshStandardMaterial({ color, roughness: 0.42, bumpMap: assets.metal, bumpScale: 0.00011 })
  )
  const apple = turned(
    [
      [0, -0.036],
      [0.021, -0.042],
      [0.038, -0.027],
      [0.047, 0.006],
      [0.045, 0.029],
      [0.031, 0.042],
      [0.016, 0.043],
      [0, 0.029],
    ],
    12
  )
  fruit.add(timber(0.5, 0.19, 0.37, darkWood, 0, 0.161, 0))
  for (let i = 0; i < 32; i++) {
    const tier = i < 20 ? 0 : 1
    const piece = new Mesh(apple, skins[Math.floor(rand() * 3)])
    const col = tier ? (i - 20) % 4 : i % 5
    const row = tier ? Math.floor((i - 20) / 4) : Math.floor(i / 5)
    piece.position.set((col - 2 + tier * 0.5) * 0.097, 0.29 + 0.071 * tier + rand() * 0.016, (row - 1.5 + tier * 0.5) * 0.096)
    piece.rotation.set(rand() - 0.5, rand(), rand() - 0.5)
    piece.scale.setScalar(0.9 + rand() * 0.24)
    piece.add(tube(new Vector3(0, 0.028, 0), new Vector3(0.01, 0.056, 0), 0.0025, darkWood))
    fruit.add(piece)
  }
  const barrel = new Group()
  const profile = [
    [0.217, 0],
    [0.236, 0.084],
    [0.253, 0.19],
    [0.263, 0.335],
    [0.253, 0.486],
    [0.236, 0.582],
    [0.219, 0.66],
    [0.201, 0.659],
    [0.201, 0.619],
  ].map(([r, y]) => new Vector2(r, y))
  // Each stave has its own strip of grain. The barrel head is recessed below the upper hoop.
  for (let n = 0; n < 24; n++) {
    const geo = new LatheGeometry(profile, 2, (n * Math.PI) / 12, 0.257)
    const uv = geo.attributes.uv
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.059 + rand() * 0.001 + n * 0.077, uv.getY(i) * 0.62 + 0.021 * n)
    barrel.add(new Mesh(geo, wood))
  }
  barrel.position.set(1.23, 0, 1.175)
  const lid = new Mesh(new CylinderGeometry(0.217, 0.217, 0.058, 40), darkWood)
  lid.position.y = 0.595
  barrel.add(lid)
  for (const [low, high, y] of [
    [0.222, 0.231, 0.041],
    [0.247, 0.254, 0.162],
    [0.254, 0.247, 0.507],
    [0.231, 0.224, 0.623],
  ]) {
    const hoop = new Mesh(new CylinderGeometry(high + 0.004, low + 0.004, 0.039, 48, 1, true), iron)
    hoop.position.y = y
    barrel.add(hoop)
    for (let j = 0; j < 8; j++) {
      const cap = new Mesh(nail, zinc)
      const a = (j * Math.PI) / 4 + 0.25
      cap.position.set((Math.sin(a) * (high + low + 0.011)) / 2, y, (Math.cos(a) * (high + low + 0.011)) / 2)
      cap.rotation.y = a
      barrel.add(cap)
    }
  }
  stall.add(barrel)
  // Turned pots and a loop of old rope on the back of the stall.
  const twine = new MeshStandardMaterial({ color: '#b48a51', map: assets.metal, roughness: 0.96 })
  const clay = new MeshStandardMaterial({ color: '#c66a3a', map: assets.metal, bumpMap: assets.metal, bumpScale: 0.0015, roughness: 0.91, side: DoubleSide })
  const terracotta = turned(
    [
      [0.068, 0],
      [0.076, 0.003],
      [0.104, 0.133],
      [0.115, 0.135],
      [0.119, 0.168],
      [0.115, 0.173],
      [0.103, 0.173],
      [0.097, 0.166],
      [0.069, 0.013],
      [0, 0.013],
    ],
    24
  )
  for (let i = 0; i < 6; i++) {
    const rope = new Mesh(new TorusGeometry(0.123 + i * 0.003, 0.01, 6, 32), twine)
    rope.scale.y = 1.34
    rope.position.set(-1.22 + rand() * 0.022, 1.813, -0.835 + i * 0.017)
    rope.rotation.z = rand() * 0.25
    const pot = new Mesh(terracotta, clay)
    pot.position.set(-0.88 - Math.floor(i / 3) * 0.39, 1.18 + 0.049 * (i % 3), -0.64)
    stall.add(rope, pot)
  }
  stall.add(
    tube(new Vector3(-1.22, 1.998, -0.865), new Vector3(-1.22, 1.998, -0.722), 0.019, iron),
    cable(
      [
        [-1.28, 1.65, -0.794],
        [-1.125, 1.79, -0.731],
        [-1.015, 1.773, -0.721],
        [-1.011, 1.538, -0.69],
      ],
      0.009,
      twine
    )
  )
  // Leaves arch down outside the rims. The flowers each turn toward a slightly different patch of sky.
  const greens = new MeshStandardMaterial({ color: '#4d731e', roughness: 0.82, side: DoubleSide })
  const petals = [new MeshStandardMaterial({ color: '#eb525d', side: DoubleSide }), new MeshStandardMaterial({ color: '#f0a429', side: DoubleSide })]
  const leaf = new PlaneGeometry(1, 1, 2, 6)
  const pv = leaf.getAttribute('position')
  for (let i = 0; i < pv.count; i++) {
    const t = leaf.getAttribute('uv').getY(i)
    const x = pv.getX(i)
    pv.setXYZ(i, x * Math.sin(Math.PI * t) ** 0.7, 0.41 * Math.sin(t * Math.PI) - Math.abs(x) * 0.13, t)
  }
  leaf.computeVertexNormals()
  const daisy = new SphereGeometry(0.011, 7, 5)
  for (let i = 0; i < 2; i++) {
    const x = -1.333 + i * 0.255
    const pot = new Mesh(terracotta, clay)
    const soil = new Mesh(new CylinderGeometry(0.102, 0.099, 0.02, 20), darkWood)
    pot.position.set(x, 1.044, 0.627)
    soil.position.set(x, 1.195, 0.627)
    stall.add(pot, soil)
    shadow(x, 1.044, 0.627, 0.348, 0.348)
    for (let n = 0; n < 19; n++) {
      const a = n * 2.4
      const start = new Vector3(x + 0.041 * Math.sin(a), 1.205, 0.627 + 0.041 * Math.cos(a))
      const sprig = new Mesh(leaf, greens)
      sprig.position.copy(start)
      sprig.scale.set(0.046 + rand() * 0.04, 0.12 + rand() * 0.09, 0.086 + rand() * 0.101)
      sprig.rotation.set(rand() * 0.95 - 0.69, a, rand() * 0.46, 'YXZ')
      stall.add(sprig)
      if (n > 8) continue
      const flower = new Mesh(daisy, petals[1])
      flower.position.set(x + Math.sin(a) * n * 0.017, 1.356 + rand() * 0.099, 0.627 + Math.cos(a) * n * 0.017)
      flower.rotation.set(0.58 + rand() * 0.81, Math.sin(a) * 1.44, rand() * 0.38, 'YXZ')
      for (let j = 0; j < 9; j++) {
        const petal = new Mesh(leaf, petals[i])
        petal.scale.set(0.023, 0.021, 0.031 + rand() * 0.01)
        petal.rotation.set(-0.177, (j * Math.PI * 2) / 9, 0, 'YXZ')
        flower.add(petal)
      }
      stall.add(flower, tube(start, flower.position, 0.0026, greens))
    }
  }
  // Galvanised can with rolled rims, handle and a flared rose.
  const can = new Group()
  const body = turned(
    [
      [0.133, 0],
      [0.143, 0.004],
      [0.143, 0.019],
      [0.138, 0.022],
      [0.149, 0.201],
      [0.155, 0.209],
      [0.155, 0.226],
      [0.148, 0.233],
      [0.14, 0.229],
      [0.135, 0.014],
      [0, 0.014],
    ],
    32
  )
  const spout = tube(new Vector3(-0.102, 0.051, 0), new Vector3(-0.347, 0.267, 0), 0.021, zinc)
  const rose = new Mesh(new CylinderGeometry(0.061, 0.023, 0.059, 24), zinc)
  rose.position.set(-0.361, 0.281, 0)
  rose.rotation.z = 0.85
  can.add(
    new Mesh(body, zinc),
    spout,
    rose,
    tube(new Vector3(-0.114, 0.2, 0), new Vector3(-0.269, 0.181, 0), 0.004, zinc),
    cable(
      [
        [0.116, 0.038, 0],
        [0.214, 0.087, 0],
        [0.21, 0.215, 0],
        [0.142, 0.219, 0],
      ],
      0.013,
      zinc
    ),
    cable(
      [
        [-0.113, 0.21, 0],
        [-0.125, 0.314, 0],
        [-0.051, 0.369, 0],
        [0.083, 0.36, 0],
        [0.124, 0.221, 0],
      ],
      0.013,
      zinc
    )
  )
  // Raised rolling beads on the cylinder and rose.
  for (const y of [0.053, 0.083, 0.153, 0.181]) {
    const bead = new Mesh(new TorusGeometry(0.138 + y * 0.058, 0.0028, 5, 28), zinc)
    bead.rotation.x = Math.PI / 2
    bead.position.y = y
    can.add(bead)
  }
  can.position.set(1.218, 0.624, 1.182)
  can.rotation.y = -0.38
  stall.add(can)
  // Two shelves of preserves behind the farmer.
  const preserves = turned(
    [
      [0.062, 0],
      [0.07, 0.012],
      [0.07, 0.154],
      [0.068, 0.165],
      [0.054, 0.177],
      [0.053, 0.199],
    ],
    16
  )
  const label = new MeshStandardMaterial({ color: '#e4cb98', roughness: 0.87, map: assets.metal })
  stall.add(timber(0.93, 0.055, 0.257, wood, 1.113, 1.605, -0.692))
  for (const x of [0.723, 1.49]) {
    const brace = timber(0.022, 0.259, 0.026, iron, x, 1.496, -0.738)
    brace.rotation.x = 0.863
    stall.add(brace)
  }
  for (let i = 0; i < 9; i++) {
    const shelf = i < 5
    const jar = new Mesh(preserves, skins[(i + (shelf ? 1 : 0)) % 3])
    const paper = new Mesh(new CylinderGeometry(0.072, 0.072, 0.063, 16, 1, true, 0, 2.1), label)
    paper.position.y = 0.095
    paper.rotation.y = -1.04 + rand() * 0.67
    const lid = new Mesh(new CylinderGeometry(0.059, 0.059, 0.023, 16), zinc)
    lid.position.y = 0.198
    jar.add(paper, lid)
    jar.position.set(0.81 + (shelf ? i * 0.153 : (i - 5) * 0.195), shelf ? 1.18 : 1.632, -0.689 + rand() * 0.031)
    jar.scale.y = 0.76 + rand() * 0.46
    stall.add(jar)
    shadow(jar.position.x, jar.position.y, jar.position.z, 0.224, 0.224)
  }
  // Cash tin, rolled rim and a folded bail handle.
  stall.add(
    timber(0.394, 0.126, 0.24, engineGrey, 1.203, 1.109, 0.374, 0.017),
    timber(0.401, 0.038, 0.245, iron, 1.203, 1.178, 0.374, 0.01),
    timber(0.056, 0.053, 0.012, hubMetal, 1.203, 1.147, 0.499, 0.005),
    cable(
      [
        [1.131, 1.192, 0.386],
        [1.13, 1.222, 0.416],
        [1.269, 1.222, 0.416],
        [1.269, 1.192, 0.386],
      ],
      0.006,
      hubMetal
    )
  )
  pin(1.203, 1.143, 0.508, 0.61)
  for (const x of [1.046, 1.358]) stall.add(timber(0.017, 0.115, 0.007, zinc, x, 1.104, 0.497))
  // Folding easel with a chalk ledge and metal feet.
  const easel = new Group()
  easel.position.set(-0.35, 0.62, 1.55)
  easel.rotation.x = -0.18
  const face = new Mesh(new PlaneGeometry(0.614, 0.767), chalk)
  face.position.z = 0.016
  easel.add(face, timber(0.62, 0.78, 0.03, darkWood, 0, 0, 0))
  for (const side of [-1, 1]) {
    const foot = timber(0.041, 1.076, 0.052, wood, side * 0.306, -0.092, -0.23)
    foot.rotation.x = 0.43
    easel.add(
      foot,
      timber(0.052, 1.066, 0.055, wood, side * 0.327, -0.115, 0.006),
      timber(0.606, 0.052, 0.055, wood, 0, side * 0.405, 0.006),
      timber(0.054, 0.064, 0.065, iron, side * 0.327, -0.611, 0.006)
    )
  }
  easel.add(timber(0.672, 0.025, 0.084, wood, 0, -0.414, 0.036))
  easel.add(tube(new Vector3(-0.197, -0.394, 0.052), new Vector3(-0.116, -0.394, 0.051), 0.008, label))
  stall.add(easel)
  // On show: scissors and a sickle on the counter, a trimmer leaning on it, two mowers parked beside.
  for (const [id, x, turn] of [
    ['scissors', -0.7, 0.4],
    ['sickle', 0.55, -0.5],
  ] as const) {
    const tool = createHandTool(id)
    tool.holder.scale.setScalar(1.6)
    tool.holder.position.set(x, 1.07, 0.38)
    tool.holder.rotation.set(0, turn, 0)
    stall.add(tool.holder)
  }
  const trimmer = createTrimmer()
  trimmer.show(true)
  // Leaning on the front post.
  trimmer.update(1.95, 1.25, new Vector3(1.66, 1.5, 0.92), 0, 0, 0)
  stall.add(trimmer.group)
  const mower = createMower()
  mower.show(true, -Infinity)
  mower.update({ x: -2.55, z: 0.75 - 1.4, yaw: Math.PI }, 0, false)
  mower.group.scale.x = 0.65
  mower.group.rotation.y += 0.56
  stall.add(mower.group)
  const rider = createRider(assets.tractor)
  rider.show(true)
  rider.update({ x: 3.1, z: -0.3, yaw: Math.PI + 0.25 }, 0, false, 0)
  stall.add(rider.group)

  return bake(stall)
}

function buildFarmer(assets: Assets) {
  const group = new Group()
  const body = assets.farmer.scene
  body.position.y = 0.952
  group.add(body)
  const head = body.getObjectByName('Head')
  const shoulder = body.getObjectByName('Shoulder')
  const elbow = body.getObjectByName('Elbow')
  if (!head || !shoulder || !elbow) throw new Error('Missing farmer joints')
  return { group, head, shoulder, elbow, body }
}

function shopLights(group: Group) {
  const lantern = new PointLight('#ffbb71', 0, 5)
  lantern.position.set(0.84, 1.86, 0.28)
  const bulb = new MeshStandardMaterial({ color: '#fff3df', emissive: '#ffbc6c' })
  const lights = new Group()
  const glass = new Mesh(new SphereGeometry(0.04, 16, 10), bulb)
  glass.position.set(0.84, 1.931, 0.28)
  const shade = new Mesh(
    turned(
      [
        [0.148, 0],
        [0.148, 0.009],
        [0.125, 0.013],
        [0.051, 0.059],
        [0.043, 0.077],
        [0.016, 0.085],
      ],
      24
    ),
    engineGrey
  )
  shade.position.set(0.84, 1.967, 0.28)
  lights.add(glass, shade, tube(new Vector3(0.84, 1.951, 0.28), new Vector3(0.84, 2.38, 0.28), 0.011, engineGrey))
  // A sagging cable hangs from the rafters. The nearby lamps share a single warm pool of light.
  const fill = new PointLight('#ffc080', 0, 4)
  fill.position.set(-0.67, 1.794, 1.726)
  const cord: [number, number, number][] = []
  const globe = new SphereGeometry(0.027, 12, 8).scale(1, 1.2, 1)
  for (let i = 0; i <= 10; i++) {
    const x = (i - 5) * 0.318
    const y = 2.225 - 0.2 * Math.sin((i * Math.PI) / 10) - 0.02 * Math.sin(i * 1.387)
    cord.push([x, y, i === 0 || i === 10 ? 0.835 : 0.92])
    if (i === 0 || i === 10) continue
    const lamp = new Mesh(globe, bulb)
    lamp.position.set(x, y - 0.071, 0.92)
    lights.add(lamp, tube(new Vector3(x, y, 0.92), new Vector3(x, y - 0.047, 0.92), 0.016, engineGrey))
  }
  lights.add(cable(cord, 0.005, engineGrey))
  group.add(lantern, fill, bake(lights))
  return { lantern, fill, bulb }
}

export type Speech = { text: string; shown: string; blip: boolean }

/**
 * The stall and the farmer. `pitch` writes his next line when he has something to say to you.
 * update() returns what he's saying right now, for the speech bubble.
 */
export function createShop(maxAnisotropy: number, assets: Assets) {
  const group = new Group()
  const awningTime = { value: 0 }
  group.add(buildStall(maxAnisotropy, assets, awningTime))
  const farmer = buildFarmer(assets)
  farmer.group.position.set(0, 0, -0.45)
  group.add(farmer.group)
  const { lantern, fill, bulb } = shopLights(group)
  group.position.set(STALL.x, 0, STALL.z)
  group.rotation.y = STALL.yaw

  let line: { text: string; at: number } | null = null
  let quietUntil = 2
  let waveAt = -Infinity
  let inEarshot = false
  let lastShown = 0
  const headWorld = new Vector3()

  return {
    group,
    setDaylight(day: number) {
      lantern.intensity = 0.29 + 2.08 * (1 - day) ** 2
      fill.intensity = 0.17 + 3.08 * (1 - day) ** 2
      bulb.emissiveIntensity = 0.105 + 3.54 * (1 - day) ** 2
    },
    /** Has him say `text` right away, over whatever he was saying. */
    say(text: string, time: number) {
      line = { text, at: time }
      lastShown = 0
      quietUntil = time + text.length / TALK_RATE + LINE_HOLD + LINE_GAP
    },
    /** World position just above his hat, for the speech bubble. */
    bubbleAnchor() {
      return farmer.head.localToWorld(headWorld.set(0, 0.5, 0))
    },
    /**
     * Turns him toward you, waves when you arrive and keeps him talking while you're near and in the
     * game (`listening`). `pitch` is asked for a new line whenever he's ready to speak.
     */
    update(time: number, player: Vec2, listening: boolean, pitch: (first: boolean) => string): Speech | null {
      awningTime.value = time
      const dx = player.x - FARMER.x
      const dz = player.z - FARMER.z
      const distance = Math.hypot(dx, dz)
      const inRange = distance < EARSHOT
      const near = listening && inRange
      if (near && !inEarshot) {
        waveAt = time
        if (time >= quietUntil - LINE_GAP) this.say(pitch(true), time)
      }
      inEarshot = near
      if (near && time >= quietUntil) this.say(pitch(false), time)

      // Look at you, turning the head first and the body a little.
      const look = inRange ? Math.atan2(dx, dz) - STALL.yaw : 0
      const turn = Math.max(-1.1, Math.min(1.1, Math.atan2(Math.sin(look), Math.cos(look))))
      farmer.head.rotation.y += (turn * 0.7 - farmer.head.rotation.y) * 0.08
      farmer.group.rotation.y += (turn * 0.3 - farmer.group.rotation.y) * 0.05
      farmer.body.scale.y = 1 + Math.sin(time * 1.6) * 0.008
      // A wave as you walk up.
      const wave = Math.min(2.2, time - waveAt)
      const amount = Math.max(0, Math.min(1, wave * 2.8, (2.2 - wave) * 2.8))
      farmer.shoulder.rotation.z = amount * 0.94
      farmer.shoulder.rotation.x = -amount * 0.38
      farmer.elbow.rotation.z = (1.55 + Math.sin(wave * 11) * 0.3) * amount

      if (!line) return null
      const age = time - line.at
      const count = Math.min(line.text.length, Math.floor(age * TALK_RATE))
      if (!near || age > line.text.length / TALK_RATE + LINE_HOLD) {
        line = null
        return null
      }
      // Nod along while talking.
      farmer.head.rotation.x = 0.04 + (count < line.text.length ? Math.sin(time * 18) * 0.03 : 0)
      const shown = line.text.slice(0, count)
      // A voice blip every few letters.
      const blip = count < line.text.length && Math.floor(count / 3) !== Math.floor(lastShown / 3)
      lastShown = count
      return { text: line.text, shown, blip }
    },
  }
}

export type Shop = ReturnType<typeof createShop>
