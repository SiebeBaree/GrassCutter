import { CylinderGeometry, CanvasTexture, Group, Mesh, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace } from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { bake } from './bake'
import { mulberry32 } from './field'
import type { Assets } from './assets'
import { SIGN } from './layout'

const BOARD_W = 2.6
const BOARD_H = 1.625
const BOARD_BOTTOM = 0.62
const FONT = '"Avenir Next", "Futura", "Trebuchet MS", system-ui, sans-serif'

type SignText = { title: string; lines: string[]; footer?: string }

const WELCOME: SignText = {
  title: 'Welcome, gardener',
  lines: ['Cut every blade in this meadow.', 'Each one pays a bCoin.', 'Spend them at the farm shop.'],
  footer: 'WASD walk     Mouse look     Click cut     1-6 tools     E shop     Esc pause',
}

/** Sample a different strip of the timber along the length of each board, even across bevels. */
export function timber(w: number, h: number, d: number, material: MeshStandardMaterial, x: number, y: number, z: number, radius = 0.004) {
  const geo = new RoundedBoxGeometry(w, h, d, 1, radius)
  const { position: p, normal: n, uv } = geo.attributes
  const offset = x * 1.73 + y * 0.56 + z * 2.61
  const length = Math.max(w, h, d)
  for (let i = 0; i < p.count; i++) {
    const a = p.getX(i),
      b = p.getY(i),
      c = p.getZ(i)
    const along = length === w ? a : length === h ? b : c
    const across = length === w ? b + c : length === h ? a - c : a + b
    const end = Math.abs(length === w ? n.getX(i) : length === h ? n.getY(i) : n.getZ(i)) > 0.86
    uv.setXY(i, offset + across * 0.94, (end ? (length === h ? c : b) : along) * 0.62 - offset)
  }
  const plank = new Mesh(geo, material)
  plank.position.set(x, y, z)
  return plank
}

// The bolts on the lowest slat sit above the printed controls.
function boltHeight(row: number, planks: number) {
  return (row + (row === planks - 1 && planks > 2 ? 0.235 : 0.5)) / planks
}

export function drawWood(ctx: CanvasRenderingContext2D, w: number, h: number, planks: number, wood: HTMLImageElement) {
  const rng = mulberry32(73)
  ctx.save()
  const height = h / planks
  for (let p = 0; p < planks; p++) {
    ctx.save()
    ctx.translate(0, p * height)
    ctx.rotate(-Math.PI / 2)
    ctx.drawImage(wood, (p * 211) % 730, 0, 249, wood.height, -height, 0, height, w)
    ctx.restore()
    const shade = ctx.createLinearGradient(0, p * height, 0, (p + 1) * height)
    shade.addColorStop(0, 'rgba(25,11,4,0.68)')
    shade.addColorStop(0.06, 'rgba(65,30,7,0.35)')
    shade.addColorStop(0.62, 'rgba(54,27,9,0.37)')
    shade.addColorStop(1, 'rgba(44,23,9,0.44)')
    ctx.fillStyle = shade
    ctx.fillRect(0, p * height, w, height)
    // Rust washed down from the bolt heads.
    for (const x of [w * 0.058, w * 0.942]) {
      const y = boltHeight(p, planks) * h
      const stain = ctx.createRadialGradient(x, y, 0, x, y, w * 0.027)
      stain.addColorStop(0, 'rgba(29,13,6,0.75)')
      stain.addColorStop(0.55, 'rgba(78,36,9,0.27)')
      stain.addColorStop(1, 'rgba(62,27,8,0)')
      ctx.fillStyle = stain
      ctx.fillRect(x - w * 0.03, y - w * 0.03, w * 0.06, w * 0.06)
      ctx.fillStyle = 'rgba(73,31,9,0.07)'
      for (let i = 0; i < 32; i++) ctx.fillRect(x + (rng() - 0.5) * w * 0.022, y, w * 0.002, height * rng() * 0.43)
    }
  }
  ctx.restore()
}

/** Separate pieces share the same lettering texture so paint stays aligned across the joints. */
export function signPanel(w: number, h: number, count: number, front: MeshStandardMaterial, wood: MeshStandardMaterial, iron: MeshStandardMaterial) {
  const group = new Group()
  const washer = new CylinderGeometry(0.028, 0.028, 0.005, 16).rotateX(Math.PI / 2)
  const bolt = new CylinderGeometry(0.016, 0.016, 0.016, 6).rotateX(Math.PI / 2)
  for (let p = 0; p < count; p++) {
    const y = h * (0.5 - (p + 0.5) / count)
    const z = p % 2 ? 0 : -0.003
    const board = timber(w, h / count - 0.003, 0.064, wood, 0, y, z, 0.006)
    const face = new PlaneGeometry(w - 0.009, h / count - 0.009)
    const uv = face.getAttribute('uv')
    for (let i = 0; i < uv.count; i++) uv.setY(i, (uv.getY(i) + count - 1 - p) / count)
    const paint = new Mesh(face, front)
    paint.position.set(0, y, z + 0.0326)
    group.add(board, paint)
    for (const side of [-1, 1]) {
      const pin = new Mesh(bolt, iron)
      const ring = new Mesh(washer, iron)
      ring.position.set(side * w * 0.442, h * (0.5 - boltHeight(p, count)), z + 0.035)
      pin.position.set(ring.position.x, ring.position.y, z + 0.045)
      pin.rotation.z = p * 0.7 + side * 0.33
      group.add(pin, ring)
    }
  }
  return group
}

function fitFont(ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, maxWidth: number) {
  let s = size
  ctx.font = `${weight} ${s}px ${FONT}`
  while (ctx.measureText(text).width > maxWidth && s > 20) {
    s -= 4
    ctx.font = `${weight} ${s}px ${FONT}`
  }
}

function drawBoard(canvas: HTMLCanvasElement, wood: HTMLImageElement, text: SignText) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { width: w, height: h } = canvas
  drawWood(ctx, w, h, 4, wood)
  ctx.save()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = 'rgba(20, 8, 0, 0.55)'
  ctx.shadowOffsetX = 1
  ctx.shadowOffsetY = 2
  ctx.shadowBlur = 3
  ctx.fillStyle = '#f6e9c9'

  fitFont(ctx, text.title, 800, 168, w * 0.88)
  ctx.fillText(text.title, w / 2, h * 0.19)

  text.lines.forEach((line, i) => {
    fitFont(ctx, line, 600, 104, w * 0.9)
    ctx.fillText(line, w / 2, h * (0.42 + i * 0.135))
  })

  if (text.footer) {
    ctx.globalAlpha = 0.8
    fitFont(ctx, text.footer, 600, 58, w * 0.92)
    ctx.fillText(text.footer, w / 2, h * 0.88)
  }
  ctx.restore()
  // Let a little of the grain show through the old lettering.
  ctx.save()
  ctx.globalCompositeOperation = 'multiply'
  ctx.globalAlpha = 0.16
  ctx.rotate(-Math.PI / 2)
  ctx.drawImage(wood, -h, 0, h, w)
  ctx.restore()
}

/** A wooden sign with a painted message. Call showFinished() to repaint it once the field is cleared. */
export function createSign(maxAnisotropy: number, assets: Assets) {
  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 1280
  drawBoard(canvas, assets.wood.image, WELCOME)
  const face = new CanvasTexture(canvas)
  face.colorSpace = SRGBColorSpace
  face.anisotropy = maxAnisotropy

  const wood = new MeshStandardMaterial({ map: assets.wood, normalMap: assets.woodNormal, roughness: 0.85 })
  const painted = new MeshStandardMaterial({ map: face, bumpMap: face, bumpScale: 0.0014, roughness: 0.82 })
  const iron = new MeshStandardMaterial({ color: '#716049', map: assets.metal, metalness: 0.61, roughness: 0.54 })
  const zinc = new MeshStandardMaterial({ color: '#989788', map: assets.metal, metalness: 0.56, roughness: 0.64 })
  const framework = new Group()
  const board = signPanel(BOARD_W, BOARD_H, 4, painted, wood, iron)
  board.position.y = BOARD_BOTTOM + BOARD_H / 2
  framework.add(board)

  for (const x of [-1.149, 1.149]) {
    const brace = timber(0.085, 0.62, 0.067, wood, x * 0.85, 0.51, -0.082)
    brace.rotation.z = Math.sign(x) * 0.71
    framework.add(
      brace,
      timber(0.142, 2.38, 0.142, wood, x, 1.13, -0.105, 0.008),
      timber(0.158, 0.253, 0.158, iron, x, 0.118, -0.104),
      timber(0.165, 0.021, 0.165, zinc, x, 0.243, -0.104)
    )
  }
  const top = BOARD_BOTTOM + BOARD_H
  const overhang = timber(2.81, 0.092, 0.24, wood, 0, top + 0.044, -0.04, 0.009)
  const flashing = timber(2.84, 0.011, 0.263, zinc, 0, top + 0.096, -0.04)
  overhang.rotation.x = flashing.rotation.x = 0.09
  framework.add(overhang, flashing, timber(2.84, 0.031, 0.009, zinc, 0, top + 0.071, 0.091), timber(2.67, 0.046, 0.11, wood, 0, BOARD_BOTTOM - 0.018, -0.01))
  const group = bake(framework)
  group.position.set(SIGN.x, 0, SIGN.z)

  return {
    group,
    showFinished(time: string) {
      drawBoard(canvas, assets.wood.image, {
        title: 'Job done',
        lines: ['You cut every last blade.', `It took you ${time}.`, 'The meadow thanks you.'],
      })
      face.needsUpdate = true
    },
  }
}
