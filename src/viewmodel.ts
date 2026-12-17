import {
  BufferGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  DirectionalLight,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Path,
  PerspectiveCamera,
  PointLight,
  ShaderChunk,
  Quaternion,
  Scene,
  Shape,
  SplineCurve,
  TorusGeometry,
  Vector2,
  Vector3,
  type Texture,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { bake, castShadows } from './bake'
import { ash, finish } from './finishes'
import { clipperGrip, glovedFinger } from './gloves'
import { SUN_DIR } from './light'
import { CLIPPER, SCISSORS, SICKLE, sickleSweep, type ToolId } from './tools'

/** Seconds to lower one tool and raise the next. */
const SWAP_TIME = 0.32

type Point = readonly [number, number]

const brushed = finish('#c2baaa', 0.91, 0.43)
const steel = finish('#d3c7b1', 0.92, 0.32)
const darkSteel = finish('#504d47', 0.82, 0.52)
const orangeGrip = finish('#ad3910', 0, 0.59)
const softGrip = finish('#272520', 0, 0.73)
const wood = new MeshStandardMaterial({ color: '#b67a46', map: ash, roughness: 0.56 })
const satin = finish('#dddeda', 0.94, 0.29)
const polish = finish('#f4f3ef', 0.98, 0.17)
const cap = finish('#454649', 0.74, 0.37)
const springMetal = satin.clone()
springMetal.vertexColors = true
const brass = finish('#d7a24f', 0.79, 0.42)

/**
 * A bent metal plate in millimetres. The side profile follows a smooth curve through `centre`;
 * seen from above it is `width` wide with ends rounded by the given radii. The top is slightly domed.
 */
function plate(centre: readonly Point[], width: number, thickness: number, roundBack: number, roundFront: number, surface: 'upper' | 'lower' | 'lever') {
  const rows = new SplineCurve(centre.map(([x, y]) => new Vector2(x, y))).getSpacedPoints(64)
  const x0 = rows[0].x
  const x1 = rows[rows.length - 1].x
  const half = (x: number) => {
    const back = x - x0 < roundBack ? Math.sqrt(1 - ((roundBack - (x - x0)) / roundBack) ** 2) : 1
    const front = x1 - x < roundFront ? Math.sqrt(1 - ((roundFront - (x1 - x)) / roundFront) ** 2) : 1
    const waist = surface === 'lever' ? 0.23 : 0.11
    return (width / 2) * Math.max(0.25, Math.min(back, front)) * (1 - waist * Math.sin((Math.PI * (x - x0)) / (x1 - x0)) ** 2)
  }
  // Sweep a rolled sheet section along the spine. The two tiny flats on each side
  // keep the bevel highlight off the face, including where the lever curves.
  const positions: number[] = [],
    uv: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  const t = thickness / 2,
    b = t * 0.32
  const sections = [
    [-1, b, t - b],
    [-1, b * 2, t],
    [-0.82, 0, t + 0.18],
    [-0.62, 0, t + 0.35],
    [0, 0, t + 0.45],
    [0.62, 0, t + 0.35],
    [0.82, 0, t + 0.18],
    [1, -2 * b, t],
    [1, -b, t - b],
    [1, 0, t - 2 * b],
    [1, 0, -t + b],
    [1, -b, -t],
    [0, 0, -t],
    [-1, b, -t],
    [-1, 0, -t + b],
    [-1, 0, t - 2 * b],
  ]
  const n = sections.length
  for (const [j, p] of rows.entries()) {
    const widthAt = half(p.x)
    for (const [k, [side, margin, dy]] of sections.entries()) {
      const z = side * widthAt + margin
      const curve = surface === 'lever' ? 0 : Math.max(0, p.x - 55) / 8
      positions.push(p.x + curve * curve * 1.22 * side * side, p.y + dy, z)
      uv.push(z / width + 0.5, (p.x - x0) / 38)
      // Occlusion between the springs, and the soft reflection of the leather on the handle.
      const inner = surface === 'lower' ? dy > 0 : dy < 0
      const contact = surface === 'lever' ? Math.exp(-(((p.x + 47) / 16) ** 2)) : Math.exp(-(((p.x - 9) / 12) ** 2))
      const weight = inner ? 0.33 + 0.21 * Math.abs(side) : 1
      const brightness = weight * (1 - 0.46 * contact) * (Math.abs(side) > 0.9 ? 1.23 : 1)
      colors.push(brightness, brightness * (1 - 0.1 * contact), brightness * (1 - 0.21 * contact))
      if (!j) continue
      const a = (j - 1) * n + k,
        c = (j - 1) * n + ((k + 1) % n)
      indices.push(a, c, a + n, c, c + n, a + n)
    }
  }
  for (const end of [0, (rows.length - 1) * n]) {
    for (let i = 1; i < n - 1; i++) indices.push(end, end + i + (end ? 0 : 1), end + i + (end ? 1 : 0))
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** A flat outline in the XY plane, extruded `thickness` thick and laid down so +Y points forward (-Z) and the thickness points up. */
function flatPiece(shape: Shape, thickness: number, bevel: number, uvScale = 5.5) {
  const geometry = new ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 24,
  })
  const uv = geometry.getAttribute('uv')
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * uvScale, uv.getX(i) * uvScale + 0.5)
  geometry.rotateX(-Math.PI / 2)
  return geometry
}

/** A capsule from a to b. */
function rod(a: Vector3, b: Vector3, radius: number, material: MeshStandardMaterial) {
  const dir = b.clone().sub(a)
  const mesh = new Mesh(new CapsuleGeometry(radius, Math.max(0.001, dir.length() - radius * 2), 6, 14), material)
  mesh.position.copy(a).add(b).multiplyScalar(0.5)
  mesh.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize()))
  return mesh
}

/** The nail clipper, built along +x in millimetres (jaws at the front), then turned to point into the screen. */
export function createClipper(held = false) {
  const lowerJaw = new Mesh(
    plate(
      [
        [0, 0],
        [6, 0],
        [22, -0.5],
        [39, -0.1],
        [52, 0.18],
        [60, 0.83],
        [63, 2.1],
      ],
      14.8,
      1.56,
      6.4,
      0.43,
      'lower'
    ),
    springMetal
  )
  const upperJaw = new Mesh(
    plate(
      [
        [0, 1.59],
        [6, 1.74],
        [13, 3.8],
        [29, 7.06],
        [46, 8.35],
        [56, 8.4],
        [62.9, 7.31],
      ],
      14.8,
      1.52,
      6.4,
      0.43,
      'upper'
    ),
    springMetal
  )
  const upperPivot = new Group()
  upperPivot.add(upperJaw)
  // Two opposed lips, with the ground faces inset slightly from the sides.
  for (const sign of [-1, 1]) {
    const jaw = sign === 1 ? lowerJaw : upperJaw
    const edge = new RoundedBoxGeometry(1.7, 1.68, 14.29, 6, 0.26)
    const points = edge.getAttribute('position')
    for (let i = 0; i < points.count; i++) {
      const curve = points.getZ(i) / 7.15
      points.setX(i, points.getX(i) + 1.14 * curve * curve)
    }
    edge.computeVertexNormals()
    const lip = new Mesh(edge, polish)
    lip.rotation.z = -sign * 0.21
    lip.position.set(62.35, sign === 1 ? 2.67 : 6.56, 0)
    jaw.add(lip)
  }
  const leverPivot = new Group()
  leverPivot.position.set(51, 11.31, 0)
  const lever = new Mesh(
    plate(
      [
        [-62, 10.6],
        [-57, 10.68],
        [-46, 9.52],
        [-31, 5.75],
        [-13, 0.63],
        [-8, -0.82],
        [-4, -0.36],
        [3, 0.08],
      ],
      12.3,
      1.88,
      5.8,
      3,
      'lever'
    ),
    springMetal
  )
  // The thumb pad and its ribs share the spring's spine.
  const pad = new Mesh(
    plate(
      [
        [-59, 11.38],
        [-55, 11.53],
        [-46, 10.43],
        [-32, 6.91],
        [-26, 5.25],
      ],
      9.5,
      0.96,
      4.4,
      4.25,
      'lever'
    ),
    softGrip
  )
  lever.add(pad)
  for (let n = 0; n < 11; n++) {
    const x = -54 + n * 2.3
    const y = 12.4 - 0.218 * n - 0.029 * n * n
    for (const sign of [-1, 1]) {
      lever.add(rod(new Vector3(x, y, 0), new Vector3(x + 0.78, y - 0.42, sign * 3.68), 0.34, darkSteel))
    }
  }
  for (const x of [-21, -19.3, -17.6]) {
    const mark = new Mesh(new RoundedBoxGeometry(0.85, 0.19, 4.7, 2, 0.09), cap)
    mark.rotation.set(0, -0.36, -0.285, 'ZXY')
    mark.position.set(x, 2.015 - (x + 13) * 0.283, 0)
    lever.add(mark)
  }
  leverPivot.add(bake(lever))

  const fittings = new Group()
  const pin = new Mesh(new CylinderGeometry(2.2, 2.2, 13.4, 28), cap)
  pin.position.set(51, 5.29, 0)
  const head = new Mesh(new RoundedBoxGeometry(5.15, 4.5, 6.12, 3, 1.12), satin)
  head.position.set(51, 12.7, 0)
  const stop = new Mesh(new CylinderGeometry(1.32, 1.32, 10.74, 26), polish)
  stop.rotation.x = Math.PI / 2
  stop.position.set(51, 13.48, 0)
  const slot = new Mesh(new RoundedBoxGeometry(1.1, 0.24, 4.32, 1, 0.1), darkSteel)
  slot.position.set(51, 14.96, 0)
  fittings.add(head, stop, slot, pin, lowerJaw)
  for (const z of [-5.4, 5.4]) {
    const end = new Mesh(new CylinderGeometry(0.78, 1.04, 0.27, 20), cap)
    end.rotation.x = Math.PI / 2
    end.position.set(51, 13.48, z)
    fittings.add(end)
  }
  // Rolled lanyard eye at the heel and ferrules where the post meets each spring.
  for (const [x, y, radius] of [
    [6, 3.13, 2.5],
    [51, 1.05, 2.69],
    [51, -0.76, 2.6],
  ]) {
    const washer = new Mesh(new TorusGeometry(radius, 0.46, 8, 24), x === 6 ? brass : polish)
    washer.position.set(x, y, 0)
    washer.rotation.x = Math.PI / 2
    const insert = new Mesh(new CylinderGeometry(radius - 0.24, radius, 0.6, 24), x === 6 ? softGrip : darkSteel)
    insert.position.set(x, y - 0.19, 0)
    fittings.add(washer, insert)
  }
  // Folded file swings about the same eye and rests between the two leaves.
  const file = new Mesh(new RoundedBoxGeometry(32, 1.18, 7.1, 2, 0.51), satin)
  file.position.set(25.1, 2.1, 0)
  file.rotation.z = 0.034
  fittings.add(file)
  for (let i = 0; i < 20; i++) {
    const x = 23 + i * 0.86
    const ridge = new Mesh(new RoundedBoxGeometry(0.27, 0.26, 6.52, 1, 0.1), cap)
    ridge.position.set(x, 2.72 + (x - 25.1) * 0.034, 0)
    ridge.rotation.y = -0.32
    fittings.add(ridge)
  }
  const body = new Group()
  body.add(bake(fittings), upperPivot, leverPivot)
  const hand = held ? clipperGrip() : null
  if (hand) body.add(hand.grip)
  body.scale.setScalar(0.00121)
  body.rotation.set(-0.22, 2.53, 0.25, 'YZX')
  const holder = new Group()
  holder.add(body)
  return {
    holder,
    rest: new Vector3(0.109, -0.077, -0.243),
    actionTime: CLIPPER.interval,
    animate(p: number) {
      const press = Math.sin(Math.PI * Math.min(1, p * 1.25))
      leverPivot.rotation.z = press * 0.242
      upperPivot.rotation.z = -press * 0.035
      if (hand) {
        hand.thumb.position.y = -10.3 * press
        hand.thumb.position.x = 0.82 * press
      }
      holder.position.x -= press * 0.012
      holder.position.y += press * 0.006
      holder.position.z -= press * 0.025
    },
  }
}

/** A pair of stamped blades. Keep a separate row at each change of slope so the flat, hollow and polished bevel each catch the sky. */
function scissorBlade() {
  const shape = new SplineCurve([
    new Vector2(8, 3.8),
    new Vector2(5.5, 4.6),
    new Vector2(-1, 7.3),
    new Vector2(-4.4, 8.1),
    new Vector2(-5.3, 7.4),
    new Vector2(-5.6, 6.8),
    new Vector2(-3.9, 5.1),
    new Vector2(-1.6, 2.4),
    new Vector2(0, 0.27),
  ])
  const rows = [-24, -16, -7, 4, 19, 44, 74, 96, 108]
  // Left edge to right edge across the bevel, then around the flat underside.
  const profile = [
    [-1, 0.15],
    [-1, 0.78],
    [-0.92, 0.98],
    [-0.81, 1],
    [0.35, 0.89],
    [0.38, 0.845],
    [0.92, 0.15],
    [1, 0.04],
    [1, 0],
    [0.85, 0],
    [-0.65, 0],
    [-0.81, 0],
    [-0.99, 0.1],
  ]
  const vertices: number[] = [],
    uv: number[] = [],
    indices: number[] = [],
    colors: number[] = []
  const polish = [0.86, 0.94, 1.15, 0.88, 0.77, 1.3, 1.42, 1.58, 1.42, 1.06, 0.87, 0.79, 1.21]
  const n = profile.length
  for (let j = 0; j <= 64; j++) {
    const t = j / 64
    const p = shape.getPoint(t)
    const k = Math.min(7, Math.floor(t * 8))
    const z = -(rows[k] + (rows[k + 1] - rows[k]) * (t * 8 - k))
    const h = (3 - 1.6 * t) * (1 - 0.64 * t ** 15)
    for (const [i, [side, level]] of profile.entries()) {
      const x = p.x + p.y * side
      vertices.push(x, level * h, z)
      uv.push((x + 14) / 25, z / 39)
      const exposure = 0.53 + 0.47 * Math.min(1, Math.hypot(x, z) / 13)
      const shade = exposure * polish[i]
      colors.push(shade, shade, shade)
      if (!j) continue
      const a = (j - 1) * n + i,
        b = (j - 1) * n + ((i + 1) % n)
      indices.push(a, b, a + n, b, b + n, a + n)
    }
  }
  for (const end of [0, n * 64]) {
    for (let k = 1; k < n - 1; k++) indices.push(end, end + k + (end ? 0 : 1), end + k + (end ? 1 : 0))
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return new Mesh(geo, springMetal)
}

function scissorGrip(thumb: boolean) {
  const ring = new Group()
  const outline = new Shape()
  const reach = thumb ? 72 : 87
  outline.moveTo(2, -16)
  outline.quadraticCurveTo(6, -13, 13, -15)
  outline.bezierCurveTo(19, -26, 35, -24, 39, -39)
  outline.bezierCurveTo(45, -56, 36, -reach, 19, -reach)
  outline.bezierCurveTo(6, -reach, 2, -reach + 9, 2, -49)
  outline.bezierCurveTo(2, -29, 6, -34, 2, -16)
  const aperture = thumb ? 17 : 24
  const centre = thumb ? 50 : 57
  const opening = new Path()
  opening.absellipse(20, -centre, 14.4, aperture, 0, Math.PI * 2, true)
  outline.holes.push(opening)
  function mould(form: Shape, material: MeshStandardMaterial, height: number, radius: number) {
    const geo = flatPiece(form, height, radius, 0.026)
    geo.translate(0, -height * 0.5 + 1, 0)
    ring.add(new Mesh(geo, material))
  }
  mould(outline, orangeGrip, 6.8, 1.67)
  // Matching parting line around the injection-moulded handle.
  mould(outline, softGrip, 0.19, 1.81)
  const cushion = new Shape()
  cushion.absellipse(20, -centre, 15.2, aperture + 0.68, 0, Math.PI * 2, false)
  const inside = new Path()
  inside.absellipse(20, -centre, 12.6, aperture - 2.65, 0, Math.PI * 2, true)
  cushion.holes.push(inside)
  mould(cushion, softGrip, 9.3, 1.21)
  const thumbStop = new Mesh(new RoundedBoxGeometry(4, 8.7, 9, 2, 1.43), softGrip)
  thumbStop.position.set(2, 1, 39)
  ring.add(thumbStop)
  const capGeo = new CylinderGeometry(2.4, 2.7, 0.95, 24)
  for (const side of [-1, 1]) {
    const insert = new Mesh(capGeo, satin)
    insert.position.set(10, 1 + side * 5, 22)
    const slot = new Mesh(new CylinderGeometry(0.91, 0.91, 1.13, 6), cap)
    slot.position.copy(insert.position)
    ring.add(insert, slot)
  }
  for (let i = 0; i < 6; i++) {
    const x = 16 + i * 2.7,
      z = 24 + i * 1.25
    ring.add(rod(new Vector3(x, 6, z), new Vector3(x - 2, 6, z + 4.2), 0.52, softGrip))
  }
  return bake(ring)
}

/** The handles and fingers rotate about a fixed rivet in the same frame as the blades. */
export function createScissors(held = false) {
  const body = new Group()
  const blade = scissorBlade()
  const half = (thumb: boolean) => {
    const g = new Group()
    const bladeAndGrip = new Group()
    bladeAndGrip.add(blade.clone(), scissorGrip(thumb))
    const bolster = new Mesh(new RoundedBoxGeometry(8, 3.8, 9.3, 3, 1.6), cap)
    bolster.position.set(5.5, 1.1, 13.05)
    bolster.rotation.y = 0.51
    bladeAndGrip.add(bolster)
    if (thumb) bladeAndGrip.rotation.z = Math.PI
    g.add(bladeAndGrip)
    if (held) {
      const path: [number, number, number][] = thumb
        ? [
            [34, -69, 129],
            [0, -39, 76],
            [-18, -18, 55],
            [-19, 6, 49],
            [-15, 14, 41],
          ]
        : [
            [23, -61, 116],
            [16, -32, 80],
            [21, -16, 57],
            [19, 4, 50],
            [18, 14, 42],
          ]
      g.add(glovedFinger(path, thumb ? 9.8 : 10.4))
      if (!thumb) {
        g.add(
          glovedFinger(
            [
              [43, -65, 127],
              [20, -38, 92],
              [19, -22, 78],
              [21, -4, 69],
              [17, 11, 62],
            ],
            9.68
          )
        )
      }
    }
    return g
  }
  const left = half(false)
  const right = half(true)
  left.position.y = 0.08
  right.position.y = -0.08
  const hub = new Group()
  for (const [r, h, y, metal] of [
    [6.5, 1.2, 2.72, darkSteel],
    [5.41, 0.84, 3.47, brass],
    [4.3, 0.77, 4.02, polish],
    [5.15, 0.84, -3.04, cap],
  ] as const) {
    const disc = new Mesh(new CylinderGeometry(r - 0.17, r, h, 40), metal)
    disc.position.y = y
    hub.add(disc)
  }
  const recess = new Mesh(new RoundedBoxGeometry(6.7, 0.23, 0.95, 2, 0.1), darkSteel)
  recess.position.y = 4.4
  recess.rotation.y = 0.63
  hub.add(recess)
  body.scale.setScalar(0.001)
  body.add(left, right, bake(hub))
  body.rotation.set(0.175, 0.59, 0.47, 'YXZ')
  const holder = new Group()
  holder.add(body)
  return {
    holder,
    rest: new Vector3(0.096, -0.056, -0.26),
    actionTime: SCISSORS.interval,
    animate(p: number) {
      const press = Math.sin(Math.PI * Math.min(1, p * 1.4))
      const angle = 0.28 * (1 - press)
      left.rotation.y = angle
      right.rotation.y = -angle
      holder.position.z -= press * 0.025
      holder.position.y += press * 0.004
    },
  }
}

/** A sickle in metres: wooden handle toward you (+Z), crescent blade ahead curving to the left. */
export function createSickle(held = false) {
  // Outer and inner arcs of the crescent meet at the point.
  const blade = new Shape()
  blade.moveTo(0.006, -0.004)
  blade.absarc(-0.082, 0.07, 0.112, -0.67, 2.95, false)
  blade.absarc(-0.075, 0.062, 0.088, 2.88, -0.55, true)
  blade.closePath()
  const bladeGeometry = flatPiece(blade, 0.0018, 0.0006)

  const handle = new LatheGeometry(
    [
      [0, 0],
      [0.012, 0.001],
      [0.0155, 0.012],
      [0.0165, 0.05],
      [0.015, 0.1],
      [0.0125, 0.125],
      [0, 0.127],
    ].map(([r, y]) => new Vector2(r, y)),
    20
  )
  handle.rotateX(Math.PI / 2)
  const handleMesh = new Mesh(handle, wood)
  handleMesh.position.z = 0.012
  const ferrule = new Mesh(new CylinderGeometry(0.0135, 0.0135, 0.016, 20), darkSteel)
  ferrule.rotation.x = Math.PI / 2
  ferrule.position.z = 0.008
  const tang = rod(new Vector3(0.004, 0.0009, 0.004), new Vector3(0.006, 0.0009, -0.012), 0.004, darkSteel)

  const sickle = new Group()
  sickle.add(new Mesh(bladeGeometry, steel), handleMesh, ferrule, tang)
  for (const z of [0.007, 0.012, 0.015]) {
    const band = new Mesh(new TorusGeometry(0.01355, 0.00055, 5, 22), brushed)
    band.position.z = z
    sickle.add(band)
  }
  for (const z of [0.021, 0.024, 0.118, 0.122]) {
    const ring = new Mesh(new TorusGeometry(z < 0.03 ? 0.0151 : 0.01485, 0.00093, 7, 32), brass)
    ring.position.z = z
    sickle.add(ring)
  }
  if (held) {
    const palm = new Group()
    for (let n = 0; n < 4; n++) {
      const z = 62 + n * 20
      palm.add(
        glovedFinger(
          [
            [56, -15, z + 89],
            [35, -26, z + 31],
            [16, -21, z],
            [-12, -20, z],
            [-23, -4, z],
            [-14, 14, z - 3],
          ],
          10.4 - 0.41 * n
        )
      )
    }
    palm.add(
      glovedFinger(
        [
          [76, 4, 210],
          [43, 5, 131],
          [26, 21, 92],
          [13, 25, 64],
          [1, 25, 48],
        ],
        12.2
      )
    )
    palm.scale.setScalar(0.001)
    sickle.add(palm)
  }
  // The hand holds the far end of the handle; the swing pivots there.
  sickle.position.z = -0.135
  const grip = new Group()
  grip.add(sickle)

  const holder = new Group()
  holder.add(grip)
  return {
    holder,
    rest: new Vector3(0.136, -0.132, -0.286),
    actionTime: SICKLE.swing,
    animate(p: number) {
      const seconds = p * SICKLE.swing
      const cutEnd = SICKLE.swing * SICKLE.cutShare
      const cutting = seconds < cutEnd
      // 0 at rest on the right, 1 at the end of the cut on the left, then back.
      const back = Math.min(1, (seconds - cutEnd) / (SICKLE.swing - cutEnd))
      const across = cutting ? (1 - sickleSweep(seconds)) / 2 : 1 - back * back * (3 - 2 * back)
      const lift = cutting ? 0 : Math.sin(across * Math.PI)
      grip.rotation.set(0.21 + lift * 0.3, -0.25 + across * 1.25, -0.38, 'YXZ')
      holder.position.x -= across * 0.09
      holder.position.y += lift * 0.03 - (cutting ? Math.sin(across * Math.PI) * 0.02 : 0)
    },
  }
}

export type HandTool = ReturnType<typeof createClipper>
export type HandToolId = 'clipper' | 'scissors' | 'sickle'

/** Builds one of the tools you hold in your hand. Robots get their own copies. */
export const createHandTool = (id: HandToolId): HandTool => (id === 'clipper' ? createClipper() : id === 'scissors' ? createScissors() : createSickle())

/**
 * The tool in your hand, drawn in its own scene on top of the world so it never clips into grass.
 * The trimmer and the mowers live in the world instead, so with one of those out this scene is empty.
 */
export function createViewmodel(world: Scene) {
  const scene = new Scene()
  const lamps: { source: PointLight; local: PointLight }[] = []
  world.traverse((source) => {
    if (!(source instanceof PointLight)) return
    const local = source.clone()
    scene.add(local)
    lamps.push({ source, local })
  })
  const light = new DirectionalLight()
  light.castShadow = true
  light.shadow.mapSize.set(512, 512)
  Object.assign(light.shadow.camera, { left: -0.19, right: 0.19, top: 0.19, bottom: -0.19, near: 0.6, far: 1.4 })
  light.shadow.camera.updateProjectionMatrix()
  light.shadow.bias = -0.00009
  light.shadow.normalBias = 0.00016
  light.shadow.radius = 1.65
  scene.add(light, light.target)
  const inverse = new Quaternion()
  const camera = new PerspectiveCamera(50, 1, 0.005, 2)

  const clipper = createClipper(true)
  const hands: Partial<Record<ToolId, HandTool>> = {
    clipper,
    scissors: createScissors(true),
    sickle: createSickle(true),
  }
  for (const tool of Object.values(hands)) scene.add(tool.holder)

  castShadows(scene)
  // The hand has its own near-field shadow map. Project it into the outdoor shadow
  // camera as well so passing under the awning or beside a tree shades the tool.
  const outdoor = { value: null as Texture | null }
  const toShadow = { value: new Matrix4() }
  // Shadow the sun alone. The stall lantern and UFO still illuminate objects in shade.
  const lighting = ShaderChunk.lights_fragment_begin.replace(
    'getDirectionalLightInfo( directionalLight, directLight );',
    `$&
      vec4 outdoors=uToShadow*vec4(-vViewPosition,1.0);
      directLight.color*=texture(uOutdoor,outdoors.xyz/outdoors.w);
    `
  )
  const surfaces = new Map<MeshStandardMaterial, MeshStandardMaterial>()
  scene.traverse((part) => {
    if (!(part instanceof Mesh) || !(part.material instanceof MeshStandardMaterial)) return
    const base = part.material
    let material = surfaces.get(base)
    if (!material) {
      material = base.clone()
      material.onBeforeCompile = (shader) => {
        shader.uniforms.uOutdoor = outdoor
        shader.uniforms.uToShadow = toShadow
        shader.fragmentShader =
          'uniform highp sampler2DShadow uOutdoor;\nuniform mat4 uToShadow;\n' + shader.fragmentShader.replace('#include <lights_fragment_begin>', lighting)
      }
      surfaces.set(base, material)
    }
    part.material = material
  })

  let current: ToolId = 'clipper'
  let shown: ToolId = 'clipper'
  let swappedAt = -Infinity
  let actionAt = -Infinity
  let swayX = 0
  let swayY = 0

  const showOnly = (id: ToolId) => {
    for (const [key, tool] of Object.entries(hands)) tool.holder.visible = key === id
  }
  showOnly(current)

  return {
    scene,
    camera,
    get holder() {
      return hands[shown]?.holder ?? null
    },
    resize(aspect: number) {
      camera.aspect = aspect
      // Fit the tool by width on narrow screens, anchored to the bottom of the view.
      camera.zoom = Math.min(1, aspect / 1.07)
      camera.updateProjectionMatrix()
      camera.projectionMatrix.elements[9] += 0.85 * (1 - camera.zoom)
      // Keep the hand in the first tenth of the depth buffer. This preserves the scene depth
      // for contact shadows and keeps the hand in front of grass without clearing depth.
      camera.projectionMatrix.premultiply(new Matrix4().set(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.1, -0.9, 0, 0, 0, 1))
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    },
    /** Lowers the tool in hand and raises `id`. Pass a time in the past to switch without the animation. */
    setTool(id: ToolId, time: number) {
      if (id === current) return
      current = id
      swappedAt = time
    },
    /** Plays the snip or swing of the tool in hand. */
    use(time: number) {
      actionAt = time
    },
    /** The tool scene is in camera space. Rotate the outdoor light and reflections with the view. */
    lightFrom(sun: DirectionalLight, viewer: PerspectiveCamera) {
      for (const { source, local } of lamps) {
        local.position.setFromMatrixPosition(source.matrixWorld).applyMatrix4(viewer.matrixWorldInverse)
        local.intensity = source.intensity
      }
      outdoor.value = sun.shadow.map?.depthTexture ?? null
      toShadow.value.multiplyMatrices(sun.shadow.matrix, viewer.matrixWorld)
      inverse.copy(viewer.quaternion).invert()
      light.target.position.set(0.08, -0.08, -0.26)
      light.position.copy(SUN_DIR).applyQuaternion(inverse).add(light.target.position)
      light.color.copy(sun.color)
      light.intensity = sun.intensity
      scene.environment = world.environment
      scene.environmentRotation.setFromQuaternion(inverse)
      scene.environmentIntensity = world.environmentIntensity
    },
    /** bob: walking phase; lookX/lookY: mouse movement this frame, for a little lag. */
    update(time: number, dt: number, bob: number, lookX: number, lookY: number) {
      // Lower the old tool for the first half of a swap, raise the new one for the second.
      const swap = Math.min(1, (time - swappedAt) / SWAP_TIME)
      if (swap >= 0.5 && shown !== current) {
        shown = current
        showOnly(shown)
        actionAt = -Infinity
      }
      const lowered = Math.sin(Math.min(1, swap) * Math.PI)

      const follow = 1 - Math.exp(-dt * 10)
      swayX += (Math.max(-0.02, Math.min(0.02, -lookX * 0.00025)) - swayX) * follow
      swayY += (Math.max(-0.02, Math.min(0.02, lookY * 0.00025)) - swayY) * follow

      const tool = hands[shown]
      if (!tool) return
      tool.holder.position.set(tool.rest.x + swayX + Math.sin(bob) * 0.004, tool.rest.y + swayY - Math.abs(Math.cos(bob)) * 0.004 - lowered * 0.31, tool.rest.z)
      tool.holder.rotation.z = Math.sin(time * 0.9) * 0.01
      const phase = Math.min(1, (time - actionAt) / tool.actionTime)
      tool.animate(phase)
    },
  }
}

export type Viewmodel = ReturnType<typeof createViewmodel>
