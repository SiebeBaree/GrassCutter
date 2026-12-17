import { LinearFilter, RepeatWrapping, SRGBColorSpace, TextureLoader, type WebGLRenderer } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { ash, finishTractor, loadFinishes } from './finishes'
import { loadWorkwear } from './gloves'
import tractorUrl from './assets/tractor.glb?url'
import cowUrl from './assets/cow.glb?url'
import farmerUrl from './assets/farmer.glb?url'
import birchUrl from './assets/silver-birch.glb?url'
import spruceUrl from './assets/norway-spruce.glb?url'
import beechUrl from './assets/european-beech.glb?url'
import hazelUrl from './assets/hazel-shrub.glb?url'
import rockUrl from './assets/moss.glb?url'
import ridgeUrl from './assets/valley.webp'
import forestDetailUrl from './assets/forest-detail.webp'
import forestUrl from './assets/woodland.webp'
import aspenUrl from './assets/aspen.glb?url'
import metalUrl from './assets/galvanized.webp'
import dayUrl from './assets/day.webp'
import duskUrl from './assets/dusk.webp'
import grassUrl from './assets/leafy_grass_Diffuse.webp'
import grassNormalUrl from './assets/leafy_grass_nor_gl.webp'
import litterUrl from './assets/leaf-litter.webp'
import litterNormalUrl from './assets/leaf-litter-nor.webp'
import thatchUrl from './assets/thatch.webp'
import pathUrl from './assets/grass_path_2_Diffuse.webp'
import pathNormalUrl from './assets/grass_path_2_nor_gl.webp'
import woodUrl from './assets/rough_wood_Diffuse.webp'
import woodNormalUrl from './assets/rough_wood_nor_gl.webp'

/** Texture data is local, including the transcoder Three ships for compressed foliage and hide. */
export async function loadAssets(renderer: WebGLRenderer, onProgress: (fraction: number) => void) {
  const basis = new KTX2Loader().setWorkerLimit(2).detectSupport(renderer)
  const models = new GLTFLoader().setKTX2Loader(basis).setMeshoptDecoder(MeshoptDecoder)
  const textures = new TextureLoader()
  // All jobs start together. Count a model only after its embedded textures are decoded.
  let total = 0
  let completed = 0
  async function track<T>(job: Promise<T>) {
    total++
    const result = await job
    onProgress(++completed / total)
    return result
  }
  const texture = (url: string) => track(textures.loadAsync(url))
  const model = (url: string) => track(models.loadAsync(url))
  const tile = async (url: string, normal = false) => {
    const map = await texture(url)
    map.wrapS = map.wrapT = RepeatWrapping
    map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
    if (!normal) map.colorSpace = SRGBColorSpace
    return map
  }
  try {
    const [
      day,
      dusk,
      lawn,
      lawnNormal,
      path,
      pathNormal,
      litter,
      litterNormal,
      thatch,
      wood,
      woodNormal,
      cow,
      farmer,
      beech,
      birch,
      spruce,
      hazel,
      rocks,
      ridge,
      forest,
      aspen,
      metal,
      forestDetail,
      tractor,
    ] = await Promise.all([
      texture(dayUrl),
      texture(duskUrl),
      tile(grassUrl),
      tile(grassNormalUrl, true),
      tile(pathUrl),
      tile(pathNormalUrl, true),
      tile(litterUrl),
      tile(litterNormalUrl, true),
      tile(thatchUrl),
      tile(woodUrl),
      tile(woodNormalUrl, true),
      model(cowUrl),
      model(farmerUrl),
      model(beechUrl),
      model(birchUrl),
      model(spruceUrl),
      model(hazelUrl),
      model(rockUrl),
      texture(ridgeUrl),
      texture(forestUrl),
      model(aspenUrl),
      tile(metalUrl, true),
      texture(forestDetailUrl),
      model(tractorUrl),
      track(loadFinishes(textures)),
      track(loadWorkwear(textures)),
    ])
    finishTractor(tractor.scene, path, thatch)
    ash.copy(wood)
    ash.needsUpdate = true
    forestDetail.colorSpace = SRGBColorSpace
    forest.colorSpace = SRGBColorSpace
    for (const sky of [day, dusk, ridge]) {
      sky.wrapS = RepeatWrapping
      sky.generateMipmaps = false
      sky.minFilter = LinearFilter
    }
    return {
      day,
      dusk,
      lawn,
      lawnNormal,
      path,
      pathNormal,
      litter,
      litterNormal,
      thatch,
      wood,
      woodNormal,
      cow,
      farmer,
      beech,
      birch,
      spruce,
      hazel,
      rocks,
      ridge,
      forest,
      aspen,
      metal,
      forestDetail,
      tractor: tractor.scene,
    }
  } finally {
    basis.dispose()
  }
}

export type Assets = Awaited<ReturnType<typeof loadAssets>>
