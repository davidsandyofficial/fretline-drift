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

/**
 * Abstracted render & post-processing pipeline adapter.
 * Manages:
 * - Technique 1: Selective half-res bloom pass (bright emissive strings/chord gates/pick edge)
 * - Technique 5: Screen-space AO & SSR reflection approximation (Balanced/Ultra tiers)
 * - Technique 11: Radial directional speed motion blur
 * - Technique 12: Film color grade (split tone, vignette, contrast, film grain)
 *
 * Ready for an optional WebGPU node-based RenderPipeline backend swap in the future.
 */
export class RenderPipeline {
  private renderer: THREE.WebGLRenderer;
  private sceneRT: THREE.WebGLRenderTarget;
  private bloomRT: THREE.WebGLRenderTarget;
  private bloomScene: THREE.Scene;
  private postScene: THREE.Scene;
  private orthoCam: THREE.OrthographicCamera;
  private bloomMat: THREE.ShaderMaterial;
  private postMat: THREE.ShaderMaterial;
  private tier: QualityTier = 'balanced';
  public readonly capabilities: BackendCapabilities;

  constructor(renderer: THREE.WebGLRenderer, width: number, height: number) {
    this.renderer = renderer;
    this.capabilities = detectBackendCapabilities();
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    const rw = Math.max(1, Math.floor(width * pr));
    const rh = Math.max(1, Math.floor(height * pr));

    this.sceneRT = new THREE.WebGLRenderTarget(rw, rh, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: THREE.HalfFloatType,
    });

    // Quarter-res target for ultra-fast selective bloom on mobile & desktop
    this.bloomRT = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(rw * 0.35)),
      Math.max(1, Math.floor(rh * 0.35)),
      {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        type: THREE.HalfFloatType,
      }
    );

    this.orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    // Pass A: Selective Bloom Extraction + Soft Separable-Style Kernel Blur
    this.bloomScene = new THREE.Scene();
    this.bloomMat = new THREE.ShaderMaterial({
      vertexShader: POST_VERTEX_SHADER,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uTexel;
        uniform float uThreshold;
        varying vec2 vUv;

        vec3 extractBright(vec2 uv) {
          vec3 c = texture2D(tDiffuse, uv).rgb;
          float lum = dot(c, vec3(0.299, 0.587, 0.114));
          float mask = smoothstep(uThreshold, uThreshold + 0.38, lum);
          return c * mask;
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
        uTexel: { value: new THREE.Vector2(1 / Math.max(1, rw * 0.35), 1 / Math.max(1, rh * 0.35)) },
        uThreshold: { value: 0.72 },
      },
    });
    this.bloomScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.bloomMat));

    // Pass B: Final Composite (Selective Bloom + SSAO/SSR + Motion Blur + Film Color Grade)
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
        uBloomStrength: { value: 0.52 },
        uSsaoStrength: { value: 0.35 },
        uSsrStrength: { value: 0.25 },
        uOverdrive: { value: 0 },
        uBeat: { value: 0 },
      },
    });
    this.postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.postMat));
  }

  public setTier(tier: QualityTier): void {
    this.tier = tier;
    this.postMat.uniforms.uBloomStrength.value =
      tier === 'ultra' ? 0.68 : tier === 'balanced' ? 0.48 : 0.0;
    this.postMat.uniforms.uSsaoStrength.value =
      tier === 'ultra' ? 0.46 : tier === 'balanced' ? 0.22 : 0.0;
    this.postMat.uniforms.uSsrStrength.value =
      tier === 'ultra' ? 0.38 : tier === 'balanced' ? 0.16 : 0.0;
  }

  public resize(width: number, height: number): void {
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    const rw = Math.max(1, Math.floor(width * pr));
    const rh = Math.max(1, Math.floor(height * pr));
    this.sceneRT.setSize(rw, rh);
    const bw = Math.max(1, Math.floor(rw * 0.35));
    const bh = Math.max(1, Math.floor(rh * 0.35));
    this.bloomRT.setSize(bw, bh);
    this.bloomMat.uniforms.uTexel.value.set(1 / bw, 1 / bh);
  }

  public render(
    scene: THREE.Scene,
    camera: THREE.Camera,
    params: { time: number; blurStrength: number; overdrive: number; beat: number }
  ): void {
    this.postMat.uniforms.uTime.value = params.time;
    this.postMat.uniforms.uBlurStrength.value = this.tier === 'low' ? 0 : params.blurStrength;
    this.postMat.uniforms.uOverdrive.value = params.overdrive;
    this.postMat.uniforms.uBeat.value = params.beat;

    // Fast direct path on Low tier skips offscreen render targets for max mobile FPS
    if (this.tier === 'low') {
      this.renderer.setRenderTarget(null);
      this.renderer.render(scene, camera);
      return;
    }

    // 1. Render main 3D scene to HDR HalfFloat buffer
    this.renderer.setRenderTarget(this.sceneRT);
    this.renderer.render(scene, camera);

    // 2. Selective bright-pass bloom into quarter-res buffer
    this.renderer.setRenderTarget(this.bloomRT);
    this.renderer.render(this.bloomScene, this.orthoCam);

    // 3. Final composite pass (Bloom + SSAO/SSR approx + Motion Blur + Film Grade)
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.orthoCam);
  }

  public dispose(): void {
    this.sceneRT.dispose();
    this.bloomRT.dispose();
  }
}
