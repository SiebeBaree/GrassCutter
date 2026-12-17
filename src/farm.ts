import {
  BoxGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  TorusGeometry,
  RingGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  TubeGeometry,
  Vector3,
} from 'three'
import type { Assets } from './assets'
import { bake, castShadows } from './bake'
import { mulberry32 } from './field'
import { lightUniforms } from './light'

/** One clearing shared by the forest, the terrain and the outbuildings. */
export const FARM = { x: 38, z: -153 }

export function createFarm(assets: Assets) {
  const rand = mulberry32(9131)
  const parts = new Group()
  const timber = (color: string) => new MeshStandardMaterial({ color, map: assets.wood, normalMap: assets.woodNormal })
  const siding = ['#903c28', '#843628', '#923f31', '#a34a34'].map(timber)
  const oak = timber('#675341')
  const lime = timber('#eee5ce')
  const iron = new MeshStandardMaterial({ color: '#544b43', metalness: 0.65, roughness: 0.67, map: assets.metal })
  const zinc = new MeshStandardMaterial({ color: '#95918a', metalness: 0.65, roughness: 0.67, map: assets.metal })
  const shadow = new MeshStandardMaterial({ color: '#221e1a' })
  const glass = new MeshStandardMaterial({ color: '#1d272b', metalness: 0.54, roughness: 0.15 })
  const litWindow = glass.clone()
  litWindow.emissive.set('#ff9f4b')
  litWindow.onBeforeRender = () => {
    litWindow.emissiveIntensity = 0.53 * (1 - lightUniforms.uDaylight.value) ** 2
  }
  const stone = new MeshStandardMaterial({ color: '#918476', map: assets.path, normalMap: assets.pathNormal })
  function box(mat: MeshStandardMaterial, x: number, y: number, z: number, w: number, h: number, d: number) {
    const block = new Mesh(new BoxGeometry(w, h, d), mat)
    block.position.set(x, y, z)
    parts.add(block)
    return block
  }
  function round(mat: MeshStandardMaterial, x: number, y: number, z: number, r: number, h: number, top = r) {
    const piece = new Mesh(new CylinderGeometry(top, r, h, 40), mat)
    piece.position.set(x, y, z)
    parts.add(piece)
    return piece
  }
  // Oak frame on a stone footing. Individual boards follow the pitch of the loft.
  box(stone, 0, 0, 0, 16.3, 1.9, 22.2)
  box(shadow, 0, 3.8, 0, 15.95, 6.1, 21.98)
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 50; i++) {
      const x = (i - 24.5) * 0.32
      const top = 11.77 - Math.abs(x) * 0.62
      box(siding[Math.floor(rand() * 4)], x, (top + 0.85) * 0.5, sign * 11, 0.31, top - 0.85, 0.14)
    }
    for (let i = 0; i < 65; i++) box(siding[Math.floor(rand() * 4)], sign * 8, 3.87, (i - 32) * 0.34, 0.13, 6.05, 0.33)
    const pitch = -sign * Math.atan(0.62)
    box(iron, sign * 4.34, 9.16, 0, 10.26, 0.24, 24.3).rotation.z = pitch
    for (let i = 0; i < 39; i++) box(zinc, sign * 4.34, 9.28, i * 0.63 - 12, 10.19, 0.09, 0.048).rotation.z = pitch
    for (const z of [-12.13, 12.13]) box(lime, sign * 4.34, 9.04, z, 10.31, 0.32, 0.14).rotation.z = pitch
    box(lime, sign * 8, 3.86, 11.06, 0.28, 6.28, 0.22)
    box(iron, sign * 8.64, 6.44, 0, 0.22, 0.19, 24.47)
    // Sliding doors, partly open. Two diagonal braces and a rail above.
    const door = sign * 2.35
    for (let i = -5; i <= 5; i++) box(siding[1], door + i * 0.32, 2.7, 11.21, 0.31, 5.4, 0.19)
    for (const dx of [-1.66, 1.66]) box(lime, door + dx, 2.72, 11.36, 0.19, 5.43, 0.11)
    for (const y of [0.2, 5.31]) box(lime, door, y, 11.36, 3.4, 0.18, 0.12)
    for (const dx of [-1.34, 1.34]) {
      box(iron, door + dx, 5.43, 11.48, 0.13, 0.69, 0.12)
      round(iron, door + dx, 5.81, 11.48, 0.15, 0.16).rotation.x = Math.PI / 2
    }
    box(iron, door - sign * 1.52, 1.92, 11.51, 0.09, 0.44, 0.13)
    box(lime, door, 2.74, 11.36, 0.18, 5.97, 0.09).rotation.z = sign * 0.59
  }
  box(iron, 0, 11.92, 0, 0.54, 0.22, 24.5)
  box(shadow, 0, 2.7, 11.09, 6.6, 5.4, 0.015)
  box(iron, 0, 5.66, 11.33, 13.4, 0.18, 0.27)
  box(lime, 0, 6.86, 11.17, 16.2, 0.27, 0.2)
  function windowAt(x: number, y: number) {
    box(lime, x, y, 11.16, 1.94, 1.86, 0.15)
    box(x === 0 ? glass : litWindow, x, y, 11.25, 1.68, 1.65, 0.06)
    box(lime, x, y, 11.3, 0.08, 1.76, 0.06)
    for (const dy of [-0.28, 0.28]) box(lime, x, y + dy, 11.3, 1.7, 0.07, 0.06)
    box(oak, x, y - 0.95, 11.29, 2.21, 0.11, 0.38)
  }
  windowAt(-6, 3.7)
  windowAt(6, 3.7)
  windowAt(0, 8.53)
  // Ventilated cupola. Each side shades its own louvres.
  const cupola = 8.45
  box(shadow, 0, 12.1, cupola, 2.1, 2.43, 2.1)
  for (const sign of [-1, 1]) {
    for (const side of [-1, 1]) box(lime, sign * 1.05, 12.1, cupola + side * 1.05, 0.17, 2.4, 0.17)
    for (let i = 0; i < 6; i++) {
      box(lime, 0, 12.06 + i * 0.2, cupola + sign * 1.09, 2, 0.093, 0.18).rotation.x = 0.56 * sign
      box(lime, sign * 1.09, 12.06 + i * 0.2, cupola, 0.18, 0.093, 2).rotation.z = -0.56 * sign
    }
  }
  box(lime, 0, 11.8, cupola, 2.39, 0.27, 2.39)
  const cap = new Mesh(new CylinderGeometry(0.09, 2.02, 1.18, 4, 1, false, Math.PI / 4), iron)
  cap.position.set(0, 13.89, cupola)
  parts.add(cap)
  round(iron, 0, 14.95, cupola, 0.047, 1.2)
  box(iron, 0, 15.2, cupola, 1.9, 0.055, 0.07)
  box(iron, 0.72, 15.2, cupola, 0.44, 0.35, 0.085)
  // Lean-to, corrugated grain bin and the ladder up to its vent.
  box(iron, -11.65, 4.2, -0.5, 7.9, 0.23, 18).rotation.z = 0.25
  for (let i = 0; i <= 4; i++) box(oak, -15, 1.6, i * 4.15 - 8.8, 0.24, 3.43, 0.24)
  box(oak, -15, 3.12, -0.5, 0.31, 0.32, 17.4)
  box(shadow, -11.3, 1.5, -2, 6.66, 3, 14)
  round(stone, 14, 0, -0.5, 4.48, 1.6)
  round(zinc, 14, 7, -0.5, 4.18, 13.3)
  for (let i = 0; i < 29; i++) round(iron, 14, 0.86 + i * 0.45, -0.5, 4.22, 0.044)
  round(zinc, 14, 15.04, -0.5, 4.5, 2.84, 0.72)
  round(iron, 14, 16.56, -0.5, 0.8, 0.38)
  for (const x of [13.66, 14.34]) box(iron, x, 7.41, 3.91, 0.07, 14.82, 0.07)
  for (let i = 0; i < 42; i++) box(iron, 14, 0.5 + i * 0.34, 3.91, 0.69, 0.048, 0.06)

  for (let i = 0; i < 14; i++) {
    const a = (2 * Math.PI * i) / 14
    box(iron, 14 + 4.19 * Math.sin(a), 7.1, -0.5 + 4.19 * Math.cos(a), 0.068, 13.15, 0.074).rotation.y = a
  }
  for (let i = 0; i < 10; i++) {
    const ring = new Mesh(new TorusGeometry(0.51, 0.028, 4, 14, Math.PI), iron)
    ring.rotation.x = Math.PI / 2
    ring.position.set(14, 4 + i * 1.19, 3.91)
    parts.add(ring)
  }
  for (const x of [13.66, 14, 14.34]) box(iron, x, 9.34, x === 14 ? 4.42 : 4.29, 0.032, 10.87, 0.032)
  // Sun-bleached straw on the outer turns, with darker centres and compressed lower edges.
  const straw = new MeshStandardMaterial({ vertexColors: true, map: assets.path, normalMap: assets.pathNormal })
  function bale(x: number, y: number, z: number, yaw: number) {
    const stack = new Group()
    const rolls = [
      new CylinderGeometry(0.88, 0.88, 1.8, 24, 1, true),
      ...[-1, 1].map((sign) => new RingGeometry(0, 0.88, 24, 8).rotateX((-sign * Math.PI) / 2).translate(0, sign * 0.9, 0)),
    ]
    const bleach = 0.82 + rand() * 0.22
    const tone = new Color('#ffd389')
    for (const [i, roll] of rolls.entries()) {
      const colors: number[] = []
      const pos = roll.getAttribute('position')
      for (let j = 0; j < pos.count; j++) {
        const radius = Math.hypot(pos.getX(j), pos.getZ(j))
        const ring = i === 0 ? 1 : 0.51 + 0.43 * radius + 0.22 * Math.cos((Math.PI * radius) / 0.11)
        const exposure = bleach * (0.78 + rand() * 0.32) * (0.88 - pos.getZ(j) * 0.45) * ring
        colors.push(tone.r * exposure, tone.g * exposure, tone.b * exposure)
      }
      roll.setAttribute('color', new Float32BufferAttribute(colors, 3))
      stack.add(new Mesh(roll, straw))
    }
    for (const offset of [-0.53, 0.53]) {
      const twine = new Mesh(new CylinderGeometry(0.889, 0.889, 0.024, 24, 1, true), oak)
      twine.position.y = offset
      stack.add(twine)
    }
    stack.position.set(x, y, z)
    stack.rotation.set(Math.PI / 2, yaw, 0, 'YXZ')
    parts.add(stack)
  }
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 4 - row; i++) bale(-14.35 + i * 1.8 + row * 0.9, 0.78 + row * 1.51, 10.1 + rand() * 0.53, (rand() - 0.5) * 0.13)
  }
  bale(-16.53, 0.81, 11.14, 0.83)
  bale(11.9, 0.81, 7.36, -0.78)
  bale(13.71, 0.8, 7.14, -0.32)
  const barn = bake(parts)
  barn.rotation.y = -0.36
  barn.position.set(FARM.x, 0, FARM.z)
  castShadows(barn)
  return barn
}

/** Two runs of cable sag between the service poles along the back pasture. */
export function createLines() {
  const group = new Group()
  const wood = new MeshStandardMaterial({ color: '#5a4432' })
  const wire = new MeshStandardMaterial({ color: '#272629' })
  const ceramic = new MeshStandardMaterial({ color: '#6e8981', roughness: 0.26 })
  const poles = [
    [-76, -143],
    [-41, -149],
    [-8, -142],
    [24, -138],
    [55, -131],
    [85, -122],
    [117, -123],
  ]
  for (const [i, [x, z]] of poles.entries()) {
    const post = new Mesh(new CylinderGeometry(0.109, 0.176, 13.6, 9), wood)
    post.position.set(x, 5.47, z)
    const cross = new Mesh(new BoxGeometry(0.17, 0.18, 3.1), wood)
    cross.position.set(x, 11.72, z)
    group.add(post, cross)
    for (const offset of [-1.29, 1.29]) {
      const insulator = new Mesh(new CylinderGeometry(0.108, 0.13, 0.28, 10), ceramic)
      insulator.position.set(x, 11.95, z + offset)
      group.add(insulator)
      if (!i) continue
      const [px, pz] = poles[i - 1]
      const path = new CatmullRomCurve3([
        new Vector3(px, 12, pz + offset),
        new Vector3((px + x) / 2, 10.26, (pz + z) / 2 + offset),
        new Vector3(x, 12, z + offset),
      ])
      group.add(new Mesh(new TubeGeometry(path, 15, 0.024, 4), wire))
    }
  }
  const lines = bake(group)
  castShadows(lines)
  return lines
}
