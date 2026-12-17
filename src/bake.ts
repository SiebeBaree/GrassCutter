import { BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, MeshStandardMaterial, type Material, type Object3D } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const KEEP = ['position', 'normal', 'color', 'uv', 'dirt']

/**
 * Bakes every visible mesh under `root` into one mesh per material, in root's own space. A model built from
 * thirty primitives becomes a handful of draw calls. Keep anything that moves on its own out of `root`.
 */
export function bake(root: Object3D) {
  root.updateMatrixWorld(true)
  const toRoot = root.matrixWorld.clone().invert()
  const byMaterial = new Map<Material, BufferGeometry[]>()
  const matrix = new Matrix4()

  // Meshes with a material per face keep their own draw call.
  const kept: Mesh[] = []
  root.traverseVisible((object) => {
    if (!(object instanceof Mesh)) return
    if (Array.isArray(object.material)) {
      const copy = new Mesh(object.geometry, object.material)
      matrix.multiplyMatrices(toRoot, object.matrixWorld).decompose(copy.position, copy.quaternion, copy.scale)
      kept.push(copy)
      return
    }
    const source: BufferGeometry = object.geometry
    // Triangles without authored normals need separate vertices for flat shading.
    const geometry = source.index && !source.getAttribute('normal') ? source.toNonIndexed() : new BufferGeometry().copy(source)
    for (const name of Object.keys(geometry.attributes)) if (!KEEP.includes(name)) geometry.deleteAttribute(name)
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals()
    matrix.multiplyMatrices(toRoot, object.matrixWorld)
    geometry.applyMatrix4(matrix)
    // All parts in a batch need an index. Flip mirrored faces without moving their attributes.
    if (!geometry.index) {
      const index = new Uint32Array(geometry.getAttribute('position').count)
      for (let i = 0; i < index.length; i++) index[i] = i
      geometry.index = new BufferAttribute(index, 1)
    }
    if (matrix.determinant() < 0) {
      const corners = geometry.index.array
      for (let i = 0; i + 2 < corners.length; i += 3) {
        const second = corners[i + 1]
        corners[i + 1] = corners[i + 2]
        corners[i + 2] = second
      }
    }
    const list = byMaterial.get(object.material) ?? []
    list.push(geometry)
    byMaterial.set(object.material, list)
  })

  const group = new Group()
  if (kept.length) group.add(...kept)
  for (const [material, geometries] of byMaterial) {
    // Parts either all have vertex colours and texture coordinates, or none do.
    for (const name of ['color', 'uv']) {
      if (geometries.some((g) => !g.getAttribute(name))) for (const g of geometries) if (g.getAttribute(name)) g.deleteAttribute(name)
    }
    const merged = mergeGeometries(geometries)
    for (const g of geometries) g.dispose()
    if (merged) group.add(new Mesh(merged, material))
  }
  return group
}

/** Skip glass, decals, particles and the custom field shaders in the depth pass. */
export function castShadows(root: Object3D) {
  root.traverse((part) => {
    if (!(part instanceof Mesh)) return
    const material = Array.isArray(part.material) ? part.material[0] : part.material
    if (material instanceof MeshStandardMaterial && !material.transparent) {
      part.receiveShadow = part.castShadow = true
    }
  })
}
