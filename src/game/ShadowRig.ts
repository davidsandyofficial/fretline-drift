import * as THREE from 'three';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import type { QualityTier } from '../types';

/**
 * Cascaded Shadow Maps (CSM) manager.
 * Uses 2 sharp cascades on Ultra tier (near-field pick/rails + far-field chord gates),
 * with automatic graceful fallback to single PCFSoftShadowMap on Balanced/Low tiers.
 */
export class ShadowRig {
  private csm: CSM | null = null;
  private singleLight: THREE.DirectionalLight | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private lightDir = new THREE.Vector3(-0.22, -0.78, 0.58).normalize();
  private currentColor = 0xffb56e;

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, tier: QualityTier) {
    this.scene = scene;
    this.camera = camera;
    this.applyTier(tier);
  }

  public applyTier(tier: QualityTier): void {
    this.dispose();

    if (tier === 'ultra') {
      try {
        this.csm = new CSM({
          maxFar: 90,
          cascades: 2,
          mode: 'practical',
          parent: this.scene,
          shadowMapSize: 1024,
          lightDirection: this.lightDir.clone(),
          camera: this.camera,
          lightIntensity: 2.15,
          lightNear: 1,
          lightFar: 110,
          shadowBias: -0.0005,
        });
        for (const l of this.csm.lights) {
          l.color.setHex(this.currentColor);
        }
        return;
      } catch {
        this.csm = null;
      }
    }

    const light = new THREE.DirectionalLight(this.currentColor, 2.35);
    light.position.set(6, 22, -38);
    light.castShadow = tier !== 'low';
    const mapSize = tier === 'low' ? 512 : 1024;
    light.shadow.mapSize.set(mapSize, mapSize);
    light.shadow.camera.near = 2;
    light.shadow.camera.far = 96;
    const d = 14;
    light.shadow.camera.left = -d;
    light.shadow.camera.right = d;
    light.shadow.camera.top = d;
    light.shadow.camera.bottom = -d;
    light.shadow.bias = -0.0008;
    light.shadow.radius = 2.6;
    this.scene.add(light);
    this.singleLight = light;
  }

  public setColor(hex: number): void {
    this.currentColor = hex;
    if (this.csm) {
      for (const l of this.csm.lights) {
        l.color.setHex(hex);
      }
    }
    if (this.singleLight) {
      this.singleLight.color.setHex(hex);
    }
  }

  public update(): void {
    if (this.csm) {
      this.csm.update();
    }
  }

  public dispose(): void {
    if (this.csm) {
      this.csm.remove();
      this.csm.dispose();
      this.csm = null;
    }
    if (this.singleLight) {
      this.scene.remove(this.singleLight);
      this.singleLight = null;
    }
  }
}
