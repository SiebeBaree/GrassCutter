import {
  Group,
  Box3,
  Frustum,
  InstancedBufferAttribute,
  DynamicDrawUsage,
  Matrix4,
  type Camera,
  BufferGeometry,
  Color,
  IcosahedronGeometry,
  InstancedMesh,
  MeshStandardMaterial,
  Object3D,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  type Texture,
  type Vector2,
} from 'three'
import type { Assets } from './assets'
import { elevation } from './countryside'
import { FARM } from './farm'
import { mulberry32 } from './field'
import { onStall, SIGN, SPAWN, STALL } from './layout'
import { cloudShade, lightUniforms, shadowFragment, shadowVertex } from './light'

export type GroundUniforms = {
  uDensity: { value: Texture }
  uDensityRect: { value: Vector2 }
  uNoise: { value: Texture }
  uTime: { value: number }
}

// Shared by the soil and turf so the worn path and untrimmed edges meet.
const pathEnd = onStall(0, 2.2)
const yard = /* glsl */ `
  float pathDistance(vec2 p) {
    vec2 start = vec2(${SPAWN.x.toFixed(2)},${SPAWN.z.toFixed(2)});
    vec2 line = vec2(${pathEnd.x.toFixed(2)},${pathEnd.z.toFixed(2)}) - start;
    float t=clamp(dot(p-start,line)/dot(line,line),-0.8,1.17);
    vec2 bend=vec2(0.21,0.27)*sin(t*3.1);
    return length(p-start-line*t-bend);
  }
  vec2 stallSpace(vec2 p) {
    float c = ${Math.cos(STALL.yaw)}, s = ${Math.sin(STALL.yaw)};
    return (p - vec2(${STALL.x},${STALL.z})) * mat2(c,-s,s,c);
  }
  // Old wheel ruts line up with the parked tractor and curve back through the yard.
  float ruts(vec2 p) {
    vec2 q=stallSpace(p)-vec2(3.1,-0.3);
    vec2 axle=q*mat2(0.969,-0.247,0.247,0.969);
    float t=axle.y;
    float x=abs(axle.x+0.012*t*t-0.005*t*t*t)-0.462;
    float tread=0.76+0.24*sin(66.0*(t+0.38*abs(x)));
    return (1.0-smoothstep(0.08,0.195,abs(x)))*smoothstep(-0.56,-0.14,t)*(1.0-smoothstep(3.6,8.5,t))*tread;
  }
  float foundation(vec2 p) {
    vec2 local = stallSpace(p);
    float stall = length(max(abs(local)-vec2(1.64,0.8),0.0));
    vec2 sign = abs(p-vec2(${SIGN.x},${SIGN.z}));
    float post = length(sign-vec2(1.14,0.10));
    return min(min(post,stall),abs(length(p)-136.0));
  }
`

export function createGround(shared: GroundUniforms, assets: Assets, canopy: Texture) {
  const material = new ShaderMaterial({
    lights: true,
    fog: true,
    uniforms: {
      ...UniformsUtils.merge([UniformsLib.fog, UniformsLib.lights]),
      ...lightUniforms,
      ...shared,
      uCanopy: { value: canopy },
      uLawn: { value: assets.lawn },
      uLawnNormal: { value: assets.lawnNormal },
      uPath: { value: assets.path },
      uPathNormal: { value: assets.pathNormal },
      uLitter: { value: assets.litter },
      uLitterNormal: { value: assets.litterNormal },
      uThatch: { value: assets.thatch },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      #include <fog_pars_vertex>
      ${shadowVertex}
      void main() {
        vec3 p = position;
        vWorldPos = p;
        shadowAt(p);
        vec4 mvPosition = viewMatrix * vec4(p,1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir, uSunColor, uSkyColor;
      uniform sampler2D uCanopy,uDensity, uNoise, uLawn, uLawnNormal, uPath, uPathNormal;
      uniform sampler2D uLitter, uLitterNormal, uThatch;
      uniform vec2 uDensityRect;
      uniform float uTime;
      varying vec3 vWorldPos;
      #include <fog_pars_fragment>
      ${shadowFragment}
      ${yard}
      ${cloudShade}
      void main() {
        vec2 p = vWorldPos.xz;
        vec2 uv = (p+uDensityRect.x)*uDensityRect.y;
        vec4 density = texture2D(uDensity,uv);
        float cut=max(0.0,density.a-density.r);
        float dist = distance(cameraPosition,vWorldPos);
        vec4 variation = texture2D(uNoise,p*0.017);
        float flecks = texture2D(uNoise,p*0.18).a;
        vec2 grassUV = p*0.48 + 0.09 * variation.gb;
        vec2 soilUV = p*0.78+0.09*variation.rg;
        vec3 turf = texture2D(uLawn,grassUV).rgb * vec3(0.32,0.51,0.285);
        vec3 soil = texture2D(uPath,soilUV).rgb * vec3(0.71,0.61,0.54);
        float trail = pathDistance(p);
        float woodland = smoothstep(131.0,148.0,length(p));
        float trees=texture2D(uCanopy,p/384.0+0.5).r;
        // Strips of old thatch accumulated in the lower parts of the pasture.
        float thatch=smoothstep(0.41,0.94,variation.g*0.62+flecks*0.38);
        turf*=mix(vec3(0.88,1.0,1.0),vec3(1.84,1.17,0.76),thatch);
        float bare = 1.0-smoothstep(0.18,1.35,trail + (variation.b+flecks-1.0)*1.28);
        bare = max(bare,0.46*smoothstep(0.73,0.93,variation.b+0.12*flecks));
        vec2 farm=p-vec2(${FARM.x.toFixed(1)},${FARM.z.toFixed(1)});
        float lane = abs(abs( farm.y-16.0 - 0.006*farm.x*farm.x - 0.08*farm.x ) - 1.24);
        float tracks = 1.0-smoothstep(0.19,0.86,lane + 0.48*(variation.b-0.5));
        tracks *= (1.0-smoothstep(18.0,66.0,abs(farm.x)))*smoothstep(135.9,138.3,length(p));
        bare=max(bare,tracks);
        float rut=ruts(p);
        bare=max(bare,rut*(0.39+0.44*flecks));
        float grass = density.r;
        // Old grass forms a mat under the upright shoots. Press cut stems in the direction of travel.
        vec2 mowed = (density.gb*2.0-1.0)*cut;
        vec2 matUV = grassUV+0.025*variation.ba+0.016*mowed;
        vec2 matDx=dFdx(matUV), matDy=dFdy(matUV);
        if(cut>0.0) {
          vec3 hay=textureGrad(uThatch,matUV,matDx,matDy).rgb;
          turf=mix(turf,hay*mix(vec3(0.18,0.38,0.078),vec3(0.59,0.62,0.15),thatch),cut*0.72);
        }
        vec3 albedo = mix(turf,soil,max(bare,grass*(1.0-smoothstep(8.0,28.0,dist))));
        vec2 litterUV=p*0.767+variation.gb*0.049;
        float litter=smoothstep(0.79,1.14,trees*0.61 + woodland*0.65 + variation.b*0.62 + flecks*0.25);
        vec2 leafDx=dFdx(litterUV), leafDy=dFdy(litterUV);
        if(litter>0.0) albedo=mix(albedo,textureGrad(uLitter,litterUV,leafDx,leafDy).rgb*vec3(0.78,0.85,0.68),litter);
        albedo *= (0.54+variation.g*0.69+flecks*0.24)*(1.0-0.28*rut);
        albedo *= 1.0+0.29*dot(mowed,normalize(p-cameraPosition.xz+0.0001));
        vec3 detail = mix(texture2D(uLawnNormal,grassUV).xyz,texture2D(uPathNormal,soilUV).xyz,bare)*2.0-1.0;
        if(litter>0.0) detail=mix(detail,textureGrad(uLitterNormal,litterUV,leafDx,leafDy).xyz*2.0-1.0,litter);
        vec3 N = normalize(cross(dFdx(vWorldPos),dFdy(vWorldPos)));
        N = normalize(N+vec3(detail.x,0.0,-detail.y)*0.82);
        float clouds = cloudShade(p);
        float edge = texture2D(uDensity,uv+uSunDir.xz*uDensityRect.y*min(3.0,0.52/uSunDir.y)).r;
        float shade = (1.0-0.74*max(edge,grass))*clouds*sunlight();
        float occlusion = 0.27+0.73*smoothstep(0.0,0.58,foundation(p));
        albedo *= mix(vec3(1.0),vec3(0.78,1.03,1.17),woodland);
        albedo *= (1.0-0.54*trees);
        shade *= (1.0-0.75*trees);
        albedo *= (0.50+0.5*occlusion)*(1.0-woodland*(0.49-0.22*variation.r));
        vec3 color = albedo*(uSkyColor * occlusion * (1.0-grass*0.75) + uSunColor*shade*max(dot(N,uSunDir),0.0));
        vec3 eye=normalize(cameraPosition-vWorldPos);
        vec3 halfway=normalize(eye+uSunDir);
        // Small damp spots catch a grazing reflection on compacted soil.
        color+=uSunColor*shade*bare*pow(max(0.0,dot(N,halfway)),44.0)*smoothstep(0.32,0.73,variation.g)*0.065;
        color += albedo*localLight(vWorldPos,N,dist)*(1.0-grass*0.85);
        gl_FragColor = vec4(color,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })
  // Tile the original 320 x 320 height grid so the camera can reject whole hillsides.
  const ground = new Group()
  for (let z = -350; z < 400; z += 100) {
    for (let x = -350; x < 400; x += 100) {
      const geometry = new PlaneGeometry(100, 100, 40, 40)
      geometry.rotateX(-Math.PI / 2)
      geometry.translate(x, 0, z)
      const vertices = geometry.getAttribute('position')
      for (let i = 0; i < vertices.count; i++) vertices.setY(i, elevation(vertices.getX(i), vertices.getZ(i)))
      geometry.computeBoundingBox()
      const bounds = geometry.boundingBox!
      const patch = new Mesh(geometry, material)
      patch.receiveShadow = true
      patch.matrixAutoUpdate = false
      patch.intersectsFrustum = (frustum) => frustum.intersectsBox(bounds)
      ground.add(patch)
    }
  }
  return ground
}

/** Short turf with taller edges beside posts and standing grass. Wrapping a grid around the eye keeps
 * the number of blades constant even after the whole meadow has been cut. */
export function createTurf(shared: GroundUniforms) {
  const shape = new InstancedBufferGeometry()
  const vertices: number[] = []
  const indices: number[] = []
  const side = matchMedia('(pointer: coarse)').matches ? 108 : 152
  const tile = side === 108 ? 4 : 8
  for (let j = 0; j < tile * tile * 5; j++) {
    const i = j % 5
    const k = vertices.length / 3
    vertices.push(-1, 0, i, 1, 0, i, -0.75, 0.54, i, 0.75, 0.54, i, 0, 1, i)
    indices.push(k, k + 1, k + 2, k + 2, k + 1, k + 3, k + 2, k + 3, k + 4)
  }
  shape.setIndex(indices)
  shape.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  const outerSide = Math.floor(side * 0.78)
  // Cull patches before submitting them. Keep both grids locked to their original cells.
  const tileCount = Math.ceil(side / tile) ** 2 + Math.ceil(outerSide / tile) ** 2
  const origins = new InstancedBufferAttribute(new Float32Array(tileCount * 3), 3).setUsage(DynamicDrawUsage)
  shape.setAttribute('aTile', origins)
  const bounds = new Box3()
  const frustum = new Frustum()
  const projection = new Matrix4()
  function fillGrid(camera: Camera, n: number, rate: number) {
    const startX = Math.floor(camera.position.x * rate) - Math.floor(n / 2)
    const startZ = Math.floor(camera.position.z * rate) - Math.floor(n / 2)
    const reach = rate === 12 ? side * 0.041 : 15.5
    for (let z = startZ; z < startZ + n; z += tile)
      for (let x = startX; x < startX + n; x += tile) {
        const dx = Math.max(0, x / rate - camera.position.x, camera.position.x - (x + tile) / rate)
        const dz = Math.max(0, z / rate - camera.position.z, camera.position.z - (z + tile) / rate)
        if (dx * dx + dz * dz >= reach * reach) continue
        // Include tall verge clumps bent by wind on either side of the patch.
        bounds.min.set(x / rate - 1.6, -0.01, z / rate - 1.6)
        bounds.max.set((x + tile) / rate + 1.6, 1.56, (z + tile) / rate + 1.6)
        if (frustum.intersectsBox(bounds)) origins.setXYZ(shape.instanceCount++, x, z, rate)
      }
  }
  const material = new ShaderMaterial({
    uniforms: { ...UniformsUtils.clone(UniformsLib.lights), ...lightUniforms, ...shared },
    lights: true,
    side: DoubleSide,
    vertexShader: /* glsl */ `
      ${shadowVertex}
      varying vec3 vAlbedo, vWorldPos;
      varying float vLight;
      uniform sampler2D uNoise, uDensity;
      uniform vec2 uDensityRect;
      uniform float uTime;
      uniform vec3 uSunDir;
      ${yard}
      ${cloudShade}
      float random(vec2 p) {
        vec3 q = fract(vec3(p.xyx)*vec3(0.1031,0.103,0.0973));
        q += dot(q,q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
      attribute vec3 aTile;
      void main() {
        const int SIZE = ${side};
        const int TILE = ${tile};
        int cellID=gl_VertexID / 25;
        float rate=aTile.z;
        bool outer=rate<12.0;
        vec2 cell = aTile.xy+vec2(cellID%TILE,cellID/TILE);
        vec2 key = outer ? cell+position.z*19.31 : cell;
        float seed = random(key);
        vec2 root = (cell+vec2(seed,random(key+6.1)))/rate;
        float distanceToEye=length(cameraPosition.xz-root);
        float blend=smoothstep(float(SIZE)*0.019,float(SIZE)*0.041,distanceToEye);
        float fade=outer ? blend*(1.0-smoothstep(10.0,15.5,distanceToEye)) : (1.0-blend);
        if (fade==0.0) {
          gl_Position=vec4(0.0,0.0,0.0,1.0);
          return;
        }
        vec4 cover = texture2D(uDensity,(root+uDensityRect.x)*uDensityRect.y);
        float cut=max(0.0,cover.a-cover.r);
        vec2 heading=(cover.gb*2.0-1.0)*cut;
        vec2 patchiness = texture2D(uNoise,root*0.084).gb;
        float angle = 6.28*fract(seed*14.971)+position.z*2.39+seed*0.73*position.z;
        float leaf = fract(seed*42.15+position.z*0.431);
        // The entire path, stall and wheel ruts fit within 16 m of spawn.
        bool yard=distance(root,vec2(${SPAWN.x.toFixed(2)},${SPAWN.z.toFixed(2)}))<16.0;
        float edge=yard ? foundation(root) : abs(length(root)-136.0);
        float border = 1.0-smoothstep(0.09,0.73,edge+patchiness.x*0.22);
        float verge = smoothstep(0.04,0.33,cover.r)*(1.0-smoothstep(0.66,1.0,cover.r));
        float tuft = max(border,verge)*(0.33+patchiness.x);
        float trail = yard ? smoothstep(0.11,1.18,pathDistance(root)+patchiness.y*0.56-0.1) : 1.0;
        float size = (0.44+leaf*0.94)*max(max(cut*0.97,tuft),smoothstep(0.08,0.5,patchiness.y)*trail);
        size *= (1.0+tuft*1.35+0.22*cover.r)*(yard ? 1.0-0.82*ruts(root) : 1.0);
        size *= fade;
        float t = position.y;
        vec2 across = vec2(cos(angle),sin(angle));
        vec2 forward = vec2(-across.y,across.x);
        // Fold the uncut shoots in the wind. Short stems retain the direction of the last pass.
        float gust=sin(dot(root,vec2(1.13,0.57))-uTime*2.1)*tuft;
        vec2 offset=across*(position.x*(outer ? 0.008 : 0.0053)+0.02*seed)+forward*(0.01+t*t*(0.024+leaf*0.052));
        offset+=t*t*(vec2(0.022,0.009)*gust+heading*0.037);
        float height=mix((0.038+0.064*seed)*(1.0+tuft),0.042+0.017*leaf,cut);
        // Fine loose clippings lie between the stubs.
        float loose=step(3.0,position.z)*cut;
        height=mix(height,0.018+0.016*seed,loose);
        offset+=loose*forward*t*0.076;
        vec3 p=vec3(root.x+offset.x*size,height*size*(t+0.61*t*(1.0-t)),root.y+offset.y*size);
        float straw=smoothstep(0.71,0.985,leaf*0.61+patchiness.x*0.46+loose*0.13);
        vAlbedo=mix(vec3(0.045,0.102,0.012),vec3(0.152,0.236,0.05),leaf*0.43+0.57*patchiness.x);
        vAlbedo=mix(vAlbedo,vec3(0.263,0.223,0.067),straw);
        vAlbedo=mix(vAlbedo,vec3(0.18,0.23,0.049)*(0.66+0.64*seed),0.65*loose);
        vAlbedo *= (outer ? 0.56+0.51*t : 0.2+0.9*t)*(1.0-0.64*cover.r)*(1.0-0.2*border);
        vec3 normal=normalize(vec3(forward.x,0.28+t,forward.y));
        float diffuse=0.12+0.78*abs(dot(normal,uSunDir));
        vLight=(outer ? mix(diffuse,0.56,0.42) : diffuse)*cloudShade(root);
        vWorldPos=p;
        shadowAt(p);
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${shadowFragment}
      uniform vec3 uSunColor, uSkyColor;
      varying vec3 vAlbedo, vWorldPos;
      varying float vLight;
      void main() {
        vec3 lamps=localLight(vWorldPos,vec3(0.0,1.0,0.0));
        gl_FragColor=vec4(vAlbedo*(lamps+uSkyColor+sunlight()*uSunColor*vLight),1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh = new Mesh(shape, material)
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  return {
    mesh,
    update(camera: Camera) {
      frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
      shape.instanceCount = 0
      fillGrid(camera, side, 12)
      fillGrid(camera, outerSide, outerSide / 32)
      origins.needsUpdate = true
    },
  }
}

/** Low clover grows around the post feet and on the shoulders of the path, outside the playable meadow. */
function cloverPatch() {
  const rand = mulberry32(93265)
  const points: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  for (let i = 0; i < 28; i++) {
    const a = rand() * Math.PI * 2
    const radius = rand() ** 0.6 * 0.25
    const x = radius * Math.cos(a),
      z = radius * Math.sin(a)
    const h = (0.062 + rand() * 0.088) * (1 - radius * 1.72)
    const base = points.length / 3
    points.push(x - 0.002, 0, z, x + 0.002, 0, z, x + 0.001, h, z, x - 0.001, h, z)
    for (let k = 0; k < 4; k++) colors.push(0.048, 0.091, 0.012)
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
    const size = 0.024 + rand() * 0.026
    for (let j = 0; j < 3; j++) {
      const angle = a + j * 2.0944
      const c = Math.cos(angle),
        s = Math.sin(angle)
      const tilt = rand() * 0.68 - 0.18
      const hue = new Color(j === 1 ? '#73933e' : '#658539').multiplyScalar(0.47 + rand() * 0.52)
      // A folded blade with a pale crescent halfway to the notched tip.
      for (const [t, width, mark] of [
        [0, 0, 0.39],
        [0.48, 0.39, 0.84],
        [0.63, 0.44, 1.56],
        [0.76, 0.42, 0.95],
        [0.97, 0.19, 0.84],
      ]) {
        const k = points.length / 3
        for (const v of [-1, 0, 1]) {
          const u = t + (v === 0 ? (t > 0.9 ? -0.07 : width * 0.22) : 0)
          points.push(x + size * (c * u + s * v * width), h + size * (tilt * u + 0.32 * width * Math.abs(v)), z + size * (s * u - c * v * width))
          const shade = mark * (1 + 0.11 * v)
          colors.push(hue.r * shade, hue.g * shade, hue.b * shade)
        }
        if (t) for (const n of [k, k + 1]) indices.push(n - 3, n, n - 2, n - 2, n, n + 1)
      }
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(points, 3))
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

export function yardDetails(assets: Assets) {
  const rand = mulberry32(0x2781)
  const patch = new InstancedMesh(cloverPatch(), new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 0.91 }), 34)
  const gravel = new InstancedMesh(new IcosahedronGeometry(1, 1), new MeshStandardMaterial({ map: assets.path, roughness: 0.88 }), 440)
  const item = new Object3D()
  for (const mesh of [patch, gravel]) {
    mesh.receiveShadow = mesh.castShadow = true
    for (let i = 0; i < mesh.count; i++) {
      const plant = mesh === patch
      const side = i % 2 ? 1 : -1
      const t = rand() * 1.7 - 0.59
      const across = (plant ? 0.79 + rand() * 0.45 : rand() * 0.78) * side
      const bend = Math.sin(t * 3.1)
      const x = SPAWN.x + (pathEnd.x - SPAWN.x) * t + 0.21 * bend + across * 0.7
      const z = SPAWN.z + (pathEnd.z - SPAWN.z) * t + 0.27 * bend + across * 0.71
      item.position.set(x, 0, z)
      item.rotation.set(0, rand() * Math.PI * 2, 0)
      if (plant) {
        if (i < 10) item.position.set(SIGN.x + side * (1.09 + 0.54 * (rand() - 0.5)), 0, SIGN.z + rand() * 0.54 - 0.15)
        if (i >= 10 && i < 18) {
          const p = onStall(side * (1.53 + rand()), 0.95 + rand() * 0.29)
          item.position.set(p.x, 0, p.z)
        }
        item.scale.setScalar(0.7 + rand() * 0.63)
      } else {
        const r = 0.004 + rand() ** 3 * 0.025
        item.scale.set(r, 0.56 * r, (0.57 + rand() * 0.87) * r)
        item.rotation.z = (rand() - 0.5) * 0.84
        mesh.setColorAt(i, new Color().setScalar(0.23 + rand() * 1.08))
      }
      item.updateMatrix()
      mesh.setMatrixAt(i, item.matrix)
    }
  }
  return [patch, gravel]
}
