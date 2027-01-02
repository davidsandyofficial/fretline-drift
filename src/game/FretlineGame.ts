import * as THREE from 'three';
import { AudioEngine } from '../audio/AudioEngine';
import type { MicPitchEngine, MicStartResult } from '../audio/MicPitchEngine';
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
  ControlMode,
  DailyStreakState,
  GamePhase,
  HudSnapshot,
  LaneMode,
  MicReading,
  MicStatus,
  MusicalKey,
  MusicalMode,
  QualityTier,
  RunSettings,
  RunSummary,
  SongChartData,
  SongId,
  SongSection,
  TimingDrift,
  TimingFeedback,
  TimingGrade,
} from '../types';
import { BIOME_PALETTES, OVERDRIVE_PALETTE } from './BiomePalettes';
import {
  ChartGenerator,
  foldLane,
  generateRandomSeed,
  getDailySeed,
  getSongSection,
  getTodayDailyLabel,
  isValidDateLabel,
  loadSongChart,
  readDailyStreak,
  recordDailyPlay,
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
// Unified flat geometry (CURVE_Y = 0) so deck, strings, notes, hold ribbons, hit-bar, pick, canyon & lake align 100%
const CURVE_Y = 0.0;
const FINALE_COAST_SECONDS = 1.1;

interface SegmentBucket {
  perfect: number;
  good: number;
  miss: number;
  overdrive: boolean;
}

function laneToX(lane: number, laneCount: number = APP_CONFIG.laneCount): number {
  const spacing = HIGHWAY_WIDTH / laneCount;
  return (lane - (laneCount - 1) / 2) * spacing;
}

/**
 * Inject view-dependent Fresnel rim lighting into MeshStandardMaterial / MeshPhysicalMaterial
 * so notes and the guitar pick pop cleanly from the fretboard at grazing angles.
 */
function applyFresnelRim(mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial, strength = 0.85): void {
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `
      vec3 fresnelN = normalize(vNormal);
      vec3 fresnelV = normalize(vViewPosition);
      float fresnelTerm = pow(1.0 - max(dot(fresnelN, fresnelV), 0.0), 2.5);
      gl_FragColor.rgb += (emissive + vec3(0.35, 0.45, 0.55)) * fresnelTerm * ${strength.toFixed(2)};
      #include <dithering_fragment>
      `
    );
  };
  mat.customProgramCacheKey = () => `fresnel_${strength.toFixed(2)}`;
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
    key: 'E',
    mode: 'Minor',
    bpm: 118,
    quality: 'balanced',
    dailyChallenge: false,
    laneMode: '4lane',
    controlMode: 'slide',
  };
  private dailyLabel = getTodayDailyLabel();
  private customSeed: number | null = null;
  private currentSeed = generateRandomSeed();
  private targetScore: number | null = null;
  private audioLoading = false;
  private calibrationMs = 0;
  private micLatencyMs = 0;
  private mic: MicPitchEngine | null = null;
  private async ensureMic(): Promise<MicPitchEngine> {
    if (this.mic) return this.mic;
    const { MicPitchEngine } = await import('../audio/MicPitchEngine');
    const engine = new MicPitchEngine();
    engine.setCallbacks({
      onReading: (reading) => {
        this.micActiveLane = reading.lane;
        this.onMicReading?.(reading);
      },
      onPluck: (lane) => {
        this.triggerMicPluck(lane);
      },
      onSustainChange: (lane) => {
        this.micActiveLane = lane;
      },
    });
    this.mic = engine;
    return engine;
  }
  private micStatus: MicStatus = 'idle';
  private micActiveLane: number | null = null;
  private onMicReading?: (reading: MicReading) => void;
  private onMicFallback?: (message: string) => void;
  private colorblindMode = false;
  private activeEnvKey: MusicalMode | 'Overdrive' = 'Major';
  private activeSongChart: SongChartData | null = null;
  private nextChartNoteIdx = 0;
  private lanesDown = [false, false, false, false, false, false];
  private spaceHeld = false;
  private activeHoldLane: number | null = null;
  private approachingHold = false;
  private segmentBuckets: SegmentBucket[] = [];
  private dailyStreak: DailyStreakState = readDailyStreak();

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
  private pickVelX = 0;
  private pickScaleVel = 0;
  private hitFlash = 0;
  private lastHitFlashMs = 0;
  private drsWarmup = true;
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
    const isCoarsePointer = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isCoarsePointer ? 1.5 : 2));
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
      const savedMicCal = Number(localStorage.getItem('sml_fd_mic_latency_ms'));
      if (Number.isFinite(savedMicCal)) {
        this.micLatencyMs = Math.max(-150, Math.min(150, Math.round(savedMicCal)));
      }
      this.colorblindMode = localStorage.getItem('sml_fd_colorblind') === '1';
      const savedLane = localStorage.getItem('sml_fd_lane_mode');
      if (savedLane === '4lane' || savedLane === '6string') {
        this.settings.laneMode = savedLane;
      }
      this.audio.setLaneCount(this.getLaneCount());
      const savedCtrl = localStorage.getItem('sml_fd_control_mode_v2');
      if (savedCtrl === 'slide' || savedCtrl === 'tap' || savedCtrl === 'classic') {
        this.settings.controlMode = savedCtrl;
      }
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
    this.syncLaneLayout();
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
      emissiveIntensity: 1.35,
      metalness: 0.5,
      roughness: 0.16,
      envMapIntensity: 1.45,
    });
    applyFresnelRim(this.bassNoteMat, 0.9);
    this.trebleNoteMat = new THREE.MeshStandardMaterial({
      color: pal.trebleHex,
      emissive: pal.trebleHex,
      emissiveIntensity: 1.35,
      metalness: 0.5,
      roughness: 0.16,
      envMapIntensity: 1.45,
    });
    applyFresnelRim(this.trebleNoteMat, 0.9);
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
      emissiveIntensity: 1.5,
      metalness: 0.55,
      roughness: 0.18,
      transparent: true,
      opacity: 0.94,
    });
    applyFresnelRim(this.chordBarMat, 0.85);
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
        uOverdriveCharge: { value: 0 },
        uComboEnergy: { value: 0 },
        uActiveLane: { value: 1 },
        uLaneCount: { value: 4.0 },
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
    applyFresnelRim(bodyMat, 0.78);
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

  public getLaneCount(): number {
    return this.settings.laneMode === '4lane' ? 4 : 6;
  }

  public getRunDuration(): number {
    if (this.activeSongChart && this.activeSongChart.durationSec > 10) {
      return this.activeSongChart.durationSec;
    }
    return APP_CONFIG.runDurationSeconds;
  }

  private syncLaneLayout(): void {
    const count = this.getLaneCount();
    for (let i = 0; i < this.stringMeshes.length; i++) {
      const visible = i < count;
      this.stringMeshes[i].visible = visible;
      if (visible) {
        this.stringMeshes[i].position.x = laneToX(i, count);
      }
    }
    if (this.highwayMat) {
      this.highwayMat.uniforms.uLaneCount.value = count;
    }
    this.targetLane = Math.max(0, Math.min(count - 1, this.targetLane));
  }

  public setLaneMode(laneMode: LaneMode): void {
    if (this.settings.laneMode === laneMode) return;
    this.settings = { ...this.settings, laneMode };
    try {
      localStorage.setItem('sml_fd_lane_mode', laneMode);
    } catch {
      // Ignore storage restrictions
    }
    this.syncLaneLayout();
    this.emitHud();
  }

  public setMicCallbacks(opts: {
    onReading?: (reading: MicReading) => void;
    onFallback?: (message: string) => void;
  }): void {
    this.onMicReading = opts.onReading;
    this.onMicFallback = opts.onFallback;
  }

  public getMicLatencyMs(): number {
    return this.micLatencyMs;
  }

  public setMicLatencyMs(ms: number): void {
    this.micLatencyMs = Math.max(-150, Math.min(150, Math.round(ms)));
    try {
      localStorage.setItem('sml_fd_mic_latency_ms', String(this.micLatencyMs));
    } catch {
      // Ignore storage restrictions
    }
    this.emitHud();
  }

  public getMicStatus(): MicStatus {
    return this.micStatus;
  }

  public isMicActive(): boolean {
    return this.mic ? this.mic.isActive() : false;
  }

  public async startMic(): Promise<MicStartResult> {
    this.micStatus = 'starting';
    this.emitHud();
    const mic = await this.ensureMic();
    const res = await mic.start();
    if (res.ok) {
      this.micStatus = 'active';
    } else {
      this.micStatus = res.reason === 'denied' ? 'denied' : 'unavailable';
    }
    this.emitHud();
    return res;
  }

  public stopMic(): void {
    this.mic?.stop();
    this.micStatus = 'idle';
    this.micActiveLane = null;
    this.emitHud();
  }

  public async enableMicMode(): Promise<boolean> {
    if (this.settings.laneMode !== '6string') {
      this.settings = { ...this.settings, laneMode: '6string' };
      try {
        localStorage.setItem('sml_fd_lane_mode', '6string');
      } catch {
        // Ignore storage restrictions
      }
      this.syncLaneLayout();
    }
    this.settings = { ...this.settings, controlMode: 'mic' };
    this.emitHud();

    const res = await this.startMic();
    if (!res.ok) {
      // Graceful fallback to Slide mode
      this.settings = { ...this.settings, controlMode: 'slide' };
      try {
        localStorage.setItem('sml_fd_control_mode_v2', 'slide');
      } catch {
        // Ignore storage restrictions
      }
      this.emitHud();
      this.onMicFallback?.(res.message);
      return false;
    }

    try {
      localStorage.setItem('sml_fd_control_mode_v2', 'mic');
    } catch {
      // Ignore storage restrictions
    }
    this.emitHud();
    return true;
  }

  public setControlMode(controlMode: ControlMode): void {
    if (controlMode === 'mic') {
      void this.enableMicMode();
      return;
    }
    if (this.settings.controlMode === 'mic' && this.mic?.isActive()) {
      this.stopMic();
    }
    if (this.settings.controlMode === controlMode) return;
    this.settings = { ...this.settings, controlMode };
    try {
      localStorage.setItem('sml_fd_control_mode_v2', controlMode);
    } catch {
      // Ignore storage restrictions
    }
    this.emitHud();
  }

  private initSegments(): void {
    const count = this.activeSongChart ? 16 : 12;
    this.segmentBuckets = Array.from({ length: count }, () => ({
      perfect: 0,
      good: 0,
      miss: 0,
      overdrive: false,
    }));
  }

  private recordSegment(outcome: 'perfect' | 'good' | 'miss'): void {
    if (this.segmentBuckets.length === 0) return;
    const dur = Math.max(1, this.getRunDuration());
    const idx = Math.max(
      0,
      Math.min(this.segmentBuckets.length - 1, Math.floor((this.runTime / dur) * this.segmentBuckets.length))
    );
    const b = this.segmentBuckets[idx];
    if (outcome === 'perfect') b.perfect++;
    else if (outcome === 'good') b.good++;
    else b.miss++;
    if (this.overdriveActive) b.overdrive = true;
  }

  private buildSegmentEmojis(): string {
    if (this.segmentBuckets.length === 0) return '🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩';
    return this.segmentBuckets
      .map((b) => {
        const hits = b.perfect + b.good;
        if (hits === 0 && b.miss === 0) return '⬛';
        if (b.overdrive && b.miss === 0 && hits > 0) return '⚡';
        if (b.miss === 0 && b.perfect >= b.good) return '🟩';
        if (b.miss === 0) return '🟨';
        if (hits >= b.miss) return '🟧';
        return '🟥';
      })
      .join('');
  }

  public setSettings(
    key: MusicalKey,
    mode: MusicalMode,
    bpm: BpmTier,
    quality?: QualityTier,
    dailyChallenge?: boolean,
    song?: SongId,
    laneMode?: LaneMode,
    controlMode?: ControlMode
  ): void {
    const nextQuality = quality ?? this.settings.quality;
    const qualityChanged = nextQuality !== this.settings.quality;
    const nextSong = song ?? this.settings.song;
    const nextLaneMode = laneMode ?? this.settings.laneMode;
    const nextControlMode = controlMode ?? this.settings.controlMode;
    this.settings = {
      song: nextSong,
      key,
      mode,
      bpm,
      quality: nextQuality,
      dailyChallenge: dailyChallenge ?? this.settings.dailyChallenge,
      laneMode: nextLaneMode,
      controlMode: nextControlMode,
    };
    this.syncLaneLayout();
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

  public setReducedMotion(enabled: boolean, persist = false): void {
    this.reducedMotion = enabled;
    if (persist) {
      try {
        localStorage.setItem('sml_fd_reduced_motion', enabled ? '1' : '0');
      } catch {
        // Ignore storage restrictions
      }
    }
    if (enabled) {
      this.trauma = 0;
      this.fovSurge = 0;
      this.hitstopTimer = 0;
      this.camBank = 0;
      this.hitFlash = 0;
    }
  }

  /**
   * WCAG 2.1 AA 2.3.1 flash-rate limiter: caps post-process hit flashes to < 3 Hz
   * (minimum 350ms between flashes) and disables them completely in Reduced Motion.
   */
  private triggerHitFlash(strength: number): void {
    if (this.reducedMotion) return;
    const now = performance.now();
    if (now - this.lastHitFlashMs < 350) return;
    this.lastHitFlashMs = now;
    this.hitFlash = Math.min(0.85, Math.max(this.hitFlash, strength));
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
    this.activeSongChart = null;
    this.nextChartNoteIdx = 0;
    if (useRealTrack) {
      this.audioLoading = true;
      this.emitHud();
      const [loadedAudio, loadedChart] = await Promise.all([
        this.audio.hasSongLoaded(this.settings.song) ? Promise.resolve(true) : this.audio.preloadSong(this.settings.song),
        loadSongChart(this.settings.song),
      ]);
      this.audioLoading = false;
      if (this.disposed) return;
      if (!loadedAudio) {
        useRealTrack = false;
      }
      this.activeSongChart = loadedChart;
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
    this.lanesDown = [false, false, false, false, false, false];
    this.spaceHeld = false;
    this.activeHoldLane = null;
    this.approachingHold = false;
    this.targetLane = Math.floor(this.getLaneCount() / 2) - 1;
    this.syncLaneLayout();
    this.initSegments();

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
    const count = this.getLaneCount();
    const prev = this.targetLane;
    this.targetLane = Math.max(0, Math.min(count - 1, this.targetLane + delta));
    if (prev !== this.targetLane) {
      this.stringEnergy[this.targetLane] = Math.max(this.stringEnergy[this.targetLane], 0.45);
      this.pickScalePulse = Math.max(this.pickScalePulse, 0.14);
    }
  }

  public setLane(lane: number): void {
    const count = this.getLaneCount();
    const clamped = Math.max(0, Math.min(count - 1, lane));
    if (clamped !== this.targetLane) {
      this.targetLane = clamped;
      this.stringEnergy[clamped] = Math.max(this.stringEnergy[clamped], 0.42);
      this.pickScalePulse = Math.max(this.pickScalePulse, 0.12);
    }
  }

  public activateOverdrive(): boolean {
    if (this.phase !== 'playing' || this.finaleCoastTimer > 0) return false;
    if (this.overdriveActive || this.overdriveCharge < 1.0) return false;
    this.audio.unlock();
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
    const count = this.getLaneCount();
    for (let i = 0; i < count; i++) this.stringEnergy[i] = 1.0;
    this.tmpVec.set(this.currentX, 0.35, HIT_Z);
    this.shards.spawnBurst(this.tmpVec, 0x38d9c0, 16, 1.4);
    this.emitHud();
    return true;
  }

  /**
   * Active tap-on-the-beat lane press (keyboard or touch tap zone).
   */
  public pressLane(lane: number): void {
    const count = this.getLaneCount();
    const clamped = Math.max(0, Math.min(count - 1, lane));
    this.lanesDown[clamped] = true;
    this.setLane(clamped);
    this.stringEnergy[clamped] = 1.0;
    this.pickScalePulse = Math.max(this.pickScalePulse, 0.24);

    if (this.phase !== 'playing' || this.finaleCoastTimer > 0) return;
    if (this.settings.controlMode !== 'tap') return; // Slide glides directly; Classic uses Space to strum

    this.audio.unlock();
    const judgedTime = this.getJudgedSongTime();

    // Find closest unresolved note in this lane (or any chord) inside the hit window
    let bestNote: NoteEntity | null = null;
    let bestAbsMs = Infinity;
    let bestDeltaMs = 0;

    for (const note of this.notes) {
      if (note.resolved || note.holding) continue;
      if (note.kind === 'obstacle') continue;
      const deltaMs = (judgedTime - note.targetTime) * 1000;
      const absMs = Math.abs(deltaMs);
      if (absMs > STRUM_WINDOW_MS) continue;
      const laneMatch = note.kind === 'chord' || note.lane === clamped;
      if (laneMatch && absMs < bestAbsMs) {
        bestNote = note;
        bestAbsMs = absMs;
        bestDeltaMs = deltaMs;
      }
    }

    if (bestNote) {
      if (bestNote.kind === 'sustain') {
        // Lock onto Long Note / Hold Rail!
        bestNote.holding = true;
        this.activeHoldLane = clamped;
        const timing = this.evaluateTiming(bestDeltaMs);
        this.recordTiming(timing.grade, timing.drift);
        this.recordSegment(timing.grade === 'PERFECT' ? 'perfect' : 'good');
        const prevCombo = this.combo;
        this.hits++;
        this.combo++;
        if (this.combo > this.maxCombo) this.maxCombo = this.combo;
        this.checkComboMilestone(prevCombo);
        this.score += Math.round(110 * timing.scoreScale * this.getMultiplier());
        if (!this.overdriveActive) {
          this.overdriveCharge = Math.min(1, this.overdriveCharge + 0.055);
        }
        if (this.usingRealTrack) {
          this.audio.accentTrackHit(clamped, timing.grade === 'PERFECT', this.overdriveActive);
        } else {
          this.audio.playGuitarPluck(clamped, this.combo, this.overdriveActive);
        }
        const pal = BIOME_PALETTES[this.settings.mode];
        const col = clamped < count / 2 ? pal.bassHex : pal.trebleHex;
        this.spawnPulseRing(col, 1.35);
        this.flashImpact(laneToX(clamped, count), col, 5.2);
        this.shards.spawnBurst(bestNote.mesh.position, col, 8, 1.0);
        if (timing.grade === 'PERFECT') this.vibrate(10);
      } else {
        this.resolveHit(bestNote, bestNote.kind === 'chord', true, bestDeltaMs);
      }
    } else {
      // Wrong-lane / empty tap: subtle muted-string thud + brief track ducking
      this.audio.duckTrackMiss();
      this.addTrauma(0.08);
    }
  }

  public releaseLane(lane: number): void {
    const count = this.getLaneCount();
    const clamped = Math.max(0, Math.min(count - 1, lane));
    this.lanesDown[clamped] = false;
    if (this.activeHoldLane === clamped) {
      this.activeHoldLane = null;
    }
  }

  private triggerMicPluck(lane: number): void {
    const count = this.getLaneCount();
    const clamped = Math.max(0, Math.min(count - 1, lane));
    this.setLane(clamped);
    this.stringEnergy[clamped] = 1.0;
    this.pickScalePulse = Math.max(this.pickScalePulse, 0.24);

    if (this.phase !== 'playing' || this.finaleCoastTimer > 0) return;
    if (this.settings.controlMode !== 'mic') return;

    this.audio.unlock();
    const judgedTime = this.getJudgedSongTime();
    const micWindowMs = STRUM_WINDOW_MS + 25;

    let bestNote: NoteEntity | null = null;
    let bestAbsMs = Infinity;
    let bestDeltaMs = 0;

    for (const note of this.notes) {
      if (note.resolved || note.holding) continue;
      if (note.kind === 'obstacle') continue;
      const deltaMs = (judgedTime - note.targetTime) * 1000;
      const absMs = Math.abs(deltaMs);
      if (absMs > micWindowMs) continue;
      const laneMatch =
        note.kind === 'chord' ||
        note.lane === clamped ||
        (this.overdriveActive && Math.abs(note.lane - clamped) <= 1);
      if (laneMatch && absMs < bestAbsMs) {
        bestNote = note;
        bestAbsMs = absMs;
        bestDeltaMs = deltaMs;
      }
    }

    if (bestNote) {
      if (bestNote.kind === 'sustain') {
        bestNote.holding = true;
        this.activeHoldLane = bestNote.lane;
        const timing = this.evaluateTiming(bestDeltaMs);
        this.recordTiming(timing.grade, timing.drift);
        this.recordSegment(timing.grade === 'PERFECT' ? 'perfect' : 'good');
        const prevCombo = this.combo;
        this.hits++;
        this.combo++;
        if (this.combo > this.maxCombo) this.maxCombo = this.combo;
        this.checkComboMilestone(prevCombo);
        this.score += Math.round(110 * timing.scoreScale * this.getMultiplier());
        if (!this.overdriveActive) {
          this.overdriveCharge = Math.min(1, this.overdriveCharge + 0.055);
        }
        if (this.usingRealTrack) {
          this.audio.accentTrackHit(bestNote.lane, timing.grade === 'PERFECT', this.overdriveActive);
        } else {
          this.audio.playGuitarPluck(bestNote.lane, this.combo, this.overdriveActive);
        }
        const pal = BIOME_PALETTES[this.settings.mode];
        const col = bestNote.lane < count / 2 ? pal.bassHex : pal.trebleHex;
        this.spawnPulseRing(col, 1.35);
        this.flashImpact(laneToX(bestNote.lane, count), col, 5.2);
        this.shards.spawnBurst(bestNote.mesh.position, col, 8, 1.0);
      } else {
        this.resolveHit(bestNote, bestNote.kind === 'chord', true, bestDeltaMs);
      }
    }
  }

  private getJudgedSongTime(): number {
    const micOffsetSec = this.settings.controlMode === 'mic' ? this.micLatencyMs / 1000 : 0;
    return this.songTime + this.calibrationMs / 1000 + micOffsetSec;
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

    // In Slide (default) and Tap modes, Spacebar / the action button is 100% dedicated to OVERDRIVE!
    if (
      this.settings.controlMode === 'slide' ||
      this.settings.controlMode === 'tap' ||
      this.settings.controlMode === 'mic'
    ) {
      this.activateOverdrive();
      return;
    }

    // Classic Strum mode: Spacebar activates Overdrive when full, AND strums the active lane
    if (this.strumCooldown > 0) {
      this.strumBufferTimer = 0.13;
      return;
    }
    this.strumBufferTimer = 0;
    this.strumCooldown = 0.14;
    this.pickScalePulse = Math.max(this.pickScalePulse, 0.28);

    this.audio.unlock();
    const activatedOd = this.activateOverdrive();
    if (!activatedOd) {
      this.spawnPulseRing(this.overdriveActive ? 0x38d9c0 : 0xffe099, 1.25);
      const count = this.getLaneCount();
      for (let i = 0; i < count; i++) {
        this.stringEnergy[i] = Math.max(this.stringEnergy[i], 0.65);
      }
    }

    const judgedTime = this.getJudgedSongTime();
    let hitAny = false;
    for (const note of this.notes) {
      if (note.resolved || note.holding) continue;
      const deltaMs = (judgedTime - note.targetTime) * 1000;
      const inStrumWindow = deltaMs >= -STRUM_WINDOW_MS && deltaMs <= STRUM_WINDOW_MS;
      if (note.kind === 'chord' && inStrumWindow) {
        this.resolveHit(note, true, true, deltaMs);
        hitAny = true;
      } else if (
        note.kind === 'sustain' &&
        inStrumWindow &&
        note.lane === this.targetLane
      ) {
        note.holding = true;
        this.activeHoldLane = note.lane;
        const timing = this.evaluateTiming(deltaMs);
        this.recordTiming(timing.grade, timing.drift);
        this.recordSegment(timing.grade === 'PERFECT' ? 'perfect' : 'good');
        this.hits++;
        this.combo++;
        if (this.combo > this.maxCombo) this.maxCombo = this.combo;
        this.score += Math.round(110 * timing.scoreScale * this.getMultiplier());
        if (this.usingRealTrack) {
          this.audio.accentTrackHit(note.lane, timing.grade === 'PERFECT', this.overdriveActive);
        } else {
          this.audio.playGuitarPluck(note.lane, this.combo, this.overdriveActive);
        }
        hitAny = true;
      } else if (
        note.kind === 'gem' &&
        inStrumWindow &&
        Math.abs(note.lane - this.targetLane) <= (this.overdriveActive ? 1 : 0)
      ) {
        this.resolveHit(note, false, true, deltaMs);
        hitAny = true;
      }
    }

    if (!hitAny && !activatedOd) {
      this.audio.duckTrackMiss();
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

  private spawnNote(kind: NoteKind, lane: number, targetTime: number, lengthBeats = 0, explicitLengthSec = 0): void {
    let mesh: THREE.Object3D;
    let lengthWorld = 0;
    const count = this.getLaneCount();
    const clampedLane = Math.max(0, Math.min(count - 1, lane));
    const isBass = clampedLane < count / 2;
    const beatDur = 60 / this.getActiveBpm();
    const lengthSec =
      kind === 'sustain'
        ? explicitLengthSec > 0
          ? explicitLengthSec
          : Math.max(0.45, lengthBeats * beatDur * 0.85)
        : 0;
    const noteGeo = this.colorblindMode && !isBass ? this.trebleBoxGeo : this.gemGeo;
    const laneX = laneToX(clampedLane, count);

    if (kind === 'gem') {
      const group = new THREE.Group();
      const m = new THREE.Mesh(noteGeo, isBass ? this.bassNoteMat : this.trebleNoteMat);
      m.castShadow = true;
      group.add(m);
      group.add(this.makeContactDisc(isBass ? this.bassDiscMat : this.trebleDiscMat));
      group.position.set(laneX, 0.42, SPAWN_Z);
      mesh = group;
    } else if (kind === 'sustain') {
      lengthWorld = Math.max(4.8, lengthSec * this.getBaseScrollSpeed());
      const group = new THREE.Group();
      const head = new THREE.Mesh(noteGeo, isBass ? this.bassNoteMat : this.trebleNoteMat);
      head.scale.setScalar(1.15);
      head.castShadow = true;
      group.add(head);
      // Outer glowing ribbon tail
      const ribbon = new THREE.Mesh(
        this.sustainUnitGeo,
        isBass ? this.sustainBassMat : this.sustainTrebleMat
      );
      ribbon.scale.set(1.65, 1.35, lengthWorld);
      ribbon.position.set(0, -0.04, -lengthWorld * 0.5);
      group.add(ribbon);
      // Bright inner white-gold core rail so Long Notes are unmistakable
      const core = new THREE.Mesh(this.sustainUnitGeo, this.archMat);
      core.scale.set(0.65, 1.7, lengthWorld);
      core.position.set(0, 0.02, -lengthWorld * 0.5);
      group.add(core);
      // End-cap gem marking where the hold completes
      const endCap = new THREE.Mesh(noteGeo, isBass ? this.bassNoteMat : this.trebleNoteMat);
      endCap.scale.setScalar(0.68);
      endCap.position.set(0, 0, -lengthWorld);
      group.add(endCap);
      group.add(this.makeContactDisc(isBass ? this.bassDiscMat : this.trebleDiscMat));
      group.position.set(laneX, 0.42, SPAWN_Z);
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
      lane: clampedLane,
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
    this.recordSegment(timing.grade === 'PERFECT' ? 'perfect' : 'good');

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
      this.triggerHitFlash(activeStrum ? 0.8 : 0.45);
      this.pickScaleVel += activeStrum ? 4.2 : 2.6;
      this.fovSurge = Math.max(this.fovSurge, activeStrum ? 6.0 : 3.2);
      this.addTrauma(activeStrum ? 0.38 : 0.2);
      if (!this.reducedMotion && activeStrum) this.hitstopTimer = Math.max(this.hitstopTimer, 0.042);
      if (activeStrum) this.vibrate(22);
    } else {
      if (this.usingRealTrack) {
        this.audio.accentTrackHit(note.lane, timing.grade === 'PERFECT', this.overdriveActive);
      } else {
        this.audio.playGuitarPluck(note.lane, this.combo, this.overdriveActive);
      }
      this.stringEnergy[note.lane] = 1.0;
      const col = note.lane < this.getLaneCount() / 2 ? pal.bassHex : pal.trebleHex;
      this.shards.spawnBurst(note.mesh.position, col, timing.grade === 'PERFECT' ? 12 : 8, timing.grade === 'PERFECT' ? 1.15 : 0.95);
      this.flashImpact(note.mesh.position.x, col, timing.grade === 'PERFECT' ? 5.8 : 4.2);
      if (timing.grade === 'PERFECT') {
        this.triggerHitFlash(0.55);
        this.pickScaleVel += 3.0;
      }
      this.addTrauma(timing.grade === 'PERFECT' ? 0.14 : 0.09);
      if (this.settings.controlMode === 'slide' || timing.grade === 'PERFECT') this.vibrate(10);
    }
  }

  private resolveMiss(note: NoteEntity, hitObstacle: boolean): void {
    if (note.resolved) return;
    note.resolved = true;
    this.scene.remove(note.mesh);

    this.misses++;
    this.combo = 0;
    this.recordTiming('MISS', '');
    this.recordSegment('miss');

    if (hitObstacle) {
      this.audio.playFretBuzz();
      this.addTrauma(0.58);
      if (!this.reducedMotion) this.hitstopTimer = Math.max(this.hitstopTimer, 0.062);
      this.flashImpact(note.mesh.position.x, 0xff295d, 8.0);
      this.shards.spawnBurst(note.mesh.position, 0xff295d, 12, 1.18);
      this.vibrate([40, 30, 40]);
    } else {
      this.audio.duckTrackMiss();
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

    this.dailyStreak = recordDailyPlay(getTodayDailyLabel());
    const segmentEmojis = this.buildSegmentEmojis();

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
      laneMode: this.settings.laneMode,
      controlMode: this.settings.controlMode,
      segmentEmojis,
      dailyStreak: this.dailyStreak,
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
    const nextEnvKey: MusicalMode | 'Overdrive' = this.overdriveActive ? 'Overdrive' : this.settings.mode;
    if (nextEnvKey !== this.activeEnvKey) {
      this.activeEnvKey = nextEnvKey;
      this.scene.environment = this.textures.biomeEnvMaps[nextEnvKey];
    }
    const targetPal = this.overdriveActive ? OVERDRIVE_PALETTE : BIOME_PALETTES[this.settings.mode];
    const lerpRate = Math.min(1, rawDt * 2.6);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.lerp(targetPal.fog, lerpRate);
      this.scene.fog.density = THREE.MathUtils.lerp(this.scene.fog.density, targetPal.fogDensity, lerpRate);
    }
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
    // 2nd-order spring bounce for squash & stretch on hits
    const scaleAccel = -150 * this.pickScalePulse - 18 * this.pickScaleVel;
    this.pickScaleVel += scaleAccel * rawDt;
    this.pickScalePulse = Math.max(-0.08, Math.min(0.35, this.pickScalePulse + this.pickScaleVel * rawDt));
    if (Math.abs(this.pickScalePulse) < 0.002 && Math.abs(this.pickScaleVel) < 0.01) {
      this.pickScalePulse = 0;
      this.pickScaleVel = 0;
    }
    this.hitFlash = Math.max(0, this.hitFlash - rawDt * 4.5);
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

    const targetX = laneToX(this.targetLane, this.getLaneCount());
    const dx = targetX - this.currentX;
    const springK = this.reducedMotion ? 220 : 300;
    const springC = this.reducedMotion ? 30 : 28;
    const ax = dx * springK - this.pickVelX * springC;
    this.pickVelX += ax * rawDt;
    this.currentX += this.pickVelX * rawDt;
    if (Math.abs(dx) < 0.005 && Math.abs(this.pickVelX) < 0.02) {
      this.currentX = targetX;
      this.pickVelX = 0;
    }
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

    // Standing-wave sine displacement + diegetic Overdrive charge fill on active guitar strings
    const activeLanes = this.getLaneCount();
    const comboEnergy = Math.min(1, this.combo / 32);
    for (let i = 0; i < 6; i++) {
      const held = this.lanesDown[i] && i < activeLanes;
      this.stringEnergy[i] = Math.max(held ? 0.55 : 0, this.stringEnergy[i] - rawDt * 2.1);
      const energy = this.stringEnergy[i];
      const mesh = this.stringMeshes[i];
      if (!mesh.visible) continue;
      const posAttr = mesh.geometry.attributes.position as THREE.BufferAttribute;
      const base = this.stringBaseVerts[i];

      if (energy > 0.015) {
        const phase = this.elapsedClock * 74 + i * 1.9;
        for (let v = 0; v < posAttr.count; v++) {
          const zVal = base[v * 3 + 2];
          const env = Math.exp(-Math.abs(zVal - HIGHWAY_LENGTH * 0.42) * 0.03);
          const disp = Math.sin(zVal * 0.48 + phase) * 0.18 * energy * env;
          posAttr.array[v * 3] = base[v * 3] + disp;
        }
        posAttr.needsUpdate = true;
      }

      // Diegetic Overdrive meter fills strings progressively from low to high
      const stringOdThreshold = (i + 1) / activeLanes;
      const odCharged = this.overdriveCharge >= stringOdThreshold || this.overdriveActive;
      const mat = this.stringMaterials[i];
      mat.emissiveIntensity = 0.36 + energy * 1.65 + comboEnergy * 0.25 + (odCharged ? 0.42 : 0);
      if (energy > 0.35 || this.overdriveActive) {
        mat.emissive.setHex(0xfff0c2);
      } else {
        mat.emissive.copy(i < activeLanes / 2 ? this.curBass : this.curTreble);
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

      const runDur = this.getRunDuration();
      if (this.runTime >= runDur && this.finaleCoastTimer <= 0) {
        this.finaleCoastTimer = FINALE_COAST_SECONDS;
        this.showBanner('FINALE FINISH');
        this.spawnPulseRing(this.curHalo.getHex(), 2.8);
        this.audio.playMilestoneChime(2);
      }

      if (this.finaleCoastTimer <= 0) {
        this.section = getSongSection(this.runTime, this.activeSongChart);
        if (this.section !== this.lastSection) {
          this.lastSection = this.section;
          this.spawnPhraseArch();
          if (!this.usingRealTrack) this.audio.playSectionRiser();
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

        // 1) Lookahead AudioContext beat scheduler for Synth Jam (~120ms ahead) with adaptive vertical stems
        if (!this.usingRealTrack && audioNow > 0) {
          const lookaheadSec = 0.12;
          while (true) {
            const beatSongTime = firstOffset + this.nextAudioBeat * beatDuration;
            if (beatSongTime > this.songTime + lookaheadSec) break;
            if (beatSongTime >= runDur) break;
            const whenCtx = this.runStartAudioTime + this.pausedAudioAccum + beatSongTime;
            this.audio.triggerBeatAt(
              whenCtx,
              this.nextAudioBeat,
              this.overdriveActive,
              getSongSection(beatSongTime),
              this.combo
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

        // 3) Spawn notes ahead so every note lands on HIT_Z at its exact timestamp
        const travelTime = Math.abs(SPAWN_Z - HIT_Z) / this.getBaseScrollSpeed();
        if (this.activeSongChart) {
          const chartNotes = this.activeSongChart.notes;
          while (this.nextChartNoteIdx < chartNotes.length) {
            const cn = chartNotes[this.nextChartNoteIdx];
            if (cn.t > judgedTime + travelTime + 0.35) break;
            const folded = foldLane(cn.lane, this.settings.laneMode);
            if (cn.kind === 'hold' && cn.dur >= 0.45) {
              this.spawnNote('sustain', folded, cn.t, 0, cn.dur);
            } else if (cn.kind === 'chord') {
              this.spawnNote('chord', folded, cn.t, 0, 0);
            } else {
              this.spawnNote('gem', folded, cn.t, 0, 0);
            }
            this.nextChartNoteIdx++;
          }
        } else {
          while (true) {
            const beatSongTime = firstOffset + this.nextSpawnBeat * beatDuration;
            if (beatSongTime > judgedTime + travelTime + 0.35) break;
            if (beatSongTime >= runDur - 1.5) break;
            if (beatSongTime >= 1.2) {
              const beatSection = getSongSection(beatSongTime);
              const events = this.chart.nextBeatEvents(this.nextSpawnBeat, beatSection);
              for (const ev of events) {
                const folded = foldLane(ev.lane, this.settings.laneMode);
                this.spawnNote(ev.kind, folded, beatSongTime, ev.lengthBeats ?? 0);
              }
            }
            this.nextSpawnBeat++;
          }
        }
      }

      let anyApproachingHold = false;
      let anyActiveHoldLane: number | null = null;

      for (let i = this.notes.length - 1; i >= 0; i--) {
        const note = this.notes[i];
        const dtToHit = note.targetTime - judgedTime;
        const deltaMs = -dtToHit * 1000;
        note.z = HIT_Z - dtToHit * speed;
        note.mesh.position.z = note.z;

        if (note.kind === 'gem') {
          note.mesh.children[0].rotation.y += dt * note.spinSpeed;
          note.mesh.children[0].rotation.x += dt * note.spinSpeed * 0.5;
        } else if (note.kind === 'sustain') {
          note.mesh.children[0].rotation.y += dt * note.spinSpeed * 1.2;
        } else if (note.kind === 'obstacle') {
          note.mesh.children[0].rotation.y += dt * 3.0;
          note.mesh.children[1].rotation.y += dt * 3.0;
        }

        if (note.kind === 'sustain' && !note.resolved) {
          if (dtToHit > -0.15 && dtToHit < 1.35) {
            anyApproachingHold = true;
          }
          const tailEnd = note.targetTime + note.lengthSec;
          const slideAligned =
            this.targetLane === note.lane ||
            (this.overdriveActive && Math.abs(note.lane - this.targetLane) <= 1);

          // Slide mode: automatically lock onto the hold rail when aligned at the hit bar
          if (
            this.settings.controlMode === 'slide' &&
            !note.holding &&
            deltaMs >= -24 &&
            deltaMs <= 120 &&
            slideAligned
          ) {
            note.holding = true;
            this.activeHoldLane = note.lane;
            const timing = this.evaluateTiming(deltaMs);
            this.recordTiming(timing.grade, timing.drift);
            this.recordSegment(timing.grade === 'PERFECT' ? 'perfect' : 'good');
            const prevCombo = this.combo;
            this.hits++;
            this.combo++;
            if (this.combo > this.maxCombo) this.maxCombo = this.combo;
            this.checkComboMilestone(prevCombo);
            this.score += Math.round(110 * timing.scoreScale * this.getMultiplier());
            if (!this.overdriveActive) {
              this.overdriveCharge = Math.min(1, this.overdriveCharge + 0.055);
            }
            if (this.usingRealTrack) {
              this.audio.accentTrackHit(note.lane, timing.grade === 'PERFECT', this.overdriveActive);
            } else {
              this.audio.playGuitarPluck(note.lane, this.combo, this.overdriveActive);
            }
            this.stringEnergy[note.lane] = 1.0;
            const col = note.lane < this.getLaneCount() / 2 ? this.curBass.getHex() : this.curTreble.getHex();
            this.shards.spawnBurst(note.mesh.position, col, 9, 1.05);
            this.flashImpact(note.mesh.position.x, col, 5.0);
            this.pickScalePulse = Math.max(this.pickScalePulse, 0.2);
            this.vibrate(10);
          }

          const isHeldNow =
            this.settings.controlMode === 'slide'
              ? slideAligned
              : this.settings.controlMode === 'tap'
                ? this.lanesDown[note.lane]
                : this.settings.controlMode === 'mic'
                  ? this.mic?.getCurrentSustainLane() === note.lane || this.micActiveLane === note.lane
                  : this.spaceHeld && this.targetLane === note.lane;

          if (note.holding) {
            if (!isHeldNow) {
              // Player slid off / released early — end hold cleanly (with audible muffle in Slide mode)
              note.holding = false;
              note.resolved = true;
              this.scene.remove(note.mesh);
              if (this.settings.controlMode === 'slide') {
                this.audio.duckTrackMiss();
              }
            } else if (judgedTime >= tailEnd - 0.06) {
              // Held all the way to completion — crisp burst + bonus!
              note.holding = false;
              note.resolved = true;
              this.scene.remove(note.mesh);
              this.score += 120 * this.getMultiplier();
              if (!this.overdriveActive) {
                this.overdriveCharge = Math.min(1, this.overdriveCharge + 0.045);
              }
              const col = note.lane < this.getLaneCount() / 2 ? this.curBass.getHex() : this.curTreble.getHex();
              this.tmpVec.set(laneToX(note.lane, this.getLaneCount()), 0.35, HIT_Z);
              this.shards.spawnBurst(this.tmpVec, col, 12, 1.2);
              this.spawnPulseRing(col, 1.65);
              this.flashImpact(this.tmpVec.x, col, 6.0);
              this.showBanner('HOLD COMPLETE!');
              if (this.usingRealTrack) {
                this.audio.accentHoldTick(note.lane);
              } else {
                this.audio.playSustainShimmer(note.lane);
              }
            } else {
              // Active Hold Rail: continuous spark beam + ticking +15 bonus points
              anyActiveHoldLane = note.lane;
              this.stringEnergy[note.lane] = 1.0;
              note.holdTickAccum += rawDt;
              if (note.holdTickAccum >= 0.12) {
                note.holdTickAccum = 0;
                this.score += 15 * this.getMultiplier();
                if (!this.overdriveActive) this.overdriveCharge = Math.min(1, this.overdriveCharge + 0.015);
                const col = note.lane < this.getLaneCount() / 2 ? this.curBass.getHex() : this.curTreble.getHex();
                this.tmpVec.set(laneToX(note.lane, this.getLaneCount()), 0.35, HIT_Z);
                this.shards.spawnBurst(this.tmpVec, col, 3, 0.72);
                this.flashImpact(this.tmpVec.x, col, 3.2);
                if (this.usingRealTrack) {
                  this.audio.accentHoldTick(note.lane);
                } else {
                  this.audio.playSustainShimmer(note.lane);
                }
              }
            }
          } else if (deltaMs > MISS_AFTER_MS) {
            // Missed the hold head completely
            this.resolveMiss(note, false);
          }
          continue;
        }

        // Slide mode: catch gems & chord gates cleanly at the hit bar when aligned on the lane
        if (this.settings.controlMode === 'slide' && !note.resolved) {
          if (note.kind === 'obstacle') {
            if (deltaMs >= -35 && deltaMs <= 65 && note.lane === this.targetLane) {
              this.resolveMiss(note, true);
              continue;
            }
          } else if (deltaMs >= -24 && deltaMs <= 120) {
            const laneMatch =
              note.kind === 'chord' ||
              note.lane === this.targetLane ||
              (this.overdriveActive && Math.abs(note.lane - this.targetLane) <= 1);
            if (laneMatch) {
              this.resolveHit(note, note.kind === 'chord', false, deltaMs);
              continue;
            }
          }
        }

        // Miss evaluation when a note passes beyond the fixed-ms hit window
        if (!note.resolved && deltaMs > MISS_AFTER_MS) {
          if (note.kind === 'obstacle') {
            note.resolved = true;
            this.scene.remove(note.mesh);
            this.dodges++;
          } else {
            this.resolveMiss(note, false);
          }
        }

        if (note.resolved && note.z - note.lengthWorld > 5) {
          this.notes.splice(i, 1);
        }
      }
      this.approachingHold = anyApproachingHold;
      this.activeHoldLane = anyActiveHoldLane;
    } else if (this.phase === 'menu') {
      const maxL = this.getLaneCount() - 1;
      const menuLane = Math.round(maxL * 0.5 + Math.sin(this.elapsedClock * 0.55) * (maxL * 0.45));
      this.targetLane = Math.max(0, Math.min(maxL, menuLane));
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
    this.highwayMat.uniforms.uOverdriveCharge.value = this.overdriveCharge;
    this.highwayMat.uniforms.uComboEnergy.value = Math.min(1, this.combo / 32);
    this.highwayMat.uniforms.uLaneCount.value = this.getLaneCount();
    this.highwayMat.uniforms.uActiveLane.value = this.targetLane;
    this.highwayMat.uniforms.uBassColor.value.copy(this.curBass);
    this.highwayMat.uniforms.uTrebleColor.value.copy(this.curTreble);
    this.highwayMat.uniforms.uHaloColor.value.copy(this.curHalo);
    this.highwayMat.uniforms.uStringEnergy.value = this.stringEnergy;

    const shake = this.reducedMotion ? 0 : this.trauma * this.trauma;
    const baseFov = this.getBaseFov(this.camera.aspect);
    const targetFov = this.reducedMotion
      ? baseFov
      : baseFov + this.fovSurge + (this.overdriveActive ? 6 : 0) + this.beatPulse * 1.6;
    const nextFov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, rawDt * 10));
    if (Math.abs(nextFov - this.camera.fov) > 0.005) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }

    const shakeX = shake > 0 ? (Math.random() - 0.5) * shake * 0.65 : 0;
    const shakeY = shake > 0 ? (Math.random() - 0.5) * shake * 0.45 : 0;
    const shakeRoll = shake > 0 ? (Math.random() - 0.5) * shake * 0.045 : 0;
    const beatBob = this.reducedMotion ? 0 : this.beatPulse * 0.08;
    this.camera.position.x =
      THREE.MathUtils.lerp(this.camera.position.x, this.currentX * 0.28, rawDt * 6) + shakeX;
    this.camera.position.y = 4.4 + beatBob + shakeY;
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
    const runDur = this.getRunDuration();
    const remaining = Math.max(0, runDur - this.runTime);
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
      progress: Math.min(1, this.runTime / Math.max(1, runDur)),
      muted: this.audio.isMuted(),
      activeLane: this.targetLane,
      laneCount: this.getLaneCount(),
      activeLanesDown: this.lanesDown.slice(0, this.getLaneCount()),
      activeHoldLane: this.activeHoldLane,
      approachingHold: this.approachingHold,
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
      micLatencyMs: this.micLatencyMs,
      micStatus: this.micStatus,
      micActiveLane: this.micActiveLane,
      colorblindMode: this.colorblindMode,
      settings: this.settings,
      dailyStreak: this.dailyStreak,
    });
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    const rawMs = now - this.lastFrameTime;
    const dt = Math.min(0.05, Math.max(0.001, rawMs / 1000));
    this.lastFrameTime = now;

    // Adaptive Dynamic Resolution Scaling (DRS) + auto low-power direct fast-path
    if (!this.contextLost && this.settings.quality !== 'low') {
      const alpha = this.drsWarmup ? 0.35 : 0.12;
      this.avgFrameMs = this.avgFrameMs * (1 - alpha) + Math.min(250, rawMs) * alpha;
      this.drsAccum += Math.min(1.0, rawMs / 1000);
      const interval = this.drsWarmup ? 0.35 : 0.9;
      if (this.drsAccum >= interval) {
        this.drsAccum = 0;
        this.drsWarmup = false;
        const curScale = this.pipeline.getResolutionScale();
        const isCoarse = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
        const maxPr = isCoarse ? 1.5 : 2;
        const basePr = Math.min(window.devicePixelRatio || 1, maxPr);
        if (this.avgFrameMs > 42) {
          this.pipeline.setDirectFallback(true);
          const nextScale = Math.max(0.55, curScale - 0.25);
          this.pipeline.setResolutionScale(nextScale);
          this.renderer.setPixelRatio(Math.max(0.75, basePr * nextScale));
          this.renderer.shadowMap.autoUpdate = false;
        } else if (this.avgFrameMs > 26 && curScale > 0.55) {
          const nextScale = Math.max(0.55, curScale - 0.1);
          this.pipeline.setResolutionScale(nextScale);
        } else if (this.avgFrameMs < 16.5) {
          if (this.pipeline.isDirectFallback()) {
            this.pipeline.setDirectFallback(false);
            this.renderer.setPixelRatio(basePr);
            this.renderer.shadowMap.autoUpdate = true;
            this.renderer.shadowMap.needsUpdate = true;
          } else if (curScale < 1.0) {
            this.pipeline.setResolutionScale(Math.min(1.0, curScale + 0.08));
          }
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
      hitFlash: this.hitFlash,
      reducedMotion: this.reducedMotion,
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

  private keyToTapLane(code: string, key: string): number | null {
    if (this.settings.laneMode === '4lane') {
      if (code === 'KeyA' || code === 'KeyJ') return 0;
      if (code === 'KeyS' || code === 'KeyK') return 1;
      if (code === 'KeyD' || code === 'KeyL') return 2;
      if (code === 'KeyF' || code === 'Semicolon') return 3;
      if (key >= '1' && key <= '4') return Number(key) - 1;
      return null;
    }
    if (key >= '1' && key <= '6') return Number(key) - 1;
    if (code === 'KeyA') return 0;
    if (code === 'KeyS') return 1;
    if (code === 'KeyD') return 2;
    if (code === 'KeyF') return 3;
    if (code === 'KeyJ') return 4;
    if (code === 'KeyK') return 5;
    return null;
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (this.phase === 'playing' || this.phase === 'paused') {
        this.togglePause();
      }
      return;
    }
    if (e.code === 'KeyM') {
      this.toggleMute();
      return;
    }
    if (e.code === 'Space') {
      const tag = document.activeElement?.tagName;
      const isInteractive = tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'A' || tag === 'SUMMARY';
      if (this.phase === 'playing') {
        e.preventDefault();
        if (!e.repeat) {
          this.spaceHeld = true;
          this.triggerStrum();
        }
      } else if (!isInteractive && (this.phase === 'menu' || this.phase === 'gameover')) {
        e.preventDefault();
        void this.startRun();
      }
      return;
    }

    if (this.settings.controlMode === 'slide' || this.settings.controlMode === 'classic') {
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        e.preventDefault();
        this.moveLane(-1);
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        e.preventDefault();
        this.moveLane(1);
      } else if (e.key >= '1' && e.key <= String(this.getLaneCount())) {
        this.setLane(Number(e.key) - 1);
      }
      return;
    }

    // Active Tap-on-the-Beat mode
    if (e.repeat) return;
    const tapLane = this.keyToTapLane(e.code, e.key);
    if (tapLane !== null && this.phase === 'playing') {
      e.preventDefault();
      this.pressLane(tapLane);
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'Space') {
      this.spaceHeld = false;
      return;
    }
    const tapLane = this.keyToTapLane(e.code, e.key);
    if (tapLane !== null) {
      this.releaseLane(tapLane);
    }
  };

  private pointerToLane(clientX: number): number {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const norm = THREE.MathUtils.clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const mapped = THREE.MathUtils.clamp((norm - 0.08) / 0.84, 0, 0.999);
    return Math.floor(mapped * this.getLaneCount());
  }

  private activePointerLanes = new Map<number, number>();

  private handlePointerDown = (e: PointerEvent): void => {
    if (this.phase !== 'playing') return;
    this.pointerDown = true;
    const lane = this.pointerToLane(e.clientX);
    this.activePointerLanes.set(e.pointerId, lane);
    if (this.settings.controlMode === 'tap') {
      this.pressLane(lane);
    } else {
      this.setLane(lane);
    }
  };

  public slideToNormalized(norm01: number): void {
    const clamped = THREE.MathUtils.clamp(norm01, 0, 0.999);
    this.setLane(Math.floor(clamped * this.getLaneCount()));
  }

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.pointerDown || this.phase !== 'playing') return;
    if (this.settings.controlMode === 'slide' || this.settings.controlMode === 'classic') {
      this.setLane(this.pointerToLane(e.clientX));
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    this.pointerDown = false;
    const prev = this.activePointerLanes.get(e.pointerId);
    if (prev !== undefined) {
      this.activePointerLanes.delete(e.pointerId);
      if (this.settings.controlMode === 'tap') {
        this.releaseLane(prev);
      }
    }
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
    window.addEventListener('keyup', this.handleKeyUp);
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
    this.mic?.stop();
    cancelAnimationFrame(this.rafId);
    const dom = this.renderer.domElement;
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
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
