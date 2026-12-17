import {
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  ShaderMaterial,
  type Object3D,
  Vector2,
  WebGLRenderTarget,
  type PerspectiveCamera,
  type WebGLRenderer,
} from 'three'
import { lightUniforms } from './light'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

const vertexShader = /* glsl */ `
  varying vec2 vUV;
  void main() {
    vUV=uv;
    gl_Position=vec4(position.xy,0.0,1.0);
  }
`

const reconstruct = /* glsl */ `
  varying vec2 vUV;
  uniform sampler2D present, past, depth;
  uniform vec2 size, jitter, outputSize;
  uniform mat4 reproject, toolMotion;
  uniform float weight;

  void main(){
    // Offsetting the optical centre moves the raster samples by -jitter.
    vec2 sampleUV=vUV+jitter;
    vec2 grid=sampleUV*size;
    vec2 delta=fract(grid)-0.5;
    vec2 pixel=(floor(grid)+0.5)/size;
    float z=texture2D(depth,pixel).r;
    mediump vec4 center=texture2D(present,pixel);
    mediump vec3 n=textureOffset(present,pixel,ivec2(0,1)).rgb;
    mediump vec3 s=textureOffset(present,pixel,ivec2(0,-1)).rgb;
    mediump vec3 e=textureOffset(present,pixel,ivec2(1,0)).rgb;
    mediump vec3 w=textureOffset(present,pixel,ivec2(-1,0)).rgb;
    mediump vec3 lo=min(center.rgb,min(min(n,s),min(e,w)));
    mediump vec3 hi=max(center.rgb,max(max(n,s),max(e,w)));
    mediump vec3 base=texture2D(present,sampleUV).rgb;
    mediump vec3 detail=base-(n+s+e+w)*0.25;
    mediump vec3 fresh=clamp(base+detail*0.24,lo,hi);
    vec4 clip=vec4(vUV*2.0-1.0,z*2.0-1.0,1.);
    vec4 old=center.a<0.5?toolMotion*clip:reproject*clip;
    vec2 prev=old.xy/old.w*0.5+0.5;
    mediump vec4 history=texture2D(past,prev);
    float speed=min(1.,length(outputSize*(prev-vUV))*0.24);
    mediump vec3 margin=(hi-lo)*(0.22-0.21*speed)+0.018;
    mediump vec3 stable=clamp(history.rgb,lo-margin,hi+margin);
    float depthChange=abs(center.a-history.a);
    float reject=smoothstep(0.007,0.03,depthChange);
    if(old.w<=0. || any(greaterThan(abs(prev-0.5),vec2(0.5)))) reject=1.;
    vec2 d=delta*outputSize/size;
    float rate=0.36*exp2(-3.8*dot(d,d));
    mediump vec3 clean=mix(center.rgb,fresh,speed*0.85);
    mediump vec3 blended=mix(stable,clean,rate+speed*0.36);
    gl_FragColor=vec4(mix(fresh,blended,weight*(1.-reject)),center.a);
  }
`
const present = /* glsl */ `
  uniform sampler2D result;
  varying vec2 vUV;
  void main(){
    mediump vec3 c=texture2D(result,vUV).rgb;
    mediump vec3 rest=textureOffset(result,vUV,ivec2(1,0)).rgb+textureOffset(result,vUV,ivec2(-1,0)).rgb
      +textureOffset(result,vUV,ivec2(0,1)).rgb+textureOffset(result,vUV,ivec2(0,-1)).rgb;
    gl_FragColor=vec4(c+clamp(0.53*(c-0.25*rest),vec3(-0.087),vec3(0.087)),1.);
  }
`

/** The camera and the player's machine move independently. Tag its opaque surfaces
 * in unused HDR alpha. Parked machines and robots keep the original materials. */
export function markMachine(root: Object3D) {
  const materials = new Map<MeshStandardMaterial, MeshStandardMaterial>()
  root.traverse((part) => {
    if (!(part instanceof Mesh) || !(part.material instanceof MeshStandardMaterial) || part.material.transparent) return
    const base = part.material
    let moving = materials.get(base)
    if (!moving) {
      moving = base.clone()
      moving.customProgramCacheKey = () => base.customProgramCacheKey() + '-moving'
      moving.onBeforeCompile = (shader, renderer) => {
        base.onBeforeCompile(shader, renderer)
        shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a=-1.0;')
      }
      materials.set(base, moving)
    }
    part.material = moving
  })
}

export function createTemporal(renderer: WebGLRenderer, film: WebGLRenderTarget) {
  const size = new Vector2(),
    outputSize = new Vector2(),
    jitter = new Vector2()
  const previous = new Matrix4(),
    current = new Matrix4(),
    reproject = new Matrix4()
  const previousTool = new Matrix4(),
    toolMotion = new Matrix4()
  let lastTool: Object3D | null = null
  const frame = () => new WebGLRenderTarget(1, 1, { depthBuffer: false })
  const lit = frame()
  let history = frame(),
    next = frame(),
    index = 0
  const uniforms = {
    present: { value: lit.texture },
    past: { value: history.texture },
    depth: { value: film.depthTexture },
    size: { value: size },
    outputSize: { value: outputSize },
    jitter: { value: jitter },
    reproject: { value: reproject },
    weight: { value: 0 },
    toolMotion: { value: toolMotion },
  }
  const combine = new FullScreenQuad(
    new ShaderMaterial({ uniforms, vertexShader, fragmentShader: reconstruct, depthTest: false, depthWrite: false, toneMapped: false })
  )
  const result = { value: next.texture }
  const display = new FullScreenQuad(
    new ShaderMaterial({ uniforms: { result }, vertexShader, fragmentShader: present, depthTest: false, depthWrite: false, toneMapped: false })
  )
  function shift(camera: PerspectiveCamera, dir: number) {
    const p = camera.projectionMatrix.elements
    p[8] -= dir * jitter.x * 2
    p[9] -= dir * jitter.y * 2
  }
  return {
    prepare(camera: PerspectiveCamera, hand: PerspectiveCamera | undefined, tool: Object3D | null, scale: number) {
      renderer.getDrawingBufferSize(outputSize)
      size.copy(outputSize).multiplyScalar(scale).round()
      film.setSize(size.x, size.y)
      lit.setSize(size.x, size.y)
      if (history.width !== outputSize.x || history.height !== outputSize.y) {
        next.setSize(outputSize.x, outputSize.y)
        history.setSize(outputSize.x, outputSize.y)
        index = 0
      }
      current.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      reproject.copy(current).invert().premultiply(previous)
      previous.copy(current)
      if (tool) {
        tool.updateWorldMatrix(true, false)
        const eye = hand ?? camera
        current.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse).multiply(tool.matrixWorld)
        toolMotion.copy(current).invert().premultiply(previousTool)
        previousTool.copy(current)
      }
      if (tool !== lastTool) index = 0
      lastTool = tool
      uniforms.weight.value = index ? 1 : 0
      const k = index++ % 16
      lightUniforms.uCoverage.value = (((k * 5) % 16) + 0.5) / 16
      jitter.set((((k * 7) % 16) - 7.5) / 16, (((k * 3) % 16) - 7.5) / 16).divide(size)
      shift(camera, 1)
      if (hand) shift(hand, 1)
    },
    finish(camera: PerspectiveCamera, hand: PerspectiveCamera | undefined, lens: FullScreenQuad) {
      lightUniforms.uCoverage.value = 0
      shift(camera, -1)
      if (hand) shift(hand, -1)
      renderer.setRenderTarget(lit)
      lens.render(renderer)
      uniforms.past.value = history.texture
      renderer.setRenderTarget(next)
      combine.render(renderer)
      result.value = next.texture
      renderer.setRenderTarget(null)
      display.render(renderer)
      const temp = history
      history = next
      next = temp
    },
  }
}
