import * as THREE from 'three';
import { AudioEngine } from '../audio/AudioEngine';
import { APP_CONFIG } from '../config';
import { CANYON_FRAGMENT_SHADER, CANYON_VERTEX_SHADER } from '../shaders/canyonShader';
import { HIGHWAY_FRAGMENT_SHADER, HIGHWAY_VERTEX_SHADER } from '../shaders/highwayShader';
import { LAKE_FRAGMENT_SHADER, LAKE_VERTEX_SHADER } from '../shaders/lakeShader';
import { CLOUD_FRAGMENT_SHADER, CLOUD_VERTEX_SHADER } from '../shaders/cloudShader';
import { SKY_FRAGMENT_SHADER, SKY_VERTEX_SHADER } from '../shaders/skyShader';
import type { BpmTier, GamePhase, HudSnapshot, MusicalKey, MusicalMode, QualityTier, RunSettings, RunSummary } from '../types';
import { PhysicsShards } from './PhysicsShards';
import { createProceduralTextures, type ProceduralTextureSet } from './ProceduralTextures';
import { RenderPipeline } from './RenderPipeline';
import { SceneryLOD } from './SceneryLOD';
import { ShadowRig } from './ShadowRig';

type NoteKind = 'gem' | 'chord' | 'obstacle';

interface NoteEntity {
  id: number;
  kind: NoteKind;
  lane: number;
  z: number;
  mesh: THREE.Object3D;
  resolved: boolean;
  spinSpeed: number;
}

interface PulseRing {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
}

const LANE_WIDTH = 1.48;
const HIGHWAY_WIDTH = LANE_WIDTH * APP_CONFIG.laneCount; // 8.88
const HIGHWAY_LENGTH = 150;
const SPAWN_Z = -112;
const HIT_Z = 0;

function laneToX(lane: number): number {
  return (lane - (APP_CONFIG.laneCount - 1) / 2) * LANE_WIDTH;
}

function computeGrade(accuracy: number, score: number): 'S+' | 'S' | 'A' | 'B' | 'C' {
  if (accuracy >= 96 && score >= 14000) return 'S+';
  if (accuracy >= 90) return 'S';
  if (accuracy >= 80) return 'A';
  if (accuracy >= 65) return 'B';
  return 'C';
}

export class FretlineGame {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private audio = new AudioEngine();
  private shards: PhysicsShards;
  private textures: ProceduralTextureSet;

  // Abstracted WebGL2-default RenderPipeline (WebGPU-ready), CSM ShadowRig & LOD Scenery
  private pipeline!: RenderPipeline;
  private shadowRig!: ShadowRig;
  private sceneryLod!: SceneryLOD;
  private cloudMesh!: THREE.Mesh;
  private cloudMat!: THREE.ShaderMaterial;

  // Shader materials
  private skyMat!: THREE.ShaderMaterial;
  private canyonMat!: THREE.ShaderMaterial;
  private lakeMat!: THREE.ShaderMaterial;
  private highwayMat!: THREE.ShaderMaterial;
  private pbrDeckMat!: THREE.MeshStandardMaterial;

  // 3D objects
  private pickGroup!: THREE.Group;
  private pickRimMat!: THREE.MeshStandardMaterial;
  private pickSssMat!: THREE.MeshBasicMaterial;
  private pickBeamMat!: THREE.MeshBasicMaterial;
  private sunShaftMat!: THREE.MeshBasicMaterial;
  private impactLight!: THREE.PointLight;
  private impactLightIntensity = 0;
  private speedLines!: THREE.LineSegments;
  private speedLinePositions!: Float32Array;
  private speedLineCount = 54;
  private sparkPoints!: THREE.Points;
  private sparkPositions!: Float32Array;
  private sparkVelocities!: Float32Array;
  private sparkAges!: Float32Array;
  private sparkCount = 96;
  private stringMeshes: THREE.Mesh[] = [];
  private stringMaterials: THREE.MeshStandardMaterial[] = [];
  private stringEnergy = [0, 0, 0, 0, 0, 0];
  private trailMesh!: THREE.Mesh;
  private pulseRings: PulseRing[] = [];
  private notes: NoteEntity[] = [];
  private nextNoteId = 1;

  // Shared geometries
  private gemGeo = new THREE.OctahedronGeometry(0.46, 0);
  private chordGeo = new THREE.BoxGeometry(HIGHWAY_WIDTH * 0.92, 0.24, 0.42);
  private chordBeamGeo = new THREE.PlaneGeometry(HIGHWAY_WIDTH * 0.92, 8.5);
  private obstacleGeo = new THREE.ConeGeometry(0.56, 1.45, 4);
  private ringGeo = new THREE.RingGeometry(0.5, 0.72, 32);

  // Game state
  private phase: GamePhase = 'menu';
  private settings: RunSettings = { key: 'D', mode: 'Major', bpm: 118, quality: 'balanced' };
  private score = 0;
  private combo = 0;
  private maxCombo = 0;
  private hits = 0;
  private misses = 0;
  private dodges = 0;
  private overdriveCharge = 0;
  private overdriveActive = false;
  private overdriveTimer = 0;
  private runTime = 0;
  private beatTimer = 0;
  private beatIndex = 0;
  private beatPulse = 0;
  private scrollOffset = 0;

  // Player lane movement & juice state
  private targetLane = 2;
  private currentX = laneToX(2);
  private currentBank = 0;
  private pickBobPhase = 0;
  private pickScalePulse = 0;
  private strumCooldown = 0;
  private strumBufferTimer = 0;
  private reducedMotion = false;
  private trauma = 0;
  private hitstopTimer = 0;
  private fovSurge = 0;

  // Loop & callbacks
  private rafId = 0;
  private lastFrameTime = 0;
  private elapsedClock = 0;
  private disposed = false;
  private onHudUpdate: (snapshot: HudSnapshot) => void;
  private onRunComplete: (summary: RunSummary) => void;
  private hudEmitAccum = 0;
  private isMobile = false;

  // Pointer drag state
  private pointerDown = false;

  constructor(
    container: HTMLElement,
    onHudUpdate: (snapshot: HudSnapshot) => void,
    onRunComplete: (summary: RunSummary) => void
  ) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.onRunComplete = onRunComplete;
    this.isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
    this.settings.quality = this.isMobile ? 'balanced' : 'ultra';

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x161224, 0.008);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(62, w / h, 0.1, 360);
    this.camera.position.set(0, 4.4, 8.2);
    this.camera.lookAt(0, 0.3, -18);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    // Technique 6: Soft shadows (PCFSoftShadowMap sized smartly for mobile)
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'sml-game-canvas';
    container.appendChild(this.renderer.domElement);

    // Techniques 1–5: Procedural noise, normal, roughness, AO, HDRI sky PMREM env map
    this.textures = createProceduralTextures(this.renderer);
    this.scene.environment = this.textures.envMap;

    this.shards = new PhysicsShards(this.scene);
    void this.shards.init();

    this.setupLights();
    this.setupSky();
    this.setupVolumetricClouds();
    this.setupVolumetricSunShafts();
    this.setupCanyon();
    this.setupPlanarLake();
    this.setupHighway();
    this.setupStrings();
    this.sceneryLod = new SceneryLOD(this.scene, this.textures.atlasTex);
    this.setupGuitarPick();
    this.setupSparks();
    this.setupSpeedLines();
    this.pipeline = new RenderPipeline(this.renderer, w, h);
    this.pipeline.setTier(this.settings.quality);
    this.bindEvents();

    // Pre-warm shaders to prevent first-frame hitching
    this.renderer.compile(this.scene, this.camera);

    this.lastFrameTime = performance.now();
    this.emitHud();
    this.loop(this.lastFrameTime);
  }

  private setupLights(): void {
    const ambient = new THREE.HemisphereLight(0x8899d8, 0x261a2e, 0.65);
    this.scene.add(ambient);

    this.shadowRig = new ShadowRig(this.scene, this.camera, this.settings.quality);

    const rimLight = new THREE.PointLight(0x38d9c0, 3.2, 28);
    rimLight.position.set(0, 4.2, 4.8);
    this.scene.add(rimLight);

    this.impactLight = new THREE.PointLight(0xffe49e, 0, 22);
    this.impactLight.position.set(0, 1.5, 0);
    this.scene.add(this.impactLight);
  }

  private setupSky(): void {
    const skyGeo = new THREE.SphereGeometry(240, 32, 24);
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uBeat: { value: 0 },
        uOverdrive: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0, 0.14, -1.0) },
      },
    });
    const sky = new THREE.Mesh(skyGeo, this.skyMat);
    this.scene.add(sky);
  }

  // Overhead procedural volumetric twilight cloud deck (3-layer Balanced, 6-step raymarch Ultra)
  private setupVolumetricClouds(): void {
    const geo = new THREE.PlaneGeometry(240, 220, 1, 1);
    geo.rotateX(Math.PI / 2);
    geo.translate(0, 28, -96);
    this.cloudMat = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERTEX_SHADER,
      fragmentShader: CLOUD_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uBeat: { value: 0 },
        uOverdrive: { value: 0 },
        uSteps: { value: this.settings.quality === 'ultra' ? 6.0 : 3.0 },
      },
    });
    this.cloudMesh = new THREE.Mesh(geo, this.cloudMat);
    this.cloudMesh.visible = this.settings.quality !== 'low';
    this.scene.add(this.cloudMesh);
  }

  // Technique 10: Soft additive horizon volumetric light shafts
  private setupVolumetricSunShafts(): void {
    this.sunShaftMat = new THREE.MeshBasicMaterial({
      color: 0xffb36e,
      transparent: true,
      opacity: 0.085,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const shaftGeo = new THREE.ConeGeometry(16, 85, 16, 1, true);
    for (let i = -1; i <= 1; i++) {
      const cone = new THREE.Mesh(shaftGeo, this.sunShaftMat);
      cone.position.set(i * 18, 12, -118);
      cone.rotation.z = i * 0.24;
      cone.rotation.x = 0.18;
      this.scene.add(cone);
    }
  }

  private setupCanyon(): void {
    const geo = new THREE.PlaneGeometry(140, 220, 72, 84);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, -76);
    this.canyonMat = new THREE.ShaderMaterial({
      vertexShader: CANYON_VERTEX_SHADER,
      fragmentShader: CANYON_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uSpeed: { value: 26 },
        uBeat: { value: 0 },
        uOverdrive: { value: 0 },
      },
    });
    const canyon = new THREE.Mesh(geo, this.canyonMat);
    this.scene.add(canyon);
  }

  // Technique 7: Fresnel planar mirror lake beneath the floating 6-string highway
  private setupPlanarLake(): void {
    const geo = new THREE.PlaneGeometry(42, 220, 1, 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, -1.65, -76);
    this.lakeMat = new THREE.ShaderMaterial({
      vertexShader: LAKE_VERTEX_SHADER,
      fragmentShader: LAKE_FRAGMENT_SHADER,
      transparent: true,
      uniforms: {
        uTime: { value: 0 },
        uSpeed: { value: 26 },
        uBeat: { value: 0 },
        uOverdrive: { value: 0 },
        uStringEnergy: { value: [0, 0, 0, 0, 0, 0] },
      },
    });
    const lake = new THREE.Mesh(geo, this.lakeMat);
    this.scene.add(lake);
  }

  private setupHighway(): void {
    // Base PBR deck receiving soft shadows, procedural noise, normal, roughness, and AO maps
    const pbrGeo = new THREE.PlaneGeometry(HIGHWAY_WIDTH, HIGHWAY_LENGTH, 1, 1);
    pbrGeo.setAttribute('uv2', pbrGeo.attributes.uv);
    pbrGeo.rotateX(-Math.PI / 2);
    pbrGeo.translate(0, -0.16, -HIGHWAY_LENGTH / 2 + 12);

    this.pbrDeckMat = new THREE.MeshStandardMaterial({
      map: this.textures.deckAlbedo,
      normalMap: this.textures.deckNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: this.textures.deckRoughness,
      roughness: 0.92,
      metalness: 0.58,
      aoMap: this.textures.deckAO,
      aoMapIntensity: 0.85,
      lightMap: this.textures.deckLightmap,
      lightMapIntensity: 0.95,
      envMapIntensity: 1.15,
    });
    const pbrDeck = new THREE.Mesh(pbrGeo, this.pbrDeckMat);
    pbrDeck.receiveShadow = true;
    this.scene.add(pbrDeck);

    // Additive/transparent reactive harmonic fret & string energy shader overlay
    const overlayGeo = new THREE.PlaneGeometry(HIGHWAY_WIDTH, HIGHWAY_LENGTH, 1, 1);
    overlayGeo.rotateX(-Math.PI / 2);
    overlayGeo.translate(0, -0.135, -HIGHWAY_LENGTH / 2 + 12);

    this.highwayMat = new THREE.ShaderMaterial({
      vertexShader: HIGHWAY_VERTEX_SHADER,
      fragmentShader: HIGHWAY_FRAGMENT_SHADER,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uScroll: { value: 0 },
        uBeat: { value: 0 },
        uOverdrive: { value: 0 },
        uActiveLane: { value: 2 },
        uStringEnergy: { value: [0, 0, 0, 0, 0, 0] },
      },
    });
    const highwayOverlay = new THREE.Mesh(overlayGeo, this.highwayMat);
    this.scene.add(highwayOverlay);
  }

  private setupStrings(): void {
    const radii = [0.052, 0.045, 0.039, 0.033, 0.027, 0.022];
    for (let i = 0; i < APP_CONFIG.laneCount; i++) {
      const geo = new THREE.CylinderGeometry(radii[i], radii[i], HIGHWAY_LENGTH, 8);
      geo.rotateX(Math.PI / 2);
      const isBass = i < 3;
      const baseColor = isBass ? 0xf4a261 : 0x38d9c0;
      const mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        emissive: baseColor,
        emissiveIntensity: 0.42,
        metalness: 0.92,
        roughness: isBass ? 0.28 : 0.14,
        normalMap: isBass ? this.textures.stringNormal : null,
        normalScale: new THREE.Vector2(0.9, 0.9),
        envMapIntensity: 1.5,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(laneToX(i), -0.05, -HIGHWAY_LENGTH / 2 + 12);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.stringMeshes.push(mesh);
      this.stringMaterials.push(mat);
    }
  }

  private setupGuitarPick(): void {
    this.pickGroup = new THREE.Group();

    const shape = new THREE.Shape();
    shape.moveTo(0, -0.82);
    shape.bezierCurveTo(0.45, -0.25, 0.68, 0.35, 0.56, 0.65);
    shape.bezierCurveTo(0.42, 0.92, -0.42, 0.92, -0.56, 0.65);
    shape.bezierCurveTo(-0.68, 0.35, -0.45, -0.25, 0, -0.82);

    const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.045,
      bevelSize: 0.04,
      bevelSegments: 3,
    });
    extrudeGeo.center();
    extrudeGeo.rotateX(Math.PI / 2);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x161c2e,
      metalness: 0.76,
      roughness: 0.2,
      emissive: 0x261a30,
      emissiveIntensity: 0.55,
      envMapIntensity: 1.55,
    });
    const pickMesh = new THREE.Mesh(extrudeGeo, bodyMat);
    pickMesh.scale.set(1.12, 1, 1.15);
    pickMesh.castShadow = true;
    this.pickGroup.add(pickMesh);

    // Technique 8: Translucent subsurface-scattering outer edge halo on the pick craft
    this.pickSssMat = new THREE.MeshBasicMaterial({
      color: 0xffb36e,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sssHalo = new THREE.Mesh(extrudeGeo, this.pickSssMat);
    sssHalo.scale.set(1.22, 1.25, 1.24);
    this.pickGroup.add(sssHalo);

    const rimGeo = new THREE.EdgesGeometry(extrudeGeo, 18);
    const rimLineMat = new THREE.LineBasicMaterial({ color: 0xffe099 });
    const rimLines = new THREE.LineSegments(rimGeo, rimLineMat);
    rimLines.scale.set(1.13, 1.05, 1.16);
    this.pickGroup.add(rimLines);

    const inlayGeo = new THREE.OctahedronGeometry(0.18, 0);
    this.pickRimMat = new THREE.MeshStandardMaterial({
      color: 0xf4a261,
      emissive: 0xf4a261,
      emissiveIntensity: 1.55,
      metalness: 0.35,
      roughness: 0.16,
    });
    const inlay = new THREE.Mesh(inlayGeo, this.pickRimMat);
    inlay.position.set(0, 0.14, 0.05);
    inlay.scale.set(1, 0.45, 1.25);
    this.pickGroup.add(inlay);

    // Technique 10: Forward volumetric headlight beam cone projecting along strings
    const beamGeo = new THREE.ConeGeometry(2.6, 18, 18, 1, true);
    beamGeo.rotateX(Math.PI / 2);
    beamGeo.translate(0, 0.0, -9.6);
    this.pickBeamMat = new THREE.MeshBasicMaterial({
      color: 0xffe49e,
      transparent: true,
      opacity: 0.13,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const pickBeam = new THREE.Mesh(beamGeo, this.pickBeamMat);
    this.pickGroup.add(pickBeam);

    const trailGeo = new THREE.PlaneGeometry(0.68, 3.6);
    trailGeo.rotateX(-Math.PI / 2);
    const trailMat = new THREE.MeshBasicMaterial({
      color: 0xf4a261,
      transparent: true,
      opacity: 0.38,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.trailMesh = new THREE.Mesh(trailGeo, trailMat);
    this.trailMesh.position.set(0, -0.02, 2.2);
    this.pickGroup.add(this.trailMesh);

    this.pickGroup.position.set(this.currentX, 0.22, HIT_Z);
    this.scene.add(this.pickGroup);
  }

  // Technique 9: Continuous dynamic spark/light-dust spray kicked off beneath the pick craft
  private setupSparks(): void {
    this.sparkPositions = new Float32Array(this.sparkCount * 3);
    this.sparkVelocities = new Float32Array(this.sparkCount * 3);
    this.sparkAges = new Float32Array(this.sparkCount);
    for (let i = 0; i < this.sparkCount; i++) {
      this.sparkAges[i] = Math.random();
      this.respawnSpark(i, 0);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.sparkPositions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffe49e,
      size: 0.14,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkPoints = new THREE.Points(geo, mat);
    this.sparkPoints.frustumCulled = false;
    this.scene.add(this.sparkPoints);
  }

  private respawnSpark(i: number, xOrigin: number): void {
    const o = i * 3;
    this.sparkPositions[o] = xOrigin + (Math.random() - 0.5) * 0.55;
    this.sparkPositions[o + 1] = 0.04 + Math.random() * 0.18;
    this.sparkPositions[o + 2] = HIT_Z + 0.35 + (Math.random() - 0.5) * 0.35;
    this.sparkVelocities[o] = (Math.random() - 0.5) * 3.8;
    this.sparkVelocities[o + 1] = 0.8 + Math.random() * 2.8;
    this.sparkVelocities[o + 2] = 6.0 + Math.random() * 10.0;
    this.sparkAges[i] = 0;
  }

  private setupSpeedLines(): void {
    const positions = new Float32Array(this.speedLineCount * 6);
    for (let i = 0; i < this.speedLineCount; i++) {
      this.resetSpeedLine(positions, i, -Math.random() * 110);
    }
    this.speedLinePositions = positions;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const mat = new THREE.LineBasicMaterial({
      color: 0xffe49e,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.speedLines = new THREE.LineSegments(geo, mat);
    this.scene.add(this.speedLines);
  }

  private resetSpeedLine(arr: Float32Array, index: number, zStart: number): void {
    const side = Math.random() < 0.5 ? -1 : 1;
    const x = side * (6.2 + Math.random() * 16);
    const y = 0.8 + Math.random() * 9.5;
    const len = 3.2 + Math.random() * 6.5;
    const o = index * 6;
    arr[o] = x;
    arr[o + 1] = y;
    arr[o + 2] = zStart;
    arr[o + 3] = x;
    arr[o + 4] = y;
    arr[o + 5] = zStart + len;
  }

  private getScrollSpeed(): number {
    const bpmScale = this.settings.bpm / 118;
    return 32 * bpmScale + (this.overdriveActive ? 10 : 0);
  }

  private getMultiplier(): number {
    if (this.overdriveActive) return 8;
    if (this.combo >= 24) return 4;
    if (this.combo >= 10) return 2;
    return 1;
  }

  private addTrauma(amount: number): void {
    if (this.reducedMotion) return;
    this.trauma = Math.min(1.0, this.trauma + amount);
  }

  private flashImpact(x: number, colorHex: number, power: number): void {
    this.impactLight.position.set(x, 1.25, HIT_Z);
    this.impactLight.color.setHex(colorHex);
    this.impactLightIntensity = Math.max(this.impactLightIntensity, power);
  }

  public setSettings(key: MusicalKey, mode: MusicalMode, bpm: BpmTier, quality?: QualityTier): void {
    const nextQuality = quality ?? this.settings.quality;
    const qualityChanged = nextQuality !== this.settings.quality;
    this.settings = { key, mode, bpm, quality: nextQuality };
    this.audio.setSettings(key, mode, bpm);
    if (qualityChanged) {
      this.pipeline.setTier(nextQuality);
      this.shadowRig.applyTier(nextQuality);
      this.cloudMesh.visible = nextQuality !== 'low';
      this.cloudMat.uniforms.uSteps.value = nextQuality === 'ultra' ? 6.0 : 3.0;
    }
    this.emitHud();
  }

  public getRendererLabel(): string {
    return this.pipeline.capabilities.rendererLabel;
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    if (enabled) {
      this.trauma = 0;
      this.fovSurge = 0;
      this.hitstopTimer = 0;
    }
  }

  public startRun(): void {
    this.audio.unlock();
    this.audio.setSettings(this.settings.key, this.settings.mode, this.settings.bpm);
    this.audio.resetProgression();

    this.clearNotes();
    this.shards.clear();
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.hits = 0;
    this.misses = 0;
    this.dodges = 0;
    this.overdriveCharge = 0;
    this.overdriveActive = false;
    this.overdriveTimer = 0;
    this.runTime = 0;
    this.beatTimer = 0;
    this.beatIndex = 0;
    this.beatPulse = 0.8;
    this.hitstopTimer = 0;
    this.trauma = 0;
    this.targetLane = 2;
    this.phase = 'playing';

    this.audio.playChordStrum(false);
    this.spawnPulseRing(0xf4a261, 1.3);
    this.flashImpact(0, 0xf4a261, 5.0);
    this.emitHud();
  }

  public togglePause(): void {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.emitHud();
    } else if (this.phase === 'paused') {
      this.phase = 'playing';
      this.lastFrameTime = performance.now();
      this.emitHud();
    }
  }

  public returnToMenu(): void {
    this.clearNotes();
    this.shards.clear();
    this.phase = 'menu';
    this.overdriveActive = false;
    this.hitstopTimer = 0;
    this.trauma = 0;
    this.emitHud();
  }

  public toggleMute(): boolean {
    const next = !this.audio.isMuted();
    this.audio.setMuted(next);
    this.emitHud();
    return next;
  }

  public moveLane(delta: number): void {
    const prev = this.targetLane;
    this.targetLane = Math.max(0, Math.min(APP_CONFIG.laneCount - 1, this.targetLane + delta));
    if (prev !== this.targetLane) {
      this.stringEnergy[this.targetLane] = Math.max(this.stringEnergy[this.targetLane], 0.45);
      this.pickScalePulse = Math.max(this.pickScalePulse, 0.14);
    }
  }

  public setLane(lane: number): void {
    const clamped = Math.max(0, Math.min(APP_CONFIG.laneCount - 1, lane));
    if (clamped !== this.targetLane) {
      this.targetLane = clamped;
      this.stringEnergy[clamped] = Math.max(this.stringEnergy[clamped], 0.42);
      this.pickScalePulse = Math.max(this.pickScalePulse, 0.12);
    }
  }

  public triggerStrum(): void {
    if (this.phase !== 'playing') return;
    if (this.strumCooldown > 0) {
      this.strumBufferTimer = 0.13;
      return;
    }
    this.strumBufferTimer = 0;
    this.strumCooldown = 0.14;
    this.pickScalePulse = Math.max(this.pickScalePulse, 0.28);

    this.audio.unlock();
    const canActivateOverdrive = !this.overdriveActive && this.overdriveCharge >= 1.0;

    if (canActivateOverdrive) {
      this.overdriveActive = true;
      this.overdriveTimer = 8.0;
      this.overdriveCharge = 1.0;
      this.fovSurge = 13;
      this.addTrauma(0.62);
      if (!this.reducedMotion) this.hitstopTimer = 0.058;
      this.audio.playChordStrum(true);
      this.spawnPulseRing(0x38d9c0, 2.7);
      this.flashImpact(this.currentX, 0x38d9c0, 12.0);
      for (let i = 0; i < 6; i++) this.stringEnergy[i] = 1.0;
      this.shards.spawnBurst(new THREE.Vector3(this.currentX, 0.35, HIT_Z), 0x38d9c0, 16, 1.4);
    } else {
      this.spawnPulseRing(this.overdriveActive ? 0x38d9c0 : 0xffe099, 1.25);
      for (let i = 0; i < 6; i++) {
        this.stringEnergy[i] = Math.max(this.stringEnergy[i], 0.65);
      }
    }

    let hitAny = false;
    for (const note of this.notes) {
      if (note.resolved) continue;
      if (note.kind === 'chord' && note.z >= -4.8 && note.z <= 2.6) {
        this.resolveHit(note, true);
        hitAny = true;
      } else if (
        note.kind === 'gem' &&
        note.z >= -3.6 &&
        note.z <= 2.2 &&
        Math.abs(note.lane - this.targetLane) <= (this.overdriveActive ? 2 : 1)
      ) {
        this.resolveHit(note, false);
        hitAny = true;
      } else if (note.kind === 'obstacle' && this.overdriveActive && note.z >= -4.2 && note.z <= 2.2) {
        note.resolved = true;
        this.scene.remove(note.mesh);
        this.score += 180 * this.getMultiplier();
        this.shards.spawnBurst(note.mesh.position.clone(), 0x38d9c0, 10, 1.2);
        this.addTrauma(0.28);
        this.flashImpact(note.mesh.position.x, 0x38d9c0, 6.5);
        hitAny = true;
      }
    }

    if (!hitAny && !canActivateOverdrive) {
      this.audio.playGuitarPluck(this.targetLane, this.combo, this.overdriveActive);
    }
  }

  private spawnPulseRing(colorHex: number, scaleMult: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(this.currentX, 0.08, HIT_Z);
    mesh.scale.setScalar(scaleMult * 0.55);
    this.scene.add(mesh);
    this.pulseRings.push({ mesh, life: 0, maxLife: 0.48 });
  }

  private spawnBeatEntities(beatIdx: number): void {
    const barBeat = beatIdx % 4;
    if (barBeat === 0 && beatIdx >= 4 && beatIdx % 8 === 0) {
      this.spawnNote('chord', 2);
      return;
    }

    const pattern = [0, 2, 4, 3, 5, 2, 1, 4];
    const lane = pattern[(beatIdx + Math.floor(beatIdx / 8)) % pattern.length];
    this.spawnNote('gem', lane);

    if (beatIdx >= 6 && barBeat === 2) {
      const obsLane = (lane + 2 + (beatIdx % 2)) % APP_CONFIG.laneCount;
      if (Math.random() < 0.78) {
        this.spawnNote('obstacle', obsLane);
      } else {
        this.spawnNote('gem', obsLane);
      }
    } else if (barBeat === 3 && Math.random() < 0.45) {
      const obsLane = (lane + 3) % APP_CONFIG.laneCount;
      this.spawnNote('obstacle', obsLane);
    }
  }

  private spawnNote(kind: NoteKind, lane: number): void {
    let mesh: THREE.Object3D;
    if (kind === 'gem') {
      const col = lane < 3 ? 0xf4a261 : 0x38d9c0;
      const mat = new THREE.MeshStandardMaterial({
        color: col,
        emissive: col,
        emissiveIntensity: 1.18,
        metalness: 0.5,
        roughness: 0.16,
        envMapIntensity: 1.4,
      });
      const m = new THREE.Mesh(this.gemGeo, mat);
      m.castShadow = true;
      m.position.set(laneToX(lane), 0.42, SPAWN_Z);
      mesh = m;
    } else if (kind === 'chord') {
      const group = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffe49e,
        emissive: 0xf4a261,
        emissiveIntensity: 1.4,
        metalness: 0.55,
        roughness: 0.18,
        transparent: true,
        opacity: 0.94,
      });
      const bar = new THREE.Mesh(this.chordGeo, mat);
      bar.castShadow = true;
      group.add(bar);

      // Soft vertical volumetric light curtain rising from each Chord Gate
      const curtainMat = new THREE.MeshBasicMaterial({
        color: 0xffd180,
        transparent: true,
        opacity: 0.11,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const curtain = new THREE.Mesh(this.chordBeamGeo, curtainMat);
      curtain.position.y = 4.25;
      group.add(curtain);

      group.position.set(0, 0.32, SPAWN_Z);
      mesh = group;
    } else {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xf05d5e,
        emissive: 0xc92a3c,
        emissiveIntensity: 0.95,
        metalness: 0.38,
        roughness: 0.28,
      });
      const m = new THREE.Mesh(this.obstacleGeo, mat);
      m.castShadow = true;
      m.position.set(laneToX(lane), 0.55, SPAWN_Z);
      mesh = m;
    }

    this.scene.add(mesh);
    this.notes.push({
      id: this.nextNoteId++,
      kind,
      lane,
      z: SPAWN_Z,
      mesh,
      resolved: false,
      spinSpeed: 2.2 + Math.random() * 1.4,
    });
  }

  private resolveHit(note: NoteEntity, isChord: boolean): void {
    if (note.resolved) return;
    note.resolved = true;
    this.scene.remove(note.mesh);

    this.hits++;
    this.combo++;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;

    const mult = this.getMultiplier();
    const basePts = isChord ? 350 : 120;
    this.score += basePts * mult;
    this.pickScalePulse = Math.max(this.pickScalePulse, isChord ? 0.32 : 0.16);

    if (!this.overdriveActive) {
      this.overdriveCharge = Math.min(1, this.overdriveCharge + (isChord ? 0.14 : 0.065));
    }

    if (isChord) {
      this.audio.playChordStrum(this.overdriveActive);
      for (let i = 0; i < 6; i++) this.stringEnergy[i] = 1.0;
      this.shards.spawnBurst(note.mesh.position.clone(), 0xffe49e, 14, 1.3);
      this.spawnPulseRing(0xffe49e, 1.9);
      this.flashImpact(0, 0xffe49e, 9.5);
      this.fovSurge = Math.max(this.fovSurge, 5.2);
      this.addTrauma(0.36);
      if (!this.reducedMotion) this.hitstopTimer = Math.max(this.hitstopTimer, 0.042);
    } else {
      this.audio.playGuitarPluck(note.lane, this.combo, this.overdriveActive);
      this.stringEnergy[note.lane] = 1.0;
      const col = note.lane < 3 ? 0xf4a261 : 0x38d9c0;
      this.shards.spawnBurst(note.mesh.position.clone(), col, 8, 0.95);
      this.flashImpact(note.mesh.position.x, col, 4.2);
      this.addTrauma(0.11);
    }
  }

  private resolveMiss(note: NoteEntity, hitObstacle: boolean): void {
    if (note.resolved) return;
    note.resolved = true;
    this.scene.remove(note.mesh);

    this.misses++;
    this.combo = 0;
    this.audio.playMissThud();

    if (hitObstacle) {
      this.addTrauma(0.58);
      if (!this.reducedMotion) this.hitstopTimer = Math.max(this.hitstopTimer, 0.062);
      this.flashImpact(note.mesh.position.x, 0xf05d5e, 7.5);
      this.shards.spawnBurst(note.mesh.position.clone(), 0xf05d5e, 12, 1.18);
    } else {
      this.addTrauma(0.16);
    }
  }

  private finishRun(): void {
    this.phase = 'gameover';
    this.overdriveActive = false;
    this.hitstopTimer = 0;
    this.audio.playChordStrum(false);

    const total = this.hits + this.misses;
    const accuracy = total > 0 ? Math.round((this.hits / total) * 100) : 100;
    const grade = computeGrade(accuracy, this.score);

    this.emitHud();
    this.onRunComplete({
      score: this.score,
      maxCombo: this.maxCombo,
      accuracy,
      hits: this.hits,
      misses: this.misses,
      dodges: this.dodges,
      grade,
      key: this.settings.key,
      mode: this.settings.mode,
      bpm: this.settings.bpm,
    });
  }

  private clearNotes(): void {
    for (const n of this.notes) {
      this.scene.remove(n.mesh);
    }
    this.notes = [];
  }

  private update(rawDt: number): void {
    let dt = rawDt;
    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - rawDt);
      dt = rawDt * 0.12;
    }

    this.elapsedClock += dt;
    const speed = this.getScrollSpeed();

    // Scroll procedural PBR deck textures (noise, normal, roughness, AO) in sync with highway speed
    const texScroll = (speed / HIGHWAY_LENGTH) * 8 * dt;
    this.textures.deckAlbedo.offset.y -= texScroll;
    this.textures.deckNormal.offset.y -= texScroll;
    this.textures.deckRoughness.offset.y -= texScroll;
    this.textures.deckAO.offset.y -= texScroll;

    this.scrollOffset += (speed / HIGHWAY_LENGTH) * 14 * dt;
    this.beatPulse = Math.max(0, this.beatPulse - rawDt * 3.1);
    this.strumCooldown = Math.max(0, this.strumCooldown - rawDt);
    if (this.strumBufferTimer > 0) {
      this.strumBufferTimer = Math.max(0, this.strumBufferTimer - rawDt);
      if (this.strumCooldown <= 0 && this.phase === 'playing') {
        this.triggerStrum();
      }
    }
    this.fovSurge = Math.max(0, this.fovSurge - rawDt * 16);
    this.trauma = Math.max(0, this.trauma - rawDt * 1.9);
    this.pickScalePulse = Math.max(0, this.pickScalePulse - rawDt * 2.8);
    this.impactLightIntensity = Math.max(0, this.impactLightIntensity - rawDt * 26);
    this.impactLight.intensity = this.impactLightIntensity;

    const targetX = laneToX(this.targetLane);
    const dx = targetX - this.currentX;
    this.currentX += dx * Math.min(1, rawDt * 18);
    const desiredBank = THREE.MathUtils.clamp(-dx * 0.24, -0.45, 0.45);
    this.currentBank += (desiredBank - this.currentBank) * Math.min(1, rawDt * 14);

    this.pickBobPhase += rawDt * (this.phase === 'playing' ? 6.5 : 2.6);
    const bob = Math.sin(this.pickBobPhase) * 0.06;
    this.pickGroup.position.set(this.currentX, 0.24 + bob, HIT_Z);
    this.pickGroup.rotation.z = this.currentBank;
    this.pickGroup.rotation.x = this.overdriveActive ? -0.1 : -0.04;
    const stretch = 1 + this.pickScalePulse;
    const squash = 1 - this.pickScalePulse * 0.35;
    this.pickGroup.scale.set(stretch, squash, stretch);

    const accentHex = this.overdriveActive ? 0x38d9c0 : 0xf4a261;
    this.pickRimMat.color.setHex(accentHex);
    this.pickRimMat.emissive.setHex(accentHex);
    this.pickSssMat.color.setHex(accentHex);
    this.pickSssMat.opacity = this.overdriveActive ? 0.38 : 0.2 + this.beatPulse * 0.1;
    this.pickBeamMat.color.setHex(this.overdriveActive ? 0x38d9c0 : 0xffe49e);
    this.pickBeamMat.opacity = this.overdriveActive ? 0.22 : 0.11 + this.beatPulse * 0.04;
    this.sunShaftMat.color.setHex(this.overdriveActive ? 0x38d9c0 : 0xffb36e);
    this.sunShaftMat.opacity = this.overdriveActive ? 0.12 : 0.075 + this.beatPulse * 0.03;

    (this.trailMesh.material as THREE.MeshBasicMaterial).color.setHex(accentHex);
    (this.trailMesh.material as THREE.MeshBasicMaterial).opacity =
      this.overdriveActive ? 0.56 : 0.3 + this.beatPulse * 0.12;

    // Update dynamic sparks kicked off beneath pick craft
    const spMat = this.sparkPoints.material as THREE.PointsMaterial;
    spMat.color.setHex(accentHex);
    for (let i = 0; i < this.sparkCount; i++) {
      this.sparkAges[i] += rawDt * (this.overdriveActive ? 2.4 : 1.7);
      if (this.sparkAges[i] >= 1.0) {
        this.respawnSpark(i, this.currentX);
      } else {
        const o = i * 3;
        this.sparkPositions[o] += this.sparkVelocities[o] * rawDt;
        this.sparkPositions[o + 1] += this.sparkVelocities[o + 1] * rawDt;
        this.sparkPositions[o + 2] += this.sparkVelocities[o + 2] * rawDt;
        this.sparkVelocities[o + 1] -= 9.5 * rawDt;
        if (this.sparkPositions[o + 1] < -0.05) {
          this.sparkPositions[o + 1] = -0.05;
          this.sparkVelocities[o + 1] *= -0.45;
        }
      }
    }
    (this.sparkPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // Update slipstream speed lines
    const lineMat = this.speedLines.material as THREE.LineBasicMaterial;
    lineMat.color.setHex(this.overdriveActive ? 0x38d9c0 : 0xffe49e);
    lineMat.opacity = this.reducedMotion ? 0 : (this.phase === 'playing' ? (this.overdriveActive ? 0.52 : 0.18 + Math.min(0.24, this.combo * 0.008)) : 0.1);
    const lineSpeed = speed * (this.overdriveActive ? 1.8 : 1.15);
    for (let i = 0; i < this.speedLineCount; i++) {
      const o = i * 6;
      this.speedLinePositions[o + 2] += lineSpeed * dt;
      this.speedLinePositions[o + 5] += lineSpeed * dt;
      if (this.speedLinePositions[o + 2] > 14) {
        this.resetSpeedLine(this.speedLinePositions, i, -110 - Math.random() * 20);
      }
    }
    (this.speedLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // Vibrate metallic PBR guitar strings
    for (let i = 0; i < 6; i++) {
      this.stringEnergy[i] = Math.max(0, this.stringEnergy[i] - rawDt * 2.4);
      const vib = Math.sin(this.elapsedClock * 75 + i * 2.1) * 0.055 * this.stringEnergy[i];
      this.stringMeshes[i].position.x = laneToX(i) + vib;
      const mat = this.stringMaterials[i];
      mat.emissiveIntensity = 0.32 + this.stringEnergy[i] * 1.4;
      if (this.stringEnergy[i] > 0.35) {
        mat.emissive.setHex(0xffe8a3);
      } else {
        mat.emissive.setHex(i < 3 ? 0xf4a261 : 0x38d9c0);
      }
    }

    // Update pulse rings
    for (let i = this.pulseRings.length - 1; i >= 0; i--) {
      const p = this.pulseRings[i];
      p.life += rawDt;
      if (p.life >= p.maxLife) {
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.pulseRings.splice(i, 1);
        continue;
      }
      const prog = p.life / p.maxLife;
      p.mesh.scale.setScalar(0.7 + prog * 9.5);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - prog) * 0.85;
    }

    if (this.phase === 'playing') {
      this.runTime += dt;
      if (this.runTime >= APP_CONFIG.runDurationSeconds) {
        this.finishRun();
        return;
      }

      if (this.overdriveActive) {
        this.overdriveTimer -= dt;
        this.overdriveCharge = Math.max(0, this.overdriveTimer / 8.0);
        if (this.overdriveTimer <= 0) {
          this.overdriveActive = false;
          this.overdriveCharge = 0;
        }
      }

      const beatDuration = 60 / this.settings.bpm;
      this.beatTimer += dt;
      if (this.beatTimer >= beatDuration) {
        this.beatTimer -= beatDuration;
        this.beatPulse = 1.0;
        this.audio.triggerBeat(this.beatIndex, this.overdriveActive);
        if (this.runTime < APP_CONFIG.runDurationSeconds - 2.6) {
          this.spawnBeatEntities(this.beatIndex);
        }
        this.beatIndex++;
      }

      for (let i = this.notes.length - 1; i >= 0; i--) {
        const note = this.notes[i];
        note.z += speed * dt;
        note.mesh.position.z = note.z;

        if (note.kind === 'gem') {
          note.mesh.rotation.y += dt * note.spinSpeed;
          note.mesh.rotation.x += dt * note.spinSpeed * 0.5;
        } else if (note.kind === 'obstacle') {
          note.mesh.rotation.y += dt * 3.0;
        }

        if (!note.resolved) {
          const nearHitZ = note.z >= -1.15 && note.z <= 1.15;
          if (nearHitZ) {
            if (note.kind === 'gem') {
              const distX = Math.abs(this.currentX - note.mesh.position.x);
              if (distX < LANE_WIDTH * 0.62) {
                this.resolveHit(note, false);
              }
            } else if (note.kind === 'chord') {
              this.resolveHit(note, true);
            } else if (note.kind === 'obstacle') {
              const distX = Math.abs(this.currentX - note.mesh.position.x);
              if (distX < LANE_WIDTH * 0.56) {
                if (this.overdriveActive) {
                  note.resolved = true;
                  this.scene.remove(note.mesh);
                  this.score += 180 * this.getMultiplier();
                  this.shards.spawnBurst(note.mesh.position.clone(), 0x38d9c0, 10, 1.2);
                  this.addTrauma(0.26);
                  this.flashImpact(note.mesh.position.x, 0x38d9c0, 6.5);
                } else {
                  this.resolveMiss(note, true);
                }
              }
            }
          } else if (note.z > 2.2) {
            if (note.kind === 'obstacle') {
              note.resolved = true;
              this.scene.remove(note.mesh);
              this.dodges++;
            } else {
              this.resolveMiss(note, false);
            }
          }
        }

        if (note.resolved && note.z > 5) {
          this.notes.splice(i, 1);
        }
      }
    } else if (this.phase === 'menu') {
      const menuLane = Math.round(2.5 + Math.sin(this.elapsedClock * 0.55) * 1.8);
      this.targetLane = Math.max(0, Math.min(5, menuLane));
    }

    this.shards.step(dt);
    this.sceneryLod.update(dt, this.phase === 'paused' ? 0 : speed, this.overdriveActive ? 1 : 0, this.camera);
    this.shadowRig.update();

    const ov = this.overdriveActive ? 1.0 : 0.0;
    const smoothOv = THREE.MathUtils.lerp(this.skyMat.uniforms.uOverdrive.value, ov, rawDt * 4);
    this.skyMat.uniforms.uTime.value = this.elapsedClock;
    this.skyMat.uniforms.uBeat.value = this.beatPulse;
    this.skyMat.uniforms.uOverdrive.value = smoothOv;
    this.cloudMat.uniforms.uTime.value = this.elapsedClock;
    this.cloudMat.uniforms.uBeat.value = this.beatPulse;
    this.cloudMat.uniforms.uOverdrive.value = smoothOv;

    this.canyonMat.uniforms.uTime.value = this.elapsedClock;
    this.canyonMat.uniforms.uSpeed.value = this.phase === 'paused' ? 0 : speed * 0.85;
    this.canyonMat.uniforms.uBeat.value = this.beatPulse;
    this.canyonMat.uniforms.uOverdrive.value = smoothOv;

    this.lakeMat.uniforms.uTime.value = this.elapsedClock;
    this.lakeMat.uniforms.uSpeed.value = this.phase === 'paused' ? 0 : speed * 0.85;
    this.lakeMat.uniforms.uBeat.value = this.beatPulse;
    this.lakeMat.uniforms.uOverdrive.value = smoothOv;
    this.lakeMat.uniforms.uStringEnergy.value = this.stringEnergy;

    this.highwayMat.uniforms.uTime.value = this.elapsedClock;
    this.highwayMat.uniforms.uScroll.value = this.scrollOffset;
    this.highwayMat.uniforms.uBeat.value = this.beatPulse;
    this.highwayMat.uniforms.uOverdrive.value = smoothOv;
    this.highwayMat.uniforms.uActiveLane.value = this.targetLane;
    this.highwayMat.uniforms.uStringEnergy.value = this.stringEnergy;



    const shake = this.trauma * this.trauma;
    const targetFov = this.reducedMotion ? 62 : 62 + this.fovSurge + (this.overdriveActive ? 6 : 0) + this.beatPulse * 1.6;
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, rawDt * 10));
    this.camera.updateProjectionMatrix();

    const shakeX = (Math.random() - 0.5) * shake * 0.65;
    const shakeY = (Math.random() - 0.5) * shake * 0.45;
    const shakeRoll = (Math.random() - 0.5) * shake * 0.045;
    this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, this.currentX * 0.28, rawDt * 6) + shakeX;
    this.camera.position.y = 4.4 + this.beatPulse * 0.08 + shakeY;
    this.camera.lookAt(this.currentX * 0.16, 0.25, -18);
    this.camera.rotation.z += shakeRoll;

    this.hudEmitAccum += rawDt;
    if (this.hudEmitAccum >= 0.05) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }
  }

  private emitHud(): void {
    const total = this.hits + this.misses;
    const accuracy = total > 0 ? Math.round((this.hits / total) * 100) : 100;
    const remaining = Math.max(0, APP_CONFIG.runDurationSeconds - this.runTime);
    this.onHudUpdate({
      phase: this.phase,
      score: this.score,
      combo: this.combo,
      maxCombo: this.maxCombo,
      multiplier: this.getMultiplier(),
      overdriveCharge: this.overdriveCharge,
      overdriveActive: this.overdriveActive,
      accuracy,
      hits: this.hits,
      misses: this.misses,
      dodges: this.dodges,
      timeRemaining: remaining,
      progress: Math.min(1, this.runTime / APP_CONFIG.runDurationSeconds),
      muted: this.audio.isMuted(),
      activeLane: this.targetLane,
      beatPulse: this.beatPulse,
      grade: computeGrade(accuracy, this.score),
      settings: this.settings,
    });
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;
    if (this.phase !== 'paused') {
      this.update(dt);
    }
    const baseBlur = this.phase === 'playing'
      ? Math.min(0.022, (this.combo * 0.00055) + (this.settings.bpm - 96) * 0.00012 + (this.overdriveActive ? 0.014 : 0))
      : 0;
    this.pipeline.render(this.scene, this.camera, {
      time: this.elapsedClock,
      blurStrength: this.reducedMotion ? 0 : baseBlur,
      overdrive: this.skyMat.uniforms.uOverdrive.value,
      beat: this.beatPulse,
    });
  };

  private handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.pipeline.resize(w, h);
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
      e.preventDefault();
      this.moveLane(-1);
    } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
      e.preventDefault();
      this.moveLane(1);
    } else if (e.code === 'Space') {
      e.preventDefault();
      if (this.phase === 'menu' || this.phase === 'gameover') {
        this.startRun();
      } else if (this.phase === 'playing') {
        this.triggerStrum();
      }
    } else if (e.code === 'KeyP' || e.code === 'Escape') {
      if (this.phase === 'playing' || this.phase === 'paused') {
        this.togglePause();
      }
    } else if (e.code === 'KeyM') {
      this.toggleMute();
    } else if (e.key >= '1' && e.key <= '6') {
      this.setLane(Number(e.key) - 1);
    }
  };

  private pointerToLane(clientX: number): number {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const norm = THREE.MathUtils.clamp((clientX - rect.left) / rect.width, 0, 1);
    const mapped = THREE.MathUtils.clamp((norm - 0.1) / 0.8, 0, 0.999);
    return Math.floor(mapped * APP_CONFIG.laneCount);
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (this.phase !== 'playing') return;
    this.pointerDown = true;
    this.setLane(this.pointerToLane(e.clientX));
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.pointerDown || this.phase !== 'playing') return;
    this.setLane(this.pointerToLane(e.clientX));
  };

  private handlePointerUp = (): void => {
    this.pointerDown = false;
  };

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.shards.dispose();
    this.textures.dispose();
    this.pipeline.dispose();
    this.shadowRig.dispose();
    this.sceneryLod.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
