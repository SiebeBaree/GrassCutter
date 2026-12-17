import { createTemporal } from './temporal'
import {
  DepthTexture,
  HalfFloatType,
  LinearMipmapLinearFilter,
  ShaderMaterial,
  Vector2,
  Matrix4,
  WebGLRenderTarget,
  PerspectiveCamera,
  type DirectionalLight,
  type Scene,
  type Object3D,
  type WebGLRenderer,
} from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { lightUniforms } from './light'
import type { Viewmodel } from './viewmodel'

/** One exposure for the landscape and the hand. Keep the direct path on phones and GPUs without HDR targets. */
export function createLens(renderer: WebGLRenderer) {
  const size = renderer.getDrawingBufferSize(new Vector2())
  const hdr = !matchMedia('(pointer: coarse)').matches && renderer.extensions.has('EXT_color_buffer_float')
  const film = hdr
    ? new WebGLRenderTarget(size.x, size.y, {
        type: HalfFloatType,
        samples: 0,
        depthTexture: new DepthTexture(size.x, size.y),
        generateMipmaps: true,
        minFilter: LinearMipmapLinearFilter,
      })
    : null
  let prepared = false
  const temporal = film ? createTemporal(renderer, film) : null
  const uniforms = {
    image: { value: film?.texture },
    depth: { value: film?.depthTexture },
    size: { value: size },
    ...lightUniforms,
    worldFromClip: { value: new Matrix4() },
    closeDepth: { value: null as DepthTexture | null },
    closeProjection: { value: new Matrix4() },
    focus: { value: 0 },
    planes: { value: new Vector2() },
    handPlanes: { value: new Vector2() },
  }
  const lens = new FullScreenQuad(
    new ShaderMaterial({
      uniforms,
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
      uniform mat4 worldFromClip, closeProjection, uSceneryProjection;
      varying vec2 vUV;
      varying vec3 vRay, vEye;
      varying vec3 vCloseEye, vCloseRay, vFarEye, vFarRay;
      void main(){
        vUV=uv;
        // Homogeneous clip space gives the world-space ray per metre of view depth.
        vEye = worldFromClip[2].xyz/worldFromClip[2].w;
        vec4 p = worldFromClip*vec4(position.xy,0.0,1.0);
        vRay = p.xyz - vEye*p.w;
        // The orthographic shadow transforms are affine. Project the ray once per corner.
        vCloseEye=(closeProjection*vec4(vEye,1.0)).xyz;
        vCloseRay=mat3(closeProjection)*vRay;
        vFarEye=(uSceneryProjection*vec4(vEye,1.0)).xyz*0.5+0.5;
        vFarRay=mat3(uSceneryProjection)*vRay*0.5;
        gl_Position=vec4(position.xy,0.0,1.0);
      }
    `,
      fragmentShader: /* glsl */ `
      varying vec2 vUV;
      #include <tonemapping_pars_fragment>
      uniform sampler2D image, depth;
      uniform vec2 size, planes, handPlanes;
      uniform float focus;
      varying vec3 vRay, vEye;
      varying vec3 vCloseEye, vCloseRay, vFarEye, vFarRay;
      uniform highp sampler2DShadow closeDepth, uSceneryDepth;

      uniform vec3 uSunColor, uSkyColor, uSunDir;
      uniform float uEvening, uDaylight;
      float distanceAt(float z) {
        if(z<0.1 && handPlanes.x>0.0) return handPlanes.x/(1.0-z*10.0*(1.0-handPlanes.x/handPlanes.y));
        return planes.x/(1.0-z*(1.0-planes.x/planes.y));
      }
      // Compare opposite samples in pairs. A continuous slope contributes no occlusion.
      float obstruction(vec2 off, float here){
        float dz=(here-distanceAt(texture2D(depth,vUV+off).r))/here;
        float amount=smoothstep(0.002,0.023,abs(dz));
        return dz>0.0 ? amount*(1.0-smoothstep(0.044,0.19,dz)) : -amount;
      }
      float contact(vec2 delta, float here){
        return max(0.0,obstruction(delta,here)+obstruction(-delta,here));
      }
      // Integrate light through the air in world space. A tree can cast a shaft even off screen.
      vec3 atmosphere(vec3 c, float z, float grain) {
        float rayLength=length(vRay);
        float extent=min(z,195.0/rayLength);
        float path=extent*rayLength;
        if(path<1.0 || uDaylight<0.005) return c;
        vec3 direction = vRay / rayLength;
        float forward = max(0.0,dot(direction,uSunDir));
        float scatter = 0.075 + 0.123*pow(forward,4.0) + 0.247*pow(forward,28.0);
        float haze = (0.00105+0.00103*uEvening)*uDaylight;
        // More samples near the eye where the shadow texels are smallest.
        float lit=0.0, mass=0.0;
        const int steps=12;
        // The entire ray stays in the near map if both ends are inside its box.
        vec3 endUV=vCloseEye+vCloseRay*extent;
        bool local=all(lessThan(max(abs(vCloseEye-0.5),abs(endUV-0.5)),vec3(0.499)));
        for(int i=0;i<steps;i++){
          float t=(float(i)+grain)/float(steps);
          float along=extent*t*t;
          float weight=2.0*t*exp2(-max(0.0,vEye.y+vRay.y*along)*0.073);
          vec3 nearUV=vCloseEye+vCloseRay*along;
          float sun;
          if(local || all(lessThan(abs(nearUV-0.5),vec3(0.499)))) {
            sun=texture(closeDepth,nearUV);
          } else {
            vec3 farUV=vFarEye+vFarRay*along;
            sun=all(lessThan(abs(farUV-0.5),vec3(0.499))) ? texture(uSceneryDepth,farUV) : 1.0;
          }
          lit+=weight*sun;
          mass+=weight;
        }
        float mist=path*haze/float(steps);
        vec3 air = mass*uSkyColor*0.34 + lit*uSunColor*scatter;
        return c*exp(-mist*mass) + mist*air;
      }
      void main(){
        float raw=texture2D(depth,vUV).r;
        float z=distanceAt(raw);
        float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
        // The circle of confusion scales with the difference in inverse distances.
        // Leave the near-field hand camera and the reticle sharp.
        bool hand=handPlanes.x>0.0 && raw<0.1;
        float res=float(textureSize(image,0).y)/size.y;
        float blur=abs(1.0/z-focus)*size.y*res*0.00154;
        float level=hand ? 0.0 : clamp(log2(max(1.0,blur)),0.0,2.1+log2(res));
        vec3 c=textureLod(image,vUV,level).rgb;
        if(z<40.0){
          float angle=grain*3.14159;
          vec2 dir=vec2(cos(angle),sin(angle));
          float shade=0.0;
          for(int k=0;k<5;k++){
            shade+=contact(dir*(2.5+float(k)*3.1)/size,z);
            dir=mat2(-0.737,0.676,-0.676,-0.737)*dir;
          }
          c*=1.0-0.084*shade*(1.0-smoothstep(22.0,40.0,z));
        }
        // Scatter a little light from highlights. Use the filtered linear image before exposure.
        vec3 nearLight=textureLod(image,vUV,2.1+log2(res)).rgb;
        vec3 broad=textureLod(image,vUV,4.7+log2(res)).rgb;
        if(level<1.0+log2(res)) c=mix(c,textureLod(image,vUV,1.0+log2(res)).rgb,0.10+0.28*smoothstep(38.0,240.0,z));
        c=mix(c,nearLight,0.035)+0.057*max(nearLight-0.39,0.0)+0.052*max(broad-0.22,0.0);
        c = atmosphere(c,z,grain);
        vec2 radius=(vUV-0.5)*vec2(1.13,0.87);
        c*=1.06-0.58*dot(radius,radius);
        gl_FragColor=vec4(c,1.0);
        gl_FragColor.rgb = ACESFilmicToneMapping(gl_FragColor.rgb);
        gl_FragColor.rgb=mix(vec3(dot(gl_FragColor.rgb,vec3(0.2126,0.7152,0.0722))),gl_FragColor.rgb,0.94);
        gl_FragColor=sRGBTransferOETF(gl_FragColor);
        // Keep a motion mask and logarithmic depth for history rejection.
        bool moving=hand || textureLod(image,vUV,0.).a<0.;
        gl_FragColor.a = clamp(log2(z)*0.035+0.135,0.0,0.48)+(moving?0.:0.51);
        gl_FragColor.rgb+=vec3(0.014,0.017,0.021)*pow(1.0-clamp(gl_FragColor.g,0.0,1.0),3.0)+(grain-0.5)/116.0;
      }
    `,
    })
  )
  return {
    hdr,
    render(world: { scene: Scene; sun: DirectionalLight }, camera: PerspectiveCamera, hand: Viewmodel | null, tool: Object3D | null) {
      if (film) {
        uniforms.worldFromClip.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse)
        renderer.getDrawingBufferSize(size)
        temporal!.prepare(camera, hand?.camera, tool, 0.56)
        // Follow the work surface as the player looks down to cut.
        uniforms.focus.value = 0.16 + 0.94 * Math.max(0, camera.matrixWorld.elements[9])
        uniforms.planes.value.set(camera.near, camera.far)
        if (hand) uniforms.handPlanes.value.set(hand.camera.near, hand.camera.far)
        else uniforms.handPlanes.value.set(0, 0)
        if (!prepared) {
          // A first draw also uploads textures and vertex buffers that shader compilation alone misses.
          // Fit the whole meadow in the frustum, including the shop behind returning players.
          const overview = new PerspectiveCamera(90, 1, 1, 1000)
          overview.position.y = 500
          overview.rotation.x = -Math.PI / 2
          film.viewport.set(0, 0, 8, 8)
          renderer.setRenderTarget(film)
          renderer.render(world.scene, overview)
          film.viewport.set(0, 0, film.width, film.height)
          prepared = true
        }
        // Both views share the same film. Build the depth and bloom inputs only once.
        film.texture.generateMipmaps = !hand
        film.resolveDepthBuffer = !hand
        renderer.setRenderTarget(film)
      }
      // Clear after Three draws the shadow map so the GPU can keep the film on chip.
      renderer.autoClear = true
      renderer.render(world.scene, camera)
      renderer.autoClear = false
      if (hand) {
        if (film) {
          film.texture.generateMipmaps = true
          film.resolveDepthBuffer = true
        }
        hand.lightFrom(world.sun, camera)
        renderer.render(hand.scene, hand.camera)
      }
      if (film) {
        uniforms.closeProjection.value.copy(world.sun.shadow.matrix)
        uniforms.closeDepth.value = world.sun.shadow.map?.depthTexture ?? null
        temporal!.finish(camera, hand?.camera, lens)
      }
    },
  }
}
