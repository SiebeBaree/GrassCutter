import { Group, MathUtils, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import type { Vec2 } from './field'
import { addArm } from './gloves'
import type { Driver } from './mower'
import { lightUniforms } from './light'
import { RIDER } from './tools'

export const RIDER_EYE = 1.76

/** The tractor's hubs, steering shaft and instruments have local pivots in the model. */
export function createRider(model: Group, held = false) {
  const group = new Group()
  const body = model.clone()
  group.add(body)
  group.visible = false
  body.getObjectByName('Driver')!.visible = held
  const footprint = body.getObjectByName('Footprint')!
  group.add(footprint)
  // Keep the parked machine unlit. Only the player and working robots draw power.
  const lamps: Mesh[] = []
  body.getObjectByName('Frame')!.traverse((part) => {
    if (!(part instanceof Mesh) || !(part.material instanceof MeshStandardMaterial)) return
    if (part.material.name !== 'Cluster' && part.material.name !== 'Lamp') return
    const lens = part.material.clone()
    lens.emissiveMap = lens.map
    lens.emissive.set(lens.name === 'Lamp' ? '#fff4da' : '#ffe7b0')
    lens.emissiveIntensity = 0
    lamps.push(part)
    part.material = lens
  })
  const needle = body.getObjectByName('Needle')!
  const steering = body.getObjectByName('Steering')!
  const wheels = ['FrontL', 'FrontR', 'RearL', 'RearR'].map((name) => {
    const hub = body.getObjectByName(name)!
    hub.rotation.order = 'YXZ'
    const front = name.startsWith('Front')
    return { hub, front, radius: front ? 0.219 : 0.311 }
  })

  // Place the hands in the rim's plane so the sleeves follow the wheel through a turn.
  const handles = new Group()
  handles.rotation.x = -Math.PI / 2
  steering.add(handles)
  const arms = held
    ? [-1, 1].map((side) => {
        const arm = addArm(body, handles, side, new Vector3(side * 0.465, 1.334, 0.36))
        arm.grip.position.set(side * 0.19, -0.003, 0)
        arm.grip.rotation.set(1.02, side * 0.24, -side * 1.58, 'YXZ')
        return arm
      })
    : []

  const centre = new Vector3()
  const forward: Vec2 = { x: 0, z: -1 }
  const last = new Vector3()
  let lastTime = 0
  let rpm = 0

  return {
    group,
    body,
    centre,
    forward,
    show(visible: boolean) {
      group.visible = visible
    },
    update(driver: Driver, time: number, running: boolean, steer: number) {
      forward.x = -Math.sin(driver.yaw)
      forward.z = -Math.cos(driver.yaw)
      centre.set(driver.x + forward.x * RIDER.ahead, 0, driver.z + forward.z * RIDER.ahead)
      group.position.set(driver.x, 0, driver.z)
      group.rotation.y = driver.yaw

      const dt = MathUtils.clamp(time - lastTime, 0, 0.1)
      lastTime = time
      const rolled = (driver.x - last.x) * forward.x + (driver.z - last.z) * forward.z
      last.copy(group.position)
      for (const { hub, front, radius } of wheels) {
        if (Math.abs(rolled) < 1) hub.rotation.x -= rolled / radius
        if (front) hub.rotation.y = -steer * 0.42
      }
      steering.rotation.y = -steer * 0.87
      for (const arm of arms) arm.update()

      const throttle = Math.min(1, Math.abs(rolled) / (Math.max(0.001, dt) * RIDER.speed))
      const darkness = 1 - lightUniforms.uDaylight.value
      for (const { material: lens } of lamps) {
        if (!(lens instanceof MeshStandardMaterial)) continue
        lens.emissiveIntensity = running || held ? darkness * (lens.name === 'Lamp' ? 3.5 : 0.6) : 0
      }
      rpm = MathUtils.damp(rpm, running ? 2100 + 1520 * throttle : 0, 6, dt)
      needle.rotation.y = (1 - rpm / 4000) * ((2 * Math.PI) / 3)
      body.position.y = running ? Math.sin(time * 132) * 0.0014 : 0
      body.rotation.z = running ? Math.sin(time * 99) * 0.0012 : 0
    },
    chute(out: Vector3) {
      return out.set(1.21, 0.116, -0.39).applyMatrix4(group.matrixWorld)
    },
  }
}

export type Rider = ReturnType<typeof createRider>
