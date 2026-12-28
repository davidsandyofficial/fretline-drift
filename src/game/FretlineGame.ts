import * as THREE from 'three';
import { AudioEngine } from '../audio/AudioEngine';
import { accuracyBucket, trackEvent } from '../analytics';
import { APP_CONFIG, SONG_TRACKS } from '../config';
import { CANYON_FRAGMENT_SHADER, CANYON_VERTEX_SHADER } from '../shaders/canyonShader';
import { CLOUD_FRAGMENT_SHADER, CLOUD_VERTEX_SHADER } from '../shaders/cloudShader';
import { HIGHWAY_FRAGMENT_SHADER, HIGHWAY_VERTEX_SHADER } from '../shaders/highwayShader';
import { LAKE_FRAGMENT_SHADER, LAKE_VERTEX_SHADER } from '../shaders/lakeShader';
import { SKY_FRAGMENT_SHADER, SKY_VERTEX_SHADER } from '../shaders/skyShader';
import type {
  BannerFeedback,
  BpmTier,
  GamePhase,
  HudSnapshot,
  MusicalKey,
  MusicalMode,
  QualityTier,
  RunSettings,
  RunSummary,
  SongId,
  SongSection,
  TimingDrift,
  TimingFeedback,
  TimingGrade,
} from '../types';
import { BIOME_PALETTES, OVERDRIVE_PALETTE } from './BiomePalettes';
import {
  ChartGenerator,
  generateRandomSeed,
  getDailySeed,
  getSongSection,
  getTodayDailyLabel,
  isValidDateLabel,
} from './ChartGenerator';
import { PhysicsShards } from './PhysicsShards';
import { createProceduralTextures, type ProceduralTextureSet } from './ProceduralTextures';
import { RenderPipeline } from './RenderPipeline';
import { SceneryLOD } from './SceneryLOD';
import { ShadowRig } from './ShadowRig';

type NoteKind = 'gem' | 'chord' | 'sustain' | 'obstacle';

interface NoteEntity {
  id: number;
  kind: NoteKind;
  lane: number;
  targetTime: number;
  lengthSec: number;
  z: number;
  lengthWorld: number;
  mesh: THREE.Object3D;
  resolved: boolean;
  holding: boolean;
  holdTickAccum: number;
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
const CURVE_Y = 0.00072;
const FINALE_COAST_SECONDS = 1.1;

function laneToX(lane: number): number {
  return (lane - (APP_CONFIG.laneCount - 1) / 2) * LANE_WIDTH;
}

function computeGrade(accuracy: number, score: number, perfectRatio: number): 'S+' | 'S' | 'A' | 'B' | 'C' {
  if (accuracy >= 95 && perfectRatio >= 0.45 && score >= 14000) return 'S+';
  if (accuracy >= 88) return 'S';
  if (accuracy >= 78) return 'A';
  if (accuracy >= 62) return 'B';
  return 'C';
}

function pbKey(song: SongId, mode: MusicalMode, bpm: number, daily: boolean): string {
  return `sml_fd_pb_${song}_${mode}_${bpm}_${daily ? 'daily' : 'free'}`;
}

// Fixed-ms rhythm hit windows (independent of scroll speed, BPM, or Overdrive)
const PERFECT_MS = 50;
const GREAT_MS = 100;
const PASSIVE_EARLY_MS = -75;
const PASSIVE_LATE_MS = 115; // includes ~60ms coyote time for lane changes
const STRUM_WINDOW_MS = 145;
const MISS_AFTER_MS = 155;

const CB_BASS_HEX = 0x56b4e9; // Okabe-Ito sky blue
const CB_TREBLE_HEX = 0xe69f00; // Okabe-Ito orange
const CB_CHORD_HEX = 0xf0e442; // Okabe-Ito yellow
const CB_OBSTACLE_HEX = 0xcc79a7; // Okabe-Ito reddish purple

export class FretlineGame {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private audio = new AudioEngine();
  private shards: PhysicsShards;
  private textures: ProceduralTextureSet;
  private chart = new ChartGenerator();

  private pipeline!: RenderPipeline;
  private shadowRig!: ShadowRig;
  private sceneryLod!: SceneryLOD;
  private cloudMesh!: THREE.Mesh;
  private cloudMat!: THREE.ShaderMaterial;

  // Dynamic Biome Color Lerp State
  private curZenith = BIOME_PALETTES.Major.zenith.clone();
  private curMidSky = BIOME_PALETTES.Major.midSky.clone();
  private curHorizon = BIOME_PALETTES.Major.horizon.clone();
  private curSun = BIOME_PALETTES.Major.sunCore.clone();
  private curRidge = BIOME_PALETTES.Major.ridge.clone();
  private curBasin = BIOME_PALETTES.Major.basinMist.clone();
  private curBass = new THREE.Color(BIOME_PALETTES.Major.bassHex);
  private curTreble = new THREE.Color(BIOME_PALETTES.Major.trebleHex);
  private curHalo = new THREE.Color(BIOME_PALETTES.Major.haloHex);
  private tmpColor = new THREE.Color();
  private tmpVec = new THREE.Vector3();

  // Shader materials
  private skyMat!: THREE.ShaderMaterial;
  private canyonMat!: THREE.ShaderMaterial;
  private lakeMat!: THREE.ShaderMaterial;
  private highwayMat!: THREE.ShaderMaterial;
  private pbrDeckMat!: THREE.MeshStandardMaterial;

  // Dual counter-rotating horizon halo rings & phrase arches
  private haloRing!: THREE.Mesh;
  private haloInnerRing!: THREE.Mesh;
  private haloMat!: THREE.MeshBasicMaterial;
  private haloInnerMat!: THREE.MeshBasicMaterial;
  private phraseArches: THREE.Mesh[] = [];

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
  private bokehPoints!: THREE.Points;
  private bokehPositions!: Float32Array;
  private bokehCount = 42;
  private stringMeshes: THREE.Mesh[] = [];
  private stringBaseVerts: Float32Array[] = [];
  private stringMaterials: THREE.MeshStandardMaterial[] = [];
  private stringEnergy = [0, 0, 0, 0, 0, 0];
  private trailMesh!: THREE.Mesh;
  private pulseRings: PulseRing[] = [];
  private notes: NoteEntity[] = [];
  private nextNoteId = 1;

  // Shared geometries & cached materials (zero per-note/per-arch allocation leaks)
  private gemGeo = new THREE.OctahedronGeometry(0.46, 0);
  private trebleBoxGeo = new THREE.BoxGeometry(0.64, 0.64, 0.64);
  private sustainUnitGeo = new THREE.BoxGeometry(0.32, 0.14, 1);
  private chordGeo = new THREE.BoxGeometry(HIGHWAY_WIDTH * 0.92, 0.24, 0.42);
  private chordBeamGeo = new THREE.PlaneGeometry(HIGHWAY_WIDTH * 0.92, 8.5);
  private obstacleGeo = new THREE.ConeGeometry(0.56, 1.45, 4);
  private obstacleEdgeGeo = new THREE.EdgesGeometry(new THREE.ConeGeometry(0.57, 1.47, 4), 18);
  private contactDiscGeo = new THREE.CircleGeometry(0.56, 16);
  private archGeo = new THREE.TorusGeometry(7.2, 0.24, 8, 32, Math.PI);
  private ringGeo = new THREE.RingGeometry(0.5, 0.72, 32);

  private bassNoteMat!: THREE.MeshStandardMaterial;
  private trebleNoteMat!: THREE.MeshStandardMaterial;
  private sustainBassMat!: THREE.MeshBasicMaterial;
  private sustainTrebleMat!: THREE.MeshBasicMaterial;
  private chordBarMat!: THREE.MeshStandardMaterial;
  private chordCurtainMat!: THREE.MeshBasicMaterial;
  private obstacleMat!: THREE.MeshStandardMaterial;
  private obstacleWireMat!: THREE.LineBasicMaterial;
  private archMat!: THREE.MeshBasicMaterial;
  private bassDiscMat!: THREE.MeshBasicMaterial;
  private trebleDiscMat!: THREE.MeshBasicMaterial;
  private obsDiscMat!: THREE.MeshBasicMaterial;

  // Game state
  private phase: GamePhase = 'menu';
  private settings: RunSettings = {
    song: 'floor',
    key: 'D',
    mode: 'Major',
    bpm: 118,
    quality: 'balanced',
    dailyChallenge: false,
  };
  private dailyLabel = getTodayDailyLabel();
  private customSeed: number | null = null;
  private currentSeed = generateRandomSeed();
  private targetScore: number | null = null;
  private audioLoading = false;
  private calibrationMs = 0;
  private colorblindMode = false;

  // AudioContext master rhythm clock state
  private runStartAudioTime = 0;
  private pausedAudioAccum = 0;
  private pauseStartAudioTime = 0;
  private songTime = 0;
  private nextSpawnBeat = 0;
  private nextAudioBeat = 0;
  private lastVisualBeat = -1;
  private usingRealTrack = false;
  private section: SongSection = 'INTRO';
  private lastSection: SongSection = 'INTRO';
  private score = 0;
  private combo = 0;
  private maxCombo = 0;
  private hits = 0;
  private misses = 0;
  private dodges = 0;
  private perfectCount = 0;
  private greatCount = 0;
  private goodCount = 0;
  private timingSeq = 0;
  private lastTiming: TimingFeedback | null = null;
  private bannerSeq = 0;
  private banner: BannerFeedback | null = null;
  private overdriveCharge = 0;
  private overdriveActive = false;
  private overdriveTimer = 0;
  private runTime = 0;
  private finaleCoastTimer = 0;
  private beatPulse = 0;
  private kickPhase = 0;
  private scrollOffset = 0;
  private contextLost = false;

  // Player lane movement & camera feel
  private targetLane = 2;
  private currentX = laneToX(2);
  private currentBank = 0;
  private camBank = 0;
  private pickBobPhase = 0;
  private pickScalePulse = 0;
  private strumCooldown = 0;
  private strumBufferTimer = 0;
  private reducedMotion = false;
  private trauma = 0;
  private hitstopTimer = 0;
  private fovSurge = 0;

  // Dynamic Resolution Scaling (DRS) smoothing
  private avgFrameMs = 16.6;
  private drsAccum = 0;

  // Loop & callbacks
  private rafId = 0;
  private lastFrameTime = 0;
  private elapsedClock = 0;
  private disposed = false;
  private onHudUpdate: (snapshot: HudSnapshot) => void;
  private onRunComplete: (summary: RunSummary) => void;
  private hudEmitAccum = 0;
  private isMobile = false;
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
    this.camera = new THREE.PerspectiveCamera(this.getBaseFov(w / Math.max(1, h)), w / Math.max(1, h), 0.1, 360);
    this.updateCameraRestZ(w / Math.max(1, h));
    this.camera.position.set(0, 4.4, this.camBaseZ);
    this.camera.lookAt(0, 0.3, -18);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping =
      THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'sml-game-canvas';
    this.renderer.domElement.setAttribute('role', 'img');
    this.renderer.domElement.setAttribute(
      'aria-label',
      'Fretline Drift 3D 6-string guitar highway rhythm game canvas'
    );
    container.appendChild(this.renderer.domElement);

    try {
      const savedCal = Number(localStorage.getItem('sml_fd_calibration_ms'));
      if (Number.isFinite(savedCal)) {
        this.calibrationMs = Math.max(-150, Math.min(150, Math.round(savedCal)));
      }
      this.colorblindMode = localStorage.getItem('sml_fd_colorblind') === '1';
    } catch {
      // Ignore storage restrictions
    }

    this.textures = createProceduralTextures(this.renderer);
    this.scene.environment = this.textures.envMap;

    this.initSharedMaterials();
    this.shards = new PhysicsShards(this.scene);
    void this.shards.init();

    this.setupLights();
    this.setupSky();
    this.setupHorizonLandmark();
    this.setupVolumetricClouds();
    this.setupVolumetricSunShafts();
    this.setupCanyon();
    this.setupPlanarLake();
    this.setupHighway();
    this.setupStrings();
    this.sceneryLod = new SceneryLOD(this.scene, this.textures.atlasTex);
    this.setupGuitarPick();
    this.setupSparks();
    this.setupBokehMotes();
    this.setupSpeedLines();
    this.pipeline = new RenderPipeline(this.renderer, w, h);
    this.pipeline.setTier(this.settings.quality);
    this.bindEvents();

    this.renderer.compile(this.scene, this.camera);

    this.lastFrameTime = performance.now();
    this.emitHud();
    this.loop(this.lastFrameTime);
  }

  private camBaseZ = 8.2;

  private getBaseFov(aspect: number): number {
    if (aspect < 0.62) return 72;
    if (aspect < 0.78) return 67;
    return 62;
  }

  private updateCameraRestZ(aspect: number): void {
    this.camBaseZ = aspect < 0.62 ? 10.6 : aspect < 0.78 ? 9.4 : 8.2;
  }

  private initSharedMaterials(): void {
    const pal = BIOME_PALETTES.Major;
    this.bassNoteMat = new THREE.MeshStandardMaterial({
      color: pal.bassHex,
      emissive: pal.bassHex,
      emissiveIntensity: 1.25,
      metalness: 0.5,
      roughness: 0.16,
      envMapIntensity: 1.4,
    });
    this.trebleNoteMat = new THREE.MeshStandardMaterial({
      color: pal.trebleHex,
      emissive: pal.trebleHex,
      emissiveIntensity: 1.25,
      metalness: 0.5,
      roughness: 0.16,
      envMapIntensity: 1.4,
    });
    this.sustainBassMat = new THREE.MeshBasicMaterial({
      color: pal.bassHex,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sustainTrebleMat = new THREE.MeshBasicMaterial({
      color: pal.trebleHex,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.chordBarMat = new THREE.MeshStandardMaterial({
      color: pal.haloHex,
      emissive: pal.bassHex,
      emissiveIntensity: 1.45,
      metalness: 0.55,
      roughness: 0.18,
      transparent: true,
      opacity: 0.94,
    });
    this.chordCurtainMat = new THREE.MeshBasicMaterial({
      color: pal.haloHex,
      transparent: true,
      opacity: 0.12,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    // High-contrast obsidian + hot magenta-crimson obstacle
    this.obstacleMat = new THREE.MeshStandardMaterial({
      color: 0x180a16,
      emissive: 0xff295d,
      emissiveIntensity: 1.15,
      metalness: 0.55,
      roughness: 0.22,
    });
    this.obstacleWireMat = new THREE.LineBasicMaterial({
      color: 0xff5c8a,
      transparent: true,
      opacity: 0.88,
    });
    this.archMat = new THREE.MeshBasicMaterial({
      color: pal.haloHex,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.bassDiscMat = new THREE.MeshBasicMaterial({
      map: this.textures.softDotTex,
      color: pal.bassHex,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.trebleDiscMat = new THREE.MeshBasicMaterial({
      map: this.textures.softDotTex,
      color: pal.trebleHex,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.obsDiscMat = new THREE.MeshBasicMaterial({
      map: this.textures.softDotTex,
      color: 0xff295d,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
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
        uScattering: { value: this.settings.quality === 'ultra' ? 1.0 : this.settings.quality === 'balanced' ? 0.65 : 0.0 },
        uSunDir: { value: new THREE.Vector3(0, 0.14, -1.0) },
        uZenith: { value: this.curZenith.clone() },
        uMidSky: { value: this.curMidSky.clone() },
        uHorizon: { value: this.curHorizon.clone() },
        uSunColor: { value: this.curSun.clone() },
      },
    });
    this.scene.add(new THREE.Mesh(skyGeo, this.skyMat));
  }

  // Dual counter-rotating floating harmonic halo rings framing the distant twilight sun
  private setupHorizonLandmark(): void {
    const outerGeo = new THREE.TorusGeometry(24, 0.42, 12, 64);
    this.haloMat = new THREE.MeshBasicMaterial({
      color: BIOME_PALETTES.Major.haloHex,
      transparent: true,
      opacity: 0.46,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.haloRing = new THREE.Mesh(outerGeo, this.haloMat);
    this.haloRing.position.set(0, 11.5, -138);
    this.scene.add(this.haloRing);

    const innerGeo = new THREE.TorusGeometry(17.5, 0.22, 10, 56);
    this.haloInnerMat = new THREE.MeshBasicMaterial({
      color: BIOME_PALETTES.Major.trebleHex,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.haloInnerRing = new THREE.Mesh(innerGeo, this.haloInnerMat);
    this.haloInnerRing.position.set(0, 11.5, -136);
    this.scene.add(this.haloInnerRing);
  }

  private spawnPhraseArch(): void {
    const arch = new THREE.Mesh(this.archGeo, this.archMat);
    arch.position.set(0, -0.2, SPAWN_Z - 12);
    this.scene.add(arch);
    this.phraseArches.push(arch);
  }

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
        uShadowColor: { value: this.curBasin.clone() },
        uRimColor: { value: this.curRidge.clone() },
        uSunGlowColor: { value: this.curSun.clone() },
      },
    });
    this.cloudMesh = new THREE.Mesh(geo, this.cloudMat);
    this.cloudMesh.visible = this.settings.quality !== 'low';
    this.scene.add(this.cloudMesh);
  }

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
        uCurveY: { value: CURVE_Y },
        uRidgeColor: { value: this.curRidge.clone() },
        uHorizonMist: { value: this.curHorizon.clone() },
        uBasinMist: { value: this.curBasin.clone() },
      },
    });
    this.scene.add(new THREE.Mesh(geo, this.canyonMat));
  }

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
        uKickPhase: { value: 0 },
        uOverdrive: { value: 0 },
        uCurveY: { value: CURVE_Y },
        uHorizonColor: { value: this.curHorizon.clone() },
        uSunColor: { value: this.curSun.clone() },
        uBasinColor: { value: this.curBasin.clone() },
        uBassColor: { value: this.curBass.clone() },
        uTrebleColor: { value: this.curTreble.clone() },
        uStringEnergy: { value: [0, 0, 0, 0, 0, 0] },
      },
    });
    this.scene.add(new THREE.Mesh(geo, this.lakeMat));
  }

  private setupHighway(): void {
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

    const overlayGeo = new THREE.PlaneGeometry(HIGHWAY_WIDTH, HIGHWAY_LENGTH, 1, 24);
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
        uCurveY: { value: CURVE_Y },
        uBassColor: { value: this.curBass.clone() },
        uTrebleColor: { value: this.curTreble.clone() },
        uHaloColor: { value: this.curHalo.clone() },
        uStringEnergy: { value: [0, 0, 0, 0, 0, 0] },
      },
    });
    this.scene.add(new THREE.Mesh(overlayGeo, this.highwayMat));
  }

  private setupStrings(): void {
    const radii = [0.052, 0.045, 0.039, 0.033, 0.027, 0.022];
    for (let i = 0; i < APP_CONFIG.laneCount; i++) {
      const geo = new THREE.CylinderGeometry(radii[i], radii[i], HIGHWAY_LENGTH, 6, 28);
      geo.rotateX(Math.PI / 2);
      const posAttr = geo.attributes.position as THREE.BufferAttribute;
      this.stringBaseVerts.push(new Float32Array(posAttr.array));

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

    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: 0x1a2138,
      metalness: 0.65,
      roughness: 0.18,
      clearcoat: 0.94,
      clearcoatRoughness: 0.12,
      iridescence: 0.78,
      iridescenceIOR: 1.35,
      emissive: 0x261a30,
      emissiveIntensity: 0.45,
      envMapIntensity: 1.65,
    });
    const pickMesh = new THREE.Mesh(extrudeGeo, bodyMat);
    pickMesh.scale.set(1.12, 1, 1.15);
    pickMesh.castShadow = true;
    this.pickGroup.add(pickMesh);

    this.pickSssMat = new THREE.MeshBasicMaterial({
      color: 0xffb36e,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sssHalo = new THREE.Mesh(extrudeGeo, this.pickSssMat);
    sssHalo.scale.set(1.22, 1.25, 1.24);
    this.pickGroup.add(sssHalo);

    const rimGeo = new THREE.EdgesGeometry(extrudeGeo, 18);
    const rimLines = new THREE.LineSegments(rimGeo, new THREE.LineBasicMaterial({ color: 0xffe099 }));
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
    this.pickGroup.add(new THREE.Mesh(beamGeo, this.pickBeamMat));

    const trailGeo = new THREE.PlaneGeometry(0.68, 3.8);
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
      map: this.textures.softDotTex,
      color: 0xffe49e,
      size: 0.26,
      transparent: true,
      opacity: 0.85,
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

  private setupBokehMotes(): void {
    this.bokehPositions = new Float32Array(this.bokehCount * 3);
    for (let i = 0; i < this.bokehCount; i++) {
      const o = i * 3;
      this.bokehPositions[o] = (Math.random() - 0.5) * 18;
      this.bokehPositions[o + 1] = 0.5 + Math.random() * 6.5;
      this.bokehPositions[o + 2] = -Math.random() * 55 + 8;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.bokehPositions, 3));
    const mat = new THREE.PointsMaterial({
      map: this.textures.softDotTex,
      color: 0xffd999,
      size: 0.55,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.bokehPoints = new THREE.Points(geo, mat);
    this.scene.add(this.bokehPoints);
  }

  private setupSpeedLines(): void {
    const positions = new Float32Array(this.speedLineCount * 6);
    for (let i = 0; i < this.speedLineCount; i++) {
      this.resetSpeedLine(positions, i, -Math.random() * 110);
    }
    this.speedLinePositions = positions;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.speedLines = new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({
        color: 0xffe49e,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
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

  public getActiveBpm(): number {
    const track = SONG_TRACKS[this.settings.song];
    return this.settings.song === 'synth' ? this.settings.bpm : track.bpm;
  }

  private getBaseScrollSpeed(): number {
    const bpmScale = Math.max(0.75, this.getActiveBpm() / 118);
    return 32 * bpmScale;
  }

  private getScrollSpeed(): number {
    const sectionBoost =
      this.section === 'CHORUS' || this.section === 'FINALE' ? 4 : this.section === 'BRIDGE' ? 1.5 : 0;
    return this.getBaseScrollSpeed() + sectionBoost + (this.overdriveActive ? 10 : 0);
  }

  private getMultiplier(): number {
    const base = this.combo >= 28 ? 4 : this.combo >= 12 ? 2 : 1;
    return this.overdriveActive ? base * 2 : base;
  }

  private vibrate(pattern: number | number[]): void {
    if (this.reducedMotion) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore on unsupported mobile browsers (e.g., iOS Safari)
      }
    }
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

  private showBanner(text: string): void {
    this.banner = { text, seq: ++this.bannerSeq };
  }

  private recordTiming(grade: TimingGrade, drift: TimingDrift): void {
    this.lastTiming = { grade, drift, seq: ++this.timingSeq };
    if (grade === 'PERFECT') this.perfectCount++;
    else if (grade === 'GREAT') this.greatCount++;
    else if (grade === 'GOOD') this.goodCount++;
  }

  private checkComboMilestone(prevCombo: number): void {
    if (prevCombo < 12 && this.combo >= 12) {
      this.showBanner('2x MULTIPLIER');
      this.audio.playMilestoneChime(1);
      this.spawnPulseRing(BIOME_PALETTES[this.settings.mode].trebleHex, 1.8);
      this.vibrate(25);
    } else if (prevCombo < 28 && this.combo >= 28) {
      this.showBanner('4x OVERLOAD');
      this.audio.playMilestoneChime(2);
      this.spawnPulseRing(OVERDRIVE_PALETTE.haloHex, 2.3);
      this.fovSurge = Math.max(this.fovSurge, 6.0);
      this.vibrate([25, 35, 35]);
    }
  }

  public setSettings(
    key: MusicalKey,
    mode: MusicalMode,
    bpm: BpmTier,
    quality?: QualityTier,
    dailyChallenge?: boolean,
    song?: SongId
  ): void {
    const nextQuality = quality ?? this.settings.quality;
    const qualityChanged = nextQuality !== this.settings.quality;
    const nextSong = song ?? this.settings.song;
    this.settings = {
      song: nextSong,
      key,
      mode,
      bpm,
      quality: nextQuality,
      dailyChallenge: dailyChallenge ?? this.settings.dailyChallenge,
    };
    this.audio.setSettings(key, mode, this.getActiveBpm());
    if (qualityChanged) {
      this.pipeline.setTier(nextQuality);
      this.shadowRig.applyTier(nextQuality);
      this.cloudMesh.visible = nextQuality !== 'low';
      this.cloudMat.uniforms.uSteps.value = nextQuality === 'ultra' ? 6.0 : 3.0;
      this.skyMat.uniforms.uScattering.value =
        nextQuality === 'ultra' ? 1.0 : nextQuality === 'balanced' ? 0.65 : 0.0;
      this.renderer.toneMapping =
        nextQuality === 'low' ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    }
    this.emitHud();
  }

  public setTargetScore(score: number | null): void {
    this.targetScore = score && score > 0 ? Math.round(score) : null;
    this.emitHud();
  }

  public setChallengeSeed(seed: number | null, dateLabel?: string): void {
    this.customSeed = seed && seed > 0 ? (seed >>> 0) : null;
    if (isValidDateLabel(dateLabel)) {
      this.dailyLabel = dateLabel;
    } else {
      this.dailyLabel = getTodayDailyLabel();
    }
    this.emitHud();
  }

  public setCalibrationMs(ms: number): void {
    this.calibrationMs = Math.max(-150, Math.min(150, Math.round(ms)));
    try {
      localStorage.setItem('sml_fd_calibration_ms', String(this.calibrationMs));
    } catch {
      // Ignore storage restrictions
    }
    this.emitHud();
  }

  public getCalibrationMs(): number {
    return this.calibrationMs;
  }

  public playCalibrationClick(): number {
    return this.audio.playCalibrationClick();
  }

  public getAudioTime(): number {
    return this.audio.getCurrentTime();
  }

  public setColorblindMode(enabled: boolean): void {
    this.colorblindMode = enabled;
    try {
      localStorage.setItem('sml_fd_colorblind', enabled ? '1' : '0');
    } catch {
      // Ignore storage restrictions
    }
    this.emitHud();
  }

  public getColorblindMode(): boolean {
    return this.colorblindMode;
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    if (enabled) {
      this.trauma = 0;
      this.fovSurge = 0;
      this.hitstopTimer = 0;
      this.camBank = 0;
    }
  }

  public getRendererLabel(): string {
    return this.pipeline.capabilities.rendererLabel;
  }

  public async startRun(): Promise<void> {
    if (this.audioLoading) return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    this.audio.unlock();
    this.audio.stopTrack();
    const activeBpm = this.getActiveBpm();
    this.audio.setSettings(this.settings.key, this.settings.mode, activeBpm);
    this.audio.resetProgression();

    let useRealTrack = this.settings.song !== 'synth';
    if (useRealTrack && !this.audio.hasSongLoaded(this.settings.song)) {
      this.audioLoading = true;
      this.emitHud();
      const loaded = await this.audio.preloadSong(this.settings.song);
      this.audioLoading = false;
      if (this.disposed) return;
      if (!loaded) {
        useRealTrack = false;
      }
    }

    if (this.settings.dailyChallenge) {
      if (!isValidDateLabel(this.dailyLabel)) {
        this.dailyLabel = getTodayDailyLabel();
      }
      this.currentSeed = getDailySeed(this.dailyLabel);
    } else if (this.customSeed !== null) {
      this.currentSeed = this.customSeed;
    } else {
      this.currentSeed = generateRandomSeed();
    }

    this.chart.reset(this.currentSeed);
    this.clearNotes();
    this.shards.clear();
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.hits = 0;
    this.misses = 0;
    this.dodges = 0;
    this.perfectCount = 0;
    this.greatCount = 0;
    this.goodCount = 0;
    this.lastTiming = null;
    this.banner = null;
    this.section = 'INTRO';
    this.lastSection = 'INTRO';
    this.overdriveCharge = 0;
    this.overdriveActive = false;
    this.overdriveTimer = 0;
    this.runTime = 0;
    this.songTime = 0;
    this.finaleCoastTimer = 0;
    this.nextSpawnBeat = 0;
    this.nextAudioBeat = 0;
    this.lastVisualBeat = -1;
    this.beatPulse = 0.8;
    this.kickPhase = 0;
    this.hitstopTimer = 0;
    this.trauma = 0;
    this.targetLane = 2;

    this.usingRealTrack = useRealTrack && this.audio.startTrack(this.settings.song, 0);
    this.runStartAudioTime = this.audio.getCurrentTime();
    this.pausedAudioAccum = 0;
    this.pauseStartAudioTime = 0;
    this.phase = 'playing';

    if (!this.usingRealTrack) {
      this.audio.playChordStrum(false);
    }
    this.spawnPulseRing(BIOME_PALETTES[this.settings.mode].haloHex, 1.3);
    this.spawnPhraseArch();
    this.emitHud();

    trackEvent('level_start', {
      level_name: `${this.settings.song}_${activeBpm}`,
      song: this.settings.song,
      daily: this.settings.dailyChallenge,
      bpm: activeBpm,
    });
  }

  public togglePause(): void {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.pauseStartAudioTime = this.audio.getCurrentTime();
      if (this.usingRealTrack) {
        this.audio.pauseTrack();
      }
      this.audio.suspend();
      this.emitHud();
    } else if (this.phase === 'paused') {
      this.phase = 'playing';
      this.audio.resume();
      const nowAudio = this.audio.getCurrentTime();
      if (this.pauseStartAudioTime > 0 && nowAudio >= this.pauseStartAudioTime) {
        this.pausedAudioAccum += nowAudio - this.pauseStartAudioTime;
      }
      this.pauseStartAudioTime = 0;
      if (this.usingRealTrack) {
        this.audio.resumeTrack(this.settings.song);
      }
      this.lastFrameTime = performance.now();
      this.emitHud();
    }
  }

  public returnToMenu(): void {
    this.audio.stopTrack();
    this.usingRealTrack = false;
    this.clearNotes();
    this.shards.clear();
    this.phase = 'menu';
    this.overdriveActive = false;
    this.hitstopTimer = 0;
    this.trauma = 0;
    this.finaleCoastTimer = 0;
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

  private getJudgedSongTime(): number {
    return this.songTime + this.calibrationMs / 1000;
  }

  private evaluateTiming(deltaMs: number): { grade: TimingGrade; drift: TimingDrift; scoreScale: number } {
    const absMs = Math.abs(deltaMs);
    const drift: TimingDrift = absMs < 20 ? '' : deltaMs < 0 ? 'EARLY' : 'LATE';
    if (absMs <= PERFECT_MS) return { grade: 'PERFECT', drift, scoreScale: 1.5 };
    if (absMs <= GREAT_MS) return { grade: 'GREAT', drift, scoreScale: 1.15 };
    return { grade: 'GOOD', drift, scoreScale: 0.85 };
  }

  public triggerStrum(): void {
    if (this.phase !== 'playing' || this.finaleCoastTimer > 0) return;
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
      this.spawnPhraseArch();
      this.showBanner('OVERDRIVE');
      this.vibrate([30, 25, 45]);
      for (let i = 0; i < 6; i++) this.stringEnergy[i] = 1.0;
      this.tmpVec.set(this.currentX, 0.35, HIT_Z);
      this.shards.spawnBurst(this.tmpVec, 0x38d9c0, 16, 1.4);
    } else {
      this.spawnPulseRing(this.overdriveActive ? 0x38d9c0 : 0xffe099, 1.25);
      for (let i = 0; i < 6; i++) {
        this.stringEnergy[i] = Math.max(this.stringEnergy[i], 0.65);
      }
    }

    const judgedTime = this.getJudgedSongTime();
    let hitAny = false;
    for (const note of this.notes) {
      if (note.resolved) continue;
      const deltaMs = (judgedTime - note.targetTime) * 1000;
      const inStrumWindow = deltaMs >= -STRUM_WINDOW_MS && deltaMs <= STRUM_WINDOW_MS;
      if (note.kind === 'chord' && inStrumWindow) {
        this.resolveHit(note, true, true, deltaMs);
        hitAny = true;
      } else if (
        note.kind === 'gem' &&
        inStrumWindow &&
        Math.abs(note.lane - this.targetLane) <= (this.overdriveActive ? 2 : 1)
      ) {
        this.resolveHit(note, false, true, deltaMs);
        hitAny = true;
      } else if (note.kind === 'obstacle' && this.overdriveActive && inStrumWindow) {
        note.resolved = true;
        this.scene.remove(note.mesh);
        this.score += 180 * this.getMultiplier();
        this.shards.spawnBurst(note.mesh.position, 0x38d9c0, 10, 1.2);
        this.addTrauma(0.28);
        this.flashImpact(note.mesh.position.x, 0x38d9c0, 6.5);
        this.vibrate(20);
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

  private makeContactDisc(mat: THREE.MeshBasicMaterial): THREE.Mesh {
    const disc = new THREE.Mesh(this.contactDiscGeo, mat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = -0.44;
    return disc;
  }

  private spawnNote(kind: NoteKind, lane: number, targetTime: number, lengthBeats = 0): void {
    let mesh: THREE.Object3D;
    let lengthWorld = 0;
    const beatDur = 60 / this.getActiveBpm();
    const lengthSec = kind === 'sustain' ? Math.max(0.45, lengthBeats * beatDur * 0.85) : 0;
    const noteGeo = this.colorblindMode && lane >= 3 ? this.trebleBoxGeo : this.gemGeo;

    if (kind === 'gem') {
      const group = new THREE.Group();
      const m = new THREE.Mesh(noteGeo, lane < 3 ? this.bassNoteMat : this.trebleNoteMat);
      m.castShadow = true;
      group.add(m);
      group.add(this.makeContactDisc(lane < 3 ? this.bassDiscMat : this.trebleDiscMat));
      group.position.set(laneToX(lane), 0.42, SPAWN_Z);
      mesh = group;
    } else if (kind === 'sustain') {
      lengthWorld = Math.max(4.5, lengthSec * this.getBaseScrollSpeed());
      const group = new THREE.Group();
      const head = new THREE.Mesh(noteGeo, lane < 3 ? this.bassNoteMat : this.trebleNoteMat);
      head.castShadow = true;
      group.add(head);
      const ribbon = new THREE.Mesh(
        this.sustainUnitGeo,
        lane < 3 ? this.sustainBassMat : this.sustainTrebleMat
      );
      ribbon.scale.set(1, 1, lengthWorld);
      ribbon.position.set(0, -0.05, -lengthWorld * 0.5);
      group.add(ribbon);
      group.add(this.makeContactDisc(lane < 3 ? this.bassDiscMat : this.trebleDiscMat));
      group.position.set(laneToX(lane), 0.42, SPAWN_Z);
      mesh = group;
    } else if (kind === 'chord') {
      const group = new THREE.Group();
      const bar = new THREE.Mesh(this.chordGeo, this.chordBarMat);
      bar.castShadow = true;
      group.add(bar);
      const curtain = new THREE.Mesh(this.chordBeamGeo, this.chordCurtainMat);
      curtain.position.y = 4.25;
      group.add(curtain);
      group.position.set(0, 0.32, SPAWN_Z);
      mesh = group;
    } else {
      const group = new THREE.Group();
      const m = new THREE.Mesh(this.obstacleGeo, this.obstacleMat);
      m.castShadow = true;
      group.add(m);
      const wire = new THREE.LineSegments(this.obstacleEdgeGeo, this.obstacleWireMat);
      group.add(wire);
      const disc = this.makeContactDisc(this.obsDiscMat);
      disc.position.y = -0.58;
      group.add(disc);
      group.position.set(laneToX(lane), 0.55, SPAWN_Z);
      mesh = group;
    }

    this.scene.add(mesh);
    this.notes.push({
      id: this.nextNoteId++,
      kind,
      lane,
      targetTime,
      lengthSec,
      z: SPAWN_Z,
      lengthWorld,
      mesh,
      resolved: false,
      holding: false,
      holdTickAccum: 0,
      spinSpeed: 2.2 + Math.random() * 1.4,
    });
  }

  private resolveHit(note: NoteEntity, isChord: boolean, activeStrum: boolean, deltaMs: number): void {
    if (note.resolved) return;
    const timing = this.evaluateTiming(deltaMs);
    if (isChord && activeStrum) {
      this.recordTiming('ACTIVE!', timing.drift);
    } else {
      this.recordTiming(timing.grade, timing.drift);
    }

    note.resolved = true;
    this.scene.remove(note.mesh);

    const prevCombo = this.combo;
    this.hits++;
    this.combo++;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    this.checkComboMilestone(prevCombo);

    const mult = this.getMultiplier();
    const basePts = isChord ? (activeStrum ? 380 : 190) : 120;
    const chordScale = isChord && !activeStrum ? 1.0 : timing.scoreScale;
    this.score += Math.round(basePts * chordScale * mult);
    this.pickScalePulse = Math.max(this.pickScalePulse, isChord ? 0.34 : 0.16);

    if (!this.overdriveActive) {
      const chargeBonus =
        isChord && activeStrum
          ? 1.5
          : timing.grade === 'PERFECT'
            ? 1.45
            : timing.grade === 'GREAT'
              ? 1.05
              : 0.75;
      this.overdriveCharge = Math.min(1, this.overdriveCharge + (isChord ? 0.14 : 0.065) * chargeBonus);
    }

    const pal = BIOME_PALETTES[this.settings.mode];
    if (isChord) {
      this.audio.playChordStrum(this.overdriveActive);
      for (let i = 0; i < 6; i++) this.stringEnergy[i] = 1.0;
      this.shards.spawnBurst(note.mesh.position, pal.haloHex, activeStrum ? 16 : 9, activeStrum ? 1.35 : 0.9);
      this.spawnPulseRing(pal.haloHex, activeStrum ? 2.2 : 1.4);
      this.flashImpact(0, pal.haloHex, activeStrum ? 10.5 : 6.0);
      this.fovSurge = Math.max(this.fovSurge, activeStrum ? 6.0 : 3.2);
      this.addTrauma(activeStrum ? 0.38 : 0.2);
      if (!this.reducedMotion && activeStrum) this.hitstopTimer = Math.max(this.hitstopTimer, 0.042);
      if (activeStrum) this.vibrate(22);
    } else {
      this.audio.playGuitarPluck(note.lane, this.combo, this.overdriveActive);
      this.stringEnergy[note.lane] = 1.0;
      const col = note.lane < 3 ? pal.bassHex : pal.trebleHex;
      this.shards.spawnBurst(note.mesh.position, col, 8, 0.95);
      this.flashImpact(note.mesh.position.x, col, 4.2);
      this.addTrauma(timing.grade === 'PERFECT' ? 0.14 : 0.09);
      if (timing.grade === 'PERFECT') this.vibrate(10);
    }
  }

  private resolveMiss(note: NoteEntity, hitObstacle: boolean): void {
    if (note.resolved) return;
    note.resolved = true;
    this.scene.remove(note.mesh);

    this.misses++;
    this.combo = 0;
    this.recordTiming('MISS', '');

    if (hitObstacle) {
      this.audio.playFretBuzz();
      this.addTrauma(0.58);
      if (!this.reducedMotion) this.hitstopTimer = Math.max(this.hitstopTimer, 0.062);
      this.flashImpact(note.mesh.position.x, 0xff295d, 8.0);
      this.shards.spawnBurst(note.mesh.position, 0xff295d, 12, 1.18);
      this.vibrate([40, 30, 40]);
    } else {
      this.audio.playMissThud();
      this.addTrauma(0.16);
    }
  }

  private finishRun(): void {
    this.phase = 'gameover';
    this.overdriveActive = false;
    this.hitstopTimer = 0;
    this.finaleCoastTimer = 0;
    this.audio.stopTrack();
    this.usingRealTrack = false;
    this.audio.playChordStrum(false);

    const total = this.hits + this.misses;
    const accuracy = total > 0 ? Math.round((this.hits / total) * 100) : 100;
    const perfectRatio = total > 0 ? this.perfectCount / total : 1;
    const grade = computeGrade(accuracy, this.score, perfectRatio);
    const activeBpm = this.getActiveBpm();

    const key = pbKey(this.settings.song, this.settings.mode, activeBpm, this.settings.dailyChallenge);
    let prevBest = 0;
    try {
      prevBest = Number(localStorage.getItem(key) || '0') || 0;
    } catch {
      prevBest = 0;
    }
    const isNewBest = this.score > prevBest;
    const personalBest = isNewBest ? this.score : prevBest;
    if (isNewBest) {
      try {
        localStorage.setItem(key, String(personalBest));
      } catch {
        // Ignore storage quota errors
      }
    }

    this.emitHud();
    this.onRunComplete({
      score: this.score,
      maxCombo: this.maxCombo,
      accuracy,
      hits: this.hits,
      misses: this.misses,
      dodges: this.dodges,
      perfectCount: this.perfectCount,
      greatCount: this.greatCount,
      goodCount: this.goodCount,
      grade,
      song: this.settings.song,
      key: this.settings.key,
      mode: this.settings.mode,
      bpm: activeBpm,
      dailyChallenge: this.settings.dailyChallenge,
      dailyLabel: this.dailyLabel,
      seed: this.currentSeed,
      personalBest,
      isNewBest,
    });

    trackEvent('level_end', {
      level_name: `${this.settings.song}_${activeBpm}`,
      song: this.settings.song,
      success: true,
      daily: this.settings.dailyChallenge,
      grade,
      accuracy_bucket: accuracyBucket(accuracy),
      duration_s: APP_CONFIG.runDurationSeconds,
    });
    trackEvent('post_score', {
      score: this.score,
      level: activeBpm,
      song: this.settings.song,
      grade,
      new_best: isNewBest,
    });
  }

  private clearNotes(): void {
    for (const n of this.notes) {
      this.scene.remove(n.mesh);
    }
    this.notes = [];
    for (const a of this.phraseArches) {
      this.scene.remove(a);
    }
    this.phraseArches = [];
  }

  private syncSharedMaterialColors(targetPal: typeof BIOME_PALETTES.Major): void {
    if (this.colorblindMode) {
      this.bassNoteMat.color.setHex(CB_BASS_HEX);
      this.bassNoteMat.emissive.setHex(CB_BASS_HEX);
      this.trebleNoteMat.color.setHex(CB_TREBLE_HEX);
      this.trebleNoteMat.emissive.setHex(CB_TREBLE_HEX);
      this.sustainBassMat.color.setHex(CB_BASS_HEX);
      this.sustainTrebleMat.color.setHex(CB_TREBLE_HEX);
      this.chordBarMat.color.setHex(CB_CHORD_HEX);
      this.chordBarMat.emissive.setHex(CB_CHORD_HEX);
      this.chordCurtainMat.color.setHex(CB_CHORD_HEX);
      this.obstacleMat.emissive.setHex(CB_OBSTACLE_HEX);
      this.obstacleWireMat.color.setHex(0xffffff);
      this.bassDiscMat.color.setHex(CB_BASS_HEX);
      this.trebleDiscMat.color.setHex(CB_TREBLE_HEX);
    } else {
      this.bassNoteMat.color.copy(this.curBass);
      this.bassNoteMat.emissive.copy(this.curBass);
      this.trebleNoteMat.color.copy(this.curTreble);
      this.trebleNoteMat.emissive.copy(this.curTreble);
      this.sustainBassMat.color.copy(this.curBass);
      this.sustainTrebleMat.color.copy(this.curTreble);
      this.chordBarMat.color.copy(this.curHalo);
      this.chordBarMat.emissive.copy(this.curBass);
      this.chordCurtainMat.color.copy(this.curHalo);
      this.obstacleMat.emissive.setHex(0xff295d);
      this.obstacleWireMat.color.setHex(0xff5c8a);
      this.bassDiscMat.color.copy(this.curBass);
      this.trebleDiscMat.color.copy(this.curTreble);
    }
    this.archMat.color.copy(this.curHalo);
    this.sceneryLod.setBiomeColors(targetPal.haloHex);
    this.shadowRig.setColor(targetPal.sunCore.getHex());
  }

  private update(rawDt: number): void {
    let dt = rawDt;
    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - rawDt);
      dt = rawDt * 0.12;
    } else if (this.finaleCoastTimer > 0) {
      this.finaleCoastTimer = Math.max(0, this.finaleCoastTimer - rawDt);
      dt = rawDt * 0.36;
      if (this.finaleCoastTimer <= 0) {
        this.finishRun();
        return;
      }
    }

    this.elapsedClock += dt;
    this.kickPhase = Math.min(2.0, this.kickPhase + rawDt * 2.2);
    const speed = this.getScrollSpeed();

    // Smoothly lerp dynamic biome palette based on MusicalMode & Overdrive
    const targetPal = this.overdriveActive ? OVERDRIVE_PALETTE : BIOME_PALETTES[this.settings.mode];
    const lerpRate = Math.min(1, rawDt * 2.6);
    this.curZenith.lerp(targetPal.zenith, lerpRate);
    this.curMidSky.lerp(targetPal.midSky, lerpRate);
    this.curHorizon.lerp(targetPal.horizon, lerpRate);
    this.curSun.lerp(targetPal.sunCore, lerpRate);
    this.curRidge.lerp(targetPal.ridge, lerpRate);
    this.curBasin.lerp(targetPal.basinMist, lerpRate);
    this.tmpColor.setHex(targetPal.bassHex);
    this.curBass.lerp(this.tmpColor, lerpRate);
    this.tmpColor.setHex(targetPal.trebleHex);
    this.curTreble.lerp(this.tmpColor, lerpRate);
    this.tmpColor.setHex(targetPal.haloHex);
    this.curHalo.lerp(this.tmpColor, lerpRate);
    this.syncSharedMaterialColors(targetPal);

    this.haloMat.color.copy(this.curHalo);
    this.haloInnerMat.color.copy(this.curTreble);
    this.haloRing.rotation.z += dt * (this.overdriveActive ? 0.55 : 0.18);
    this.haloInnerRing.rotation.z -= dt * (this.overdriveActive ? 0.85 : 0.32);
    this.haloRing.scale.setScalar(1 + this.beatPulse * 0.045);
    this.haloInnerRing.scale.setScalar(1 + this.beatPulse * 0.065);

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

    for (let i = this.phraseArches.length - 1; i >= 0; i--) {
      const arch = this.phraseArches[i];
      arch.position.z += speed * dt * 0.96;
      if (arch.position.z > 14) {
        this.scene.remove(arch);
        this.phraseArches.splice(i, 1);
      }
    }

    const targetX = laneToX(this.targetLane);
    const dx = targetX - this.currentX;
    this.currentX += dx * Math.min(1, rawDt * 18);
    const desiredBank = THREE.MathUtils.clamp(-dx * 0.24, -0.45, 0.45);
    this.currentBank += (desiredBank - this.currentBank) * Math.min(1, rawDt * 14);
    // Predictive camera banking (+/- 2.6 deg max, gated by reducedMotion)
    const desiredCamBank = this.reducedMotion ? 0 : THREE.MathUtils.clamp(-dx * 0.015, -0.045, 0.045);
    this.camBank += (desiredCamBank - this.camBank) * Math.min(1, rawDt * 6);

    this.pickBobPhase += rawDt * (this.phase === 'playing' ? 6.5 : 2.6);
    const bob = Math.sin(this.pickBobPhase) * 0.06;
    this.pickGroup.position.set(this.currentX, 0.24 + bob, HIT_Z);
    this.pickGroup.rotation.z = this.currentBank;
    this.pickGroup.rotation.x = this.overdriveActive ? -0.1 : -0.04;
    const stretch = 1 + this.pickScalePulse;
    const squash = 1 - this.pickScalePulse * 0.35;
    this.pickGroup.scale.set(stretch, squash, stretch);

    this.pickRimMat.color.copy(this.curHalo);
    this.pickRimMat.emissive.copy(this.curHalo);
    this.pickSssMat.color.copy(this.curHalo);
    this.pickSssMat.opacity = this.overdriveActive ? 0.38 : 0.2 + this.beatPulse * 0.1;
    this.pickBeamMat.color.copy(this.curHalo);
    this.pickBeamMat.opacity = this.overdriveActive ? 0.22 : 0.11 + this.beatPulse * 0.04;
    this.sunShaftMat.color.copy(this.curHalo);
    this.sunShaftMat.opacity = this.overdriveActive ? 0.12 : 0.07 + this.beatPulse * 0.03;

    const trailMat = this.trailMesh.material as THREE.MeshBasicMaterial;
    trailMat.color.copy(this.curHalo);
    trailMat.opacity = this.overdriveActive ? 0.6 : 0.28 + Math.min(0.24, this.combo * 0.008);

    // Sparks beneath pick
    (this.sparkPoints.material as THREE.PointsMaterial).color.copy(this.curHalo);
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

    // Drifting foreground bokeh motes
    (this.bokehPoints.material as THREE.PointsMaterial).color.copy(this.curHalo);
    for (let i = 0; i < this.bokehCount; i++) {
      const o = i * 3;
      this.bokehPositions[o + 2] += speed * 0.28 * dt;
      this.bokehPositions[o + 1] += Math.sin(this.elapsedClock + i) * 0.006;
      if (this.bokehPositions[o + 2] > 10) {
        this.bokehPositions[o + 2] = -52;
        this.bokehPositions[o] = (Math.random() - 0.5) * 18;
      }
    }
    (this.bokehPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // Slipstream speed lines
    const lineMat = this.speedLines.material as THREE.LineBasicMaterial;
    lineMat.color.copy(this.curHalo);
    lineMat.opacity = this.reducedMotion
      ? 0
      : this.phase === 'playing'
        ? this.overdriveActive
          ? 0.52
          : 0.16 + Math.min(0.24, this.combo * 0.008)
        : 0.1;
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

    // Standing-wave sine displacement on plucked guitar strings
    for (let i = 0; i < 6; i++) {
      this.stringEnergy[i] = Math.max(0, this.stringEnergy[i] - rawDt * 2.1);
      const energy = this.stringEnergy[i];
      const mesh = this.stringMeshes[i];
      const posAttr = mesh.geometry.attributes.position as THREE.BufferAttribute;
      const base = this.stringBaseVerts[i];

      if (energy > 0.02) {
        const phase = this.elapsedClock * 68 + i * 1.9;
        for (let v = 0; v < posAttr.count; v++) {
          const zVal = base[v * 3 + 2];
          const env = Math.exp(-Math.abs(zVal - HIGHWAY_LENGTH * 0.42) * 0.032);
          const disp = Math.sin(zVal * 0.45 + phase) * 0.12 * energy * env;
          posAttr.array[v * 3] = base[v * 3] + disp;
        }
        posAttr.needsUpdate = true;
      }

      const mat = this.stringMaterials[i];
      mat.emissiveIntensity = 0.34 + energy * 1.45;
      if (energy > 0.35) {
        mat.emissive.setHex(0xfff0c2);
      } else {
        mat.emissive.copy(i < 3 ? this.curBass : this.curTreble);
      }
    }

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
      // Master clock driven by AudioContext.currentTime — hit-stop NEVER drifts song time
      const audioNow = this.audio.getCurrentTime();
      if (this.usingRealTrack) {
        this.songTime = this.audio.getTrackTime();
      } else if (audioNow > 0) {
        const nextSongTime = Math.max(0, audioNow - this.runStartAudioTime - this.pausedAudioAccum);
        this.songTime = Math.max(this.songTime, nextSongTime);
      } else {
        this.songTime += rawDt;
      }

      this.runTime = this.songTime;
      const judgedTime = this.getJudgedSongTime();

      if (this.runTime >= APP_CONFIG.runDurationSeconds && this.finaleCoastTimer <= 0) {
        this.finaleCoastTimer = FINALE_COAST_SECONDS;
        this.showBanner('FINALE FINISH');
        this.spawnPulseRing(this.curHalo.getHex(), 2.8);
        this.audio.playMilestoneChime(2);
      }

      if (this.finaleCoastTimer <= 0) {
        this.section = getSongSection(this.runTime);
        if (this.section !== this.lastSection) {
          this.lastSection = this.section;
          this.spawnPhraseArch();
          this.audio.playSectionRiser();
          this.showBanner(this.section);
          this.fovSurge = Math.max(this.fovSurge, 4.2);
        }

        if (this.overdriveActive) {
          this.overdriveTimer -= rawDt;
          this.overdriveCharge = Math.max(0, this.overdriveTimer / 8.0);
          if (this.overdriveTimer <= 0) {
            this.overdriveActive = false;
            this.overdriveCharge = 0;
          }
        }

        const activeBpm = this.getActiveBpm();
        const beatDuration = 60 / activeBpm;
        const track = SONG_TRACKS[this.settings.song];
        const firstOffset = track.firstBeatOffset;

        // 1) Lookahead AudioContext beat scheduler for Synth Jam (~120ms ahead)
        if (!this.usingRealTrack && audioNow > 0) {
          const lookaheadSec = 0.12;
          while (true) {
            const beatSongTime = firstOffset + this.nextAudioBeat * beatDuration;
            if (beatSongTime > this.songTime + lookaheadSec) break;
            if (beatSongTime >= APP_CONFIG.runDurationSeconds) break;
            const whenCtx = this.runStartAudioTime + this.pausedAudioAccum + beatSongTime;
            this.audio.triggerBeatAt(
              whenCtx,
              this.nextAudioBeat,
              this.overdriveActive,
              getSongSection(beatSongTime)
            );
            this.nextAudioBeat++;
          }
        }

        // 2) Visual beat pulse locked to judgedSongTime
        const currentBeatFloor = Math.floor((judgedTime - firstOffset) / beatDuration);
        if (currentBeatFloor > this.lastVisualBeat && currentBeatFloor >= 0) {
          this.lastVisualBeat = currentBeatFloor;
          this.beatPulse = 1.0;
          this.kickPhase = 0;
        }

        // 3) Spawn notes ahead so every note lands on HIT_Z at its exact beat targetTime
        const travelTime = Math.abs(SPAWN_Z - HIT_Z) / this.getBaseScrollSpeed();
        while (true) {
          const beatSongTime = firstOffset + this.nextSpawnBeat * beatDuration;
          if (beatSongTime > judgedTime + travelTime + 0.35) break;
          if (beatSongTime >= APP_CONFIG.runDurationSeconds - 1.5) break;
          if (beatSongTime >= 1.2) {
            const beatSection = getSongSection(beatSongTime);
            const events = this.chart.nextBeatEvents(this.nextSpawnBeat, beatSection);
            for (const ev of events) {
              this.spawnNote(ev.kind, ev.lane, beatSongTime, ev.lengthBeats ?? 0);
            }
          }
          this.nextSpawnBeat++;
        }
      }

      for (let i = this.notes.length - 1; i >= 0; i--) {
        const note = this.notes[i];
        const dtToHit = note.targetTime - judgedTime;
        const deltaMs = -dtToHit * 1000;
        note.z = HIT_Z - dtToHit * speed;
        note.mesh.position.z = note.z;

        if (note.kind === 'gem') {
          note.mesh.children[0].rotation.y += dt * note.spinSpeed;
          note.mesh.children[0].rotation.x += dt * note.spinSpeed * 0.5;
        } else if (note.kind === 'obstacle') {
          note.mesh.children[0].rotation.y += dt * 3.0;
          note.mesh.children[1].rotation.y += dt * 3.0;
        }

        if (note.kind === 'sustain' && !note.resolved) {
          const headReached = deltaMs >= PASSIVE_EARLY_MS;
          const tailPassed = judgedTime > note.targetTime + note.lengthSec + 0.12;
          const onLane = Math.abs(this.currentX - note.mesh.position.x) < LANE_WIDTH * 0.68;

          if (headReached && !tailPassed) {
            if (onLane) {
              if (!note.holding) {
                note.holding = true;
                const prevCombo = this.combo;
                this.hits++;
                this.combo++;
                if (this.combo > this.maxCombo) this.maxCombo = this.combo;
                this.checkComboMilestone(prevCombo);
                this.recordTiming('GREAT', '');
                this.audio.playGuitarPluck(note.lane, this.combo, this.overdriveActive);
              }
              this.stringEnergy[note.lane] = Math.max(this.stringEnergy[note.lane], 0.85);
              note.holdTickAccum += rawDt;
              if (note.holdTickAccum >= 0.14) {
                note.holdTickAccum = 0;
                this.score += 35 * this.getMultiplier();
                if (!this.overdriveActive) this.overdriveCharge = Math.min(1, this.overdriveCharge + 0.02);
                this.audio.playSustainShimmer(note.lane);
              }
            }
          } else if (tailPassed) {
            note.resolved = true;
            this.scene.remove(note.mesh);
            if (!note.holding) {
              this.misses++;
              this.combo = 0;
              this.recordTiming('MISS', '');
            }
          }
          continue;
        }

        // Fixed-ms hit evaluation (independent of scroll speed, BPM, or Overdrive)
        if (!note.resolved) {
          const inPassiveWindow = deltaMs >= PASSIVE_EARLY_MS && deltaMs <= PASSIVE_LATE_MS;
          if (inPassiveWindow) {
            if (note.kind === 'gem') {
              if (Math.abs(this.currentX - note.mesh.position.x) < LANE_WIDTH * 0.62) {
                this.resolveHit(note, false, false, deltaMs);
              }
            } else if (note.kind === 'chord') {
              this.resolveHit(note, true, false, deltaMs);
            } else if (note.kind === 'obstacle') {
              if (Math.abs(this.currentX - note.mesh.position.x) < LANE_WIDTH * 0.56) {
                if (this.overdriveActive) {
                  note.resolved = true;
                  this.scene.remove(note.mesh);
                  this.score += 180 * this.getMultiplier();
                  this.shards.spawnBurst(note.mesh.position, 0x38d9c0, 10, 1.2);
                  this.addTrauma(0.26);
                  this.flashImpact(note.mesh.position.x, 0x38d9c0, 6.5);
                } else {
                  this.resolveMiss(note, true);
                }
              }
            }
          } else if (deltaMs > MISS_AFTER_MS) {
            if (note.kind === 'obstacle') {
              note.resolved = true;
              this.scene.remove(note.mesh);
              this.dodges++;
              if (Math.abs(note.lane - this.targetLane) === 1) {
                this.score += 60 * this.getMultiplier();
                this.recordTiming('CLOSE!', '');
                this.audio.playCloseDodgeZing();
                this.shards.spawnBurst(this.pickGroup.position, this.curTreble.getHex(), 6, 0.75);
              }
            } else {
              this.resolveMiss(note, false);
            }
          }
        }

        if (note.resolved && note.z - note.lengthWorld > 5) {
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
    this.skyMat.uniforms.uZenith.value.copy(this.curZenith);
    this.skyMat.uniforms.uMidSky.value.copy(this.curMidSky);
    this.skyMat.uniforms.uHorizon.value.copy(this.curHorizon);
    this.skyMat.uniforms.uSunColor.value.copy(this.curSun);

    this.cloudMat.uniforms.uTime.value = this.elapsedClock;
    this.cloudMat.uniforms.uBeat.value = this.beatPulse;
    this.cloudMat.uniforms.uOverdrive.value = smoothOv;
    this.cloudMat.uniforms.uShadowColor.value.copy(this.curBasin);
    this.cloudMat.uniforms.uRimColor.value.copy(this.curRidge);
    this.cloudMat.uniforms.uSunGlowColor.value.copy(this.curSun);

    this.canyonMat.uniforms.uTime.value = this.elapsedClock;
    this.canyonMat.uniforms.uSpeed.value = this.phase === 'paused' ? 0 : speed * 0.85;
    this.canyonMat.uniforms.uBeat.value = this.beatPulse;
    this.canyonMat.uniforms.uOverdrive.value = smoothOv;
    this.canyonMat.uniforms.uRidgeColor.value.copy(this.curRidge);
    this.canyonMat.uniforms.uHorizonMist.value.copy(this.curHorizon);
    this.canyonMat.uniforms.uBasinMist.value.copy(this.curBasin);

    this.lakeMat.uniforms.uTime.value = this.elapsedClock;
    this.lakeMat.uniforms.uSpeed.value = this.phase === 'paused' ? 0 : speed * 0.85;
    this.lakeMat.uniforms.uBeat.value = this.beatPulse;
    this.lakeMat.uniforms.uKickPhase.value = this.kickPhase;
    this.lakeMat.uniforms.uOverdrive.value = smoothOv;
    this.lakeMat.uniforms.uHorizonColor.value.copy(this.curHorizon);
    this.lakeMat.uniforms.uSunColor.value.copy(this.curSun);
    this.lakeMat.uniforms.uBasinColor.value.copy(this.curBasin);
    this.lakeMat.uniforms.uBassColor.value.copy(this.curBass);
    this.lakeMat.uniforms.uTrebleColor.value.copy(this.curTreble);
    this.lakeMat.uniforms.uStringEnergy.value = this.stringEnergy;

    this.highwayMat.uniforms.uTime.value = this.elapsedClock;
    this.highwayMat.uniforms.uScroll.value = this.scrollOffset;
    this.highwayMat.uniforms.uBeat.value = this.beatPulse;
    this.highwayMat.uniforms.uOverdrive.value = smoothOv;
    this.highwayMat.uniforms.uActiveLane.value = this.targetLane;
    this.highwayMat.uniforms.uBassColor.value.copy(this.curBass);
    this.highwayMat.uniforms.uTrebleColor.value.copy(this.curTreble);
    this.highwayMat.uniforms.uHaloColor.value.copy(this.curHalo);
    this.highwayMat.uniforms.uStringEnergy.value = this.stringEnergy;

    const shake = this.trauma * this.trauma;
    const baseFov = this.getBaseFov(this.camera.aspect);
    const targetFov = this.reducedMotion
      ? baseFov
      : baseFov + this.fovSurge + (this.overdriveActive ? 6 : 0) + this.beatPulse * 1.6;
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, rawDt * 10));
    this.camera.updateProjectionMatrix();

    const shakeX = (Math.random() - 0.5) * shake * 0.65;
    const shakeY = (Math.random() - 0.5) * shake * 0.45;
    const shakeRoll = (Math.random() - 0.5) * shake * 0.045;
    this.camera.position.x =
      THREE.MathUtils.lerp(this.camera.position.x, this.currentX * 0.28, rawDt * 6) + shakeX;
    this.camera.position.y = 4.4 + this.beatPulse * 0.08 + shakeY;
    this.camera.position.z = THREE.MathUtils.lerp(this.camera.position.z, this.camBaseZ, rawDt * 6);
    this.camera.lookAt(this.currentX * 0.16, 0.25, -18);
    this.camera.rotation.z += this.camBank + shakeRoll;

    this.hudEmitAccum += rawDt;
    if (this.hudEmitAccum >= 0.05) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }
  }

  private emitHud(): void {
    const total = this.hits + this.misses;
    const accuracy = total > 0 ? Math.round((this.hits / total) * 100) : 100;
    const perfectRatio = total > 0 ? this.perfectCount / total : 1;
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
      perfectCount: this.perfectCount,
      greatCount: this.greatCount,
      goodCount: this.goodCount,
      section: this.section,
      timeRemaining: remaining,
      progress: Math.min(1, this.runTime / APP_CONFIG.runDurationSeconds),
      muted: this.audio.isMuted(),
      activeLane: this.targetLane,
      activeBpm: this.getActiveBpm(),
      beatPulse: this.beatPulse,
      grade: computeGrade(accuracy, this.score, perfectRatio),
      lastTiming: this.lastTiming,
      banner: this.banner,
      dailyLabel: this.dailyLabel,
      seed: this.currentSeed,
      targetScore: this.targetScore,
      contextLost: this.contextLost,
      audioLoading: this.audioLoading,
      calibrationMs: this.calibrationMs,
      colorblindMode: this.colorblindMode,
      settings: this.settings,
    });
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    const rawMs = now - this.lastFrameTime;
    const dt = Math.min(0.05, Math.max(0.001, rawMs / 1000));
    this.lastFrameTime = now;

    // Lightweight Dynamic Resolution Scaling (DRS) check every ~1.2s
    if (!this.contextLost && this.settings.quality !== 'low') {
      this.avgFrameMs = this.avgFrameMs * 0.92 + Math.min(100, rawMs) * 0.08;
      this.drsAccum += dt;
      if (this.drsAccum >= 1.2) {
        this.drsAccum = 0;
        const curScale = this.pipeline.getResolutionScale();
        if (this.avgFrameMs > 28 && curScale > 0.65) {
          this.pipeline.setResolutionScale(curScale - 0.1);
        } else if (this.avgFrameMs < 15.5 && curScale < 1.0) {
          this.pipeline.setResolutionScale(curScale + 0.08);
        }
      }
    }

    if (this.contextLost) return;
    if (this.phase !== 'paused') {
      this.update(dt);
    }
    const baseBlur =
      this.phase === 'playing'
        ? Math.min(
            0.022,
            this.combo * 0.00055 + (this.settings.bpm - 96) * 0.00012 + (this.overdriveActive ? 0.014 : 0)
          )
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
    const aspect = w / Math.max(1, h);
    this.camera.aspect = aspect;
    this.updateCameraRestZ(aspect);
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
      const tag = document.activeElement?.tagName;
      const isInteractive = tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'A' || tag === 'SUMMARY';
      if (this.phase === 'playing') {
        e.preventDefault();
        this.triggerStrum();
      } else if (!isInteractive && (this.phase === 'menu' || this.phase === 'gameover')) {
        e.preventDefault();
        void this.startRun();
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
    const norm = THREE.MathUtils.clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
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

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    this.emitHud();
  };

  private handleContextRestored = (): void => {
    this.contextLost = false;
    this.lastFrameTime = performance.now();
    this.emitHud();
  };

  private handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.pointerDown = false;
      if (this.phase === 'playing') {
        this.togglePause();
      } else {
        this.audio.suspend();
      }
    } else if (this.phase === 'playing') {
      this.audio.resume();
    }
  };

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('webglcontextlost', this.handleContextLost, false);
    dom.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    const dom = this.renderer.domElement;
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('webglcontextlost', this.handleContextLost);
    dom.removeEventListener('webglcontextrestored', this.handleContextRestored);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);

    this.clearNotes();
    this.audio.stopTrack();
    this.gemGeo.dispose();
    this.trebleBoxGeo.dispose();
    this.sustainUnitGeo.dispose();
    this.chordGeo.dispose();
    this.chordBeamGeo.dispose();
    this.obstacleGeo.dispose();
    this.obstacleEdgeGeo.dispose();
    this.contactDiscGeo.dispose();
    this.archGeo.dispose();
    this.ringGeo.dispose();
    this.bassNoteMat.dispose();
    this.trebleNoteMat.dispose();
    this.sustainBassMat.dispose();
    this.sustainTrebleMat.dispose();
    this.chordBarMat.dispose();
    this.chordCurtainMat.dispose();
    this.obstacleMat.dispose();
    this.obstacleWireMat.dispose();
    this.archMat.dispose();
    this.bassDiscMat.dispose();
    this.trebleDiscMat.dispose();
    this.obsDiscMat.dispose();

    this.shards.dispose();
    this.textures.dispose();
    this.pipeline.dispose();
    this.shadowRig.dispose();
    this.sceneryLod.dispose();
    this.renderer.dispose();
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }
}
