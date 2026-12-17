import { AnimationMixer, Group, Mesh, MeshStandardMaterial, SphereGeometry } from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { bake } from './bake'
import { CHUNK, CHUNKS, forEachStandingNear, inMeadow, MAP_HALF, type Field, type Growth, type Vec2 } from './field'
import type { Grass } from './grass'
import { SPAWN } from './layout'
import type { CowSave } from './save'
import type { Sunflowers } from './sunflowers'

// Two cows graze the meadow. They amble from patch to patch eating a blade every few seconds, and every
// few minutes one of them leaves a pat behind. Every cut blade around it sprouts again and a sunflower
// comes up in the middle. They're solid: you walk and drive around them.

/** Seconds per blade while grazing: fifteen a minute. */
const BITE_SECONDS = 4
/** Seconds of play between one cow's pats, at least and at most. */
const PAT_SECONDS = [180, 320] as const
/** Cut grass within this many metres of a pat sprouts again. */
const PAT_RADIUS = 2.2
/** Seconds a pat lies in the grass before it sinks away. */
const PAT_LIFE = 150
const WALK_SPEED = 0.75
const TURN_RATE = 1.1
/** Mouth and rump, metres ahead of and behind the cow's middle. You bump into a capsule BODY_HALF either side of the middle. */
const MOUTH = 1.15
const RUMP = 0.85
const BODY_RADIUS = 0.42
const BODY_HALF = 0.5
/** You get this close and a grazing cow wanders off. */
const PERSONAL_SPACE = 2.4
/** How far ahead a cow looks for its next mouthful. */
const LOOK_AROUND = 10
/** How the cows bend the grass around them. */
const PUSH = { radius: 1.1, strength: 0.42 }

/** Each cow needs its own skeleton, but shares the skin and animation data. */
function buildCow(asset: GLTF, index: number) {
  const group = new Group()
  const cow = clone(asset.scene)
  cow.rotation.y = Math.PI
  cow.scale.setScalar(index ? 0.96 : 1)
  group.add(cow)
  const mixer = new AnimationMixer(cow)
  const action = (name: string) => {
    const clip = asset.animations.find((a) => a.name === name)
    if (!clip) throw new Error(`Missing cow animation ${name}`)
    return mixer.clipAction(clip)
  }
  const actions = {
    stand: action('idle'),
    graze: action('graze'),
    walk: action('walk'),
  }
  let current = actions.graze
  current.play().time = index * 1.8
  return {
    group,
    animate(mode: Mode, speed: number, dt: number) {
      const next = actions[mode]
      if (current !== next) {
        current.fadeOut(0.38)
        next.reset().fadeIn(0.38).play()
        current = next
      }
      actions.walk.timeScale = Math.max(0.18, speed / 1.1)
      mixer.update(dt)
    },
  }
}

function buildPat() {
  const parts = new Group()
  const material = new MeshStandardMaterial({ color: '#49351e', roughness: 0.71 })
  const geometry = new SphereGeometry(1, 12, 7)
  for (let i = 0; i < 13; i++) {
    const lump = new Mesh(geometry, material)
    const r = Math.sqrt(i) * 0.04
    lump.position.set(Math.sin(2.4 * i) * r, 0.035 - r * 0.2, Math.cos(2.4 * i) * r)
    lump.scale.set(0.145 - r * 0.45, 0.055 - r * 0.16, 0.12 - r * 0.21)
    parts.add(lump)
  }
  return bake(parts)
}

type Mode = 'walk' | 'graze' | 'stand'

type Cow = {
  state: CowSave
  model: ReturnType<typeof buildCow>
  mode: Mode
  target: Vec2 | null
  /** When the current mode ends on its own. */
  until: number
  nextBite: number
  /** Seconds of play until its next pat. */
  untilPat: number
  nextMoo: number
  speed: number
}

type Pat = { mesh: Group; at: number }

type Hooks = {
  /** A cow left a pat at (x, z); `sprouted` blades came back around it. */
  onPat: (x: number, z: number, sprouted: number) => void
  onMoo: (x: number, z: number) => void
}

/** Where a new herd starts: out in the meadow, in view from where you start. One cow each. */
const STARTS: CowSave[] = [
  { x: SPAWN.x - 9, z: SPAWN.z - 32, yaw: 0.6 },
  { x: SPAWN.x + 10, z: SPAWN.z - 40, yaw: -2.2 },
]

/** The cows. Pass their saved spots, or an empty list for a new herd. */
export function createCows(
  field: Field,
  growth: Growth,
  grass: Grass,
  sunflowers: Sunflowers,
  saved: CowSave[],
  asset: GLTF,
  hooks: Hooks,
  random = Math.random
) {
  const group = new Group()
  const states = STARTS.map((start, k) => {
    const s = saved[k]
    return s && Number.isFinite(s.x + s.z + s.yaw) && inMeadow(field, s.x, s.z, 1) ? { ...s } : { ...start }
  })
  const cows: Cow[] = states.map((state, k) => {
    const model = buildCow(asset, k)
    group.add(model.group)
    return {
      state,
      model,
      mode: 'graze',
      target: null,
      until: 0,
      nextBite: 0,
      untilPat: PAT_SECONDS[0] * (0.4 + random() * 0.6),
      nextMoo: 8 + random() * 30,
      speed: 0,
    }
  })

  const pats: Pat[] = []
  const patModel = buildPat()

  const forward = (yaw: number) => ({ x: -Math.sin(yaw), z: -Math.cos(yaw) })
  const mouthOf = (c: Cow) => {
    const f = forward(c.state.yaw)
    return { x: c.state.x + f.x * MOUTH, z: c.state.z + f.z * MOUTH }
  }

  /** A standing blade within r of (x, z), or -1. */
  const standingNear = (x: number, z: number, r: number) => {
    let found = -1
    forEachStandingNear(field, growth, x, z, r, (i) => (found = i))
    return found
  }

  /** Somewhere to graze next: grass a few steps away if there is any, else the nearest patch left, else anywhere. */
  function pickTarget(c: Cow, away: Vec2 | null) {
    const { x, z } = c.state
    for (let tries = 0; tries < 30; tries++) {
      let a = random() * Math.PI * 2
      if (away) a = Math.atan2(z - away.z, x - away.x) + (random() - 0.5) * 1.6
      const d = 2.5 + random() * LOOK_AROUND
      const tx = x + Math.cos(a) * d
      const tz = z + Math.sin(a) * d
      if (!inMeadow(field, tx, tz, 2)) continue
      const i = standingNear(tx, tz, 1)
      if (i >= 0 || away) return { x: tx, z: tz }
    }
    let best: Vec2 | null = null
    let bestD = Infinity
    for (let k = 0; k < CHUNKS * CHUNKS; k++) {
      if (grass.chunkStanding[k] === 0) continue
      const cx = ((k % CHUNKS) + 0.5) * CHUNK - MAP_HALF
      const cz = (Math.floor(k / CHUNKS) + 0.5) * CHUNK - MAP_HALF
      const d = Math.hypot(cx - x, cz - z)
      if (d < bestD && inMeadow(field, cx, cz, 2)) {
        bestD = d
        best = { x: cx, z: cz }
      }
    }
    if (best) return best
    const a = random() * Math.PI * 2
    const d = random() * 60
    return { x: Math.cos(a) * d, z: Math.sin(a) * d }
  }

  function walkTo(c: Cow, time: number, to: Vec2) {
    c.mode = 'walk'
    c.target = to
    c.until = time + 40
  }

  /** Turns toward the target and plods on. Returns the distance left from the mouth. */
  function plod(c: Cow, dt: number) {
    const s = c.state
    const t = c.target
    if (!t) return 0
    const m = mouthOf(c)
    const dx = t.x - s.x
    const dz = t.z - s.z
    let err = Math.atan2(-dx, -dz) - s.yaw
    err = Math.atan2(Math.sin(err), Math.cos(err))
    s.yaw += Math.max(-TURN_RATE * dt, Math.min(TURN_RATE * dt, err))
    const left = Math.hypot(t.x - m.x, t.z - m.z)
    const goal = WALK_SPEED * Math.max(0.15, Math.cos(err)) * Math.min(1, left / 0.8)
    c.speed += (goal - c.speed) * Math.min(1, dt * 2)
    const f = forward(s.yaw)
    s.x += f.x * c.speed * dt
    s.z += f.z * c.speed * dt
    return left
  }

  function dropPat(c: Cow, time: number) {
    const f = forward(c.state.yaw)
    const x = c.state.x - f.x * RUMP
    const z = c.state.z - f.z * RUMP
    if (!inMeadow(field, x, z, 0.5)) return
    const sprouted = grass.sproutAround(x, z, PAT_RADIUS)
    sunflowers.plantAt({ x, z })
    const mesh = patModel.clone()
    mesh.position.set(x, 0, z)
    mesh.rotation.y = random() * Math.PI * 2
    group.add(mesh)
    pats.push({ mesh, at: time })
    hooks.onPat(x, z, sprouted)
  }

  function think(c: Cow, time: number, dt: number, player: Vec2) {
    const s = c.state
    const crowded = Math.hypot(player.x - s.x, player.z - s.z) < PERSONAL_SPACE
    if (crowded && c.mode !== 'walk') walkTo(c, time, pickTarget(c, player))

    if (c.mode === 'walk') {
      const left = plod(c, dt)
      if (left < 0.4 || time > c.until) {
        c.mode = 'graze'
        c.until = time + 20 + random() * 40
        c.nextBite = time + 1
      }
    } else {
      c.speed *= Math.max(0, 1 - dt * 4)
      if (c.mode === 'graze' && time >= c.nextBite) {
        c.nextBite = time + BITE_SECONDS * (0.8 + random() * 0.4)
        const m = mouthOf(c)
        const i = standingNear(m.x, m.z, 0.7)
        if (i >= 0) grass.cut(i)
        else c.until = Math.min(c.until, time + 2)
      }
      if (time > c.until) {
        if (c.mode === 'graze' && random() < 0.25) {
          c.mode = 'stand'
          c.until = time + 5 + random() * 8
        } else walkTo(c, time, pickTarget(c, null))
      }
    }

    c.untilPat -= dt
    if (c.untilPat <= 0) {
      c.untilPat = PAT_SECONDS[0] + random() * (PAT_SECONDS[1] - PAT_SECONDS[0])
      dropPat(c, time)
    }
    if (time >= c.nextMoo) {
      c.nextMoo = time + 25 + random() * 60
      hooks.onMoo(s.x, s.z)
    }
  }

  /** Cows step apart rather than through each other, and stay in the meadow. */
  function separate() {
    for (const a of cows) {
      for (const b of cows) {
        if (a === b) continue
        const dx = a.state.x - b.state.x
        const dz = a.state.z - b.state.z
        const d = Math.hypot(dx, dz)
        if (d < 1.8 && d > 1e-4) {
          a.state.x += (dx / d) * (1.8 - d) * 0.5
          a.state.z += (dz / d) * (1.8 - d) * 0.5
        }
      }
      if (!inMeadow(field, a.state.x, a.state.z, 1)) {
        const r = Math.hypot(a.state.x, a.state.z)
        a.state.x *= 1 - 0.5 / r
        a.state.z *= 1 - 0.5 / r
      }
    }
  }

  /** Pushes a body of `radius` at p out of every cow. Returns the cow it bumped, if any. */
  function push(p: Vec2, radius: number) {
    let bumped: CowSave | null = null
    for (const { state: s } of cows) {
      const f = forward(s.yaw)
      // Nearest point on the cow's spine.
      const along = Math.max(-BODY_HALF, Math.min(BODY_HALF, (p.x - s.x) * f.x + (p.z - s.z) * f.z))
      const nx = s.x + f.x * along
      const nz = s.z + f.z * along
      const dx = p.x - nx
      const dz = p.z - nz
      const d = Math.hypot(dx, dz)
      const min = radius + BODY_RADIUS
      if (d >= min) continue
      const ux = d > 1e-4 ? dx / d : -f.z
      const uz = d > 1e-4 ? dz / d : f.x
      p.x = nx + ux * min
      p.z = nz + uz * min
      bumped = s
    }
    return bumped
  }

  return {
    group,
    /** Where the cows are, for the save. */
    get states(): readonly CowSave[] {
      return states
    },
    push,
    /** Makes cow k leave a pat right now. For the console. */
    pat(k: number, time: number) {
      const c = cows[k]
      if (c) dropPat(c, time)
    },
    /**
     * Moves the herd one frame. `active` while you're in the game; `working` until the meadow is cleared,
     * after which the cows only graze. Writes how they bend the grass into `pushers` from slot `slot` on.
     */
    update(time: number, dt: number, active: boolean, working: boolean, player: Vec2, others: readonly Vec2[], pushers: Float32Array, slot: number) {
      for (const c of cows) {
        if (active) {
          if (!working) c.untilPat = Math.max(c.untilPat, 1)
          think(c, time, dt, player)
        }
        c.model.group.position.set(c.state.x, 0, c.state.z)
        c.model.group.rotation.y = c.state.yaw
        c.model.animate(c.mode, c.speed, dt)
      }
      if (active) {
        separate()
        // Robots walk around cows too.
        for (const o of others) push(o, 0.5)
      }
      for (let k = 0; k < cows.length; k++) {
        const p = (slot + k) * 4
        pushers[p] = cows[k].state.x
        pushers[p + 1] = cows[k].state.z
        pushers[p + 2] = PUSH.radius
        pushers[p + 3] = PUSH.strength
      }

      for (let k = pats.length - 1; k >= 0; k--) {
        const age = time - pats[k].at
        pats[k].mesh.position.y = -Math.max(0, age - PAT_LIFE) * 0.02
        if (age > PAT_LIFE + 15) {
          pats[k].mesh.removeFromParent()
          pats.splice(k, 1)
        }
      }
    },
  }
}

export type Cows = ReturnType<typeof createCows>
