import * as THREE from 'three';
import { POST_FRAGMENT_SHADER, POST_VERTEX_SHADER } from '../shaders/postProcessShader';
import type { QualityTier } from '../types';

export interface BackendCapabilities {
  activeBackend: 'webgl2';
  webgpuAvailable: boolean;
  rendererLabel: string;
}

/**
 * Cleanly detects WebGPU availability without switching away from WebGL2 default.
 * Keeping WebGL2 as the universal default guarantees Safari, Firefox, and mobile compatibility.
 */
export function detectBackendCapabilities(): BackendCapabilities {
  const hasWebGPU = typeof navigator !== 'undefined' && 'gpu' in navigator;
  return {
    activeBackend: 'webgl2',
    webgpuAvailable: hasWebGPU,
    rendererLabel: hasWebGPU ? 'WebGL2 (WebGPU-ready)' : 'WebGL2',
  };
}

function resolveRenderTargetType(renderer: THREE.WebGLRenderer): THREE.TextureDataType {
  const gl = renderer.getContext();
  const isWebGL2 = renderer.capabilities.isWebGL2;
  if (isWebGL2) {
    const ext = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
    if (ext) return THREE.HalfFloatType;
  } else {
    const ext = gl.getExtension('EXT_color_buffer_half_float');
    if (ext) return THREE.HalfFloatType;
  }
  return THREE.UnsignedByteType;
}

/**
 * Abstracted render & post-processing pipeline adapter.
 * Manages:
 * - Selective quarter-res soft-knee max-channel bloom pass
 * - Radial directional speed motion blur
 * - ACES Filmic tone mapping + linear→sRGB encode
 * - Dynamic Resolution Scaling (DRS) clamped between 0.65 and 1.0
 */
export class RenderPipeline {
  private renderer: THREE.WebGLRenderer;
  private sceneRT: THREE.WebGLRenderTarget;
  private bloomRT: THREE.WebGLRenderTarget;
  private bloomScene: THREE.Scene;
  private postScene: THREE.Scene;
  private bloomQuad: THREE.Mesh;
  private postQuad: THREE.Mesh;
  private orthoCam: THREE.OrthographicCamera;
  private bloomMat: THREE.ShaderMaterial;
  private postMat: THREE.ShaderMaterial;
  private tier: QualityTier = 'balanced';
  private resolutionScale = 1.0;
  private directFallback = false;
  private lastWidth = 1;
  private lastHeight = 1;
  public readonly capabilities: BackendCapabilities;

  constructor(renderer: THREE.WebGLRenderer, width: number, height: number) {
    this.renderer = renderer;
    this.capabilities = detectBackendCapabilities();
    this.lastWidth = Math.max(1, width);
    this.lastHeight = Math.max(1, height);

    const rtType = resolveRenderTargetType(renderer);
    const isCoarse = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    const maxPr = isCoarse ? 1.5 : 2;
    const pr = Math.min(window.devicePixelRatio || 1, maxPr) * this.resolutionScale;
    const rw = Math.max(1, Math.floor(this.lastWidth * pr));
    const rh = Math.max(1, Math.floor(this.lastHeight * pr));

    this.sceneRT = new THREE.WebGLRenderTarget(rw, rh, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: rtType,
    });

    // Quarter-res target for fast selective bloom on mobile & desktop
    const bw = Math.max(1, Math.floor(rw * 0.35));
    const bh = Math.max(1, Math.floor(rh * 0.35));
    this.bloomRT = new THREE.WebGLRenderTarget(bw, bh, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: rtType,
    });

    this.orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    // Pass A: Selective Soft-Knee Max-Channel Bloom Extraction + Kernel Blur
    this.bloomScene = new THREE.Scene();
    this.bloomMat = new THREE.ShaderMaterial({
      vertexShader: POST_VERTEX_SHADER,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uTexel;
        uniform float uThreshold;
        varying vec2 vUv;

        vec3 extractBright(vec2 uv) {
          vec3 c = max(texture2D(tDiffuse, uv).rgb, 0.0);
          float brightness = max(c.r, max(c.g, c.b));
          float knee = uThreshold * 0.55;
          float soft = clamp(brightness - uThreshold + knee, 0.0, 2.0 * knee);
          soft = (soft * soft) / max(4.0 * knee, 0.0001);
          float contribution = max(soft, brightness - uThreshold) / max(brightness, 0.0001);
          return c * clamp(contribution, 0.0, 1.0);
        }

        void main() {
          vec3 acc = extractBright(vUv) * 0.24;
          acc += extractBright(vUv + vec2(uTexel.x * 2.5, 0.0)) * 0.14;
          acc += extractBright(vUv - vec2(uTexel.x * 2.5, 0.0)) * 0.14;
          acc += extractBright(vUv + vec2(0.0, uTexel.y * 2.5)) * 0.14;
          acc += extractBright(vUv - vec2(0.0, uTexel.y * 2.5)) * 0.14;
          acc += extractBright(vUv + vec2(uTexel.x * 4.5, uTexel.y * 4.5)) * 0.05;
          acc += extractBright(vUv - vec2(uTexel.x * 4.5, uTexel.y * 4.5)) * 0.05;
          acc += extractBright(vUv + vec2(uTexel.x * 4.5, -uTexel.y * 4.5)) * 0.05;
          acc += extractBright(vUv - vec2(uTexel.x * 4.5, -uTexel.y * 4.5)) * 0.05;
          gl_FragColor = vec4(acc, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDiffuse: { value: this.sceneRT.texture },
        uTexel: { value: new THREE.Vector2(1 / bw, 1 / bh) },
        uThreshold: { value: 0.78 },
      },
    });
    this.bloomQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.bloomMat);
    this.bloomScene.add(this.bloomQuad);

    // Pass B: Final Composite (Selective Bloom + Motion Blur + ACES Filmic + sRGB)
    this.postScene = new THREE.Scene();
    this.postMat = new THREE.ShaderMaterial({
      vertexShader: POST_VERTEX_SHADER,
      fragmentShader: POST_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDiffuse: { value: this.sceneRT.texture },
        tBloom: { value: this.bloomRT.texture },
        uTime: { value: 0 },
        uBlurStrength: { value: 0 },
        uBloomStrength: { value: 0.50 },
        uOverdrive: { value: 0 },
        uBeat: { value: 0 },
        uHitFlash: { value: 0 },
        uReducedMotion: { value: 0 },
      },
    });
    this.postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.postMat);
    this.postScene.add(this.postQuad);
  }

  public setTier(tier: QualityTier): void {
    this.tier = tier;
    this.postMat.uniforms.uBloomStrength.value =
      tier === 'ultra' ? 0.64 : tier === 'balanced' ? 0.44 : 0.0;
    this.bloomMat.uniforms.uThreshold.value =
      tier === 'ultra' ? 0.74 : 0.82;
  }

  public setResolutionScale(scale: number): void {
    const clamped = Math.max(0.55, Math.min(1.0, scale));
    if (Math.abs(clamped - this.resolutionScale) < 0.04) return;
    this.resolutionScale = clamped;
    this.resize(this.lastWidth, this.lastHeight);
  }

  public getResolutionScale(): number {
    return this.resolutionScale;
  }

  public setDirectFallback(enabled: boolean): void {
    if (this.directFallback === enabled) return;
    this.directFallback = enabled;
    this.renderer.toneMapping = enabled ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
  }

  public isDirectFallback(): boolean {
    return this.directFallback;
  }

  public resize(width: number, height: number): void {
    this.lastWidth = Math.max(1, width);
    this.lastHeight = Math.max(1, height);
    const pr = Math.min(window.devicePixelRatio || 1, 2) * this.resolutionScale;
    const rw = Math.max(1, Math.floor(this.lastWidth * pr));
    const rh = Math.max(1, Math.floor(this.lastHeight * pr));
    this.sceneRT.setSize(rw, rh);
    const bw = Math.max(1, Math.floor(rw * 0.35));
    const bh = Math.max(1, Math.floor(rh * 0.35));
    this.bloomRT.setSize(bw, bh);
    this.bloomMat.uniforms.uTexel.value.set(1 / bw, 1 / bh);
  }

  public render(
    scene: THREE.Scene,
    camera: THREE.Camera,
    params: { time: number; blurStrength: number; overdrive: number; beat: number; hitFlash?: number; reducedMotion?: boolean }
  ): void {
    this.postMat.uniforms.uTime.value = params.time;
    this.postMat.uniforms.uBlurStrength.value = this.tier === 'low' ? 0 : params.blurStrength;
    this.postMat.uniforms.uOverdrive.value = params.overdrive;
    this.postMat.uniforms.uBeat.value = params.beat;
    this.postMat.uniforms.uHitFlash.value = params.hitFlash ?? 0;
    this.postMat.uniforms.uReducedMotion.value = params.reducedMotion ? 1.0 : 0.0;

    // Fast direct path on Low tier or auto-DRS fallback skips offscreen FBOs for max mobile FPS
    if (this.tier === 'low' || this.directFallback) {
      this.renderer.setRenderTarget(null);
      this.renderer.render(scene, camera);
      return;
    }

    // 1. Render main 3D scene to linear HDR buffer (or UnsignedByte fallback)
    this.renderer.setRenderTarget(this.sceneRT);
    this.renderer.render(scene, camera);

    // 2. Selective bright-pass bloom into quarter-res buffer
    this.renderer.setRenderTarget(this.bloomRT);
    this.renderer.render(this.bloomScene, this.orthoCam);

    // 3. Final composite pass (Bloom + Motion Blur + ACES Filmic + sRGB)
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.orthoCam);
  }

  public dispose(): void {
    this.sceneRT.dispose();
    this.bloomRT.dispose();
    this.bloomQuad.geometry.dispose();
    this.postQuad.geometry.dispose();
    this.bloomMat.dispose();
    this.postMat.dispose();
  }
}
