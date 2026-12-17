import {
  CylinderGeometry,
  CatmullRomCurve3,
  TubeGeometry,
  Group,
  LatheGeometry,
  Mesh,
  type MeshStandardMaterial,
  Quaternion,
  TorusGeometry,
  Vector2,
  Vector3,
  BoxGeometry,
  CapsuleGeometry,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { finish, warning } from './finishes'
import { addArm } from './gloves'
import { bake } from './bake'
import type { Vec2 } from './field'
import { MOWER } from './tools'

/** Whoever drives a machine: where they stand and which way they face. */
export type Driver = { x: number; z: number; yaw: number }

export const paint = finish('#b72a1e', 0.35, 0.44)
export const blackPlastic = finish('#1c1d20', 0, 0.69)
export const engineGrey = finish('#3a3d42', 0.6, 0.52)
export const tubeMetal = finish('#2a2c30', 0.8, 0.4)
const rubber = finish('#24231f', 0, 1)
export const hubMetal = finish('#a9adb3', 0.9, 0.34)
export const yellow = finish('#f2b705', 0, 0.57)

/** Seconds the mower takes to drop into place when you take it out. */
const DROP_TIME = 0.35

export function tube(a: Vector3, b: Vector3, radius: number, material: MeshStandardMaterial) {
  const dir = b.clone().sub(a)
  const mesh = new Mesh(new CylinderGeometry(radius, radius, dir.length(), 10), material)
  mesh.position.copy(a).add(b).multiplyScalar(0.5)
  mesh.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize()))
  return mesh
}

export function cable(points: [number, number, number][], radius: number, material = blackPlastic) {
  const path = new CatmullRomCurve3(points.map(([x, y, z]) => new Vector3(x, y, z)))
  return new Mesh(new TubeGeometry(path, points.length * 5, radius, 7), material)
}

const tyres = new Map<string, Group>()

/** Moulded tread, inset rims and a five-bolt hub. The entire assembly rolls about local X. */
export function wheel(radius: number, width = radius * 0.48) {
  const group = new Group()
  const key = `${radius}/${width}`
  let tyre = tyres.get(key)
  if (!tyre) {
    tyre = buildWheel(radius, width)
    tyres.set(key, tyre)
  }
  const spin = tyre.clone()
  group.add(spin)
  return { group, spin }
}

function buildWheel(radius: number, width: number) {
  const parts = new Group()
  const axle = (r: number, length: number, material: MeshStandardMaterial, sides = 26) => {
    const mesh = new Mesh(new CylinderGeometry(r, r, length, sides), material)
    mesh.rotation.z = Math.PI / 2
    parts.add(mesh)
    return mesh
  }
  axle(radius * 0.94, width * 0.83, rubber, 36)
  axle(radius * 0.63, width * 0.88, engineGrey)
  axle(radius * 0.51, width * 0.93, hubMetal)
  axle(radius * 0.24, width * 1.04, engineGrey, 8)
  const block = new BoxGeometry(width * 0.49, radius * 0.081, radius * 0.134)
  for (const side of [-1, 1]) {
    const rim = new Mesh(new TorusGeometry(radius * 0.56, radius * 0.043, 6, 26), hubMetal)
    rim.rotation.y = Math.PI / 2
    rim.position.x = side * width * 0.453
    parts.add(rim)
    for (let i = 0; i < 30; i++) {
      const a = (i * Math.PI) / 15
      const tread = new Mesh(block, rubber)
      tread.rotation.set(a, side * 0.38, 0)
      tread.position.set(side * width * 0.235, Math.cos(a) * radius * 0.96, Math.sin(a) * radius * 0.96)
      parts.add(tread)
    }
  }
  for (let k = 0; k < 5; k++) {
    const a = k * Math.PI * 0.4
    axle(radius * 0.058, width * 0.98, tubeMetal, 6).position.set(0, Math.sin(a) * radius * 0.365, Math.cos(a) * radius * 0.365)
  }
  return bake(parts)
}

/**
 * A push mower in metres, deck centred on its origin and facing -Z. It rides in front of its driver:
 * the deck sits MOWER.ahead metres ahead and the handlebar comes back to the driver's hands.
 */
export function createMower(held = false) {
  const body = new Group()
  const frame = new Group()
  // The deck covers the cutting width with a little to spare.
  const half = MOWER.halfWidth + 0.03

  const deck = new Mesh(new RoundedBoxGeometry(half * 2, 0.126, 0.91, 4, 0.058), paint)
  deck.position.y = 0.13
  // Stamped steel deck, with a folded rim and a raised engine mount.
  const pan = new LatheGeometry(
    [
      [0.55, 0.07],
      [0.55, 0.163],
      [0.541, 0.198],
      [0.51, 0.218],
      [0.46, 0.22],
      [0.444, 0.244],
      [0.395, 0.26],
      [0.342, 0.286],
      [0.335, 0.302],
      [0, 0.306],
    ].map(([r, y]) => new Vector2(r, y)),
    56
  )
  const dome = new Mesh(pan, paint)
  dome.scale.set(1.094, 1, 0.91)
  const skirt = new Mesh(new RoundedBoxGeometry(half * 2 + 0.013, 0.041, 0.921, 3, 0.019), blackPlastic)
  skirt.position.y = 0.084
  for (const [r, y] of [
    [0.432, 0.237],
    [0.347, 0.285],
    [0.551, 0.115],
  ]) {
    const seam = new Mesh(new TorusGeometry(r, 0.009, 6, 56), paint)
    seam.rotation.x = Math.PI / 2
    seam.scale.set(1.094, 0.91, 1)
    seam.position.y = y
    frame.add(seam)
  }
  for (const side of [-1, 1]) {
    for (const z of [-0.36, 0.36]) {
      const axlePlate = new Mesh(new RoundedBoxGeometry(0.27, 0.098, 0.174, 3, 0.035), paint)
      axlePlate.position.set(side * 0.49, 0.165, z)
      frame.add(axlePlate)
    }
  }

  const engine = new Mesh(new CylinderGeometry(0.15, 0.17, 0.17, 24), engineGrey)
  engine.position.set(0, 0.36, 0.05)
  const cover = new Mesh(
    new LatheGeometry(
      [
        [0.199, 0],
        [0.199, 0.041],
        [0.18, 0.062],
        [0.148, 0.077],
        [0.076, 0.082],
        [0, 0.083],
      ].map(([r, y]) => new Vector2(r, y)),
      28
    ),
    blackPlastic
  )
  cover.position.set(0, 0.44, 0.05)
  const fuelCap = new Mesh(new CylinderGeometry(0.035, 0.035, 0.03, 16), yellow)
  const filter = new Mesh(new RoundedBoxGeometry(0.16, 0.09, 0.1, 3, 0.02), blackPlastic)
  filter.position.set(-0.09, 0.42, -0.14)
  // Grass shoots out of the chute on the right.
  const chute = new Mesh(new RoundedBoxGeometry(0.22, 0.1, 0.3, 3, 0.03), blackPlastic)
  chute.position.set(half + 0.07, 0.13, 0.02)
  chute.rotation.z = -0.25

  frame.add(deck, dome, skirt, engine, cover, fuelCap, filter, chute)

  // Recoil housing, cooling slots, plug lead and the crimped deck lip.
  for (let n = 0; n < 36; n++) {
    const a = (n * Math.PI) / 18
    const vent = new Mesh(new BoxGeometry(0.009, 0.007, 0.073), tubeMetal)
    vent.position.set(0.126 * Math.sin(a), 0.521, 0.05 + 0.126 * Math.cos(a))
    vent.rotation.set(0.12, a + 0.19, 0, 'YXZ')
    frame.add(vent)
  }
  const hub = new Mesh(new CylinderGeometry(0.081, 0.089, 0.026, 32), paint)
  hub.position.set(0, 0.533, 0.05)
  const starter = new Mesh(new CylinderGeometry(0.054, 0.058, 0.018, 32), engineGrey)
  starter.position.set(0, 0.551, 0.05)
  fuelCap.position.set(0.235, 0.421, -0.05)
  const tank = new Mesh(new RoundedBoxGeometry(0.14, 0.17, 0.22, 3, 0.029), blackPlastic)
  tank.position.set(0.231, 0.327, -0.05)
  frame.add(hub, starter, tank)
  // Matching enamel marks on the tractor wheel and the starter hub.
  for (const x of [-0.017, 0, 0.017]) {
    const mark = new Mesh(new BoxGeometry(0.009, 0.002, 0.042), paint)
    mark.rotation.y = -0.26
    mark.position.set(x, 0.561, 0.05)
    frame.add(mark)
  }
  for (const x of [-0.139, 0.139]) {
    const foot = new Mesh(new RoundedBoxGeometry(0.092, 0.042, 0.105, 2, 0.018), engineGrey)
    foot.position.set(x, 0.314, 0.159)
    const bolt = new Mesh(new CylinderGeometry(0.014, 0.014, 0.015, 6), hubMetal)
    bolt.position.set(x, 0.337, 0.184)
    frame.add(foot, bolt)
  }
  for (const sign of [-1, 1]) {
    const lip = new Mesh(new RoundedBoxGeometry(0.74, 0.048, 0.042, 3, 0.022), blackPlastic)
    lip.position.set(0, 0.091, sign * 0.468)
    frame.add(lip)
    for (let k = 0; k < 4; k++) {
      const screw = new Mesh(new CylinderGeometry(0.016, 0.016, 0.009, 6), hubMetal)
      screw.position.set(sign * 0.498, 0.218, k * 0.219 - 0.329)
      frame.add(screw)
    }
  }
  for (let k = 0; k < 7; k++) {
    const fin = new Mesh(new BoxGeometry(0.088, 0.008, 0.226), engineGrey)
    fin.position.set(-0.195, 0.31 + k * 0.017, 0.05)
    frame.add(fin)
  }

  // Recoil starter, fuel cap knurling and a heat shield over the exhaust.
  for (const [r, y, material] of [
    [0.19, 0.482, engineGrey],
    [0.165, 0.513, blackPlastic],
    [0.079, 0.539, hubMetal],
    [0.05, 0.56, hubMetal],
  ] as const) {
    const trim = new Mesh(new TorusGeometry(r, 0.0045, 6, 36), material)
    trim.rotation.x = Math.PI / 2
    trim.position.set(0, y, 0.05)
    frame.add(trim)
  }
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8
    const knurl = new Mesh(new BoxGeometry(0.007, 0.026, 0.005), yellow)
    knurl.position.set(0.235 + Math.sin(a) * 0.035, 0.42, -0.05 + Math.cos(a) * 0.035)
    knurl.rotation.y = a
    frame.add(knurl)
  }
  for (let i = 0; i < 4; i++) {
    const rib = new Mesh(new RoundedBoxGeometry(0.19, 0.016, 0.35, 2, 0.008), paint)
    rib.position.set((i < 2 ? -1 : 1) * (0.348 + (i % 2) * 0.042), 0.244, 0)
    rib.scale.x = 0.13
    frame.add(rib)
  }
  const silencer = new Mesh(new RoundedBoxGeometry(0.146, 0.127, 0.236, 3, 0.021), tubeMetal)
  silencer.position.set(-0.29, 0.36, 0.043)
  frame.add(silencer)
  for (let i = 0; i < 9; i++) {
    const slat = new Mesh(new BoxGeometry(0.082, 0.003, 0.01), blackPlastic)
    slat.position.set(-0.29, 0.424, 0.135 - i * 0.022)
    frame.add(slat)
  }
  const tag = new Mesh(new BoxGeometry(0.137, 0.002, 0.043), warning)
  tag.position.set(-0.385, 0.197, -0.375)
  frame.add(tag)
  // Height adjusters and guards over the front tyres.
  for (const side of [-1, 1]) {
    const guard = new Mesh(new RoundedBoxGeometry(0.22, 0.118, 0.368, 3, 0.057), blackPlastic)
    guard.position.set(side * (half - 0.085), 0.18, -0.307)
    frame.add(guard)
    const lever = new Vector3(side * (half + 0.022), 0.354, -0.254)
    frame.add(tube(new Vector3(side * half, 0.143, -0.323), lever, 0.012, hubMetal))
    const cap = new Mesh(new CapsuleGeometry(0.02, 0.056, 4, 10), paint)
    cap.position.copy(lever)
    cap.rotation.x = 0.36
    frame.add(cap)
  }
  const wheels = [
    { x: -half, z: -0.36, r: 0.148 },
    { x: half, z: -0.36, r: 0.148 },
    { x: -half, z: 0.36, r: 0.172 },
    { x: half, z: 0.36, r: 0.172 },
  ].map(({ x, z, r }) => {
    const w = wheel(r)
    w.group.position.set(x + Math.sign(x) * 0.048, r, z)
    body.add(w.group)
    return { spin: w.spin, radius: r }
  })

  // Hinged rear flap and its torsion springs.
  const flap = new Group()
  const guard = new Mesh(new RoundedBoxGeometry(0.549, 0.041, 0.201, 3, 0.018), tubeMetal)
  guard.position.z = 0.103
  flap.add(guard)
  for (const x of [-0.218, -0.175, -0.132, 0.132, 0.175, 0.218]) {
    const rib = new Mesh(new RoundedBoxGeometry(0.018, 0.016, 0.155, 2, 0.007), blackPlastic)
    rib.position.set(x, 0.022, 0.103)
    flap.add(rib)
  }
  const label = new Mesh(new BoxGeometry(0.164, 0.002, 0.042), warning)
  label.position.set(0, 0.021, 0.095)
  flap.add(label)
  flap.rotation.x = 0.57
  flap.position.set(0, 0.317, 0.309)
  frame.add(flap, tube(new Vector3(-0.299, 0.318, 0.31), new Vector3(0.299, 0.318, 0.31), 0.012, hubMetal))
  for (const side of [-1, 1]) {
    const ear = new Mesh(new RoundedBoxGeometry(0.036, 0.103, 0.052, 2, 0.016), paint)
    ear.position.set(side * 0.283, 0.288, 0.31)
    frame.add(ear)
    for (let k = 0; k < 8; k++) {
      const coil = new Mesh(new TorusGeometry(0.018, 0.0038, 6, 16), engineGrey)
      coil.rotation.y = Math.PI / 2
      coil.position.set(side * (0.154 + k * 0.008), 0.318, 0.31)
      frame.add(coil)
    }
  }

  // Pull cord runs from the recoil housing to the eye on the right handle.
  const eye = new Mesh(new TorusGeometry(0.015, 0.0035, 6, 18), hubMetal)
  eye.position.set(0.273, 0.614, 0.712)
  eye.rotation.x = -0.3
  const pull = new Mesh(new CapsuleGeometry(0.014, 0.089, 4, 12), rubber)
  pull.rotation.z = Math.PI / 2
  pull.position.set(0.277, 0.637, 0.774)
  frame.add(
    eye,
    pull,
    tube(new Vector3(0.119, 0.474, 0.2), eye.position, 0.0036, finish('#c1ac89', 0, 0.86)),
    tube(eye.position, pull.position, 0.014, blackPlastic),
    tube(eye.position, new Vector3(0.323, 0.614, 0.712), 0.005, hubMetal)
  )

  // Handlebar: two tubes from the back of the deck up to the grip, half a metre in front of the driver.
  const grip = MOWER.ahead - 0.5
  for (const side of [-1, 1]) {
    frame.add(tube(new Vector3(side * 0.36, 0.2, 0.42), new Vector3(side * 0.3, 0.88, grip), 0.014, tubeMetal))
  }
  frame.add(tube(new Vector3(-0.31, 0.89, grip), new Vector3(0.31, 0.89, grip), 0.016, tubeMetal))
  const foam = new Mesh(new CapsuleGeometry(0.022, 0.42, 4, 12), blackPlastic)
  foam.rotation.z = Math.PI / 2
  foam.position.set(0, 0.89, grip)
  frame.add(foam)
  // The safety bail, held against the handle while mowing.
  frame.add(tube(new Vector3(-0.27, 0.86, grip - 0.06), new Vector3(0.27, 0.86, grip - 0.06), 0.008, hubMetal))
  for (const side of [-1, 1]) {
    frame.add(tube(new Vector3(side * 0.27, 0.86, grip - 0.06), new Vector3(side * 0.29, 0.82, grip - 0.16), 0.008, hubMetal))
  }
  for (const side of [-1, 1]) {
    const adjust = new Mesh(new CylinderGeometry(0.04, 0.041, 0.043, 12), paint)
    adjust.position.set(side * 0.332, 0.51, 0.42 + (grip - 0.42) * 0.46)
    adjust.rotation.z = Math.PI / 2
    frame.add(adjust)
  }
  frame.add(
    cable(
      [
        [0.13, 0.46, 0.2],
        [0.29, 0.5, 0.32],
        [0.383, 0.52, 0.62],
        [0.32, 0.765, grip - 0.09],
        [0.25, 0.878, grip],
      ],
      0.005
    )
  )
  frame.add(
    cable(
      [
        [-0.14, 0.34, 0.17],
        [-0.33, 0.37, 0.29],
        [-0.411, 0.428, 0.59],
        [-0.33, 0.655, grip - 0.15],
        [-0.29, 0.85, grip - 0.03],
      ],
      0.006
    )
  )
  const crossbar = new Mesh(new RoundedBoxGeometry(0.64, 0.082, 0.063, 2, 0.026), engineGrey)
  crossbar.position.set(0, 0.706, 0.42 + (grip - 0.42) * 0.74)
  crossbar.rotation.x = 0.58
  const dashPlate = new Mesh(new RoundedBoxGeometry(0.146, 0.065, 0.018, 2, 0.008), tubeMetal)
  dashPlate.position.set(0, 0.734, crossbar.position.z + 0.029)
  dashPlate.rotation.x = -0.65
  frame.add(crossbar, dashPlate)
  for (let i = 0; i < 6; i++) {
    const vent = new Mesh(new BoxGeometry(0.008, 0.04, 0.009), hubMetal)
    vent.position.set((i - 2.5) * 0.015, 0.74, crossbar.position.z + 0.037)
    vent.rotation.x = -0.65
    frame.add(vent)
  }
  for (const side of [-1, 1]) {
    const fastener = new Mesh(new CylinderGeometry(0.014, 0.014, 0.019, 6), hubMetal)
    fastener.rotation.x = 0.83
    fastener.position.set(side * 0.26, 0.734, crossbar.position.z + 0.022)
    frame.add(fastener)
    const control = new Mesh(new RoundedBoxGeometry(0.089, 0.072, 0.084, 3, 0.024), blackPlastic)
    control.position.set(side * 0.268, 0.887, grip)
    frame.add(control)
    for (let i = 0; i < 14; i++) {
      const stripe = new Mesh(new TorusGeometry(0.0218, 0.0015, 4, 12), rubber)
      stripe.rotation.y = Math.PI / 2
      stripe.position.set(side * (0.106 + i * 0.008), 0.89, grip)
      frame.add(stripe)
    }
  }
  const throttle = new Mesh(new RoundedBoxGeometry(0.052, 0.014, 0.048, 3, 0.006), paint)
  throttle.position.set(0.269, 0.925, grip)
  frame.add(throttle)
  body.add(bake(frame))
  if (held)
    for (const side of [-1, 1]) {
      const arm = addArm(body, body, side, new Vector3(side * 0.51, 1.42, 1.807))
      arm.grip.position.set(side * 0.168, 0.894, grip)
      arm.grip.rotation.set(-0.19, side * 0.18, 0)
      arm.update()
    }

  const group = new Group()
  group.add(body)
  group.visible = false

  const centre = new Vector3()
  const forward: Vec2 = { x: 0, z: -1 }
  let shownAt = -Infinity

  return {
    group,
    body,
    /** Deck centre in world space, valid after update(). */
    centre,
    /** Unit vector the mower faces, valid after update(). */
    forward,
    show(visible: boolean, time: number) {
      if (visible && !group.visible) shownAt = time
      group.visible = visible
    },
    /** Follows its driver. `running` adds engine shake. */
    update(driver: Driver, time: number, running: boolean) {
      forward.x = -Math.sin(driver.yaw)
      forward.z = -Math.cos(driver.yaw)
      const x = driver.x + forward.x * MOWER.ahead
      const z = driver.z + forward.z * MOWER.ahead
      // Roll the wheels by how far the deck moved along its facing.
      const rolled = (x - centre.x) * forward.x + (z - centre.z) * forward.z
      if (Math.abs(rolled) < 1) for (const w of wheels) w.spin.rotation.x -= rolled / w.radius
      centre.set(x, 0, z)

      const drop = Math.min(1, (time - shownAt) / DROP_TIME)
      group.position.set(x, (1 - drop) ** 2 * 0.5, z)
      group.rotation.y = driver.yaw
      body.position.y = running ? Math.sin(time * 190) * 0.0025 : 0
      body.rotation.z = running ? Math.sin(time * 133) * 0.004 : 0
    },
    /** Where clippings fly out, in world space. */
    chute(out: Vector3) {
      return out.set(MOWER.halfWidth + 0.15, 0.16, 0.02).applyMatrix4(group.matrixWorld)
    },
  }
}

export type Mower = ReturnType<typeof createMower>
