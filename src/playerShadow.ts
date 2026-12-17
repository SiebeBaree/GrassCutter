import { InstancedMesh, MeshBasicMaterial, Object3D, SphereGeometry, Vector3 } from 'three'
import type { Player } from './player'
import type { ToolId } from './tools'

/** Fill in the parts of the gardener that are behind the camera. Only the sun's depth pass writes these. */
export function createPlayerShadow() {
  const mesh = new InstancedMesh(new SphereGeometry(1, 12, 8), new MeshBasicMaterial({ colorWrite: false, depthWrite: false }), 22)
  mesh.frustumCulled = false
  mesh.castShadow = true
  const pose = new Object3D()
  const bone = new Vector3()
  const up = new Vector3(0, 1, 0)
  function oval(x: number, y: number, z: number, rx: number, ry: number, rz: number, tilt = 0) {
    pose.position.set(x, y, z)
    pose.rotation.set(tilt, 0, 0)
    pose.scale.set(rx, ry, rz)
    pose.updateMatrix()
    mesh.setMatrixAt(mesh.count++, pose.matrix)
  }
  function limb(x: number, y: number, z: number, endX: number, endY: number, endZ: number, r: number) {
    bone.set(endX - x, endY - y, endZ - z)
    pose.position.set((x + endX) / 2, (y + endY) / 2, (z + endZ) / 2)
    pose.scale.set(r, bone.length() / 2 + 0.048, r)
    pose.quaternion.setFromUnitVectors(up, bone.normalize())
    pose.updateMatrix()
    mesh.setMatrixAt(mesh.count++, pose.matrix)
  }
  return {
    mesh,
    update(player: Player, tool: ToolId) {
      const { x, z, yaw, pitch } = player.state
      mesh.position.set(x, 0, z)
      mesh.rotation.y = yaw
      mesh.count = 0
      const riding = tool === 'rider'
      const stride = riding ? 0 : Math.min(1, player.speed / 2.6)
      const lift = riding ? 0.08 : 0.03 * stride * Math.abs(Math.sin(player.bob))
      const back = riding ? 0.25 : 0.085
      const tilt = Math.max(-0.74, Math.min(pitch, 0.54))
      oval(0, 1.21 + lift, back, 0.224, 0.367, 0.169, -0.063)
      oval(0, 1.438 + lift, back, 0.297, 0.096, 0.139)
      oval(0, 1.55 + lift, back, 0.081, 0.122, 0.084)
      oval(0, 1.66 + lift, back - 0.045, 0.102, 0.144, 0.12, tilt)
      oval(0, 1.733 + lift + Math.sin(tilt) * 0.1, back - 0.12, 0.109, 0.024, 0.145, tilt)
      for (const side of [-1, 1]) {
        const swing = side * stride * Math.sin(player.bob)
        if (!riding) {
          const foot = 0.1 + swing * 0.32
          const knee = foot * 0.46 - 0.047
          const ankle = 0.116 + 0.119 * stride * Math.max(0, side * Math.cos(player.bob))
          limb(side * 0.107, 1.003, back, side * 0.128, 0.52, knee, 0.125)
          limb(side * 0.128, 0.57, knee, side * 0.149, ankle, foot, 0.093)
          oval(side * 0.15, ankle - 0.037, foot - 0.06, 0.077, 0.084, 0.167)
        }
        // On the machines the visible sleeves already cast shadows from elbow to wrist.
        if (riding || tool === 'trimmer' || tool === 'mower') {
          limb(side * 0.22, 1.457 + lift, back, side * (riding ? 0.45 : 0.461), 1.348, 0.371, 0.095)
        } else {
          const elbow = back + 0.045 - swing * 0.075
          limb(side * 0.221, 1.428 + lift, back, side * 0.305, 1.124 + lift, elbow, 0.089)
          const held = side === 1
          const y = held ? 1.31 + 0.24 * tilt : 0.811
          const wrist = held ? -0.237 : elbow - 0.129 - swing * 0.128
          limb(side * 0.305, 1.124 + lift, elbow, side * 0.256, y + lift, wrist, 0.072)
          oval(side * 0.256, y + lift, wrist, 0.061, 0.083, 0.077)
        }
      }
      mesh.instanceMatrix.needsUpdate = true
    },
  }
}
