import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

interface Shard {
  body: RAPIER.RigidBody;
  color: THREE.Color;
  scale: number;
  life: number;
  maxLife: number;
}

/**
 * Rapier WASM physics manager using a single InstancedMesh for
 * dynamic bouncing shards — keeping total shard rendering at 1 draw call.
 */
export class PhysicsShards {
  private world: RAPIER.World | null = null;
  private shards: Shard[] = [];
  private maxShards = 64;
  private scene: THREE.Scene;
  private instancedMesh: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  private zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  private initialized = false;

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
      this.instancedMesh.setMatrixAt(i, this.zeroMatrix);
      this.instancedMesh.setColorAt(i, new THREE.Color(0xf4a261));
    }
    this.instancedMesh.instanceMatrix.needsUpdate = true;
    if (this.instancedMesh.instanceColor) {
      this.instancedMesh.instanceColor.needsUpdate = true;
    }

    this.scene.add(this.instancedMesh);
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: -19.6, z: 0 });

    // Static highway deck collider so shattered shards bounce across the 6 strings
    const deckDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.35, -18);
    const deckBody = this.world.createRigidBody(deckDesc);
    const deckCollider = RAPIER.ColliderDesc.cuboid(5.4, 0.22, 42)
      .setRestitution(0.62)
      .setFriction(0.32);
    this.world.createCollider(deckCollider, deckBody);

    this.initialized = true;
  }

  public spawnBurst(
    origin: THREE.Vector3,
    colorHex: number,
    count: number,
    intensity = 1.0
  ): void {
    if (!this.world) return;

    for (let i = 0; i < count; i++) {
      if (this.shards.length >= this.maxShards) {
        const oldest = this.shards.shift();
        if (oldest) {
          this.world.removeRigidBody(oldest.body);
        }
      }

      const angle = Math.random() * Math.PI * 2;
      const spread = (1.6 + Math.random() * 4.4) * intensity;
      const vx = Math.cos(angle) * spread;
      const vy = (3.4 + Math.random() * 5.8) * intensity;
      const vz = Math.sin(angle) * spread - (2.0 + Math.random() * 4.0) * intensity;

      const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(
          origin.x + (Math.random() - 0.5) * 0.35,
          origin.y + 0.15 + Math.random() * 0.2,
          origin.z + (Math.random() - 0.5) * 0.35
        )
        .setLinvel(vx, vy, vz)
        .setAngvel({
          x: (Math.random() - 0.5) * 14,
          y: (Math.random() - 0.5) * 14,
          z: (Math.random() - 0.5) * 14,
        });

      const body = this.world.createRigidBody(bodyDesc);
      const colliderDesc = RAPIER.ColliderDesc.ball(0.11)
        .setRestitution(0.68)
        .setFriction(0.28)
        .setDensity(1.2);
      this.world.createCollider(colliderDesc, body);

      this.shards.push({
        body,
        color: new THREE.Color(colorHex),
        scale: 0.72 + Math.random() * 1.15,
        life: 0,
        maxLife: 1.05 + Math.random() * 0.65,
      });
    }
  }

  public step(dt: number): void {
    if (!this.world) return;
    this.world.timestep = Math.min(dt, 1 / 30);
    this.world.step();

    for (let i = this.shards.length - 1; i >= 0; i--) {
      const s = this.shards[i];
      s.life += dt;
      if (s.life >= s.maxLife) {
        this.world.removeRigidBody(s.body);
        this.shards.splice(i, 1);
      }
    }

    for (let i = 0; i < this.maxShards; i++) {
      if (i < this.shards.length) {
        const s = this.shards[i];
        const t = s.body.translation();
        const r = s.body.rotation();
        const remain = 1 - s.life / s.maxLife;
        const sc = s.scale * Math.min(1, remain * 2.2);

        this.dummy.position.set(t.x, t.y, t.z);
        this.dummy.quaternion.set(r.x, r.y, r.z, r.w);
        this.dummy.scale.set(sc, sc * 0.72, sc * 1.32);
        this.dummy.updateMatrix();
        this.instancedMesh.setMatrixAt(i, this.dummy.matrix);
        this.instancedMesh.setColorAt(i, s.color);
      } else {
        this.instancedMesh.setMatrixAt(i, this.zeroMatrix);
      }
    }

    this.instancedMesh.instanceMatrix.needsUpdate = true;
    if (this.instancedMesh.instanceColor) {
      this.instancedMesh.instanceColor.needsUpdate = true;
    }
  }

  public clear(): void {
    if (this.world) {
      for (const s of this.shards) {
        this.world.removeRigidBody(s.body);
      }
    }
    this.shards = [];
    for (let i = 0; i < this.maxShards; i++) {
      this.instancedMesh.setMatrixAt(i, this.zeroMatrix);
    }
    this.instancedMesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.clear();
    this.scene.remove(this.instancedMesh);
    this.instancedMesh.geometry.dispose();
    (this.instancedMesh.material as THREE.Material).dispose();
  }
}
