import { LatheGeometry, Vector2, Matrix4, RingGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, TorusGeometry, Vector3, BoxGeometry } from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { finish, warning } from './finishes'
import { addArm } from './gloves'
import { bake } from './bake'
import { blackPlastic, engineGrey, hubMetal, cable, tube } from './mower'
import { TRIMMER } from './tools'

const orange = finish('#cf5717', 0, 0.52)
const shaftMetal = finish('#cac6bc', 0.89, 0.36)
const line = finish('#d9ff3d', 0, 0.69)
const charge = finish('#adca64', 0, 0.56)
/** The blur of the line at full speed. Drawn instead of the line itself while spinning. */
const blur = new MeshBasicMaterial({ color: '#e8ff8a', transparent: true, opacity: 0.068, depthWrite: false })

const UP = new Vector3(0, 1, 0)

/** Spin the guard profile through an arc about the spindle, leaving the forward edge open. */
function shield() {
  const shell = new Group()
  const start = 0.33,
    arc = Math.PI - 2 * start,
    reach = TRIMMER.radius * 0.607
  const lip = reach + 0.019
  const guard = new LatheGeometry(
    [
      new Vector2(reach, 0.096),
      new Vector2(reach + 0.001, 0.123),
      new Vector2(reach - 0.006, 0.136),
      new Vector2(reach - 0.025, 0.145),
      new Vector2(0.118, 0.151),
      new Vector2(0.079, 0.162),
      new Vector2(0.046, 0.162),
    ],
    48,
    start,
    arc
  )
  shell.add(new Mesh(guard, orange))
  const trim = new LatheGeometry(
    [
      new Vector2(lip, 0.081),
      new Vector2(lip + 0.002, 0.087),
      new Vector2(lip, 0.091),
      new Vector2(reach + 0.009, 0.121),
      new Vector2(reach + 0.004, 0.124),
      new Vector2(reach, 0.124),
    ],
    48,
    start,
    arc
  )
  shell.add(new Mesh(trim, blackPlastic))
  for (let n = 0; n < 6; n++) {
    const angle = start + (arc * n) / 5
    const x = Math.sin(angle)
    const z = Math.cos(angle)
    shell.add(
      cable(
        [
          [0.049 * x, 0.16, 0.049 * z],
          [0.095 * x, 0.155, 0.095 * z],
          [(reach - 0.026) * x, 0.144, (reach - 0.026) * z],
          [(reach - 0.006) * x, 0.136, (reach - 0.006) * z],
        ],
        n === 0 || n === 5 ? 0.006 : 0.004,
        orange
      )
    )
  }
  for (const z of [-0.072, 0.072]) {
    const bolt = new Mesh(new CylinderGeometry(0.007, 0.009, 0.009, 6), hubMetal)
    bolt.position.set(0.103, 0.151, z)
    shell.add(bolt)
  }
  const label = new Mesh(new BoxGeometry(0.044, 0.002, 0.091), warning)
  label.position.set(reach - 0.067, 0.15, 0)
  label.rotation.z = -0.048
  shell.add(label)
  // Cast hub with cooling fins and a rubber spool below the guard.
  for (const [top, bottom, h, y, material] of [
    [0.046, 0.057, 0.024, 0.044, blackPlastic],
    [0.064, 0.066, 0.029, 0.072, blackPlastic],
    [0.071, 0.073, 0.02, 0.093, engineGrey],
    [0.053, 0.063, 0.035, 0.121, hubMetal],
    [0.062, 0.067, 0.017, 0.145, blackPlastic],
    [0.048, 0.058, 0.031, 0.166, shaftMetal],
    [0.036, 0.047, 0.015, 0.186, engineGrey],
    [0.031, 0.035, 0.01, 0.198, orange],
    [0.023, 0.023, 0.004, 0.205, blackPlastic],
  ] as const) {
    const band = new Mesh(new CylinderGeometry(top, bottom, h, 28), material)
    band.position.y = y
    shell.add(band)
  }
  for (let i = 0; i < 14; i++) {
    const angle = (2 * Math.PI * i) / 14
    const fin = new Mesh(new BoxGeometry(0.007, 0.029, 0.015), engineGrey)
    fin.position.set(0.055 * Math.sin(angle), 0.164, 0.055 * Math.cos(angle))
    fin.rotation.y = angle + 0.13
    shell.add(fin)
  }
  return bake(shell)
}

/**
 * A string trimmer in metres: a cutting head on the ground, a shaft up to the hands and the engine
 * behind them. Head and hands are placed each frame, so the same model serves you and the robots.
 */
export function createTrimmer(held = false) {
  const head = new Group()
  const guardTurn = shield()
  head.add(guardTurn)

  const spinner = new Group()
  spinner.position.y = 0.066
  const strands = new Group()
  for (const sign of [-1, 1]) {
    const r = sign * TRIMMER.radius
    strands.add(
      cable(
        [
          [0.05 * sign, 0, 0],
          [r * 0.39, 0.002, r * 0.008],
          [r * 0.71, 0, r * 0.04],
          [r * 0.975, -0.007, r * 0.172],
        ],
        0.0022,
        line
      )
    )
  }
  const disc = new Mesh(new RingGeometry(0.064, TRIMMER.radius, 64), blur)
  disc.rotation.x = -Math.PI / 2
  spinner.add(strands, disc)
  head.add(spinner)

  // A unit-long shaft, stretched between head and hands every frame.
  const shaftParts = new Group()
  shaftParts.add(new Mesh(new CylinderGeometry(0.014, 0.014, 1, 20).translate(0, 0.5, 0), shaftMetal))
  shaftParts.add(new Mesh(new CylinderGeometry(0.022, 0.032, 0.104, 20).translate(0, 0.057, 0), blackPlastic))
  for (const [y, h, r, mat] of [
    [0.092, 0.016, 0.026, orange],
    [0.12, 0.022, 0.021, engineGrey],
    [0.383, 0.057, 0.023, blackPlastic],
    [0.387, 0.016, 0.024, orange],
    [0.418, 0.013, 0.018, hubMetal],
    [0.548, 0.01, 0.019, blackPlastic],
  ] as const) {
    shaftParts.add(new Mesh(new CylinderGeometry(r, r, h, 18).translate(0, y, 0), mat))
  }
  const shaft = bake(shaftParts)

  // Engine and handle at the top end, built along +y from the hands.
  const top = new Group()
  const engineParts = new Group()
  const grip = new Mesh(new CylinderGeometry(0.019, 0.019, 0.212, 20), blackPlastic)
  grip.rotation.z = Math.PI / 2
  grip.position.x = 0.061
  const stem = new Mesh(new CylinderGeometry(0.015, 0.015, 0.16, 20), shaftMetal)
  stem.position.y = 0.069
  engineParts.add(grip, stem)
  // The drive housing narrows into the shaft. A rubber bumper wraps the battery.
  const motor = new Mesh(new RoundedBoxGeometry(0.128, 0.207, 0.132, 3, 0.051), orange)
  motor.position.y = 0.214
  const neck = new Mesh(new CylinderGeometry(0.048, 0.026, 0.072, 20), blackPlastic)
  neck.position.y = 0.102
  const battery = new Mesh(new RoundedBoxGeometry(0.145, 0.141, 0.156, 3, 0.026), blackPlastic)
  battery.position.y = 0.359
  const bumper = new Mesh(new RoundedBoxGeometry(0.157, 0.038, 0.165, 2, 0.014), engineGrey)
  bumper.position.y = 0.422
  const release = new Mesh(new RoundedBoxGeometry(0.07, 0.058, 0.036, 2, 0.015), orange)
  release.position.set(0, 0.348, -0.069)
  engineParts.add(motor, neck, battery, bumper, release)
  for (const side of [-1, 1]) {
    for (let k = 0; k < 8; k++) {
      const vent = new Mesh(new RoundedBoxGeometry(0.025, 0.006, 0.096, 1, 0.002), blackPlastic)
      vent.position.set(side * 0.053, 0.171 + k * 0.013, 0)
      vent.rotation.x = 0.39
      engineParts.add(vent)
    }
    const slide = new Mesh(new RoundedBoxGeometry(0.021, 0.088, 0.148, 2, 0.01), engineGrey)
    slide.position.set(side * 0.066, 0.35, 0)
    engineParts.add(slide)
    const bolt = new Mesh(new CylinderGeometry(0.005, 0.005, 0.021, 6), hubMetal)
    bolt.rotation.x = Math.PI * 0.5
    bolt.position.set(side * 0.028, 0.273, -0.052)
    engineParts.add(bolt)
  }
  // Recessed charge meter and runners on the back of the battery.
  const gauge = new Mesh(new RoundedBoxGeometry(0.079, 0.014, 0.032, 2, 0.006), blackPlastic)
  gauge.position.set(0, 0.444, -0.012)
  engineParts.add(gauge)
  for (let i = 0; i < 4; i++) {
    const bar = new Mesh(new RoundedBoxGeometry(0.01, 0.004, 0.013, 1, 0.002), i < 3 ? charge : engineGrey)
    bar.position.set((i - 1.5) * 0.015, 0.451, -0.012)
    engineParts.add(bar)
  }
  for (const s of [-1, 1]) {
    const rail = new Mesh(new RoundedBoxGeometry(0.019, 0.017, 0.103, 2, 0.007), blackPlastic)
    rail.position.set(s * 0.058, 0.441, 0)
    engineParts.add(rail)
    const screw = new Mesh(new CylinderGeometry(0.005, 0.005, 0.009, 6), hubMetal)
    screw.position.set(0.055 * s, 0.442, -0.061)
    engineParts.add(screw)
  }
  const vents = new Mesh(new RoundedBoxGeometry(0.078, 0.082, 0.022, 2, 0.01), blackPlastic)
  vents.position.set(0, 0.205, -0.056)
  engineParts.add(vents)
  for (let n = 0; n < 6; n++) {
    const rib = new Mesh(new RoundedBoxGeometry(0.079, 0.006, 0.01, 1, 0.002), orange)
    rib.position.set(0, 0.17 + n * 0.013, -0.066)
    engineParts.add(rib)
  }
  // An offset loop grip keeps the left forearm clear of the head.
  engineParts.add(
    cable(
      [
        [-0.034, -0.29, 0],
        [-0.174, -0.249, -0.035],
        [-0.36, -0.152, -0.069],
        [-0.401, -0.128, -0.132],
        [-0.35, -0.108, -0.167],
        [-0.196, -0.108, -0.167],
        [-0.05, -0.189, -0.133],
        [0.034, -0.29, 0],
      ],
      0.012
    )
  )
  engineParts.add(tube(new Vector3(-0.37, -0.108, -0.167), new Vector3(-0.191, -0.108, -0.167), 0.019, blackPlastic))
  engineParts.add(
    cable(
      [
        [0.06, 0.28, -0.04],
        [0.089, 0.142, -0.018],
        [0.026, -0.05, 0],
        [0.024, -0.28, 0],
        [0.02, -0.5, 0],
      ],
      0.004
    )
  )
  const clamp = new Mesh(new RoundedBoxGeometry(0.105, 0.053, 0.051, 2, 0.016), blackPlastic)
  clamp.position.y = -0.29
  engineParts.add(clamp)
  for (const side of [-1, 1]) {
    const bolt = new Mesh(new CylinderGeometry(0.008, 0.008, 0.061, 6), hubMetal)
    bolt.position.set(side * 0.036, -0.29, 0)
    engineParts.add(bolt)
    const end = new Mesh(new CylinderGeometry(0.023, 0.023, 0.008, 18), orange)
    end.rotation.z = Math.PI / 2
    end.position.set(side * 0.085 - 0.28, -0.108, -0.167)
    engineParts.add(end)
    for (let n = 0; n < 8; n++) {
      const ridge = new Mesh(new TorusGeometry(0.02, 0.0018, 4, 14), blackPlastic)
      ridge.rotation.y = Math.PI / 2
      ridge.position.set(side * (0.017 + 0.009 * n) - 0.28, -0.108, -0.167)
      engineParts.add(ridge)
    }
  }
  const control = new Mesh(new RoundedBoxGeometry(0.081, 0.088, 0.067, 3, 0.026), engineGrey)
  control.position.set(0.009, 0.001, 0)
  engineParts.add(control)
  for (const x of [-0.024, 0.061, 0.149, 0.158]) {
    const end = new Mesh(new CylinderGeometry(0.022, 0.022, 0.006, 18), orange)
    end.rotation.z = Math.PI / 2
    end.position.set(x, 0, 0)
    engineParts.add(end)
  }
  const trigger = new Mesh(new RoundedBoxGeometry(0.057, 0.04, 0.055, 3, 0.012), orange)
  trigger.position.set(0.076, -0.016, 0)
  engineParts.add(trigger)
  for (const y of [-0.55, -0.374, -0.266, -0.072, 0.055, 0.146]) {
    const sleeve = new Mesh(new CylinderGeometry(0.018, 0.019, 0.028, 20), blackPlastic)
    sleeve.position.y = y
    engineParts.add(sleeve)
  }
  const collar = new Mesh(new CylinderGeometry(0.025, 0.024, 0.064, 16), orange)
  collar.position.y = -0.29
  collar.scale.y = 1.37
  engineParts.add(collar)
  top.add(bake(engineParts))

  const group = new Group()
  group.add(head, shaft, top)
  group.visible = false
  const elbow = new Vector3()
  const arm = held ? addArm(group, top, 1, elbow) : null
  if (arm) {
    arm.grip.position.set(0.097, 0, 0)
    arm.grip.rotation.x = -0.78
  }
  const supportElbow = new Vector3()
  const support = held ? addArm(group, top, -1, supportElbow) : null
  if (support) {
    support.grip.position.set(-0.31, -0.108, -0.167)
    support.grip.rotation.set(-0.99, -0.48, 0.06, 'YXZ')
  }
  const dir = new Vector3()
  const along = new Vector3()
  const across = new Vector3()
  const normal = new Vector3()
  const basis = new Matrix4()
  let spin = 0

  return {
    group,
    top,
    /** Where the head is, on the ground. */
    head: head.position,
    show(visible: boolean) {
      group.visible = visible
    },
    /** Places the head at (headX, headZ) and the handle at `hands`. `speed` 0..1 is how fast the line spins. */
    update(headX: number, headZ: number, hands: Vector3, time: number, dt: number, speed: number, yaw = 0) {
      head.position.set(headX, 0, headZ)
      const from = dir.set(headX, 0.16, headZ)
      along.subVectors(hands, from)
      const length = along.length()
      shaft.position.copy(from)
      shaft.quaternion.setFromUnitVectors(UP, along.divideScalar(length))
      shaft.scale.set(1, length, 1)
      top.position.copy(hands)
      // Keep the handle perpendicular to the shaft as the player turns.
      top.quaternion.copy(shaft.quaternion)
      if (arm) {
        across.set(Math.cos(yaw), 0, -Math.sin(yaw))
        normal.crossVectors(across, along).normalize()
        across.crossVectors(along, normal)
        top.quaternion.setFromRotationMatrix(basis.makeBasis(across, along, normal))
        elbow.set(0.18, 0.37, 0.73).applyAxisAngle(UP, yaw).add(hands)
        arm.update()
        supportElbow.set(-0.63, 0.285, 0.78).applyAxisAngle(UP, yaw).add(hands)
        support?.update()
      }
      // The guard's open side faces away from the hands.
      guardTurn.rotation.y = Math.atan2(along.x, along.z) - Math.PI / 2

      spin += speed * dt * 70
      spinner.rotation.y = spin
      disc.visible = speed > 0.5
      strands.visible = !disc.visible
      head.position.y = Math.sin(time * 37) * 0.004 * speed
    },
  }
}

export type Trimmer = ReturnType<typeof createTrimmer>
