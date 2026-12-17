import {
  CatmullRomCurve3,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  SphereGeometry,
  Texture,
  TubeGeometry,
  Vector2,
  Vector3,
  type Object3D,
  type TextureLoader,
} from 'three'
import { bake } from './bake'
import wearUrl from './assets/workwear.webp'
import normalUrl from './assets/workwear-normal.webp'

const grain = new Texture()
const normalMap = new Texture()

/** The top half of the atlas is leather. The bottom half is woven twill. */
export async function loadWorkwear(loader: TextureLoader) {
  const maps = [
    [grain, wearUrl],
    [normalMap, normalUrl],
  ] as const
  await Promise.all(
    maps.map(async ([map, url]) => {
      const texture = await loader.loadAsync(url)
      map.image = texture.image
      map.wrapS = RepeatWrapping
      map.anisotropy = 4
      if (map === grain) map.colorSpace = SRGBColorSpace
      map.needsUpdate = true
    })
  )
}

const leather = new MeshStandardMaterial({ map: grain, normalMap, normalScale: new Vector2(0.85, 0.85), roughness: 0.73, vertexColors: true })
export const canvasJacket = new MeshStandardMaterial({ map: grain, normalMap, roughness: 0.92, vertexColors: true })
const piping = new MeshStandardMaterial({ color: '#3c2b21', roughness: 0.84 })
const brass = new MeshStandardMaterial({ color: '#aa8347', metalness: 0.74, roughness: 0.46 })
const tau = 2 * Math.PI
const bell = (n: number) => Math.exp(-n * n)

/** A stitched leather finger, in mm. Keep the seam on one side as the knuckles bend. */
export function glovedFinger(path: [number, number, number][], radius: number, gripFacing?: Vector3) {
  const points = path.map(([x, y, z]) => new Vector3(x, y, z))
  const curve = new CatmullRomCurve3(points)
  // Mower and trimmer grips always sit at arm's length.
  const facing = gripFacing ?? new Vector3(0, 0.15, -1)
  const sides = gripFacing ? 20 : 32
  const rows = gripFacing ? 44 : 72
  const stem = gripFacing ? 37 : 60
  const geometry = new TubeGeometry(curve, rows, radius, sides, false)
  const frames = curve.computeFrenetFrames(stem, false)
  const centers = curve.getSpacedPoints(stem)
  const vertices = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const uv = geometry.getAttribute('uv')
  const colors = new Float32BufferAttribute(new Float32Array(vertices.count * 3), 3)
  const p = new Vector3()
  const direction = new Vector3()
  const mid = Math.round(stem * 0.74)
  const variation = Math.sin(points[0].z * 0.073 + radius)
  const angle = Math.atan2(facing.dot(frames.binormals[mid]), -facing.dot(frames.normals[mid])) - 0.64 + variation * 0.13
  for (let row = 0; row <= rows; row++) {
    const segment = Math.min(row, stem)
    const t = segment / stem
    const cap = ((row - segment) / (rows - stem)) * Math.PI * 0.5
    const v = row / rows + 0.036 * variation * Math.sin((Math.PI * row) / rows)
    for (let k = 0; k <= sides; k++) {
      const index = row * (sides + 1) + k
      const phi = angle + tau * (k / sides - 0.25)
      direction.copy(frames.normals[segment]).multiplyScalar(-Math.cos(phi)).addScaledVector(frames.binormals[segment], Math.sin(phi))
      const bent = t + 0.026 * Math.cos(phi) + 0.01 * Math.sin(phi * 2 + 1.6)
      const crease = bell((bent - 0.61) / 0.014) + 0.55 * bell((bent - 0.669) / 0.019) + 0.66 * bell((bent - 0.37) / 0.024)
      const knuckles = 0.075 * bell((bent - 0.32) / 0.075) + 0.09 * bell((bent - 0.63) / 0.095)
      const pad = 1 + 0.19 * (1 - t) - 0.055 * bell((t - 0.79) / 0.075) - 0.055 * bell((t - 0.97) / 0.08)
      const roll = bell((t - 0.95 + 0.02 * Math.sin(2 * phi)) / 0.019) * 0.041
      const thickness = (pad + knuckles + roll - 0.066 * crease + 0.014 * Math.sin(t * 82 + phi * 2)) * radius
      p.copy(centers[segment]).addScaledVector(direction, thickness * Math.pow(Math.cos(cap), 0.83))
      p.addScaledVector(frames.tangents[segment], radius * 0.91 * Math.sin(cap))
      vertices.setXYZ(index, p.x, p.y, p.z)
      const light = (0.61 + 0.39 * t) * (1 - 0.24 * crease) * (1 + 0.08 * Math.sin(phi + t * 1.6))
      colors.setXYZ(index, light, light, light)
      uv.setXY(index, k / sides, 1 - (6 + 500 * v) / 1024)
    }
  }
  geometry.setAttribute('color', colors)
  geometry.computeVertexNormals()
  for (let i = 0; i < vertices.count; i += sides + 1) {
    direction
      .fromBufferAttribute(normal, i)
      .add(p.fromBufferAttribute(normal, i + sides))
      .normalize()
    for (const j of [i, i + sides]) normal.setXYZ(j, direction.x, direction.y, direction.z)
  }
  return new Mesh(geometry, leather)
}

/** A rounded palm with a seam running across the back of the hand. */
function makePalm() {
  const geometry = new SphereGeometry(1, 32, 20)
  const uv = geometry.getAttribute('uv')
  const colors = new Float32BufferAttribute(new Float32Array(uv.count * 3), 3)
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i)
    const v = uv.getY(i)
    uv.setXY(i, u + 0.19, 0.59 + v * 0.4)
    const shade = 0.48 + 0.46 * v
    colors.setXYZ(i, shade, shade, shade)
  }
  geometry.setAttribute('color', colors)
  return new Mesh(geometry, leather)
}

/** The thumb follows the clipper lever, with the index pad under the lower spring. */
export function clipperGrip() {
  const grip = new Group()
  const palm = makePalm()
  palm.scale.set(50, 33, 24)
  palm.rotation.z = 0.34
  palm.position.set(-57, -17, 7)
  const thumb = glovedFinger(
    [
      [-65, -14, -3],
      [-46, 12, -9],
      [-21, 29, -7],
      [-5, 34, -1],
      [6, 33, 1],
    ],
    12.5
  )
  grip.add(
    palm,
    thumb,
    glovedFinger(
      [
        [-38, 6, 13],
        [-12, 8, 21],
        [14, 2, 23],
        [20, -9, 9],
        [14, -10, -4],
      ],
      10.5
    ),
    glovedFinger(
      [
        [-41, -8, 16],
        [-13, -11, 19],
        [8, -23, 10],
        [4, -27, -5],
      ],
      10.8
    ),
    glovedFinger(
      [
        [-45, -23, 15],
        [-26, -30, 18],
        [-13, -37, 9],
        [-11, -36, -3],
      ],
      10.2
    ),
    glovedFinger(
      [
        [-49, -30, 9],
        [-36, -42, 6],
        [-29, -43, -4],
      ],
      8.7
    )
  )
  return { grip, thumb }
}

/** Wrap the fingers over a horizontal grip. Only the player models have sleeves. */
function grasp() {
  const hand = new Group()
  const back = makePalm()
  back.position.set(1, 24, 33)
  back.scale.set(45, 28, 52)
  back.rotation.x = -0.16
  hand.add(back)
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 21
    const n = i === 3 ? 4 : 0
    hand.add(
      glovedFinger(
        [
          [x * 0.86, 23, 42],
          [x, 35 - n, 7 + n],
          [x, 26, -18 + n],
          [x, -2, -31],
          [x, -21, -21],
        ],
        10.98 - i * 0.46,
        new Vector3(0, 1, -0.5)
      )
    )
  }
  hand.add(
    glovedFinger(
      [
        [-27, 24, 57],
        [-43, 7, 32],
        [-45, -16, 11],
        [-33, -28, -5],
      ],
      13.5,
      new Vector3(0, 0.15, -1)
    )
  )
  const cuff = new Mesh(new CylinderGeometry(36, 39, 45, 24), piping)
  cuff.position.set(0, 28, 76)
  cuff.rotation.x = Math.PI / 2 - 0.18
  hand.add(cuff)
  for (const z of [65, 90]) {
    const band = new Mesh(new CylinderGeometry(40, 40, 5, 24), piping)
    band.rotation.x = cuff.rotation.x
    band.position.set(0, 23 + 0.18 * (z - 42), z)
    hand.add(band)
  }
  return bake(hand)
}

const hand = grasp()
const wrist = new Vector3()
const direction = new Vector3()
const up = new Vector3(0, 1, 0)

/** Connect a moving grip to a fixed elbow. Both endpoints are in the machine's coordinate system. */
export function addArm(root: Group, handle: Object3D, side: number, elbow: Vector3) {
  const grip = hand.clone()
  grip.scale.set(0.001 * side, 0.001, 0.001)
  handle.add(grip)
  const arm = new Group()
  const geometry = new CylinderGeometry(0.047, 0.068, 1, 44, 96)
  const vertices = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv')
  const colors = new Float32BufferAttribute(new Float32Array(vertices.count * 3), 3)
  for (let i = 0; i < vertices.count; i++) {
    const h = vertices.getY(i)
    const t = 0.5 - h
    const x = vertices.getX(i)
    const z = vertices.getZ(i)
    const phi = Math.atan2(x, z)
    const s = t + 0.04 * Math.sin(2 * phi + 12 * t + side) + 0.016 * Math.sin(phi * 3 - 5 * t)
    const ridge = 0.071 * Math.sin(s * 39 + 0.83 * Math.cos(s * 9 + phi)) + 0.044 * Math.cos(s * 68 - phi * 2.0)
    const gather = bell((s - 0.18) / 0.17) + 0.55 * bell((s - 0.66) / 0.37)
    const pinch =
      bell((s - 0.218) / 0.014) +
      bell((s - 0.086) / 0.017) +
      0.7 * bell((s - 0.326) / 0.025) +
      0.79 * bell((s - 0.553) / 0.017) +
      0.38 * bell((s - 0.747) / 0.018)
    const round = 1.025 + 0.18 * Math.sin(t * Math.PI) + 0.055 * Math.cos(phi * 3 + s * 3.4)
    const crease = 0.023 * Math.sin(phi * 5 - t * 42) + 0.011 * Math.sin(73 * t + phi * 3)
    const bulk = t < 0.064 ? 0.98 : round + ridge * gather - 0.1 * pinch + crease
    vertices.setXYZ(i, x * bulk + side * 0.021 * Math.sin(t * Math.PI), h, z * bulk)
    uv.setXY(i, uv.getX(i) + 0.31, 0.5 - (6 + 500 * t) / 1024)
    const shade = (1 - 0.39 * pinch) * (0.76 + 0.22 * Math.sin(Math.PI * t) - 0.32 * bell((t - 0.024) / 0.045) + 0.88 * ridge * gather)
    colors.setXYZ(i, shade, shade, shade)
  }
  geometry.setAttribute('color', colors)
  geometry.computeVertexNormals()
  const sleeve = new Mesh(geometry, canvasJacket)
  // The rolled edges and snap move with the cuff, independent of sleeve length.
  const cuffGeometry = new CylinderGeometry(0.045, 0.051, 0.065, 40, 20, true)
  const cuffUvs = cuffGeometry.getAttribute('uv')
  const cuffVertices = cuffGeometry.getAttribute('position')
  const cuffColors = new Float32BufferAttribute(new Float32Array(cuffUvs.count * 3), 3)
  for (let i = 0; i < cuffUvs.count; i++) {
    const u = cuffUvs.getX(i)
    const v = cuffUvs.getY(i)
    const edge = Math.min(v, 1 - v)
    const roll = bell((edge - 0.05) / 0.038)
    const expansion = 1 + 0.029 * roll - 0.1 * bell(edge / 0.023) + 0.012 * Math.sin(u * tau * 5 + v)
    cuffVertices.setXYZ(i, cuffVertices.getX(i) * expansion, cuffVertices.getY(i), cuffVertices.getZ(i) * expansion)
    cuffUvs.setXY(i, u + 0.12, 0.535 + v * 0.34)
    const value = 0.56 - 0.24 * bell((edge - 0.11) / 0.041)
    cuffColors.setXYZ(i, value, value, value)
  }
  cuffGeometry.setAttribute('color', cuffColors)
  cuffGeometry.computeVertexNormals()
  const cuff = new Mesh(cuffGeometry, leather)
  const socket = new Mesh(new CylinderGeometry(0.009, 0.011, 0.003, 24), piping)
  const closure = new Mesh(new CylinderGeometry(0.0065, 0.0075, 0.002, 24), brass)
  closure.position.y = 0.0022
  socket.add(closure)
  socket.position.set(side * 0.019, 0, 0.044)
  socket.rotation.x = Math.PI / 2
  socket.rotation.z = -side * 0.4
  cuff.add(socket)
  root.add(arm)
  arm.add(cuff, sleeve)
  return {
    grip,
    update() {
      wrist.set(0, 33, 86)
      // No world matrices needed. The handle can turn independently of the vehicle.
      for (let part: Object3D | null = grip; part && part !== root; part = part.parent) {
        part.updateMatrix()
        wrist.applyMatrix4(part.matrix)
      }
      direction.subVectors(wrist, elbow)
      const length = direction.length()
      arm.position.copy(wrist)
      arm.quaternion.setFromUnitVectors(up, direction.normalize())
      sleeve.scale.y = length
      sleeve.position.y = -0.5 * length - 0.04
      cuff.position.y = -0.019
    },
  }
}
