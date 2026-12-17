import {
  Box3,
  Frustum,
  Matrix4,
  Vector4,
  type Camera,
  BufferGeometry,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  ShaderMaterial,
  Sphere,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
  type Texture,
} from 'three'
import {
  BLADE_COUNT,
  BLADE_SEGMENTS,
  SIDE_SEGMENTS,
  TUFT_LEAVES,
  SEED_STALK,
  BLOOM_STALK,
  MAX_LEAN,
  cellCoord,
  CELL,
  CELLS,
  CELLS_PER_CHUNK,
  CHUNK,
  CHUNKS,
  ALIEN_TALL,
  grownHeight,
  MAP_HALF,
  PARKED,
  PUSHERS,
  regrowthCandidate,
  SPROUT_HEIGHT,
  STUB_HEIGHT,
  WIND_DIR,
  type Alien,
  type Field,
  type Growth,
  type Vec2,
} from './field'
import { SUN_DIR, cloudShade, lightUniforms, shadowFragment, shadowVertex } from './light'
import { createRing } from './ring'
import { UFO_GRASS } from './tools'

/** Seconds a cut blade takes to tip over and land. */
const FALL_TIME = 0.95
/** Seconds a clipping lies on the ground before it sinks away. */
const CLIPPING_LIFE = 150
/** Clippings on the ground at once. Once full, the oldest make way. */
const CLIPPING_SLOTS = 16384
/** The density texture has one texel per 2×2 grid cells. */
export const DENSITY_CELLS = CELLS / 2
/** Blades in a full density texel. */
const FULL_CELL = 4
/** Fastest the density texture re-uploads while you cut. */
const DENSITY_UPLOAD_SECONDS = 0.1
/** Seconds a sprout takes to reach full height. Growth steps a few times a second, not every frame. */
const GROW_SECONDS = 60
const GROW_TICK = 0.25
/** Seconds beamed grass takes to turn fully purple and tall. */
const ALIEN_SECONDS = 5
/**
 * Regrowth tries per second. Each picks a random blade and one of its neighbours, and sprouts the
 * neighbour if it was cut. A blade cut in the middle of tall grass comes back after about 9 minutes
 * on average; the edge of a mown patch creeps in a row every 20 minutes or so. Cleared ground with no
 * grass next to it never does, unless a cow fertilises it.
 */
const REGROWTH_TRIES = 2000
/** Stubs fade out between these distances, inside the nearest detail level. Further out the ground paints the cut look. */
const STUB_FADE = [5, 8] as const

/**
 * Detail levels by distance from a chunk's nearest edge. Far chunks draw a prefix of their shuffled
 * blades, widened to cover the same ground. Thin far-off blades are the most expensive pixels in the
 * game, so past 70 m only one blade in twenty is drawn, four and a half times as wide.
 */
const LODS = [
  { segments: BLADE_SEGMENTS, upTo: 8, share: 1, widen: 1, leaves: TUFT_LEAVES },
  { segments: 3, upTo: 26, share: 0.73, widen: 1.3, leaves: 2 },
  { segments: 2, upTo: 70, share: 0.3, widen: 1.9, leaves: 1 },
  { segments: 1, upTo: Infinity, share: 0.05, widen: 4.5, leaves: 1 },
] as const

const glslFloat = (v: number) => (Number.isInteger(v) ? `${v}.0` : `${v}`)

/** Shared vertex helpers. bladeLean() and bladeTaper() mirror field.ts. */
const bladeCommon = /* glsl */ `
  #define STUB ${glslFloat(STUB_HEIGHT)}
  #define SPROUT ${glslFloat(SPROUT_HEIGHT)}
  #define ALIEN_TALL ${glslFloat(ALIEN_TALL)}
  #define PUSHERS ${PUSHERS}
  const vec2 WIND_DIR = vec2(${glslFloat(WIND_DIR.x)}, ${glslFloat(WIND_DIR.z)});

  ${shadowVertex}
  uniform float uTime;
  uniform vec4 uPushers[PUSHERS]; // x, z, radius, strength: you, the mower deck and the robots
  uniform sampler2D uDensity;
  uniform vec2 uDensityRect;
  uniform sampler2D uNoise;

  attribute vec3 aBase;  // x, z, yaw
  attribute vec4 aShape; // height, width, bend, tint
  #ifdef DEPTH_PASS
    uniform vec4 uReceivers[4];
    // Clip only if both a tuft and its entire projected shadow miss a side of the view.
    bool castsIntoView(vec2 root,float height,float reach){
      vec4 top=vec4(root.x,height,root.y,1.0);
      for(int i=0;i<4;i++) if(dot(top,uReceivers[i]) < -reach) return false;
      return true;
    }
  #endif
  attribute float aPushed; // One flag for every blade in the chunk.

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vT;
  varying vec2 vLeaf; // across the blade, type of flower head
  flat varying float vTint;
  flat varying vec4 vSeason; // tint blend, straw, dry tip and ripe husk at this root
  varying float vAO;
  flat varying float vDry;
  flat varying float vShade;
  flat varying float vHighlight;
  flat varying float vAlien;

  // Chunk bounds overlap the edges of the camera and sun frusta. Test one sphere per
  // root before building a strip. All its vertices must take the same branch.
  bool outsideView(vec3 center, float radius) {
    vec4 clip = projectionMatrix * (viewMatrix * vec4(center, 1.0));
    vec2 scale = vec2(projectionMatrix[0].x, projectionMatrix[1].y);
    vec2 perspective = abs(projectionMatrix[2].xy) + abs(projectionMatrix[2].w);
    vec2 margin = radius * sqrt(scale*scale + perspective*perspective);
    return any(greaterThan(abs(clip.xy), clip.w + margin));
  }

  float bladeTaper(float t) {
    return sqrt(clamp((1.0 - t) * 2.2, 0.0, 1.0));
  }

  float droopAt(float bend) {
    return smoothstep(0.32,0.73,bend)*0.46;
  }

  vec2 pushAway(vec2 base, vec2 from, float radius, float strength) {
    vec2 d = base - from;
    float d2 = dot(d,d);
    if (d2 >= radius*radius) return vec2(0.0);
    float dist = max(sqrt(d2), 1e-4);
    return d / dist * (1.0 - smoothstep(0.0, radius, dist)) * strength;
  }

  vec2 bladeLean(vec2 base) {
    float gust = 0.55 + 0.45 * sin(uTime * 0.55 - dot(base, WIND_DIR) * 0.22);
    float phase = uTime * 1.7 + base.x * 0.37 + base.y * 0.23;
    float sway = sin(phase) * 0.6 + sin(phase * 2.3 + 1.7) * 0.25;
    float ripple = sin(uTime * 2.45 - base.x * 1.91 + base.y * 0.46);
    vec2 lean = WIND_DIR * gust * (0.128 + 0.076 * sway + 0.044 * ripple);
    if (aPushed > 0.0) {
      for (int p = 0; p < PUSHERS; p++) {
        if (uPushers[p].w != 0.0) lean += pushAway(base, uPushers[p].xy, uPushers[p].z, uPushers[p].w);
      }
    }
    return lean;
  }

  // 0 in the open, 1 inside untouched grass. Darkens the lower blades and the soil.
  float grassDensity(vec2 p) {
    return texture2D(uDensity, (p + uDensityRect.x) * uDensityRect.y).r;
  }

  ${cloudShade}

  // Seasonal colour weights are constant along each leaf, down to the finest ribs.
  vec4 season(vec2 p, float tint) {
    float patchiness=0.58*texture2D(uNoise,p*0.006).g+0.42*texture2D(uNoise,p*0.019).b;
    return vec4(smoothstep(0.24,0.76,patchiness),smoothstep(0.92,1.0,tint),
                smoothstep(0.52,0.8,patchiness+0.11*tint),
                smoothstep(0.23,0.75,patchiness*0.52+fract(tint*27.3)*0.48));
  }
`

const bladeFragment = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform vec3 uGroundColor;
  uniform float uEvening;
  uniform float uDaylight;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vT;
  varying vec2 vLeaf; // across the blade, type of flower head
  flat varying float vTint;
  flat varying vec4 vSeason; // tint blend, straw, dry tip and ripe husk at this root
  varying float vAO;
  flat varying float vDry;
  flat varying float vShade;
  flat varying float vHighlight;
  flat varying float vAlien;

  #include <fog_pars_fragment>
  ${shadowFragment}

  void main() {
    float transmission = 0.12+0.88*sunlight();
    vec3 toEye = cameraPosition - vWorldPos;
    float eyeDistance = length(toEye);
    vec3 V = toEye / eyeDistance;
    vec3 N = normalize(vNormal);
    N = faceforward(N, -V, N);

    // With MSAA a pixel centre can be outside a narrow triangle. Bound the edge highlight.
    float side = min(abs(vLeaf.x), 1.0);
    float vein = 1.0-smoothstep(0.0,0.092,side);
    float rib = smoothstep(0.0,0.25,side)*(1.0-smoothstep(0.25,0.88,side));
    #ifdef HEAD
      float petalWidth = fwidth(vLeaf.y);
    #endif
    float grain = sin(vLeaf.x*30.0+vTint*37.0+vT*3.0) * (1.0-smoothstep(0.02,0.32,fwidth(vLeaf.x)));
    float fresh = smoothstep(0.0,0.66,vT);
    vec3 albedo = mix(vec3(0.041,0.087,0.013),vec3(0.103,0.213,0.036),fresh);
    // Cool young leaves, deeper olive clumps and patches of dried tips.
    albedo *= mix(vec3(0.44,0.79,1.34),vec3(1.72,1.16,0.63),vSeason.x);
    albedo *= 0.59+0.68*vTint;
    float straw = vSeason.y*smoothstep(0.18,0.83,vT);
    float dryTip=smoothstep(0.83,0.99,vT)*vSeason.z;
    straw=max(straw,0.78*dryTip);
    albedo = mix(albedo,vec3(0.50,0.365,0.137),max(straw,vDry));
    // Green seed heads ripen in patches. Shade the husks where they clasp the stalk.
    float ripe = vSeason.w;
    vec3 husk = mix(vec3(0.214,0.245,0.047),vec3(0.55,0.342,0.112),ripe);
    #ifndef HEAD
      albedo = mix(albedo,husk,vLeaf.y*smoothstep(0.79,0.88,vT));
    #else
    if (vLeaf.y < -0.5) {
      float tip = -vLeaf.y-1.0;
      husk *= (0.44+0.93*smoothstep(0.03,0.55,tip))*(0.78+side*0.49);
      albedo = mix(husk,husk*vec3(1.48,1.37,1.34),smoothstep(0.67,1.0,tip));
    } else {
      // Pale daisies, poppies and cornflowers with a raised centre and radiating veins.
      float edge = min(1.0,abs(vLeaf.y-3.0));
      float radial = clamp(vLeaf.x,0.0,1.0);
      bool poppy = vTint>0.983 && vTint<=0.994;
      vec3 petals = poppy ? vec3(0.61,0.041,0.017) : vec3(0.89,0.835,0.704);
      if(vTint>0.994) petals=vec3(0.142,0.178,0.627);
      float veins = sin(27.0*edge+radial*3.0)*(1.0-smoothstep(0.025,0.26,petalWidth));
      petals *= (0.72+0.52*radial)*(1.0-0.24*edge+0.12*veins);
      vec3 pollen = poppy ? vec3(0.058,0.025,0.013) : vec3(0.67,0.31,0.009);
      pollen *= 0.67+0.51*sin(32.0*radial+edge*8.0);
      albedo = mix(pollen,petals,smoothstep(0.23,0.33,radial));
    }
    #endif
    float side2 = side*side;
    albedo *= 0.95 + 0.25*vein - 0.09*rib + 0.066*grain + 0.18*side2*side2*side2;
    albedo = mix(albedo, mix(vec3(0.1,0.02,0.18), vec3(0.62,0.26,0.95),vT),vAlien);

    float ndl = dot(N,uSunDir);
    float forward=max(dot(-V,uSunDir),0.0);
    float lobe=forward*forward;
    lobe*=lobe;
    float through = max(-ndl,0.0)*(0.46+1.17*lobe);
    vec3 ambient = mix(uGroundColor,uSkyColor,0.61+N.y*0.39);
    vec3 H = normalize(uSunDir+V);
    float nh = max(dot(N,H),0.0);
    // The tight reflection and broad sheen use the same half-vector powers.
    float nh2 = nh*nh;
    float nh4 = nh2*nh2;
    float nh9 = nh4*nh4*nh;
    float nh18 = nh9*nh9;
    float spec = nh18*nh18*nh2*0.031*(1.0-vDry);
    float sheen = nh9*(0.008+0.004*grain);
    spec += sheen*(1.0-straw)*(1.0-vDry);
    // Distant grass loses its individual shadows. Approximate the same canopy farther out.
    float distant = smoothstep(5.5, 14.0, distance(cameraPosition.xz,vWorldPos.xz));
    float cover = mix(0.42,0.84,smoothstep(0.24,1.42,vWorldPos.y));

    vec3 sun = uSunColor*vShade*transmission*mix(1.0,cover,distant);
    vec3 color = albedo*(ambient*(0.14+0.86*vAO)+sun*(0.105+max(ndl,0.0)*0.79+through*vec3(1.39,1.12,0.55))*vAO);
    color += (sun*spec + albedo*localLight(vWorldPos,N,eyeDistance))*vAO;
    // Low sunlight scatters along the tops of the grass, strongest looking into the sun.
    float haze = lobe*forward*uEvening*uDaylight;
    float depth = smoothstep(0.0, 27.0, eyeDistance);
    color += (0.001+0.015*haze)*depth*uSunColor;
    color = mix(color, vec3(1.3, 1.15, 0.55), vHighlight * 0.35);
    // A faint glow of their own, so they show at night.
    color += vec3(0.3, 0.06, 0.5) * vAlien * vT * 0.45;

    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

const standingVertex = /* glsl */ `
  ${bladeCommon}
  attribute float aGrowth; // 0 cut down to a stub, 1 full height, between: growing back
  attribute float aAlien;  // 0 ordinary grass, 1 turned purple and tall by a UFO
  uniform float uWiden;
  uniform vec2 uEye; // The light camera must draw the same widths as the player sees.
  uniform vec3 uHighlight; // x, z, radius: blades rooted inside glow

  #include <fog_pars_vertex>

  void main() {
    float standing = step(0.001, aGrowth);
    // A sprout is the whole blade, shorter. Mirrors grownHeight() in field.ts.
    float h = mix(aShape.x, mix(SPROUT, aShape.x, aGrowth), standing) * (1.0 + ALIEN_TALL * aAlien * standing);
    // A cut blade collapses every row above the stub onto the cut line: a flat-topped stub.
    float t = min(position.y, mix(STUB / h, 1.0, standing));
    vec2 base = aBase.xy;
    // Each cell is one cuttable plant. The middle leaf follows the CPU picking curve exactly.
    float leaf = max(position.z,0.0);
    float extra = step(0.5,leaf);
    float r = fract(aShape.w*17.53+leaf*0.38197);
    float dist = distance(base,uEye);
    float seed = (1.0-extra)*step(${glslFloat(SEED_STALK)},aShape.w)*standing;
    // Bound the entire tuft, including a bent alien stalk, seed heads and leaf widths.
    float halfHeight = 0.5 * mix(STUB, h, standing);
    // Away from pushers the wind alone adds at most 0.24 to the natural bend.
    float maxReach = aPushed > 0.0 ? ${glslFloat(MAX_LEAN)} : min(${glslFloat(MAX_LEAN)},h*(mix(aShape.z,0.86,extra)+0.24));
    float reach = maxReach*standing+0.23;
    float radius = length(vec2(reach, halfHeight + 0.12));
    #ifdef DEPTH_PASS
      if (!castsIntoView(base,halfHeight*2.0+0.12,reach)) {
        gl_Position = vec4(0.0,0.0,0.0,1.0);
        return;
      }
    #endif
    // Leaves that have faded to zero width cannot cover a pixel in either pass.
    if ((standing < 0.5 && (dist >= ${glslFloat(STUB_FADE[1])} || position.z < 0.0)) ||
        (leaf > 0.5 && dist >= (leaf > 1.5 ? 8.0 : 25.0)) ||
        (position.z < 0.0 && dist >= 19.0) ||
        outsideView(vec3(base.x,halfHeight,base.y),radius)) {
      gl_Position = vec4(0.0,0.0,0.0,1.0);
      return;
    }
    bool flower = aShape.w > ${glslFloat(BLOOM_STALK)} && position.z < 0.0;
    if (flower) t = 0.985;
    float yaw = aBase.z + leaf*2.39996;
    vec2 fwd = vec2(sin(yaw), cos(yaw));
    vec3 right = vec3(cos(yaw), 0.0, -sin(yaw));

    h *= mix(1.0,0.41+r*0.51,extra*standing);
    float bend = min(0.86,aShape.z+extra*(0.15+0.36*fract(r*3.41)));
    float droop = droopAt(mix(aShape.z,bend,0.35))*standing;
    vec2 k = (fwd*bend + bladeLean(base)) * standing;
    k *= ${glslFloat(MAX_LEAN)} / max(${glslFloat(MAX_LEAN)},length(k)*h);
    base += fwd * (leaf * 0.013);
    float w = t * t * h;
    vec3 center = vec3(base.x + k.x * w, t * h - droop*t*t*w, base.y + k.y * w);
    center.xz += fwd * (1.0-standing) * t*h * (0.2+0.61*r);
    float stub = (0.25 + 0.19*r) * (1.0 - smoothstep(${glslFloat(STUB_FADE[0])}, ${glslFloat(STUB_FADE[1])}, dist));
    float halfWidth = 0.5 * aShape.y * uWiden * bladeTaper(t) * mix(stub, 1.0, standing);
    float close = 1.0-smoothstep(7.5,19.0,dist);
    float width = mix(0.79,0.34+0.24*droop,close);
    if (leaf > 0.5) width = (0.14+0.21*r)*(1.0-smoothstep(leaf>1.5 ? 6.8 : 14.0,leaf>1.5 ? 8.0 : 25.0,dist));
    if (seed > 0.5) width = mix(width,0.104+0.28*smoothstep(0.78,0.89,t),close);
    // A curled edge catches a thin rim of sunlight as the leaf twists toward its tip.
    float twist = (r - 0.5) * 2.1 * t * t;
    vec3 across = vec3(cos(yaw+twist), 0.0, -sin(yaw+twist));
    vec3 p = center + across * position.x * halfWidth * width;
    vLeaf = vec2(position.x,seed);
    // The head batch shares the same bend and wind as the stalk.
    #if defined(HEAD) || defined(DEPTH_PASS)
    if (position.z < 0.0) {
      float branch = -position.z;
      // Alternate petals close up as the second level takes over with four wider petals.
      float sparse=smoothstep(5.5,8.0,dist);
      float head = seed * (1.0-smoothstep(11.0,19.0,dist)) * min(1.0,h*1.35);
      head *= mix(1.0,mod(branch,2.0),sparse);
      float tip = step(1.5,position.x);
      float side = position.x-2.0*tip;
      float reach = tip + abs(side)*0.82;
      vec3 offset;
      if (flower) {
        float curl=fract(branch*0.728+217.8*aShape.w);
        float tilt=0.15+0.66*fract(171.9*aShape.w);
        float flare=(aShape.w>0.983 && aShape.w<=0.994) ? 0.48 : 0.35;
        if (abs(side)>0.0 && abs(side)<0.6) reach=0.29;
        float angle=abs(side)<0.6 ? 0.396*sign(side) : side*flare;
        float a=yaw+branch*0.785398+angle*(1.0+sparse);
        float radius=reach*(0.036+0.014*curl);
        float cup = 0.006*(1.0-smoothstep(0.0,0.38,reach)) + 0.011*reach*reach*curl;
        float fold = 0.004*side*side - 0.005*tip;
        offset=vec3(cos(a)*radius,radius*tilt*cos(a-yaw)+cup+fold,sin(a)*radius);
        vLeaf = vec2(reach,3.0+side);
      } else {
        // Vary the spread from a tight spike to a loose panicle, with staggered awns.
        float spread=fract(aShape.w*65.917);
        float angle=yaw+branch*(2.67+0.47*spread);
        float scale=(0.047-branch*0.003)*(0.29+0.81*spread);
        float u=tip+0.56*abs(side);
        vec3 axis=vec3(cos(angle),0.0,-sin(angle));
        offset=axis*scale*u + right*side*(0.0031+0.003*r)*(1.0+sparse);
        offset.y=u*(0.021*sin(branch*7.31+41.0*r)-0.033*spread);
        vLeaf = vec2(side,-1.0-u);
      }
      p = center + head * offset;
    }

    #endif
    vec3 tangent = vec3(2.0 * k.x * t, 1.0-4.0*droop*t*t*t, 2.0 * k.y * t);
    vNormal = normalize(normalize(cross(across, tangent)) + across * vLeaf.x * 0.55);

    #ifdef HEAD
    if (flower) {
      vec3 petal = vec3(cos(yaw),0.0,sin(yaw));
      vNormal = normalize(vec3(0.0,1.0,0.0)-petal*0.44-10.0*(p-center));
    }
    #endif
    float density = grassDensity(base);
    vAO = mix(mix(0.91, 0.34, density), 1.0, smoothstep(0.0, 1.3, p.y));
    // Stubs show the paler inside of the stem rather than the dark root.
    vT = standing > 0.5 ? t : 0.22+0.21*r;
    vTint = mix(aShape.w,r,extra);
    vSeason = season(base,vTint);
    vAO *= mix(0.73,1.0,0.25+0.75*r);
    vDry = 0.0;
    vShade = cloudShade(base);
    vHighlight = distance(aBase.xy, uHighlight.xy) < uHighlight.z ? standing : 0.0;
    vAlien = aAlien * standing;
    vWorldPos = p;
    shadowAt(p);

    vec4 mvPosition = viewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const clippingVertex = /* glsl */ `
  ${bladeCommon}
  #define FALL_TIME ${glslFloat(FALL_TIME)}
  #define LIFE ${glslFloat(CLIPPING_LIFE)}
  attribute vec4 aFall; // start time, rest height, lean x, lean z at the moment of the cut

  #include <fog_pars_vertex>

  vec3 rotateAround(vec3 v, vec3 axis, float angle) {
    float c = cos(angle);
    float s = sin(angle);
    return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
  }

  void main() {
    float age = uTime - aFall.x;
    // At rest the clipping fits inside a sphere the length of the original blade.
    if (age >= LIFE + 20.0 || (age >= FALL_TIME && outsideView(vec3(aBase.x,0.0,aBase.y),aShape.x+0.1))) {
      gl_Position = vec4(0.0,0.0,0.0,1.0);
      return;
    }
    float len = aShape.x - STUB;
    float t = position.y;
    float yaw = aBase.z;
    vec3 fwd = vec3(sin(yaw), 0.0, cos(yaw));
    vec3 right = vec3(cos(yaw), 0.0, -sin(yaw));

    float p = clamp(age / FALL_TIME, 0.0, 1.0);
    float fall = p * p;
    // Topples forward like a pole, then settles with a small bounce.
    float angle = fall * 1.565 - sin(clamp((p - 0.82) / 0.18, 0.0, 1.0) * 3.14159) * 0.05;
    // The wind lean it had when cut fades out; its curve flips so the tip rests curled up off the ground.
    vec3 k = fwd * mix(aShape.z, -0.05, fall) + vec3(aFall.z, 0.0, aFall.w) * (1.0 - fall);
    // Old clippings shrivel into the soil.
    float sink = smoothstep(LIFE, LIFE + 20.0, age);

    float w = t * t * len;
    vLeaf = vec2(position.x,0.0);
    float halfWidth = 0.21 * aShape.y * bladeTaper(t) * (1.0 - sink);
    float droop=droopAt(abs(aShape.z))*(1.0-fall);
    vec3 local = vec3(0.0, t * len - droop*t*t*w, 0.0) + k * w + right * position.x * halfWidth;
    vec3 tangent = vec3(0.0, 1.0-4.0*droop*t*t*t, 0.0) + k * 2.0 * t;
    vec3 normal = normalize(normalize(cross(right, tangent)) + right * position.x * 0.45);

    vec3 base = vec3(aBase.x, mix(STUB, aFall.y, fall) - sink * 0.04, aBase.y);
    vec3 p3 = base + rotateAround(local, right, angle);
    vNormal = rotateAround(normal, right, angle);

    float standingAO = mix(0.2, 1.0, smoothstep(0.0, 1.3, t * len));
    vAO = mix(standingAO, 0.8, fall);
    vT = t;
    vTint = aShape.w;
    vSeason = season(aBase.xy,vTint);
    vDry = smoothstep(4.0, 90.0, age) * 0.85;
    vShade = cloudShade(aBase.xy);
    vHighlight = 0.0;
    vAlien = 0.0;
    vWorldPos = p3;
    shadowAt(p3);

    vec4 mvPosition = viewMatrix * vec4(p3, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

/** Each leaf is a tapered strip. The third component identifies its position in the tuft. */
function createBladeGeometry(segments: number, leaves = 1, start = 0) {
  const positions: number[] = []
  const index: number[] = []
  for (let leaf = start; leaf < leaves; leaf++) {
    const rows = leaf ? Math.min(segments, SIDE_SEGMENTS) : segments
    for (let r = 0; r < rows; r++) {
      const a = positions.length / 3
      positions.push(-1, r / rows, leaf, 1, r / rows, leaf)
      if (r + 1 < rows) index.push(a, a + 1, a + 3, a, a + 3, a + 2)
      else index.push(a, a + 1, a + 2)
    }
    positions.push(0, 1, leaf)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setIndex(index)
  return geometry
}

/** A fan of cupped petals or a staggered set of seed husks. */
function createHeadGeometry(near: boolean) {
  const positions: number[] = []
  const index: number[] = []
  for (let n = 1; n <= 8; n += near ? 1 : 2) {
    const t = 0.755 + n * 0.021
    const a = positions.length / 3
    positions.push(0, t, -n, -1, t + 0.035, -n, 2, t + 0.074, -n, 1, t + 0.035, -n)
    if (near) {
      positions.push(-0.51, t + 0.011, -n, 0.51, t + 0.011, -n)
      index.push(a, a + 4, a + 5, a + 4, a + 1, a + 5, a + 5, a + 1, a + 3, a + 1, a + 2, a + 3)
    } else {
      index.push(a, a + 1, a + 2, a, a + 2, a + 3)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setIndex(index)
  return geometry
}

/** Leaves 3–5 reach zero width at 8 m. A small moving batch avoids sending them for every
 * plant in every 12 m chunk touched by that circle, both on screen and in the shadow map. */
function createSideLeaves(field: Field, growth: Growth, alien: Alien) {
  const shape = createBladeGeometry(BLADE_SEGMENTS, TUFT_LEAVES, 2)
  const geometry = new InstancedBufferGeometry()
  geometry.index = shape.index
  geometry.setAttribute('position', shape.getAttribute('position'))
  // Buffer one metre of movement so both static arrays can stay on the GPU between steps.
  const radius = LODS[0].upTo + 1.01
  const capacity = (Math.ceil((2 * radius) / CELL) + 2) ** 2
  const roots = new Int32Array(capacity)
  const attr = (name: string, width: number) => {
    const attribute = new InstancedBufferAttribute(width === 1 ? new Uint8Array(capacity) : new Float32Array(capacity * width), width, width === 1)
    attribute.setUsage(DynamicDrawUsage)
    geometry.setAttribute(name, attribute)
    return attribute
  }
  const base = attr('aBase', 3),
    form = attr('aShape', 4)
  const heights = attr('aGrowth', 1),
    purple = attr('aAlien', 1)
  geometry.setAttribute('aPushed', new InstancedBufferAttribute(new Uint8Array([1]), 1, false, capacity))
  const centre = new Vector2(Infinity, Infinity)
  function update(eye: Vector2) {
    if (eye.distanceToSquared(centre) > 1) {
      centre.copy(eye)
      const right = cellCoord(eye.x + radius),
        bottom = cellCoord(eye.y + radius)
      let count = 0
      for (let z = cellCoord(eye.y - radius); z <= bottom; z++) {
        for (let x = cellCoord(eye.x - radius); x <= right; x++) {
          const i = field.cellBlade[z * CELLS + x]
          if (i < 0 || (field.x[i] - eye.x) ** 2 + (field.z[i] - eye.y) ** 2 > radius * radius) continue
          roots[count] = i
          base.setXYZ(count, field.x[i], field.z[i], field.yaw[i])
          form.setXYZW(count, field.height[i], field.width[i], field.bend[i], field.tint[i])
          count++
        }
      }
      geometry.instanceCount = count
      base.needsUpdate = form.needsUpdate = true
    }
    let dirty = false
    for (let j = 0; j < geometry.instanceCount; j++) {
      const i = roots[j]
      if (heights.array[j] === growth[i] && purple.array[j] === alien[i]) continue
      heights.array[j] = growth[i]
      purple.array[j] = alien[i]
      dirty = true
    }
    if (dirty) heights.needsUpdate = purple.needsUpdate = true
  }
  return { geometry, update }
}

type Chunk = {
  k: number
  start: number
  minX: number
  minZ: number
  growthAttr: InstancedBufferAttribute
  alienAttr: InstancedBufferAttribute
  pushed: InstancedBufferAttribute
  leaves: Mesh<InstancedBufferGeometry, ShaderMaterial>
  lods: InstancedBufferGeometry[]
  heads: Mesh<InstancedBufferGeometry, ShaderMaterial>
  headLods: InstancedBufferGeometry[]
  headIndex: Uint16Array
  /** Blades changed since the GPU last got this chunk's growth and alien bytes. */
  dirtyFrom: number
  dirtyTo: number
}

/**
 * Standing blades in chunks with distance-based detail, regrowth, falling and fallen clippings, and the
 * density texture that lets the soil brighten and show mowing stripes as the meadow thins out.
 * This module owns writes to `growth`. `onDensity` hears about every density texel whose count changes.
 */
export function createGrass(field: Field, growth: Growth, noise: Texture, onDensity: (d: number) => void) {
  // Purple blades from UFO beams, the ones still turning, and every one still standing so the save can list them.
  const alien: Alien = new Uint8Array(BLADE_COUNT)
  const alienRising: number[] = []
  const alienStanding = new Set<number>()
  let alienCarry = 0
  // R is standing grass, GB the last mowing direction and A the original cover.
  // A - R recovers cut patches from any existing save, including a completely cleared meadow.
  const bladesPerCell = new Uint8Array(DENSITY_CELLS * DENSITY_CELLS)
  const uncutPerCell = new Uint8Array(DENSITY_CELLS * DENSITY_CELLS)
  const densityCellOf = (i: number) => {
    const c = field.cellOf[i]
    return (Math.floor(c / CELLS) >> 1) * DENSITY_CELLS + ((c % CELLS) >> 1)
  }
  let standingTotal = 0
  for (let i = 0; i < BLADE_COUNT; i++) {
    const d = densityCellOf(i)
    bladesPerCell[d]++
    if (growth[i]) {
      uncutPerCell[d]++
      standingTotal++
    }
  }
  const densityData = new Uint8Array(DENSITY_CELLS * DENSITY_CELLS * 4)
  for (let d = 0; d < uncutPerCell.length; d++) {
    const o = d * 4
    densityData[o] = Math.round(Math.min(1, uncutPerCell[d] / FULL_CELL) * 255)
    densityData[o + 1] = 128
    densityData[o + 2] = 128
    densityData[o + 3] = Math.round((bladesPerCell[d] / FULL_CELL) * 255)
  }
  const density = new DataTexture(densityData, DENSITY_CELLS, DENSITY_CELLS)
  density.magFilter = LinearFilter
  density.minFilter = LinearFilter
  density.needsUpdate = true
  // Rows of the texture written since the last upload, and the span of each, so uploads send only those.
  const rowFrom = new Int32Array(DENSITY_CELLS).fill(DENSITY_CELLS)
  const rowTo = new Int32Array(DENSITY_CELLS).fill(-1)
  const dirtyRows: number[] = []
  let densityUploadedAt = -Infinity

  const setDensity = (d: number) => {
    densityData[d * 4] = Math.round(Math.min(1, uncutPerCell[d] / FULL_CELL) * 255)
    const row = Math.floor(d / DENSITY_CELLS)
    const col = d % DENSITY_CELLS
    if (rowTo[row] < 0) dirtyRows.push(row)
    rowFrom[row] = Math.min(rowFrom[row], col)
    rowTo[row] = Math.max(rowTo[row], col)
    onDensity(d)
  }

  // Standing blades per chunk, for the robots looking for work.
  const chunkStanding = new Int32Array(CHUNKS * CHUNKS)
  // Sprouts still growing, and a flag per blade so none is listed twice.
  const growing: number[] = []
  const isGrowing = new Uint8Array(BLADE_COUNT)
  let growCarry = 0
  let grownAt = 0
  let regrowthBudget = 0

  const pushers = new Float32Array(PUSHERS * 4)
  for (let p = 0; p < PUSHERS * 4; p += 4) pushers.set([PARKED, PARKED, 1, 0], p)
  const shared = {
    uTime: { value: 0 },
    uPushers: { value: pushers },
    uDensity: { value: density },
    uDensityRect: { value: new Vector2(MAP_HALF, 1 / (MAP_HALF * 2)) },
    uNoise: { value: noise },
  }
  const highlight = { value: new Vector3(0, 0, -1) }
  const eye = new Vector2()
  const uniforms = { ...UniformsUtils.merge([UniformsLib.fog, UniformsLib.lights]), ...lightUniforms, ...shared, uEye: { value: eye } }

  const lodGeometries = LODS.map((lod) => createBladeGeometry(lod.segments, Math.min(2, lod.leaves)))
  const headGeometries = [createHeadGeometry(true), createHeadGeometry(false)]
  const lodMaterials = LODS.map(
    (lod) =>
      new ShaderMaterial({
        uniforms: { ...uniforms, uHighlight: highlight, uWiden: { value: lod.widen } },
        lights: true,
        vertexShader: standingVertex,
        fragmentShader: bladeFragment,
        side: DoubleSide,
        fog: true,
      })
  )

  // Only the flower batches need the petal and seed geometry or their shading.
  const headMaterial = new ShaderMaterial({
    uniforms: lodMaterials[0].uniforms,
    defines: { HEAD: 1 },
    lights: true,
    vertexShader: standingVertex,
    fragmentShader: bladeFragment,
    side: DoubleSide,
    fog: true,
  })

  // Only the nearest tufts cast individual shadows. Density handles the rest of the field.
  const receivers = Array.from({ length: 4 }, () => new Vector4())
  const view = new Frustum()
  const viewProjection = new Matrix4()
  const depth = new ShaderMaterial({
    defines: { DEPTH_PASS: 1 },
    colorWrite: false,
    uniforms: { ...lodMaterials[0].uniforms, uReceivers: { value: receivers } },
    vertexShader: standingVertex,
    fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
    side: DoubleSide,
  })
  const detailedShadows = !matchMedia('(pointer: coarse)').matches

  // Standing blades, one set of meshes per chunk. Empty chunks get none.
  const chunks: Chunk[] = []
  const chunkAt: (Chunk | undefined)[] = []
  const meshes: Mesh[] = []
  for (let k = 0; k < CHUNKS * CHUNKS; k++) {
    const start = field.chunkStart[k]
    const n = field.chunkStart[k + 1] - start
    if (n === 0) continue

    // Keep a compact subset for the two levels with seed heads. Prefix counts preserve
    // the same shuffled stalks as their leaves at each level, including partial chunks.
    const headIndex = new Uint16Array(n + 1)
    for (let j = 0; j < n; j++) headIndex[j + 1] = headIndex[j] + Number(field.tint[start + j] >= SEED_STALK)
    const headCount = headIndex[n]
    const headBase = new InstancedBufferAttribute(new Float32Array(headCount * 3), 3)
    const headShape = new InstancedBufferAttribute(new Float32Array(headCount * 4), 4)
    const headGrowth = new InstancedBufferAttribute(new Uint8Array(headCount), 1, true).setUsage(DynamicDrawUsage)
    const headAlien = new InstancedBufferAttribute(new Uint8Array(headCount), 1, true).setUsage(DynamicDrawUsage)
    const base = new Float32Array(n * 3)
    const shape = new Float32Array(n * 4)
    for (let j = 0; j < n; j++) {
      const i = start + j
      base[j * 3] = field.x[i]
      base[j * 3 + 1] = field.z[i]
      base[j * 3 + 2] = field.yaw[i]
      shape[j * 4] = field.height[i]
      shape[j * 4 + 1] = field.width[i]
      shape[j * 4 + 2] = field.bend[i]
      shape[j * 4 + 3] = field.tint[i]
      if (growth[i]) chunkStanding[k]++
      const slot = headIndex[j]
      if (slot !== headIndex[j + 1]) {
        headBase.setXYZ(slot, field.x[i], field.z[i], field.yaw[i])
        headShape.setXYZW(slot, field.height[i], field.width[i], field.bend[i], field.tint[i])
        headGrowth.array[slot] = growth[i]
      }
    }
    const baseAttr = new InstancedBufferAttribute(base, 3)
    const shapeAttr = new InstancedBufferAttribute(shape, 4)
    // A view into `growth`, read as 0..1: writes there land on the GPU at the next flush.
    const growthAttr = new InstancedBufferAttribute(growth.subarray(start, start + n), 1, true)
    growthAttr.setUsage(DynamicDrawUsage)
    const alienAttr = new InstancedBufferAttribute(alien.subarray(start, start + n), 1, true)
    alienAttr.setUsage(DynamicDrawUsage)

    const minX = (k % CHUNKS) * CHUNK - MAP_HALF
    const minZ = Math.floor(k / CHUNKS) * CHUNK - MAP_HALF
    const bounds = new Sphere(new Vector3(minX + CHUNK / 2, 0.8, minZ + CHUNK / 2), CHUNK * Math.SQRT1_2 + 1.6)

    const margin = MAX_LEAN + 0.23
    const box = new Box3(new Vector3(minX - margin, -0.1, minZ - margin), new Vector3(minX + CHUNK + margin, 3.4, minZ + CHUNK + margin))
    const pushed = new InstancedBufferAttribute(new Uint8Array(1), 1, false, n)
    const batch = (template: BufferGeometry, level: number, heads: boolean) => {
      const geometry = new InstancedBufferGeometry()
      geometry.index = template.index
      geometry.setAttribute('position', template.getAttribute('position'))
      geometry.setAttribute('aBase', heads ? headBase : baseAttr)
      geometry.setAttribute('aShape', heads ? headShape : shapeAttr)
      geometry.setAttribute('aGrowth', heads ? headGrowth : growthAttr)
      geometry.setAttribute('aAlien', heads ? headAlien : alienAttr)
      geometry.setAttribute('aPushed', pushed)
      const count = Math.ceil(n * LODS[level].share)
      geometry.instanceCount = heads ? headIndex[count] : count
      geometry.boundingSphere = bounds
      return geometry
    }
    const lods = lodGeometries.map((g, l) => batch(g, l, false))
    const headLods = headGeometries.map((g, l) => batch(g, l, true))
    const leaves = new Mesh(lods[0], lodMaterials[0])
    const heads = new Mesh(headLods[0], headMaterial)
    for (const mesh of [leaves, heads]) {
      mesh.intersectsFrustum = (frustum) => frustum.intersectsBox(box)
      mesh.receiveShadow = true
      mesh.customDepthMaterial = depth
      mesh.matrixAutoUpdate = false
      mesh.visible = false
      meshes.push(mesh)
    }
    const chunk: Chunk = { k, start, minX, minZ, growthAttr, alienAttr, pushed, leaves, lods, heads, headLods, headIndex, dirtyFrom: Infinity, dirtyTo: -1 }
    // A chunk out of view uploads nothing, so its changes pile up as one range until it's drawn again.
    growthAttr.onUpload(() => {
      chunk.dirtyFrom = Infinity
      chunk.dirtyTo = -1
    })
    chunks.push(chunk)
    chunkAt[k] = chunk
  }
  const sideLeaves = createSideLeaves(field, growth, alien)
  const fringe = new Mesh(sideLeaves.geometry, lodMaterials[0])
  fringe.receiveShadow = true
  fringe.castShadow = detailedShadows
  fringe.customDepthMaterial = depth
  fringe.matrixAutoUpdate = false
  fringe.frustumCulled = false
  meshes.push(fringe)

  const chunkOf = (i: number) => {
    const c = field.cellOf[i]
    const k = Math.floor(c / CELLS / CELLS_PER_CHUNK) * CHUNKS + Math.floor((c % CELLS) / CELLS_PER_CHUNK)
    const chunk = chunkAt[k]
    if (!chunk) throw new Error(`Blade ${i} has no chunk`)
    return chunk
  }
  const touch = (i: number) => {
    const chunk = chunkOf(i)
    const local = i - chunk.start
    const slot = chunk.headIndex[local]
    if (slot !== chunk.headIndex[local + 1]) {
      // Both head levels share these compact attributes. The GPU picks up the changes on draw.
      const { aGrowth, aAlien } = chunk.headLods[0].attributes
      aGrowth.array[slot] = growth[i]
      aAlien.array[slot] = alien[i]
      aGrowth.needsUpdate = aAlien.needsUpdate = true
    }
    chunk.dirtyFrom = Math.min(chunk.dirtyFrom, local)
    chunk.dirtyTo = Math.max(chunk.dirtyTo, local)
    return chunk
  }

  /** Brings cut blade i back as a sprout. */
  const sprout = (i: number) => {
    growth[i] = 1
    standingTotal++
    chunkStanding[touch(i).k]++
    const d = densityCellOf(i)
    uncutPerCell[d]++
    setDensity(d)
    if (!isGrowing[i]) {
      isGrowing[i] = 1
      growing.push(i)
    }
  }

  /** Raises every sprout a step. Ones that were cut meanwhile, or reached full height, leave the list. */
  const grow = (seconds: number) => {
    growCarry += (255 * seconds) / GROW_SECONDS
    const step = Math.floor(growCarry)
    growCarry -= step
    if (step === 0) return
    let kept = 0
    for (const i of growing) {
      if (growth[i] === 0) {
        isGrowing[i] = 0
        continue
      }
      growth[i] = Math.min(255, growth[i] + step)
      touch(i)
      if (growth[i] === 255) isGrowing[i] = 0
      else growing[kept++] = i
    }
    growing.length = kept
  }

  /** Turns beamed blades a step further purple and tall. */
  const turnAlien = (seconds: number) => {
    alienCarry += (255 * seconds) / ALIEN_SECONDS
    const step = Math.floor(alienCarry)
    alienCarry -= step
    if (step === 0) return
    let kept = 0
    for (const i of alienRising) {
      if (alien[i] === 0) continue
      alien[i] = Math.min(255, alien[i] + step)
      touch(i)
      if (alien[i] < 255) alienRising[kept++] = i
    }
    alienRising.length = kept
  }

  // Clippings: a ring of falling and fallen blades.
  const clipGeometryBase = createBladeGeometry(5)
  const clipBase = new InstancedBufferAttribute(new Float32Array(CLIPPING_SLOTS * 3), 3)
  const clipShape = new InstancedBufferAttribute(new Float32Array(CLIPPING_SLOTS * 4), 4)
  const clipFall = new InstancedBufferAttribute(new Float32Array(CLIPPING_SLOTS * 4), 4)
  for (const attr of [clipBase, clipShape, clipFall]) attr.setUsage(DynamicDrawUsage)
  const clipRing = createRing(CLIPPING_SLOTS, [clipBase, clipShape, clipFall])

  const clippingGeometry = new InstancedBufferGeometry()
  clippingGeometry.index = clipGeometryBase.index
  clippingGeometry.setAttribute('position', clipGeometryBase.getAttribute('position'))
  clippingGeometry.setAttribute('aBase', clipBase)
  clippingGeometry.setAttribute('aShape', clipShape)
  clippingGeometry.setAttribute('aFall', clipFall)
  clippingGeometry.instanceCount = 0
  clippingGeometry.boundingSphere = new Sphere(new Vector3(0, 0.5, 0), MAP_HALF * Math.SQRT2 + 3)

  const clippings = new Mesh(
    clippingGeometry,
    new ShaderMaterial({
      uniforms,
      lights: true,
      vertexShader: clippingVertex,
      fragmentShader: bladeFragment,
      side: DoubleSide,
      fog: true,
    })
  )
  clippings.receiveShadow = true
  clippings.matrixAutoUpdate = false
  clippings.visible = false
  let lastDrop = -Infinity

  return {
    /** Add both batches per chunk to the scene. update() selects the detail level. */
    meshes,
    clippings,
    /** Uniforms the ground shader shares: density texture, its mapping, noise and time. */
    uniforms: shared,
    /** Blades per density texel, row by row from -MAP_HALF, and how many still stand. Read by the minimap. */
    bladesPerCell,
    uncutPerCell,
    /** Standing blades in each chunk, row by row along x. */
    chunkStanding,
    /** x, z, radius, strength for each of the PUSHERS. Write before update(). */
    pushers,
    /** Blades still standing, sprouts included. */
    get standing() {
      return standingTotal
    },
    /** Call once per frame before rendering. */
    update(time: number, viewer: Camera) {
      const camera = viewer.position
      if (detailedShadows) {
        view.setFromProjectionMatrix(viewProjection.multiplyMatrices(viewer.projectionMatrix, viewer.matrixWorldInverse))
        for (let i = 0; i < receivers.length; i++) {
          const { normal, constant } = view.planes[i]
          // Project toward the lowest ground in the near shadow map. Leave room for filter taps.
          const slope = Math.max(0, -normal.dot(SUN_DIR) / SUN_DIR.y)
          receivers[i].set(normal.x, Math.max(0, normal.y + slope), normal.z, constant + 1.6 * slope + 0.36)
        }
      }
      eye.set(camera.x, camera.z)
      shared.uTime.value = time
      if (time - grownAt >= GROW_TICK) {
        grow(Math.min(1, time - grownAt))
        turnAlien(Math.min(1, time - grownAt))
        grownAt = time
      }

      sideLeaves.update(eye)

      for (const chunk of chunks) {
        const dx = Math.max(chunk.minX - camera.x, 0, camera.x - chunk.minX - CHUNK)
        const dz = Math.max(chunk.minZ - camera.z, 0, camera.z - chunk.minZ - CHUNK)
        const d = Math.hypot(dx, dz)
        let lod = 0
        while (d >= LODS[lod].upTo) lod++
        // Far detail levels hide stubs, so a fully cut chunk has nothing to draw there.
        if (chunkStanding[chunk.k] === 0 && lod > 0) lod = -1
        const { leaves, heads, pushed } = chunk
        leaves.visible = lod >= 0
        heads.visible = lod >= 0 && lod < chunk.headLods.length && d < 19 && chunk.headLods[lod].instanceCount > 0
        if (leaves.visible) {
          leaves.geometry = chunk.lods[lod]
          if (heads.visible) heads.geometry = chunk.headLods[lod]
          leaves.material = lodMaterials[lod]
          leaves.castShadow = heads.castShadow = lod === 0 && detailedShadows
          // The wind always runs. Only chunks touching a moving body need all seven distance tests.
          let active = 0
          for (let p = 0; p < pushers.length; p += 4) {
            const x = pushers[p] - chunk.minX,
              z = pushers[p + 1] - chunk.minZ,
              radius = pushers[p + 2]
            if (x >= -radius && x <= CHUNK + radius && z >= -radius && z <= CHUNK + radius) {
              active = 1
              break
            }
          }
          if (pushed.array[0] !== active) {
            pushed.array[0] = active
            pushed.needsUpdate = true
          }
        }

        if (chunk.dirtyTo >= chunk.dirtyFrom) {
          for (const attr of [chunk.growthAttr, chunk.alienAttr]) {
            attr.clearUpdateRanges()
            attr.addUpdateRange(chunk.dirtyFrom, chunk.dirtyTo - chunk.dirtyFrom + 1)
            attr.needsUpdate = true
          }
        }
      }

      if (dirtyRows.length && time - densityUploadedAt > DENSITY_UPLOAD_SECONDS) {
        for (const row of dirtyRows) {
          density.addUpdateRange((row * DENSITY_CELLS + rowFrom[row]) * 4, (rowTo[row] - rowFrom[row] + 1) * 4)
          rowFrom[row] = DENSITY_CELLS
          rowTo[row] = -1
        }
        dirtyRows.length = 0
        density.needsUpdate = true
        densityUploadedAt = time
      }

      clipRing.flush()
      clippingGeometry.instanceCount = clipRing.used
      clippings.visible = time - lastDrop < CLIPPING_LIFE + FALL_TIME + 20
    },
    /** 0..1: how overgrown the spot is. Used for footstep rustle. */
    densityAt(x: number, z: number) {
      const cx = Math.floor(((x + MAP_HALF) / (MAP_HALF * 2)) * DENSITY_CELLS)
      const cz = Math.floor(((z + MAP_HALF) / (MAP_HALF * 2)) * DENSITY_CELLS)
      if (cx < 0 || cz < 0 || cx >= DENSITY_CELLS || cz >= DENSITY_CELLS) return 0
      return densityData[(cz * DENSITY_CELLS + cx) * 4] / 255
    },
    /** Blades rooted within radius of (x, z) glow. A negative radius turns the glow off. */
    setHighlight(x: number, z: number, radius: number) {
      highlight.value.set(x, z, radius)
    },
    /** How far each blade has turned purple. Read by picking. */
    alien,
    /**
     * Cuts blade i down to a stub. Pass the mower's heading to stripe the ground it crossed. Returns what
     * it's worth in bCoins: 1, UFO_GRASS.value for a purple blade, or 0 if it was already cut.
     */
    cut(i: number, mowHeading?: Vec2) {
      if (growth[i] === 0) return 0
      const worth = alien[i] ? UFO_GRASS.value : 1
      alien[i] = 0
      alienStanding.delete(i)
      growth[i] = 0
      standingTotal--
      chunkStanding[touch(i).k]--

      const d = densityCellOf(i)
      uncutPerCell[d]--
      if (mowHeading) {
        densityData[d * 4 + 1] = Math.round(127.5 + mowHeading.x * 127)
        densityData[d * 4 + 2] = Math.round(127.5 + mowHeading.z * 127)
      }
      setDensity(d)
      return worth
    },
    /**
     * A UFO's beam: every blade rooted within r of (x, z) stands up at full height, if it was cut, and starts
     * turning purple and tall. Returns how many blades it caught.
     */
    beam(x: number, z: number, r: number) {
      let count = 0
      const maxX = cellCoord(x + r)
      const maxZ = cellCoord(z + r)
      for (let cz = cellCoord(z - r); cz <= maxZ; cz++) {
        for (let cx = cellCoord(x - r); cx <= maxX; cx++) {
          const i = field.cellBlade[cz * CELLS + cx]
          if (i < 0 || Math.hypot(field.x[i] - x, field.z[i] - z) > r) continue
          if (growth[i] === 0) sprout(i)
          growth[i] = 255
          touch(i)
          if (alien[i] === 0) {
            alien[i] = 1
            alienRising.push(i)
          }
          alienStanding.add(i)
          count++
        }
      }
      return count
    },
    /** Purple blades still standing, for the save. */
    alienBlades() {
      return [...alienStanding]
    },
    /** Brings back purple blades from a save. Ones that are cut stay ordinary grass. */
    restoreAlien(blades: readonly number[]) {
      for (const i of blades) {
        if (i < 0 || i >= BLADE_COUNT || growth[i] === 0) continue
        alien[i] = 255
        alienStanding.add(i)
        touch(i)
      }
    },
    /** Lets the meadow grow back for `seconds`: grass creeps into cut ground next to it. */
    regrow(seconds: number) {
      regrowthBudget += seconds * REGROWTH_TRIES
      for (; regrowthBudget >= 1; regrowthBudget--) {
        const i = regrowthCandidate(field, growth, Math.random)
        if (i >= 0) sprout(i)
      }
    },
    /** Brings back every cut blade rooted within r of (x, z) as a sprout. Returns how many came back. */
    sproutAround(x: number, z: number, r: number) {
      let count = 0
      const maxX = cellCoord(x + r)
      const maxZ = cellCoord(z + r)
      for (let cz = cellCoord(z - r); cz <= maxZ; cz++) {
        for (let cx = cellCoord(x - r); cx <= maxX; cx++) {
          const i = field.cellBlade[cz * CELLS + cx]
          if (i < 0 || growth[i] !== 0 || Math.hypot(field.x[i] - x, field.z[i] - z) > r) continue
          sprout(i)
          count++
        }
      }
      return count
    },
    /**
     * Drops the top of blade i as a clipping that tips over from startTime. Call before cut(), while
     * the blade still has its height. Clippings fall along the blade's facing; `backward` tips it the other way.
     */
    dropClipping(i: number, startTime: number, backward: boolean, lean: Vec2) {
      const slot = clipRing.claim()
      // Turning a blade half a circle and flipping its bend gives the same shape, facing the other way.
      const flip = backward ? -1 : 1
      clipBase.setXYZ(slot, field.x[i], field.z[i], field.yaw[i] + (backward ? Math.PI : 0))
      clipShape.setXYZW(slot, grownHeight(field, growth, i, alien), field.width[i], field.bend[i] * flip, field.tint[i])
      // Rest a few millimetres apart so overlapping clippings don't flicker.
      clipFall.setXYZW(slot, startTime, 0.012 + ((i * 7919) % 97) / 97 / 40, lean.x, lean.z)
      lastDrop = startTime
    },
  }
}

export type Grass = ReturnType<typeof createGrass>
