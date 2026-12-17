import {
  DataTexture,
  SRGBColorSpace,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  RepeatWrapping,
  Texture,
  MathUtils,
  Uint8BufferAttribute,
  Mesh,
  type Group,
  type TextureLoader,
} from 'three'
import { canvasJacket } from './gloves'
import wearUrl from './assets/scuffs.webp'
import brushedUrl from './assets/brushed.webp'

const machining = new Texture()
const wear = new Texture()
export const ash = new Texture()

/** Keep the same materials on the handheld models, shop stock, robots and icons. */
export async function loadFinishes(loader: TextureLoader) {
  const maps = [
    [wear, wearUrl],
    [machining, brushedUrl],
  ] as const
  await Promise.all(
    maps.map(async ([map, url]) => {
      const texture = await loader.loadAsync(url)
      map.image = texture.image
      map.wrapS = map.wrapT = RepeatWrapping
      map.anisotropy = 4
      map.needsUpdate = true
    })
  )
}

/** All tractors share their paint, moulded rubber and metal. Leave the printed instruments and lenses polished. */
export function finishTractor(tractor: Group, soil: Texture, thatch: Texture) {
  tractor.traverse((part) => {
    if (!(part instanceof Mesh) || !(part.material instanceof MeshStandardMaterial)) return
    const material = part.material
    if (material.name === 'Denim') {
      part.material = canvasJacket
      return
    }
    if (material.name === 'Contact') {
      material.transparent = true
      material.depthWrite = false
      return
    }
    if (material.name === 'Print' || material.name === 'Lamp' || material.name === 'Cluster') return

    // Pack the dirt mask before the shop combines meshes. It stays fixed to the tread as the wheels turn.
    const hub = part.parent
    const radius = hub && /^(Front|Rear)[LR]$/.test(hub.name) ? hub.position.y + 0.004 : 0
    const positions = part.geometry.getAttribute('position')
    const mask = new Uint8Array(positions.count)
    for (let i = 0; i < positions.count; i++) {
      const y = positions.getY(i),
        z = positions.getZ(i)
      const height = y + (hub?.position.y ?? 0)
      let amount = 1 - MathUtils.smoothstep(height, 0.07, 0.57)
      if (radius) {
        const r = Math.hypot(y, z) / radius
        // The lugs scour clean. Bits of grass pack into the channels between them.
        amount = 0.16 + 0.84 * MathUtils.smoothstep(r, 0.65, 0.93) - 0.58 * MathUtils.smoothstep(r, 0.96, 0.994)
      }
      mask[i] = Math.round(255 * amount)
    }
    part.geometry.setAttribute('dirt', new Uint8BufferAttribute(mask, 1, true))
    if (material.map) return
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uThatch = { value: thatch }
      shader.uniforms.uSoil = { value: soil }
      shader.vertexShader =
        'attribute float dirt; varying float vDirt;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        vDirt=dirt;
      `
        )
      shader.fragmentShader =
        'uniform sampler2D uThatch, uSoil; varying float vDirt;\n' +
        shader.fragmentShader.replace(
          '#include <metalnessmap_fragment>',
          `
        #include <metalnessmap_fragment>
        vec3 mud = texture2D(uSoil,vMapUv*1.72).rgb;
        vec3 bits = texture2D(uThatch,vMapUv*1.33).rgb;
        float buildup = smoothstep(0.35,0.64,mud.r);
        float grass = smoothstep(0.579,0.717,bits.r+mud.g*0.36);
        float coverage = vDirt*(0.07+0.43*buildup+0.49*grass);
        vec3 dust = mix(mud*vec3(0.19,0.147,0.102),bits*vec3(0.174,0.267,0.056),grass);
        diffuseColor.rgb=mix(diffuseColor.rgb,dust,coverage);
        roughnessFactor=mix(roughnessFactor,0.89,coverage);
        metalnessFactor*=1.0-coverage;
      `
        )
    }
    material.map = wear
    material.roughnessMap = material.name === 'Machined' ? machining : wear
    material.bumpMap = material.roughnessMap
    material.bumpScale = material.name === 'Elastomer' ? 0.0012 : 0.00023
    material.roughness *= 1.15
  })
}

export function finish(color: string, metalness: number, roughness: number) {
  const metal = metalness > 0.65
  return new MeshStandardMaterial({
    color,
    metalness,
    roughness: roughness * (metal ? 1.38 : 1.19),
    map: wear,
    roughnessMap: metal ? machining : wear,
    bumpMap: metal ? machining : wear,
    bumpScale: metal ? 0.00012 : 0.00056,
  })
}

/** Screen-printed, weathered warning stripe used on the guards and the mower deck. */
function hazardStripe() {
  const size = 128
  const pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = (y * size + x) * 4
      const border = y < 8 || y >= size - 8 || x < 3 || x >= size - 3
      const yellow = !border && (x + y * 0.42) % 32 < 16
      const scratches = (x * 32 + y * 73 + x * y * 131) % 97
      const color = yellow ? [225, 156, 25] : [23, 23, 22]
      for (let k = 0; k < 3; k++) pixels[index + k] = color[k] * (0.78 + 0.002 * scratches)
      pixels[index + 3] = scratches < 3 ? 0 : 255
    }
  }
  const strip = new DataTexture(pixels, size, size)
  strip.colorSpace = SRGBColorSpace
  strip.generateMipmaps = true
  strip.minFilter = LinearMipmapLinearFilter
  strip.needsUpdate = true
  return new MeshStandardMaterial({ map: strip, alphaTest: 0.55, roughness: 0.68 })
}

export const warning = hazardStripe()
