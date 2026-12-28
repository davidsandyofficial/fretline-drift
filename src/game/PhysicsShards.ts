import * as THREE from 'three';

interface KinematicShard {
  active: boolean;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  avx: number;
  avy: number;
  avz: number;
  scale: number;
  life: number;
  maxLife: number;
  color: THREE.Color;
}

const GRAVITY = -19.6;
const DECK_Y = -0.12;
const DECK_HALF_W = 5.4;
const DECK_MIN_Z = -60;
const DECK_MAX_Z = 24;

/**
 * Lightweight zero-GC pooled InstancedMesh kinematic shard system.
 * Replaces Rapier WASM (~2 MB) with instant boot, 1 draw call, and deck bounce physics.
 */
export class PhysicsShards {
  private pool: KinematicShard[] = [];
  private cursor = 0;
  private maxShards = 64;
  private scene: THREE.Scene;
  private instancedMesh: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  private zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    const geo = new THREE.OctahedronGeometry(0.16, 0);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x332211,
      emissiveIntensity: 0.75,
      metalness: 0.45,
      roughness: 0.24,
    });

    this.instancedMesh = new THREE.InstancedMesh(geo, mat, this.maxShards);
    this.instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instancedMesh.frustumCulled = false;

    for (let i = 0; i < this.maxShards; i++) {
      this.pool.push({
        active: false,
        px: 0,
        py: -10,
        pz: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        avx: 0,
        avy: 0,
        avz: 0,
        scale: 1,
        life: 0,
        maxLife: 1,
        color: new THREE.Color(0xf4a261),
      });
      this.instancedMesh.setMatrixAt(i, this.zeroMatrix);
      this.instancedMesh.setColorAt(i, this.pool[i].color);
    }
    this.instancedMesh.instanceMatrix.needsUpdate = true;
    if (this.instancedMesh.instanceColor) {
      this.instancedMesh.instanceColor.needsUpdate = true;
    }

    this.scene.add(this.instancedMesh);
  }

  public init(): Promise<void> {
    return Promise.resolve();
  }

  public spawnBurst(
    origin: THREE.Vector3,
    colorHex: number,
    count: number,
    intensity = 1.0
  ): void {
    for (let i = 0; i < count; i++) {
      const s = this.pool[this.cursor];
      this.cursor = (this.cursor + 1) % this.maxShards;

      const angle = Math.random() * Math.PI * 2;
      const spread = (1.6 + Math.random() * 4.4) * intensity;

      s.active = true;
      s.px = origin.x + (Math.random() - 0.5) * 0.35;
      s.py = origin.y + 0.15 + Math.random() * 0.2;
      s.pz = origin.z + (Math.random() - 0.5) * 0.35;
      s.vx = Math.cos(angle) * spread;
      s.vy = (3.4 + Math.random() * 5.8) * intensity;
      s.vz = Math.sin(angle) * spread - (2.0 + Math.random() * 4.0) * intensity;
      s.rx = Math.random() * Math.PI;
      s.ry = Math.random() * Math.PI;
      s.rz = Math.random() * Math.PI;
      s.avx = (Math.random() - 0.5) * 14;
      s.avy = (Math.random() - 0.5) * 14;
      s.avz = (Math.random() - 0.5) * 14;
      s.scale = 0.72 + Math.random() * 1.15;
      s.life = 0;
      s.maxLife = 1.05 + Math.random() * 0.65;
      s.color.setHex(colorHex);
    }
  }

  public step(dt: number): void {
    const clampedDt = Math.min(dt, 1 / 24);
    let anyActive = false;

    for (let i = 0; i < this.maxShards; i++) {
      const s = this.pool[i];
      if (!s.active) {
        this.instancedMesh.setMatrixAt(i, this.zeroMatrix);
        continue;
      }

      s.life += clampedDt;
      if (s.life >= s.maxLife) {
        s.active = false;
        this.instancedMesh.setMatrixAt(i, this.zeroMatrix);
        continue;
      }

      anyActive = true;
      s.vy += GRAVITY * clampedDt;
      s.px += s.vx * clampedDt;
      s.py += s.vy * clampedDt;
      s.pz += s.vz * clampedDt;

      // Bounce off the floating 6-string highway deck
      if (
        s.py < DECK_Y &&
        Math.abs(s.px) <= DECK_HALF_W &&
        s.pz >= DECK_MIN_Z &&
        s.pz <= DECK_MAX_Z
      ) {
        s.py = DECK_Y;
        if (Math.abs(s.vy) > 0.35) {
          s.vy = -s.vy * 0.62;
        } else {
          s.vy = 0;
        }
        s.vx *= 0.8;
        s.vz *= 0.8;
        s.avx *= 0.85;
        s.avy *= 0.85;
        s.avz *= 0.85;
      }

      s.rx += s.avx * clampedDt;
      s.ry += s.avy * clampedDt;
      s.rz += s.avz * clampedDt;

      const remain = 1 - s.life / s.maxLife;
      const sc = s.scale * Math.min(1, remain * 2.2);

      this.dummy.position.set(s.px, s.py, s.pz);
      this.dummy.rotation.set(s.rx, s.ry, s.rz);
      this.dummy.scale.set(sc, sc * 0.72, sc * 1.32);
      this.dummy.updateMatrix();
      this.instancedMesh.setMatrixAt(i, this.dummy.matrix);
      this.instancedMesh.setColorAt(i, s.color);
    }

    this.instancedMesh.instanceMatrix.needsUpdate = true;
    if (anyActive && this.instancedMesh.instanceColor) {
      this.instancedMesh.instanceColor.needsUpdate = true;
    }
  }

  public clear(): void {
    for (let i = 0; i < this.maxShards; i++) {
      this.pool[i].active = false;
      this.instancedMesh.setMatrixAt(i, this.zeroMatrix);
    }
    this.cursor = 0;
    this.instancedMesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.clear();
    this.scene.remove(this.instancedMesh);
    this.instancedMesh.geometry.dispose();
    (this.instancedMesh.material as THREE.Material).dispose();
  }
}
