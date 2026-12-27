import * as THREE from 'three';

interface PropPair {
  lod: THREE.LOD;
  z: number;
}

/**
 * Technique 3: THREE.LOD-managed floating canyon pillars & harmonic gateway arches.
 * High detail near camera, simplified mid-distance, minimal silhouette far away.
 */
export class SceneryLOD {
  private group = new THREE.Group();
  private props: PropPair[] = [];
  private count = 12;
  private spacing = 18;
  private materials: THREE.Material[] = [];
  private geometries: THREE.BufferGeometry[] = [];

  constructor(scene: THREE.Scene, atlasTex: THREE.Texture) {
    const pillarMat = new THREE.MeshStandardMaterial({
      map: atlasTex,
      color: 0x3b3552,
      roughness: 0.72,
      metalness: 0.35,
    });
    const capMat = new THREE.MeshStandardMaterial({
      color: 0xf4a261,
      emissive: 0xf4a261,
      emissiveIntensity: 1.05,
      metalness: 0.6,
      roughness: 0.25,
    });
    const simpleMat = new THREE.MeshBasicMaterial({ color: 0x241f35 });
    this.materials.push(pillarMat, capMat, simpleMat);

    // Level 0 (near): beveled column + glowing harmonic inlay cap + arch brace
    const hiGeo = new THREE.CylinderGeometry(0.42, 0.58, 12, 8);
    const capGeo = new THREE.BoxGeometry(1.15, 0.32, 1.15);
    // Level 1 (mid): 4-sided low-poly prism
    const midGeo = new THREE.CylinderGeometry(0.45, 0.6, 12, 4);
    // Level 2 (far): minimal box silhouette
    const lowGeo = new THREE.BoxGeometry(0.85, 12, 0.85);
    this.geometries.push(hiGeo, capGeo, midGeo, lowGeo);

    for (let i = 0; i < this.count; i++) {
      const z = -i * this.spacing - 6;
      for (const side of [-1, 1]) {
        const lod = new THREE.LOD();

        // LOD 0: detailed near prop
        const hiGroup = new THREE.Group();
        const col = new THREE.Mesh(hiGeo, pillarMat);
        col.castShadow = true;
        col.receiveShadow = true;
        const cap = new THREE.Mesh(capGeo, capMat);
        cap.position.y = 6.1;
        hiGroup.add(col, cap);
        lod.addLevel(hiGroup, 0);

        // LOD 1: mid-distance simplified column
        const midMesh = new THREE.Mesh(midGeo, pillarMat);
        lod.addLevel(midMesh, 42);

        // LOD 2: distant silhouette
        const lowMesh = new THREE.Mesh(lowGeo, simpleMat);
        lod.addLevel(lowMesh, 88);

        lod.position.set(side * 6.4, -3.2, z);
        this.group.add(lod);
        this.props.push({ lod, z });
      }
    }

    scene.add(this.group);
  }

  public update(dt: number, speed: number, overdrive: number, camera: THREE.Camera): void {
    const capMat = this.materials[1] as THREE.MeshStandardMaterial;
    capMat.emissive.setHex(overdrive > 0.4 ? 0x38d9c0 : 0xf4a261);
    capMat.emissiveIntensity = 0.85 + overdrive * 0.9;

    const maxBehind = 16;
    const resetDist = -(this.count * this.spacing - maxBehind);
    for (const p of this.props) {
      p.z += speed * dt * 0.92;
      if (p.z > maxBehind) {
        p.z += resetDist;
      }
      p.lod.position.z = p.z;
      p.lod.update(camera);
    }
  }

  public dispose(): void {
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
  }
}
