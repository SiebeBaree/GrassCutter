import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  OctahedronGeometry,
  DoubleSide,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { inMeadow, MAP_HALF, raySegment, WIND_DIR, type Field, type Ray, type Vec2 } from './field'
import { SUN_DIR } from './light'

// Sunflowers: rare, tall and worth a lot if you snip them by hand. A few stand in the meadow from the
// start and a new one comes up every few minutes you play. They all face the sun.

const HEIGHT = 1.95
/** Flowers in the meadow at the start of a new game. */
const STARTING = 12
/** Most flowers standing at once. */
const MAX = 20
/** Seconds of play between new flowers. */
const SPROUT_EVERY = 150
const GROW_SECONDS = 50
/** Seconds a cut flower takes to tip over and sink away. */
const FALL_SECONDS = 1.6
const MIN_SPACING = 9

export type Flower = {
  x: number
  z: number
  /** 0 to 1, from seedling to full height. */
  grown: number
  /** When it was cut, or null while it stands. */
  cutAt: number | null
  /** Which way it tips when cut. */
  fallYaw: number
}

function part(geometry: BufferGeometry, color: string) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry
  g.deleteAttribute('uv')
  const c = new Color(color)
  const colors = new Float32Array(g.getAttribute('position').count * 3)
  for (let i = 0; i < colors.length; i += 3) colors.set([c.r, c.g, c.b], i)
  g.setAttribute('color', new Float32BufferAttribute(colors, 3))
  return g
}

/** A folded, tapered leaf with a midrib and a tip that curls away from the stem. */
function leaf(length: number, width: number, curl: number, color: string) {
  const points: number[] = []
  const index: number[] = []
  for (let row = 0; row <= 7; row++) {
    const t = row / 7
    const radius = width * Math.pow(Math.sin(Math.PI * t), 0.72) * (1.15 - 0.38 * t)
    for (let k = -1; k <= 1; k++) points.push(k * radius, t * length, Math.abs(k) * radius * 0.34 + curl * t * t)
    if (row === 7) break
    for (const a of [row * 3, row * 3 + 1]) index.push(a, a + 1, a + 3, a + 3, a + 1, a + 4)
  }
  const blade = new BufferGeometry()
  blade.setAttribute('position', new Float32BufferAttribute(points, 3))
  blade.setIndex(index)
  blade.computeVertexNormals()
  return part(blade, color)
}

function flowerGeometry() {
  const parts: BufferGeometry[] = [part(new CylinderGeometry(0.012, 0.021, HEIGHT, 9).translate(0, HEIGHT / 2, 0), '#527124')]
  for (let n = 0; n < 8; n++) {
    const size = 0.48 - n * 0.036
    const blade = leaf(size, size * 0.29, 0.17, n % 2 ? '#497126' : '#587c2b')
    blade.rotateX(1.27 + 0.17 * Math.sin(n))
    blade.rotateY(n * 2.39996)
    blade.translate(0, 0.36 + n * 0.203, 0)
    parts.push(blade)
  }

  const head: BufferGeometry[] = [part(new SphereGeometry(0.153, 26, 12).scale(1, 1, 0.39), '#4e3016')]
  for (let n = 0; n < 46; n++) {
    const petal = leaf(0.161 + 0.024 * Math.sin(n * 17), 0.023 + 0.005 * Math.sin(n * 4), 0.046 * Math.sin(n * 3.1) - 0.02, n % 2 ? '#f2a007' : '#ffbd10')
    petal.translate(0, 0.115, n % 2 ? 0.01 : -0.001)
    petal.rotateZ(n * 2.39996)
    head.push(petal)
  }
  // Opposing spirals of florets around the seed disc.
  for (let n = 0; n < 293; n++) {
    const r = Math.sqrt((n + 0.5) / 293)
    const a = n * 2.39996
    const seed = new OctahedronGeometry(0.009)
    seed.scale(1, 1, 1.26)
    seed.translate(Math.cos(a) * r * 0.152, Math.sin(a) * r * 0.152, 0.06 * Math.sqrt(1 - r * r))
    head.push(part(seed, r > 0.88 ? '#a56310' : n % 3 ? '#392010' : '#67411e'))
  }
  const headGeometry = mergeGeometries(head)
  if (!headGeometry) throw new Error('Sunflower head failed to build')
  // Turn toward the sun, nodding a little below it.
  headGeometry.rotateX(-0.25)
  headGeometry.rotateY(Math.atan2(SUN_DIR.x, SUN_DIR.z))
  headGeometry.translate(0, HEIGHT, 0)
  parts.push(headGeometry)

  const merged = mergeGeometries(parts)
  if (!merged) throw new Error('Sunflower failed to build')
  return merged
}

/** Sways the flowers in the same wind as the grass. */
function swayMaterial(uTime: { value: number }) {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.79, side: DoubleSide })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace(
      '#include <begin_vertex>',
      /* glsl */ `#include <begin_vertex>
        float swayPhase = uTime * 1.3 + modelMatrix[3].x * 0.37 + modelMatrix[3].z * 0.23;
        float sway = (sin(swayPhase) * 0.6 + sin(swayPhase * 2.3 + 1.7) * 0.25) * 0.05 * pow(max(position.y, 0.0) / ${HEIGHT.toFixed(2)}, 2.0);
        transformed.xz += vec2(${WIND_DIR.x}, ${WIND_DIR.z}) * sway;
      `
    )
  }
  return material
}

/**
 * The sunflowers. Pass the saved positions to restore them, or null to plant a fresh meadow.
 * `random` picks spots for new flowers.
 */
export function createSunflowers(field: Field, saved: Vec2[] | null, random = Math.random) {
  const uTime = { value: 0 }
  // Cull individual blooms in both the camera and sun views. Each head has 293 raised seeds.
  const geometry = flowerGeometry()
  geometry.computeBoundingSphere()
  geometry.boundingSphere!.radius += 0.07 // wind at the petal tips
  const material = swayMaterial(uTime)
  const mesh = new Group()

  const flowers: Flower[] = []
  let sinceSprout = 0
  let dirty = true

  /** A spot inside the meadow, clear of other flowers and of `avoid`. */
  function findSpot(avoid: Vec2 | null): Vec2 | null {
    for (let tries = 0; tries < 40; tries++) {
      const x = (random() * 2 - 1) * MAP_HALF
      const z = (random() * 2 - 1) * MAP_HALF
      if (!inMeadow(field, x, z, 3)) continue
      if (avoid && Math.hypot(x - avoid.x, z - avoid.z) < 6) continue
      if (flowers.some((f) => Math.hypot(f.x - x, f.z - z) < MIN_SPACING)) continue
      return { x, z }
    }
    return null
  }

  const plant = (at: Vec2, grown: number) => {
    flowers.push({ ...at, grown, cutAt: null, fallYaw: random() * Math.PI * 2 })
    if (mesh.children.length < flowers.length) {
      const stem = new Mesh(geometry, material)
      stem.castShadow = stem.receiveShadow = true
      mesh.add(stem)
    }
    dirty = true
  }

  if (saved) for (const at of saved) plant(at, 1)
  else
    for (let n = 0; n < STARTING; n++) {
      const at = findSpot(null)
      if (at) plant(at, 1)
    }

  const tip = new Quaternion()
  const axis = new Vector3()

  const standing = (f: Flower) => f.cutAt === null

  return {
    mesh,
    /** Flowers still standing. */
    get count() {
      return flowers.filter(standing).length
    },
    /** Standing flower positions, for the save and the minimap. */
    positions(): Vec2[] {
      return flowers.filter(standing).map(({ x, z }) => ({ x, z }))
    },
    /**
     * Call every frame. `growing` lets new flowers come up and young ones grow: only while you play
     * and the meadow isn't finished. `player` keeps new flowers from popping up under your nose.
     */
    update(time: number, dt: number, growing: boolean, player: Vec2) {
      uTime.value = time
      if (growing) {
        sinceSprout += dt
        if (sinceSprout >= SPROUT_EVERY) {
          sinceSprout = 0
          const at = flowers.filter(standing).length < MAX ? findSpot(player) : null
          if (at) plant(at, 0.08)
        }
        for (const f of flowers) {
          if (f.grown < 1 && standing(f)) {
            f.grown = Math.min(1, f.grown + dt / GROW_SECONDS)
            dirty = true
          }
        }
      }

      for (let k = flowers.length - 1; k >= 0; k--) {
        const f = flowers[k]
        if (f.cutAt === null) continue
        dirty = true
        if (time - f.cutAt > FALL_SECONDS) flowers.splice(k, 1)
      }
      if (!dirty) return
      dirty = false

      for (let k = 0; k < mesh.children.length; k++) mesh.children[k].visible = k < flowers.length
      flowers.forEach((f, k) => {
        const stem = mesh.children[k]
        const s = 0.25 + 0.75 * f.grown
        stem.position.set(f.x, 0, f.z)
        stem.quaternion.identity()
        stem.scale.setScalar(s)
        if (f.cutAt !== null) {
          // Tips over from the cut, then sinks into the grass.
          const p = Math.min(1, (time - f.cutAt) / FALL_SECONDS)
          axis.set(Math.cos(f.fallYaw), 0, Math.sin(f.fallYaw))
          stem.quaternion.copy(tip.setFromAxisAngle(axis, Math.min(1, p * 1.6) ** 2 * 1.45))
          stem.position.y = 0.05 - Math.max(0, p - 0.6) * 0.6
          stem.scale.setScalar(s * (1 - Math.max(0, p - 0.75) * 3))
        }
      })
    },
    /** A seedling at `at`, unless the meadow already has as many flowers as it holds. Returns whether it was planted. */
    plantAt(at: Vec2) {
      if (flowers.filter(standing).length >= MAX) return false
      plant(at, 0.08)
      return true
    },
    /** The standing flower whose stem or head the ray hits first within reach, and how far along the ray. */
    pick(ray: Ray, reach: number) {
      let best: Flower | null = null
      let bestS = reach
      for (const f of flowers) {
        if (!standing(f)) continue
        const s = 0.25 + 0.75 * f.grown
        const top = HEIGHT * s
        // raySegment reuses one result object, so read each answer before the next call.
        const stem = raySegment(ray, f.x, 0, f.z, f.x, top - 0.1 * s, f.z)
        let hit = stem.dist < 0.07 ? stem.s : Infinity
        const head = raySegment(ray, f.x, top - 0.08 * s, f.z, f.x, top + 0.08 * s, f.z)
        if (head.dist < 0.3 * s) hit = Math.min(hit, head.s)
        if (hit < bestS && hit > 0.05) {
          best = f
          bestS = hit
        }
      }
      return { flower: best, s: bestS }
    },
    /** Standing flowers rooted within r of (x, z). */
    near(x: number, z: number, r: number) {
      return flowers.filter((f) => standing(f) && Math.hypot(f.x - x, f.z - z) <= r)
    },
    /** Nearest standing flower to (x, z), or null. */
    nearest(x: number, z: number) {
      let best: Flower | null = null
      for (const f of flowers) {
        if (standing(f) && (!best || Math.hypot(f.x - x, f.z - z) < Math.hypot(best.x - x, best.z - z))) best = f
      }
      return best
    },
    /** Cuts flower f: it tips over away from (fromX, fromZ). Returns false if it was already down. */
    cut(f: Flower, time: number, fromX: number, fromZ: number) {
      if (f.cutAt !== null) return false
      f.cutAt = time
      // Fall away from whoever cut it: the tip axis is at right angles to that.
      f.fallYaw = Math.atan2(f.z - fromZ, f.x - fromX) - Math.PI / 2
      dirty = true
      return true
    },
  }
}

export type Sunflowers = ReturnType<typeof createSunflowers>
