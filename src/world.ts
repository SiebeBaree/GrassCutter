import {
  BackSide,
  DoubleSide,
  Color,
  CubeCamera,
  DirectionalLight,
  DepthTexture,
  LessEqualCompare,
  LinearFilter,
  MeshDepthMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  RedFormat,
  UnsignedShortType,
  type Group,
  Fog,
  HalfFloatType,
  Mesh,
  PCFShadowMap,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  WebGLCubeRenderTarget,
  type Camera,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three'
import type { Assets } from './assets'
import { createScenery } from './countryside'
import { createGround, createTurf, yardDetails, type GroundUniforms } from './terrain'
import { DAY_SECONDS, NIGHT_SECONDS, FOG_COLOR, lightUniforms, setDaylight, SUN_DIR } from './light'

/** The photographs contain only the upper hemisphere. Their sun is centred horizontally.
 * Remap elevation above and below it separately so the two suns and horizons always coincide. */
function createSky(assets: Assets) {
  const material = new ShaderMaterial({
    uniforms: {
      ...lightUniforms,
      uMeadow: { value: assets.lawn },
      uRidge: { value: assets.ridge },
      uMorning: { value: assets.day },
      uSunset: { value: assets.dusk },
      uFogColor: { value: new Color() },
      uProbe: { value: false },
      uDrift: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = p.xyww;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform bool uProbe;
      uniform sampler2D uMorning, uSunset, uRidge, uMeadow;
      uniform float uDaylight, uEvening, uDrift;
      uniform vec3 uSolarDir, uMoonDir, uFogColor, uGroundColor;
      varying vec3 vDir;

      float altitude(float h, float sun, float source) {
        return h < sun ? h * source / sun : source + (h - sun) * (1.0 - source) / (1.0 - sun);
      }
      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1) * 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      vec3 daylight(vec3 d, float s) {
        float sunH = asin(uSolarDir.y) * 0.63662;
        // Drift on a horizontal cloud layer. Leave the sun and the ridge in place.
        float drift = uDrift * max(0.0,d.y) * (1.0-smoothstep(0.89,0.99,s));
        vec3 cloud = normalize(d - vec3(drift,0.0,drift*0.4));
        float cloudH = asin(clamp(cloud.y, 0.0, 1.0)) * 0.63662;
        float u = 0.5 + atan(cloud.x * uSolarDir.z - cloud.z * uSolarDir.x, dot(cloud.xz,uSolarDir.xz)) * 0.159155;
        vec3 a = uEvening == 1.0 ? vec3(0.0) : textureLod(uMorning, vec2(u, altitude(cloudH, sunH, 0.5322)),0.0).rgb;
        vec3 b = uEvening == 0.0 ? vec3(0.0) : textureLod(uSunset, vec2(u, altitude(cloudH, sunH, 0.0684)),0.0).rgb;
        vec3 col = mix(a*a * vec3(2.74,3.29,3.65), b*b * vec3(3.13,1.65,0.77), uEvening);
        col += mix(vec3(1.0), vec3(1.0,0.51,0.17),uEvening) * (pow(s,220.0)*1.02 + 30.0*smoothstep(0.99994,0.99999,s));
        return col;
      }
      vec3 nightSky(vec3 d) {
        float h = asin(clamp(d.y, 0.0, 1.0)) * 0.63662;
        vec3 night = mix(vec3(0.022,0.039,0.081),vec3(0.002,0.006,0.021),sqrt(h));
        vec3 grid = d*235.0;
        night += smoothstep(0.986,1.0,hash(floor(grid))) * (1.0-smoothstep(0.0,0.32,length(fract(grid)-0.5))) * smoothstep(0.0,0.18,h);
        float moon = max(dot(d,uMoonDir),0.0);
        night += vec3(0.78,0.86,1.0) * (smoothstep(0.99977,0.99984,moon)*2.1 + pow(moon,470.0)*0.34);
        return night;
      }
      void main() {
        vec3 d = normalize(vDir);
        float s = max(dot(d, uSolarDir), 0.0);
        // Only twilight needs both skies.
        vec3 col = uDaylight == 0.0 ? vec3(0.0) : daylight(d, s);
        if (uDaylight != 1.0) col = mix(nightSky(d), col, uDaylight * uDaylight);
        // Above this elevation the panorama clamps to its transparent top row.
        if (d.y < 0.37) {
          float azimuth = atan(d.x,-d.z)*0.159155;
          vec4 mountains = textureLod(uRidge,vec2(0.418+azimuth,0.12346+asin(d.y)*2.34),0.0);
          vec3 sunMist = vec3(0.93,0.49,0.19)*(0.122+0.48*pow(s,9.0));
          vec3 distant = mountains.rgb*mountains.rgb*vec3(0.82,1.00,1.08);
          distant = mix(distant + vec3(0.052,0.078,0.104),distant*vec3(0.80,0.45,0.24)+sunMist,uEvening);
          col = mix(col, mix(vec3(0.006,0.011,0.023),distant,uDaylight*uDaylight),mountains.a);
        }
        if (uProbe && d.y < 0.0) {
          vec3 turf = textureLod(uMeadow,d.xz/max(-d.y,0.018),2.0).rgb;
          vec3 bounce = uGroundColor*mix(vec3(0.42),turf,0.72)*vec3(2.61,3.54,2.07);
          col = mix(bounce,col,smoothstep(-0.027,0.0,d.y));
        }
        gl_FragColor = vec4(col,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        if (!uProbe) {
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, (1.0 - smoothstep(-0.014,0.055,d.y)) * 0.65);
          gl_FragColor.rgb += (hash(vec3(gl_FragCoord.xy,1.0))-0.5)/160.0;
        }
      }
    `,
    side: BackSide,
    depthWrite: false,
  })
  const sky = new Mesh(new SphereGeometry(10, 48, 24), material)
  sky.frustumCulled = false
  // Draw behind the opaque landscape so hidden sky pixels fail the depth test.
  sky.renderOrder = 20
  return sky
}

/** A second, coarse shadow map only needs the static scenery. Keep moving objects
 * and grass out of the cache so their shadows cannot persist after they leave. */
function sceneryShadow(renderer: WebGLRenderer, woods: Group, size: number) {
  const view = new OrthographicCamera(-180, 180, 180, -180, 1, 430)
  const depth = new DepthTexture(size, size, UnsignedShortType)
  depth.compareFunction = LessEqualCompare
  depth.minFilter = depth.magFilter = LinearFilter
  const target = new WebGLRenderTarget(size, size, { format: RedFormat, depthTexture: depth })
  lightUniforms.uSceneryDepth.value = depth
  const casters = new Scene()
  const opaque = new MeshDepthMaterial({ colorWrite: false })
  woods.updateMatrixWorld()
  woods.traverse((part) => {
    if (!(part instanceof Mesh) || !part.castShadow || !(part.material instanceof MeshStandardMaterial)) return
    const copy = part.clone(false)
    copy.matrixAutoUpdate = false
    copy.matrix.copy(part.matrixWorld)
    const { map, alphaTest } = part.material
    copy.material = alphaTest ? new MeshDepthMaterial({ colorWrite: false, map, alphaTest, side: DoubleSide }) : opaque
    casters.add(copy)
  })
  const last = new Vector3()
  return () => {
    // A small angular step saves redraws during the slow part of sunset.
    if (last.distanceToSquared(SUN_DIR) < 0.002 ** 2) return
    last.copy(SUN_DIR)
    view.top = 180 * SUN_DIR.y + 38
    view.bottom = -view.top
    view.updateProjectionMatrix()
    view.position.copy(SUN_DIR).multiplyScalar(215)
    view.lookAt(0, 0, 0)
    const previous = renderer.getRenderTarget()
    renderer.setRenderTarget(target)
    renderer.clearDepth()
    renderer.render(casters, view)
    renderer.setRenderTarget(previous)
    lightUniforms.uSceneryProjection.value.multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse)
  }
}

export function createWorld(renderer: WebGLRenderer, shared: GroundUniforms, assets: Assets, hdr: boolean) {
  const scene = new Scene()
  scene.matrixAutoUpdate = false
  const turf = createTurf(shared)
  const fog = new Fog(FOG_COLOR.clone(), 8, 491)
  scene.fog = fog
  const sky = createSky(assets)
  const sun = new DirectionalLight(0xffffff, Math.PI)
  const scenery = createScenery(assets, shared.uTime, sun.shadow.getFrustum())
  scene.add(sky, createGround(shared, assets, scenery.map), turf.mesh, ...yardDetails(assets), scenery.woods)

  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  const resolution = matchMedia('(pointer: coarse)').matches ? 1024 : 2048
  const updateSceneryShadow = sceneryShadow(renderer, scenery.woods, resolution)
  sun.shadow.mapSize.set(resolution, resolution)
  Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15, near: 0.5, far: 105 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias = 0.018
  sun.shadow.bias = -0.00016
  sun.shadow.radius = 1.4
  sun.castShadow = true
  scene.add(sun, sun.target)

  const right = new Vector3()
  const up = new Vector3()
  const texel = (sun.shadow.camera.right - sun.shadow.camera.left) / resolution
  const pmrem = new PMREMGenerator(renderer)
  const probe = new CubeCamera(0.1, 480, new WebGLCubeRenderTarget(128, { type: HalfFloatType }))
  const reflection = new Scene()
  // The same treeline breaks up the reflected sky in chrome and enamel.
  reflection.fog = fog
  reflection.add(sky.clone(), scenery.slopes.clone())
  let env: WebGLRenderTarget | null = null
  let lastSun = -1
  let lastDay = -1

  return {
    scene,
    sun,
    update(day: number, clock: number, camera: Camera) {
      const eye = camera.position
      turf.update(camera)
      setDaylight(day, clock)
      // Reset the panorama offset in the dark, before dawn.
      const cycle = DAY_SECONDS + NIGHT_SECONDS
      sky.material.uniforms.uDrift.value = (((clock + NIGHT_SECONDS / 2) % cycle) - NIGHT_SECONDS / 2) * 0.00063
      scenery.update(eye)
      updateSceneryShadow()
      const { uDaylight, uEvening, uSunColor } = lightUniforms
      // Open the exposure as light falls, keeping the mower and cut edge visible after dark.
      renderer.toneMappingExposure = 1 + 0.87 * (1 - uDaylight.value) ** 2
      fog.color.copy(FOG_COLOR)
      fog.far = (hdr ? 1370 : 588) - uEvening.value * uDaylight.value * 90
      FOG_COLOR.getRGB(sky.material.uniforms.uFogColor.value, hdr ? undefined : SRGBColorSpace)
      scene.environmentIntensity = 0.94 + 0.24 * uEvening.value * uDaylight.value + 0.41 * (1 - uDaylight.value)
      sun.color.copy(uSunColor.value)
      // Project onto the light's texel grid so shadows stay put when the camera moves.
      right.set(SUN_DIR.z, 0, -SUN_DIR.x).normalize()
      up.crossVectors(SUN_DIR, right)
      const target = sun.target.position.set(eye.x, 0, eye.z)
      for (const axis of [right, up]) {
        const d = target.dot(axis)
        target.addScaledVector(axis, Math.round(d / texel) * texel - d)
      }
      sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 55)
      // Reuse both targets. The probe only changes during twilight, never while walking.
      if (
        Math.abs(uEvening.value - lastSun) > 0.04 ||
        Math.abs(uDaylight.value - lastDay) > 0.06 ||
        (day === 1 && lastDay !== 1) ||
        (uDaylight.value === 0 && lastDay !== 0)
      ) {
        sky.material.uniforms.uProbe.value = true
        probe.update(renderer, reflection)
        sky.material.uniforms.uProbe.value = false
        env = pmrem.fromCubemap(probe.renderTarget.texture, env)
        scene.environment = env.texture
        lastSun = uEvening.value
        lastDay = uDaylight.value
      }
    },
  }
}
