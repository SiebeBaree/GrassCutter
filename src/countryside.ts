import {
  Box3,
  BoxGeometry,
  BufferGeometry,
  DataTexture,
  CylinderGeometry,
  DoubleSide,
  LinearFilter,
  RedFormat,
  Color,
  Float32BufferAttribute,
  type Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  MathUtils,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  ShaderChunk,
  ShaderMaterial,
  Sphere,
  UniformsLib,
  UniformsUtils,
  Vector3,
} from 'three'
import type { Assets } from './assets'
import { createFarm, createLines, FARM } from './farm'
import { mulberry32 } from './field'
import { lightUniforms } from './light'

const turn = Math.PI * 2

function clearing(x: number, z: number) {
  return MathUtils.smoothstep(Math.hypot((x - FARM.x) * 0.72, z - FARM.z), 18, 33)
}

/** Leave the playable surface level. Rocks, tree roots and terrain vertices sample the same heights. */
export function elevation(x: number, z: number) {
  const d = Math.hypot(x, z)
  if (d < 137) return 0
  const ridge = 17 + 7.3 * Math.sin(x * 0.038 + z * 0.007) + 6.7 * Math.sin(z * 0.053) + 3.8 * Math.cos(x * 0.071 - z * 0.048)
  const hummocks = 0.81 * Math.cos(x * 0.29 + z * 0.16) + 0.57 * Math.sin(z * 0.41 - x * 0.12)
  return clearing(x, z) * (MathUtils.smoothstep(d, 137, 156) * hummocks + MathUtils.smoothstep(d, 142, 230) * ridge) - 37 * MathUtils.smoothstep(d, 310, 380)
}

/** Beyond the close trees, individual crown cutouts give the wooded slopes depth without
 * drawing millions of leaf triangles. They stand at fixed world positions on the terrain. */
function forest(assets: Assets, shade: Shade, time: { value: number }) {
  const rand = mulberry32(0x71af)
  // Cull individual hills in both the main view and the reflection cube.
  type Crown = { x: number; y: number; z: number; height: number; width: number; species: number; tint: number; distance: number }
  const sectors = Array.from({ length: 12 }, () => ({ trees: [] as Crown[], bounds: new Box3() }))
  const corner = new Vector3()
  const plant = (x: number, z: number, h: number, species: number, spread: number) => {
    if (clearing(x, z) < 0.95) return
    shade(x, z, 0.44 * h, 0.74)
    const segment = Math.floor((Math.atan2(x, z) / turn) * sectors.length)
    const { trees, bounds } = sectors[segment < 0 ? segment + sectors.length : segment]
    const y = elevation(x, z) - 0.089 * h - 0.21
    trees.push({ x, y, z, height: h, width: spread * (rand() < 0.5 ? -1 : 1), species, tint: rand(), distance: x * x + z * z })
    // Allow every camera-facing rotation, curvature and the full wind displacement.
    const r = h * (0.6 * spread + 0.07)
    bounds.expandByPoint(corner.set(x - r, y, z - r))
    bounds.expandByPoint(corner.set(x + r, y + h, z + r))
  }
  // Conifers dominate the high ground. Break the skyline up into stands with
  // different growth and species instead of distributing trees at even intervals.
  const variant = () => (rand() < 0.5 ? 0 : 1)
  const spread = [0.96, 0.72, 0.83, 0.57, 0.47, 0.47, 0.61, 0.61, 0.88, 0.88, 1.36, 1.36]
  for (let i = 0; i < 345; i++) {
    const angle = rand() * turn
    const radius = 168 + rand() * 135
    const mature = 0.37 + 0.29 * Math.sin(angle * 13 + radius * 0.04) + rand() * 0.55
    const firs = rand() < (radius > 214 ? 0.63 : 0.25)
    const type = firs ? 4 : rand() < 0.45 ? 6 : Math.floor(rand() * 4)
    for (let n = 0; n < 8; n++) {
      const a = angle + (rand() - 0.5) * 0.19
      const r = radius + rand() * 14
      const species = rand() < 0.24 ? Math.floor(rand() * 10) : type + (type > 3 ? variant() : 0)
      const h = (6 + mature * 13 + rand() * 11) * (species === 4 || species === 5 ? 1.28 : 1)
      plant(Math.sin(a) * r, Math.cos(a) * r, h, species, spread[species] * (0.84 + rand() * 0.43))
    }
  }
  for (let i = 0; i < 220; i++) {
    const a = rand() * turn
    const radius = 149 + rand() * 24
    const type = rand() < 0.28 ? 4 : rand() < 0.52 ? 6 : 8
    for (let n = 0; n < 4; n++) {
      const angle = a + (rand() - 0.5) * 0.085
      const r = radius + rand() * 9
      const species = rand() < 0.19 ? 4 + Math.floor(rand() * 6) : type + variant()
      const h = (type === 4 ? 9 : 6) + rand() * (type === 4 ? 14 : 9)
      plant(Math.sin(angle) * r, Math.cos(angle) * r, h, species, spread[species] * (0.81 + rand() * 0.5))
    }
  }
  // Multistem thickets and scrub in the moving gaps between mature trunks.
  for (let i = 0; i < 235; i++) {
    const a = rand() * turn
    const r = 148 + rand() * 17
    const height = 0.85 + rand() * 3.8
    for (let n = 0; n < 5; n++) {
      const angle = a + (rand() - 0.5) * 0.089
      const d = r + rand() * 5
      const species = rand() < 0.55 ? 10 + variant() : 8 + variant()
      plant(Math.sin(angle) * d, Math.cos(angle) * d, height * (0.62 + rand() * 0.81), species, spread[species] * (0.89 + rand() * 0.57))
    }
  }

  // Curve each crown in depth. Its silhouette and branching vary with the site.
  const positions: number[] = [],
    indices: number[] = []
  for (let j = 0; j <= 4; j++) {
    for (let i = 0; i <= 4; i++) {
      const k = positions.length / 3
      positions.push(i / 4 - 0.5, j / 4, 0)
      if (i && j) indices.push(k - 6, k - 5, k, k - 6, k, k - 1)
    }
  }
  const surface = new Float32BufferAttribute(positions, 3)
  const material = new ShaderMaterial({
    uniforms: {
      ...UniformsUtils.clone(UniformsLib.fog),
      ...lightUniforms,
      uAtlas: { value: assets.forest },
      uDetail: { value: assets.forestDetail },
      uTime: time,
    },
    fog: true,
    alphaToCoverage: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      uniform float uTime;
      attribute vec3 aRoot;
      attribute vec4 aCrown;
      varying vec2 vUV;
      varying vec3 vNormal;
      varying float vTint;
      flat varying float vSpecies;
      void main(){
        vec3 front = normalize(vec3(cameraPosition.x-aRoot.x,0.0,cameraPosition.z-aRoot.z));
        vec3 right = vec3(front.z,0.0,-front.x);
        float seed=aCrown.w*102.1;
        float spread=abs(aCrown.y);
        float x=position.x, h=position.y;
        float arc=sin(h*3.141593);
        float width=spread*(1.0+0.12*arc*sin(8.9*h+seed+2.6*x));
        float bend=h*h*0.064*cos(seed*1.17);
        float depth=spread*(0.19-0.8*x*x)*arc;
        vec3 p=aRoot+aCrown.x*(right*(x*width+bend)+front*depth);
        p.y+=(h+arc*x*0.154*cos(seed))*aCrown.x;
        p.x+=position.y*position.y*0.006*aCrown.x*sin(aRoot.x*0.31+uTime*1.35+aCrown.w);
        vSpecies=aCrown.z;
        float id=vSpecies<4.0?vSpecies:vSpecies-4.0;
        vec2 grid=vec2(vSpecies<4.0?2.0:4.0,2.0);
        vec2 cell=vec2(mod(id,grid.x),1.0-floor(id/grid.x));
        vec2 plane=vec2(0.5+position.x*sign(aCrown.y),position.y);
        vUV=(cell+plane*0.994+0.003)/grid;
        vNormal=front*0.45+right*x*1.84+vec3(0.0,h-0.37,0.0);
        vTint=aCrown.w;
        vec4 mvPosition=viewMatrix*vec4(p,1.0);
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform sampler2D uAtlas,uDetail;
      uniform float uCoverage;
      uniform vec3 uSunDir,uSunColor,uSkyColor;
      varying vec2 vUV;
      varying vec3 vNormal;
      varying float vTint;
      flat varying float vSpecies;
      void main(){
        vec4 leaf=vSpecies<4.0?texture2D(uAtlas,vUV):texture2D(uDetail,vUV);
        float width=clamp(0.63*fwidth(leaf.a),0.075,0.32);
        float coverage=smoothstep(0.37-width,0.37+width,leaf.a);
        if(coverage<0.05 || (uCoverage>0.0 && coverage<fract(uCoverage+dot(floor(gl_FragCoord.xy),vec2(0.347,0.571))))) discard;
        vec3 N=normalize(vNormal);
        float key=dot(N,uSunDir);
        float lit=smoothstep(-0.2,0.89,key);
        float back=max(0.0,-key)*(0.12+0.42*pow(abs(N.y),2.0));
        vec3 light=uSkyColor+uSunColor*(0.076+0.57*lit+back*vec3(1.0,0.83,0.49));
        vec3 tint=mix(vec3(0.29,0.46,0.52),vec3(0.83,0.73,0.57),vTint);
        if (vSpecies>=4.0) tint*=vSpecies<6.0 ? vec3(1.95,1.93,2.03) : vec3(1.73,1.13,1.16);
        float sky=0.26+0.74*smoothstep(-0.42,0.64,N.y);
        // Haze separates overlapping crowns without washing out the skyline.
        vec3 forest = leaf.rgb*light*tint*sky;
        #ifdef USE_FOG
          forest += uSkyColor*0.084*smoothstep(12.0,122.0,vFogDepth);
        #endif
        gl_FragColor=vec4(forest,coverage);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })
  const slopes = new Group()
  for (const { trees, bounds } of sectors) {
    // From inside the clearing, near crowns can hide much of the next hillside.
    trees.sort((a, b) => a.distance - b.distance)
    const roots = new InstancedBufferAttribute(new Float32Array(trees.length * 3), 3)
    const crown = new InstancedBufferAttribute(new Float32Array(trees.length * 4), 4)
    trees.forEach(({ x, y, z, height, width, species, tint }, index) => {
      roots.setXYZ(index, x, y, z)
      crown.setXYZW(index, height, width, species, tint)
    })
    const geo = new InstancedBufferGeometry()
    geo.setIndex(indices)
    geo.setAttribute('position', surface)
    geo.setAttribute('aRoot', roots)
    geo.setAttribute('aCrown', crown)
    geo.instanceCount = trees.length
    geo.boundingSphere = bounds.getBoundingSphere(new Sphere())
    const mesh = new Mesh(geo, material)
    mesh.intersectsFrustum = (frustum) => frustum.intersectsBox(bounds)
    // Let solid foreground surfaces reject these overlapping alpha-tested crowns.
    mesh.renderOrder = 2
    slopes.add(mesh)
  }
  return slopes
}

type Shade = (x: number, z: number, radius: number, opacity: number) => void

/** Tree and building footprints for the ground outside the moving shadow camera. */
function canopyShade() {
  const size = 768
  const pixels = new Uint8Array(size * size)
  const map = new DataTexture(pixels, size, size, RedFormat)
  map.minFilter = map.magFilter = LinearFilter
  map.needsUpdate = true
  const shade: Shade = (x, z, r, opacity) => {
    const cx = size * 0.5 + x * 2,
      cz = size * 0.5 + z * 2
    const radius = r * 2
    const x1 = Math.min(size - 1, cx + radius),
      z1 = Math.min(size - 1, cz + radius)
    for (let i = Math.max(0, Math.floor(cz - radius)); i <= z1; i++) {
      for (let j = Math.max(0, Math.floor(cx - radius)); j <= x1; j++) {
        const d = ((i - cz) ** 2 + (j - cx) ** 2) / (radius * radius)
        const k = i * size + j
        pixels[k] = Math.max(pixels[k], 255 * opacity * (1 - d))
      }
    }
  }
  return { shade, map }
}

/** Clumps of arching dock leaves and old straw outside the last playable metre. */
function verge(time: { value: number }) {
  const rand = mulberry32(10239)
  const vertices: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  for (let i = 0; i < 25; i++) {
    const a = rand() * turn
    const reed = i % 4 !== 0
    const base = reed ? rand() * 0.32 : 0
    const reach = 0.1 + rand() * (reed ? 0.31 : 0.64)
    const width = reed ? 0.005 + rand() * 0.008 : 0.016 + rand() * 0.011
    const h = (reed ? 0.44 : 0.65) - reach * 0.53 + rand() * 0.35
    const pigment = new Color(i % 7 === 0 ? '#a68848' : reed ? '#848f3b' : '#658138')
    for (let j = 0; j <= 3; j++) {
      const t = j / 3
      const k = vertices.length / 3
      for (const side of [-1, 1]) {
        const u = (0.09 + 0.91 * Math.sin(Math.PI * t)) * width * side
        const v = base + reach * (0.15 + t * t)
        const y = h * (1.73 * t - t * t * (0.76 + reach)) - 0.04
        vertices.push(v * Math.sin(a) + u * Math.cos(a), y, v * Math.cos(a) - u * Math.sin(a))
        const ao = (0.17 + t * 0.72) * (side > 0 ? 1 : 0.63)
        colors.push(pigment.r * ao, pigment.g * ao, pigment.b * ao)
      }
      if (j) indices.push(k - 2, k - 1, k, k, k - 1, k + 1)
    }
  }
  // Arching bracken fronds, each leaflet branching off its own node.
  for (let i = 0; i < 3; i++) {
    const a = (turn * i) / 3 + rand() * 0.7
    const across = Math.sin(a),
      along = Math.cos(a)
    const length = 0.56 + rand() * 0.36
    const hue = new Color(i === 0 ? '#889644' : '#768736')
    const point = (t: number, u: number, shade: number) => {
      const v = length * t * t
      const h = length * (1.9 * t - 1.18 * t * t) - 0.055 + Math.abs(u) * 0.28
      vertices.push(across * v + along * u, h, along * v - across * u)
      colors.push(hue.r * shade, hue.g * shade, hue.b * shade)
    }
    let last = 0
    for (let j = 0; j <= 10; j++) {
      const t = j / 10
      const k = vertices.length / 3
      point(t, -0.005, 0.28 + t * 0.68)
      point(t, 0.005, 0.32 + t * 0.69)
      if (j) indices.push(last, last + 1, k, k, last + 1, k + 1)
      last = k
      if (j < 3 || j === 10) continue
      for (const side of [-1, 1]) {
        const spread = length * (0.133 + 0.052 * rand()) * Math.sin(Math.PI * (t - 0.1) * 1.12) * side
        const base = t - 0.037 + side * 0.009
        const b = vertices.length / 3
        point(base, 0, 0.34)
        point(base + 0.045, spread * 0.62, 0.43 + t * 0.27)
        point(base + 0.091, spread, 0.64 + t * 0.32)
        point(base + 0.08, spread * 0.48, 0.62 + t * 0.25)
        indices.push(b, b + 1, b + 3, b + 1, b + 2, b + 3)
      }
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.96, side: DoubleSide })
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, lightUniforms, { uTime: time })
    shader.fragmentShader =
      'uniform vec3 uSunDir, uSunColor, uSkyColor;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        vec3 sun = mat3(viewMatrix)*uSunDir;
        float back = max(0.0, -dot(normal,sun));
        float scatter = 0.095 + 0.23*back;
        outgoingLight += diffuseColor.rgb*(0.39*uSkyColor + scatter*uSunColor*vec3(1.0,0.91,0.57));
        #include <opaque_fragment>
      `
      )
    shader.vertexShader =
      'uniform float uTime;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        vec3 p = (instanceMatrix * vec4(position,1.0)).xyz;
        float breeze = sin(1.35*uTime-0.31*p.x+0.23*p.z)+0.3*sin(3.21*uTime+p.z*6.9);
        transformed += (transpose(mat3(instanceMatrix))*vec3(0.13,0.0,0.05))*breeze*position.y*position.y;
      `
      )
  }
  const fringe: InstancedMesh[] = []
  const item = new Object3D()
  const sectors = 18
  for (let s = 0; s < sectors; s++) {
    const plants = new InstancedMesh(geo, mat, 375)
    for (let i = 0; i < plants.count; i++) {
      const a = (turn * (s + rand())) / sectors
      const d = 136.31 + rand() ** 1.94 * 11.6
      const x = Math.sin(a) * d,
        z = Math.cos(a) * d
      const scale = (0.44 + rand() * 0.96) * (0.72 + 0.22 * Math.sin(37 * a) + 0.4 * clearing(x, z))
      item.position.set(x, elevation(x, z) - 0.02, z)
      item.scale.set(1.14 * scale, scale * (0.51 + rand() * 0.66), 1.14 * scale)
      item.rotation.y = turn * rand()
      item.updateMatrix()
      plants.setMatrixAt(i, item.matrix)
      const tint = 0.55 + rand() * 0.52
      plants.setColorAt(i, new Color(tint * (0.64 + rand() * 0.58), tint, tint * 0.84))
    }
    plants.receiveShadow = true
    plants.computeBoundingSphere()
    fringe.push(plants)
  }
  return fringe
}

// The wide depth map includes the whole stand, so leaves lower down receive
// dappled light even when their parent tree is outside the near shadow pass.
function lightGrove(material: MeshStandardMaterial, time: { value: number }) {
  if (material.alphaTest) {
    material.alphaTest = 0.47
    material.roughness = 0.86
    material.alphaToCoverage = true
  }
  material.onBeforeCompile = (shader) => {
    // All tree materials share the same texture coordinates and transform for albedo and normal.
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <alphatest_fragment>',
        `
        #include <alphatest_fragment>
        #ifdef USE_ALPHATEST
          if(uCoverage>0.0 && diffuseColor.a<fract(uCoverage+dot(floor(gl_FragCoord.xy),vec2(0.347,0.571)))) discard;
        #endif
      `
      )
      .replace('#include <normal_fragment_begin>', ShaderChunk.normal_fragment_begin.replaceAll('vNormalMapUv', 'vMapUv'))
      .replace('#include <normal_fragment_maps>', ShaderChunk.normal_fragment_maps.replaceAll('vNormalMapUv', 'vMapUv'))

    Object.assign(shader.uniforms, lightUniforms, { uTime: time })
    shader.vertexShader =
      `
      uniform float uTime;
      uniform mat4 uSceneryProjection;
      attribute vec4 _wind;
      varying vec3 vGrove;
      varying vec3 vBranch;
      varying float vHeight;
      ` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        vBranch = mat3(instanceMatrix)*position;
        vec3 p = vBranch+instanceMatrix[3].xyz;
        vGrove = (uSceneryProjection*vec4(p,1.0)).xyz*0.5+0.5;
        vHeight = clamp(position.y*0.5+0.5,0.0,1.0);
        float phi = 6.283*_wind.g;
        float gust = sin(1.35*uTime-0.31*p.x+0.23*p.z);
        float wave = (0.009*gust+0.005*sin(1.65*uTime+phi))*_wind.r;
        float flutter = ${material.alphaTest ? '0.003*_wind.b*sin(8.7*uTime+phi*6.0)' : '0.0'};
        vec3 delta = vec3(wave+flutter,flutter*0.67,wave*0.46-flutter);
        transformed += (delta*mat3(instanceMatrix)) / max(length(instanceMatrix[1].xyz),0.01);
      `
      )
    // Most trees are outside every local light's range. Skip inverse-square attenuation,
    // cone tests and BRDF evaluation whenever the contribution is guaranteed to be zero.
    const lighting = ShaderChunk.lights_fragment_begin
      .replaceAll('RE_Direct( directLight,', 'if (directLight.visible) RE_Direct( directLight,')
      .replace(
        'getPointLightInfo( pointLight, geometryPosition, directLight );',
        `
        directLight.visible = inRange(pointLight.position-geometryPosition,pointLight.distance,pointLight.color);
        if(directLight.visible) getPointLightInfo(pointLight,geometryPosition,directLight);`
      )
      .replace(
        'getSpotLightInfo( spotLight, geometryPosition, directLight );',
        `
        directLight.visible = inRange(spotLight.position-geometryPosition,spotLight.distance,spotLight.color);
        if(directLight.visible) getSpotLightInfo(spotLight,geometryPosition,directLight);`
      )
      .replace(
        'getDirectionalLightInfo( directionalLight, directLight );',
        `$&
        directLight.color *= 0.23+0.77*exposed;
      `
      )
    shader.fragmentShader =
      `
      uniform float uCoverage;
      uniform vec3 uSunDir, uSunColor, uSkyColor;
      bool inRange(vec3 delta,float radius,vec3 color) {
        return color!=vec3(0.) && (radius<=0.0 || dot(delta,delta)<radius*radius);
      }
      uniform highp sampler2DShadow uSceneryDepth;
      varying vec3 vGrove, vBranch;
      varying float vHeight;
      ` +
      shader.fragmentShader
        .replace(
          '#include <lights_fragment_begin>',
          `
          float exposed = 1.0;
          if(all(lessThan(abs(vGrove-0.5),vec3(0.5)))) {
            exposed = texture(uSceneryDepth,vGrove-vec3(0.0,0.0,0.00052));
          }
          ${lighting}
        `
        )
        .replace(
          '#include <opaque_fragment>',
          `
          #ifdef USE_ALPHATEST
            vec3 sun = mat3(viewMatrix)*uSunDir;
            float rim = pow(max(dot(normalize(-vViewPosition),sun),0.0),5.0);
            float back = max(0.0,-dot(normal,sun));
            float crown = smoothstep(-0.54,0.68,dot(normalize(vBranch+vec3(0.0,0.55,0.0)),uSunDir));
            float bright = 0.13+0.34*crown+0.53*exposed;
            vec3 tint = mix(vec3(0.89,0.94,1.12),vec3(1.17,1.02,0.79),vHeight);
            outgoingLight *= tint*(0.68+0.31*vHeight+0.24*bright);
            outgoingLight += diffuseColor.rgb*(0.34*uSkyColor + uSunColor*vec3(1.05,0.92,0.49)*bright*(0.11+back*0.23+rim*0.72));
          #else
            outgoingLight *= 0.52+0.48*smoothstep(0.0,0.43,vHeight);
          #endif
          outgoingLight += uSkyColor*0.055*smoothstep(8.0,98.0,length(vViewPosition));
          #include <opaque_fragment>
        `
        )
  }
}

/** Batch each plant part once per camera, including the sun’s shadow camera. */
export function createScenery(assets: Assets, time: { value: number }, sunFrustum: Frustum) {
  const woods = new Group()
  const { shade, map } = canopyShade()
  const rand = mulberry32(0x7ee5)
  const dummy = new Object3D()
  function plant(species: Object3D, count: number, height: number, near: number, band: number) {
    const bounds = new Box3().setFromObject(species)
    const scale = height / (bounds.max.y - bounds.min.y)
    const transforms: Matrix4[] = []
    for (let k = 0; k < count; k++) {
      const t = (k + rand()) / count
      const angle = t * turn
      const r = near + rand() ** 1.65 * band
      const x = Math.sin(angle) * r,
        z = Math.cos(angle) * r
      if (height > 1.5 && clearing(x, z) < 0.73) continue
      const size = scale * (0.57 + rand() * 0.7 + 0.18 * Math.sin(angle * 5.0))
      const spread = height < 1 ? 1.05 : height < 5 ? 1.31 : 0.78 + rand() * 0.51
      shade(x, z, Math.max(0.7, ((height * size) / scale) * 0.41), 0.66)
      dummy.scale.set(size * spread, size, size * spread)
      const sink = height < 1 ? height * 0.22 : height < 5 ? 0.25 : 0.55
      dummy.position.set(x, elevation(x, z) - bounds.min.y * size - sink, z)
      dummy.rotation.set(0, rand() * turn, (rand() - 0.5) * 0.12)
      dummy.updateMatrix()
      transforms.push(dummy.matrix.clone())
    }
    species.traverse((part) => {
      if (!(part instanceof Mesh)) return
      if (part.material instanceof MeshStandardMaterial && part.geometry.getAttribute('_wind')) {
        if (part.material.name.includes('needles')) part.material.color.setRGB(1.65, 1.57, 1.19)
        if (part.material.name.includes('birch_leaves')) part.material.color.setRGB(0.7, 0.78, 0.9)
        lightGrove(part.material, time)
      }
      const geometry: BufferGeometry = part.geometry
      const trees = transforms.map((transform) => {
        const matrix = new Matrix4().multiplyMatrices(transform, part.matrixWorld)
        const shade = 0.68 + rand() * 0.7
        const color = new Color(shade, shade * (0.9 + rand() * 0.16), shade * 0.84)
        // The shader can move the outer leaves by up to 3% of the instance scale.
        const bounds = geometry.boundingBox!.clone().applyMatrix4(matrix)
        bounds.expandByScalar(0.04 * matrix.getMaxScaleOnAxis())
        return { matrix, color, bounds }
      })
      // Three uploads each mesh once before drawing shadows. Keep distinct instance
      // buffers for the two views, initially complete for the wide shadow map clone.
      for (const shadow of [false, true]) {
        const batch = new InstancedMesh(geometry, part.material, trees.length)
        batch.castShadow = shadow
        batch.receiveShadow = !shadow
        if (part.material.alphaTest) batch.renderOrder = 1
        const shown = trees.slice()
        trees.forEach(({ matrix, color }, i) => {
          batch.setMatrixAt(i, matrix)
          if (!shadow) batch.setColorAt(i, color)
        })
        batch.intersectsFrustum = (frustum) => {
          if ((frustum === sunFrustum) !== shadow) return false
          let count = 0
          let changed = false
          for (const tree of trees) {
            if (!frustum.intersectsBox(tree.bounds)) continue
            if (shown[count] !== tree) {
              shown[count] = tree
              batch.setMatrixAt(count, tree.matrix)
              if (!shadow) batch.setColorAt(count, tree.color)
              changed = true
            }
            count++
          }
          if (changed) {
            batch.instanceMatrix.needsUpdate = true
            if (batch.instanceColor) batch.instanceColor.needsUpdate = true
          }
          batch.count = count
          return count > 0
        }
        woods.add(batch)
      }
    })
  }
  const fringe = verge(time)
  const slopes = forest(assets, shade, time)
  woods.add(slopes, ...fringe, createFarm(assets), createLines())
  plant(assets.beech.scene, 29, 13.3, 140, 18)
  plant(assets.aspen.scene, 35, 16, 141, 17)
  plant(assets.hazel.scene, 54, 3.72, 140.4, 10.1)
  plant(assets.hazel.scene, 65, 2.26, 137.75, 4.8)
  plant(assets.birch.scene, 28, 15.8, 138.9, 15)
  plant(assets.spruce.scene, 29, 15.5, 143, 17)
  for (const rock of assets.rocks.scene.children) plant(rock, 49, 0.76, 136.6, 6)
  const timber = new MeshStandardMaterial({ color: '#b2a292', map: assets.wood, normalMap: assets.woodNormal })
  const posts = new InstancedMesh(new BoxGeometry(0.14, 1.34, 0.14), timber, 234)
  const rails = new InstancedMesh(new BoxGeometry(3.71, 0.128, 0.072), timber, 468)
  const boltMaterial = new MeshStandardMaterial({ color: '#604938', roughness: 0.72, metalness: 0.47, map: assets.metal })
  const bolts = new InstancedMesh(new CylinderGeometry(0.017, 0.023, 0.015, 7).rotateX(-Math.PI / 2), boltMaterial, rails.count * 2)
  dummy.scale.setScalar(1)
  for (let i = 0; i < posts.count; i++) {
    const angle = (i * turn) / posts.count
    dummy.position.set(136 * Math.sin(angle), 0.58 + rand() * 0.09, 136 * Math.cos(angle))
    dummy.rotation.set(0, angle, (rand() - 0.5) * 0.09)
    dummy.updateMatrix()
    posts.setMatrixAt(i, dummy.matrix)
    posts.setColorAt(i, new Color().setScalar(0.64 + rand() * 0.53))
    const mid = angle + Math.PI / posts.count
    for (let k = 0; k < 2; k++) {
      dummy.rotation.set(0, mid, (rand() - 0.5) * 0.025)
      dummy.position.set(135.91 * Math.sin(mid), 0.44 + k * 0.49, 135.91 * Math.cos(mid))
      dummy.updateMatrix()
      const index = i * 2 + k
      rails.setMatrixAt(index, dummy.matrix)
      rails.setColorAt(index, new Color().setScalar(0.7 + rand() * 0.46))
      // Follow each rail's lean so both nail heads stay seated in its face.
      dummy.translateZ(-0.039).translateX(-1.798)
      dummy.updateMatrix()
      bolts.setMatrixAt(index * 2, dummy.matrix)
      dummy.translateX(3.596)
      dummy.updateMatrix()
      bolts.setMatrixAt(index * 2 + 1, dummy.matrix)
    }
  }
  posts.castShadow = rails.castShadow = posts.receiveShadow = rails.receiveShadow = true
  woods.add(posts, rails, bolts)
  // Wind is applied in the vertex shaders. The scene graph itself never moves.
  woods.updateMatrixWorld()
  woods.traverse((part) => {
    part.matrixAutoUpdate = false
  })
  shade(FARM.x, FARM.z, 18, 0.85)
  shade(FARM.x + 13, FARM.z + 5, 8, 0.82)
  return {
    woods,
    slopes,
    map,
    update(eye: Vector3) {
      for (const patch of fringe) {
        const bounds = patch.boundingSphere
        if (!bounds) continue
        const d = eye.distanceTo(bounds.center) - bounds.radius
        patch.count = Math.round(patch.instanceMatrix.count * (1 - MathUtils.smoothstep(d, 18, 68)))
        patch.visible = patch.count > 0
      }
    },
  }
}
