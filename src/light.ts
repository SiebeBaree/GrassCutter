import { Color, MathUtils, Matrix4, Vector3, type DepthTexture } from 'three'

// Sunlight is irradiance divided by pi. Standard materials apply that factor internally.
const DAY = {
  sun: new Color(2.12, 1.91, 1.55),
  sky: new Color(0.39, 0.5, 0.68),
  ground: new Color(0.14, 0.15, 0.083),
  fog: new Color('#c6d9e8'),
}
const EVENING = {
  sun: new Color(3.35, 1.67, 0.52),
  sky: new Color(0.32, 0.32, 0.39),
  ground: new Color(0.12, 0.092, 0.05),
  fog: new Color('#f4cd9d'),
}
const NIGHT = {
  sun: new Color(0.14, 0.22, 0.4),
  sky: new Color(0.042, 0.066, 0.13),
  ground: new Color(0.009, 0.013, 0.022),
  fog: new Color('#0c1426'),
}
const moon = new Vector3(0.35, 0.64, -0.69).normalize()
const solar = new Vector3()
export const SUN_DIR = new Vector3()
export const FOG_COLOR = DAY.fog.clone()
export const lightUniforms = {
  uCoverage: { value: 0 },
  uSceneryDepth: { value: null as DepthTexture | null },
  uSceneryProjection: { value: new Matrix4() },
  uSunDir: { value: SUN_DIR },
  uSolarDir: { value: solar },
  uMoonDir: { value: moon },
  uSunColor: { value: DAY.sun.clone() },
  uSkyColor: { value: DAY.sky.clone() },
  uGroundColor: { value: DAY.ground.clone() },
  uEvening: { value: 0 },
  uDaylight: { value: 1 },
}

/** The sun descends before the existing dusk transition. Keep the UFO and finish clocks independent. */
export function setDaylight(day: number, seconds: number) {
  const t = seconds % (DAY_SECONDS + NIGHT_SECONDS)
  const evening = t > DAY_SECONDS ? 0 : MathUtils.smoothstep(t, DAY_SECONDS - 115, DAY_SECONDS - TWILIGHT_SECONDS)
  const daylight = Math.max(0, (day - NIGHT_LEVEL) / (1 - NIGHT_LEVEL))
  const azimuth = -1.21 - 1.07 * evening
  const altitude = MathUtils.lerp(0.661, 0.037 + daylight * 0.135, evening)
  solar.setFromSphericalCoords(1, Math.PI / 2 - altitude, azimuth)
  // Hand the shadow map to the moon once the last direct light has faded.
  SUN_DIR.lerpVectors(moon, solar, MathUtils.smoothstep(daylight, 0, 0.23)).normalize()
  lightUniforms.uDaylight.value = daylight
  lightUniforms.uEvening.value = evening
  lightUniforms.uSunColor.value.lerpColors(DAY.sun, EVENING.sun, evening).lerp(NIGHT.sun, 1 - daylight * daylight)
  lightUniforms.uSkyColor.value.lerpColors(DAY.sky, EVENING.sky, evening).lerp(NIGHT.sky, 1 - daylight)
  lightUniforms.uGroundColor.value.lerpColors(DAY.ground, EVENING.ground, evening).lerp(NIGHT.ground, 1 - daylight)
  FOG_COLOR.lerpColors(DAY.fog, EVENING.fog, evening).lerp(NIGHT.fog, 1 - daylight)
}

// A shared moving shadow keeps the grass, turf and soil in step.
export const cloudShade = /* glsl */ `
  float cloudShade(vec2 p) {
    float cover = texture2D(uNoise,p*0.0035-uTime*vec2(0.0021,0.00084)).r;
    return mix(1.0,0.57,smoothstep(0.53,0.75,cover));
  }
`

// The field and ground sample the same filtered shadow map as the opaque scene.
export const shadowVertex = /* glsl */ `
  #include <shadowmap_pars_vertex>
  varying vec3 vSceneryShadow;
  uniform mat4 uSceneryProjection;
  void shadowAt(vec3 p) {
    vSceneryShadow = (uSceneryProjection * vec4(p,1.0)).xyz * 0.5 + 0.5;
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      vDirectionalShadowCoord[0] = directionalShadowMatrix[0] * vec4(p, 1.0);
    #endif
  }
`
export const shadowFragment = /* glsl */ `
  #include <common>
  #include <shadowmap_pars_fragment>
  #include <lights_pars_begin>

  // Use Three's light positions and falloff on both sides of a leaf.
  vec3 localLight(vec3 position, vec3 normal, float eyeDistance) {
    // All lamp positions are in view space. Interior pixels nearer than the closest
    // lamp's sphere of influence skip their transforms and light evaluation.
    float reach = 1e5;
    #if NUM_POINT_LIGHTS > 0
      for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
        if (pointLights[i].color.r > 0.0) reach=min(reach,length(pointLights[i].position)-pointLights[i].distance);
      }
    #endif
    #if NUM_SPOT_LIGHTS > 0
      for (int i = 0; i < NUM_SPOT_LIGHTS; i++) {
        if (spotLights[i].color.r > 0.0) reach=min(reach,length(spotLights[i].position)-spotLights[i].distance);
      }
    #endif
    if(eyeDistance<reach-0.01) return vec3(0.0);
    vec3 p = (viewMatrix * vec4(position,1.0)).xyz;
    vec3 n = mat3(viewMatrix)*normal;
    vec3 total = vec3(0.0);
    IncidentLight lamp;
    #if NUM_POINT_LIGHTS > 0
      for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
        vec3 delta = p-pointLights[i].position;
        if (pointLights[i].color.r>0.0 && dot(delta,delta)<pointLights[i].distance*pointLights[i].distance) {
          getPointLightInfo(pointLights[i],p,lamp);
          total += lamp.color * abs(dot(n,lamp.direction));
        }
      }
    #endif
    #if NUM_SPOT_LIGHTS > 0
      for (int i = 0; i < NUM_SPOT_LIGHTS; i++) {
        if (spotLights[i].color.r <= 0.0) continue;
        float d=distance(p,spotLights[i].position);
        if (d < spotLights[i].distance) {
          getSpotLightInfo(spotLights[i],p,lamp);
          // The two reflectors spread light across the cut, with a soft cutoff above the hood.
          float rise = -dot(lamp.direction,viewMatrix[1].xyz);
          float beam = smoothstep(0.0,1.2,d)*(1.0-smoothstep(0.06,0.33,rise));
          total += lamp.color * beam * (0.13+0.87*abs(dot(n,lamp.direction)));
        }
      }
    #endif
    return total * RECIPROCAL_PI;
  }

  vec3 localLight(vec3 position, vec3 normal) {
    return localLight(position,normal,distance(position,cameraPosition));
  }

  uniform highp sampler2DShadow uSceneryDepth;
  varying vec3 vSceneryShadow;
  float sunlight() {
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      DirectionalLightShadow s = directionalLightShadows[0];
      vec4 uv = vDirectionalShadowCoord[0];
      vec3 edge = abs(uv.xyz - 0.5);
      float fade = smoothstep(0.36, 0.5, max(max(edge.x,edge.y),edge.z));
      float wide = 1.0;
      if (fade > 0.0 && all(lessThan(abs(vSceneryShadow - 0.5), vec3(0.5)))) {
        wide = texture(uSceneryDepth,vSceneryShadow - vec3(0.0,0.0,0.00024));
      }
      if (fade >= 1.0) return wide;
      #if !defined(SHADOWMAP_TYPE_PCF)
        return mix(getShadow(directionalShadowMap[0], s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, uv), wide, fade);
      #else
      // Rotate the same five Vogel disk taps with a single sine and cosine.
      float angle=interleavedGradientNoise(gl_FragCoord.xy)*PI2;
      vec2 axis=vec2(cos(angle),sin(angle))*(s.shadowRadius/s.shadowMapSize.x);
      mat2 disk=mat2(axis,-axis.y,axis.x);
      uv.z+=s.shadowBias;
      float shade=0.0;
      ${Array.from({ length: 5 }, (_, i) => {
        const a = i * 2.399963229728653
        const r = Math.sqrt((i + 0.5) / 5)
        return `shade+=texture(directionalShadowMap[0],vec3(uv.xy+disk*vec2(${Math.cos(a) * r},${Math.sin(a) * r}),uv.z));`
      }).join('\n')}
      return mix(mix(1.0,shade*0.2,s.shadowIntensity),wide,fade);
      #endif
    #endif
    return 1.0;
  }
`

/** Seconds of daylight and of night in one turn of the clock. */
export const DAY_SECONDS = 7 * 60
export const NIGHT_SECONDS = 3 * 60
/** Seconds dusk and dawn each take. */
const TWILIGHT_SECONDS = 30
/** How dark a night gets, where 0 is the fireworks sky. Dark enough for stars, light enough to mow. */
const NIGHT_LEVEL = 0.08

/**
 * Daylight `seconds` into the game: 1 by day, NIGHT_LEVEL by night. A new game starts in the morning;
 * dusk falls just before seven minutes in.
 */
export function daylightAt(seconds: number) {
  const cycle = DAY_SECONDS + NIGHT_SECONDS
  // Measured from the start of dawn.
  const t = (((seconds + TWILIGHT_SECONDS) % cycle) + cycle) % cycle
  const dawn = Math.min(1, t / TWILIGHT_SECONDS)
  const dusk = Math.min(1, Math.max(0, (t - DAY_SECONDS) / TWILIGHT_SECONDS))
  const ease = (v: number) => v * v * (3 - 2 * v)
  return NIGHT_LEVEL + (1 - NIGHT_LEVEL) * (ease(dawn) - ease(dusk))
}
