import { accuracyBucket, trackEvent } from '../analytics';
import { APP_CONFIG, FUNNEL_OFFERS, OPEN_GUITAR_STRINGS, SONG_ORDER, SONG_TRACKS, type FunnelOffer } from '../config';
import { FretlineGame } from '../game/FretlineGame';
import type {
  BpmTier,
  ControlMode,
  DailyStreakState,
  HudSnapshot,
  LaneMode,
  MicReading,
  MusicalKey,
  MusicalMode,
  QualityTier,
  RunSummary,
  SongId,
} from '../types';

export interface InitialChallengeParams {
  song?: SongId;
  key?: MusicalKey;
  mode?: MusicalMode;
  bpm?: BpmTier;
  dailyChallenge?: boolean;
  dailyDate?: string;
  seed?: number;
  targetScore?: number;
}

export class GameUI {
  private root: HTMLElement;
  private isEmbed: boolean;
  private game: FretlineGame;
  private lastSummary: RunSummary | null = null;
  private toastTimer = 0;
  private lastTimingSeq = -1;
  private timingTimer = 0;
  private lastBannerSeq = -1;
  private bannerTimer = 0;
  private lastPhase = 'menu';

  // Tap-to-calibrate metronome state
  private calActive = false;
  private calInterval = 0;
  private calClickTimes: number[] = [];
  private calDeltasMs: number[] = [];
  private calBtnRefs: HTMLButtonElement[] = [];

  // Cached DOM refs
  private timingEl!: HTMLElement;
  private bannerEl!: HTMLElement;
  private sectionEl!: HTMLElement;
  private targetPillEl!: HTMLElement;
  private hudSpotifyEl!: HTMLAnchorElement;
  private scSpotifyEl!: HTMLAnchorElement;
  private scPerfEl!: HTMLElement;
  private scGreatEl!: HTMLElement;
  private scGoodEl!: HTMLElement;
  private scMissEl!: HTMLElement;
  private scBestEl!: HTMLElement;
  private scNewBestEl!: HTMLElement;
  private contextLostEl!: HTMLElement;
  private liveAnnouncerEl!: HTMLElement;
  private startBtnEl!: HTMLButtonElement;
  private synthConfigRow!: HTMLElement;
  private songHintEl!: HTMLElement;
  private deferredPrompt: (Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }) | null = null;
  private installBtn!: HTMLButtonElement;

  private scoreEl!: HTMLElement;
  private comboEl!: HTMLElement;
  private multEl!: HTMLElement;
  private timerEl!: HTMLElement;
  private keyLabelEl!: HTMLElement;
  private progressFillEl!: HTMLElement;
  private overdriveFillEl!: HTMLElement;
  private strumBtn!: HTMLButtonElement;
  private lanePills: HTMLElement[] = [];
  private tapZoneBtns: HTMLButtonElement[] = [];
  private tapZonesRowEl!: HTMLElement;
  private slideRailEl!: HTMLElement;
  private slideLaneEls: HTMLElement[] = [];
  private slideThumbEl!: HTMLElement;
  private lanesRowEl!: HTMLElement;
  private legendEls: HTMLElement[] = [];
  private lastLegendMode: ControlMode | null = null;
  private holdBadgeEl!: HTMLElement;
  private menuStreakEl!: HTMLElement;
  private scStreakEl!: HTMLElement;
  private scEmojiStripEl!: HTMLElement;
  private muteBtn!: HTMLButtonElement;
  private toastEl!: HTMLElement;

  // Overlays
  private menuOverlay!: HTMLElement;
  private pauseOverlay!: HTMLElement;
  private gameoverOverlay!: HTMLElement;

  // Scorecard refs
  private scGradeEl!: HTMLElement;
  private scScoreEl!: HTMLElement;
  private scComboEl!: HTMLElement;
  private scAccEl!: HTMLElement;
  private scHitsEl!: HTMLElement;
  private scMetaEl!: HTMLElement;
  private scXLink!: HTMLAnchorElement;
  private scOfferCardEl!: HTMLElement;
  private scOfferEyebrowEl!: HTMLElement;
  private scOfferTitleEl!: HTMLElement;
  private scOfferDescEl!: HTMLElement;
  private scOfferCtaEl!: HTMLAnchorElement;
  private activeOffer: FunnelOffer | null = null;
  private ctrlModeSels: HTMLSelectElement[] = [];
  private laneModeSels: HTMLSelectElement[] = [];
  private micCheckPanels: HTMLElement[] = [];
  private micStatusEls: HTMLElement[] = [];
  private micTestBtns: HTMLButtonElement[] = [];
  private micHzEls: HTMLElement[] = [];
  private micMeterEls: HTMLElement[] = [];
  private micStringEls: HTMLElement[] = [];

  constructor(root: HTMLElement, isEmbed: boolean, initial?: InitialChallengeParams) {
    this.root = root;
    this.isEmbed = isEmbed;
    this.root.dataset.embed = isEmbed ? 'true' : 'false';
    this.root.dataset.phase = 'menu';

    this.root.innerHTML = this.buildMarkup();
    this.cacheRefs();

    const stage = this.root.querySelector<HTMLElement>('.sml-game-stage')!;
    this.game = new FretlineGame(
      stage,
      (snap) => this.updateHud(snap),
      (summary) => this.showScorecard(summary)
    );

    this.bindEvents(initial);
    this.setupInstallPrompt();
  }

  private buildControlLegendRows(mode: ControlMode): string {
    if (mode === 'tap') {
      return `
        <div class="sml-game-legend-row">
          <span class="sml-game-legend-tag">TAP</span>
          <span>Lane as notes cross the hit bar (<kbd class="sml-game-kbd">A S D F</kbd> / <kbd class="sml-game-kbd">1-6</kbd> or tap pads)</span>
        </div>
        <div class="sml-game-legend-row">
          <span class="sml-game-legend-tag sml-game-legend-hold">HOLD</span>
          <span>Key or lane through glowing ribbon rails for bonus points</span>
        </div>
        <div class="sml-game-legend-row">
          <span class="sml-game-legend-tag sml-game-legend-space">SPACE</span>
          <span><strong>OVERDRIVE</strong> boost when meter is full</span>
        </div>
      `;
    }
    if (mode === 'mic') {
      return `
        <div class="sml-game-legend-row">
          <span class="sml-game-legend-tag">PLUCK</span>
          <span>Open guitar strings <strong>E A D G B e</strong> on your real guitar (on-device mic)</span>
        </div>
        <div class="sml-game-legend-row">
          <span class="sml-game-legend-tag sml-game-legend-hold">RING OUT</span>
          <span>Let notes ring on glowing ribbon rails for hold bonuses</span>
        </div>
        <div class="sml-game-legend-row">
          <span class="sml-game-legend-tag sml-game-legend-space">SPACE</span>
          <span><strong>OVERDRIVE</strong> boost when meter is full</span>
        </div>
      `;
    }
    if (mode === 'classic') {
      return `
        <div class="sml-game-legend-row">
          <span class="sml-game-legend-tag">STEER</span>
          <span>Switch strings (<kbd class="sml-game-kbd">←/→</kbd>, <kbd class="sml-game-kbd">A/D</kbd>, <kbd class="sml-game-kbd">1-6</kbd>, or drag)</span>
        </div>
        <div class="sml-game-legend-row">
          <span class="sml-game-legend-tag sml-game-legend-hold">STRUM</span>
          <span>Press <kbd class="sml-game-kbd">SPACE</kbd> at the hit bar (hold <kbd class="sml-game-kbd">SPACE</kbd> on glowing rails)</span>
        </div>
        <div class="sml-game-legend-row">
          <span class="sml-game-legend-tag sml-game-legend-space">SPACE</span>
          <span>Fires <strong>OVERDRIVE</strong> automatically when meter is full</span>
        </div>
      `;
    }
    return `
      <div class="sml-game-legend-row">
        <span class="sml-game-legend-tag">SLIDE</span>
        <span>Across lanes to catch notes at the hit bar (<kbd class="sml-game-kbd">←/→</kbd>, <kbd class="sml-game-kbd">A/D</kbd>, or drag)</span>
      </div>
      <div class="sml-game-legend-row">
        <span class="sml-game-legend-tag sml-game-legend-hold">STAY ON</span>
        <span>Glowing ribbon rails to hold long notes for bonus points</span>
      </div>
      <div class="sml-game-legend-row">
        <span class="sml-game-legend-tag sml-game-legend-space">SPACE</span>
        <span><strong>OVERDRIVE</strong> boost when meter is full</span>
      </div>
    `;
  }

  private buildControlLegendMarkup(mode: ControlMode = 'slide'): string {
    return `
      <div class="sml-game-legend" data-ref="control-legend" role="note" aria-label="Controls guide">
        ${this.buildControlLegendRows(mode)}
      </div>
    `;
  }

  private buildModeTogglesMarkup(idSuffix: string): string {
    return `
      <div class="sml-game-mode-toggles">
        <div class="sml-game-field">
          <label class="sml-game-label" for="sml-lanes-${idSuffix}">Lanes</label>
          <select id="sml-lanes-${idSuffix}" class="sml-game-select" data-ref="select-lane-mode">
            <option value="4lane" selected>4-Lane (Default · Mobile Friendly)</option>
            <option value="6string">6-String Guitar (E-A-D-G-B-e)</option>
          </select>
        </div>
        <div class="sml-game-field">
          <label class="sml-game-label" for="sml-ctrl-${idSuffix}">Controls</label>
          <select id="sml-ctrl-${idSuffix}" class="sml-game-select" data-ref="select-control-mode">
            <option value="slide" selected>Slide / Glide (Default)</option>
            <option value="tap">Tap Lanes (A S D F / 1–6)</option>
            <option value="classic">Classic Strum (Arrows + Space)</option>
            <option value="mic">Real Guitar (Mic · 6-String)</option>
          </select>
        </div>
      </div>
    `;
  }

  private formatStreakText(st: DailyStreakState): string {
    const freezeText = st.freezeAvailable ? '❄️ 1 Freeze Ready' : '❄️ Freeze Used';
    if (st.streak <= 0) {
      return `🔥 Start your Daily Streak · ${freezeText}`;
    }
    const dayWord = st.streak === 1 ? 'day' : 'days';
    return `🔥 ${st.streak}-${dayWord} streak (Best ${st.bestStreak}) · ${freezeText}`;
  }

  private buildMicCheckMarkup(idSuffix: string): string {
    const stringPills = OPEN_GUITAR_STRINGS.map(
      (s) =>
        `<span class="sml-game-mic-string" data-mic-string="${s.lane}" data-active="false"><strong>${s.name}</strong><small>${Math.round(s.hz)}Hz</small></span>`
    ).join('');
    return `
      <div class="sml-game-mic-box" data-ref="mic-check-panel" data-open="false">
        <div class="sml-game-cal-head">
          <span class="sml-game-label">Real Guitar Mic Check</span>
          <span class="sml-game-mic-status" data-ref="mic-status">Idle</span>
        </div>
        <div class="sml-game-mic-strings" role="group" aria-label="Detected open guitar strings">
          ${stringPills}
        </div>
        <div class="sml-game-mic-live-row">
          <span class="sml-game-mic-hz" data-ref="mic-hz">-- Hz</span>
          <div class="sml-game-mic-meter-wrap" aria-hidden="true">
            <div class="sml-game-mic-meter-fill" data-ref="mic-meter"></div>
          </div>
          <button type="button" class="sml-game-mini-btn" data-action="test-mic" data-ref="mic-test-btn">
            Test Mic
          </button>
        </div>
        <div class="sml-game-cal-head" style="margin-top:6px;">
          <label class="sml-game-label" for="sml-mic-cal-${idSuffix}">Mic Latency Offset</label>
          <span class="sml-game-cal-val" data-ref="mic-cal-val">0 ms</span>
        </div>
        <input
          id="sml-mic-cal-${idSuffix}"
          type="range"
          min="-150"
          max="150"
          step="5"
          value="0"
          class="sml-game-range"
          data-ref="mic-cal-slider"
          aria-label="Real guitar microphone latency offset in milliseconds"
        />
        <p class="sml-game-mic-note">On-device pitch detection only — zero audio leaves your browser.</p>
      </div>
    `;
  }

  private buildCalibrationMarkup(idSuffix: string): string {
    return `
      <div class="sml-game-cal-box">
        <div class="sml-game-cal-head">
          <label class="sml-game-label" for="sml-cal-slider-${idSuffix}">Timing Calibration</label>
          <span class="sml-game-cal-val" data-ref="cal-val">0 ms</span>
        </div>
        <div class="sml-game-cal-controls">
          <input
            id="sml-cal-slider-${idSuffix}"
            type="range"
            min="-150"
            max="150"
            step="5"
            value="0"
            class="sml-game-range"
            data-ref="cal-slider"
            aria-label="Audio timing calibration offset in milliseconds"
          />
          <button type="button" class="sml-game-mini-btn" data-action="tap-calibrate" data-ref="cal-tap-btn">
            Tap to Calibrate
          </button>
        </div>
      </div>
    `;
  }

  private buildMarkup(): string {
    const lanePillsHtml = APP_CONFIG.laneLabels
      .map((lbl, idx) => `<span class="sml-game-lane-pill" data-lane="${idx}">${lbl}</span>`)
      .join('');

    const songButtonsHtml = SONG_ORDER.map((id) => {
      const t = SONG_TRACKS[id];
      const sub = id === 'synth' ? 'Custom BPM' : `${t.bpm} BPM`;
      return `
        <button
          type="button"
          class="sml-game-song-pill"
          data-action="pick-song"
          data-song="${id}"
          aria-pressed="${id === 'floor' ? 'true' : 'false'}"
        >
          <span class="sml-game-song-title">${t.title}</span>
          <span class="sml-game-song-meta">${sub}</span>
        </button>
      `;
    }).join('');

    const songOptionsHtml = SONG_ORDER.map((id) => {
      const t = SONG_TRACKS[id];
      return `<option value="${id}"${id === 'floor' ? ' selected' : ''}>${t.title} (${id === 'synth' ? 'Procedural' : `${t.bpm} BPM`})</option>`;
    }).join('');

    return `
      <div class="sml-game-stage"></div>
      <div class="sr-only" aria-live="polite" aria-atomic="true" data-ref="live-announcer"></div>
      <div class="sml-game-progress-track">
        <div class="sml-game-progress-fill"></div>
      </div>

      <div class="sml-game-topbar">
        <div class="sml-game-brand-group sml-game-standalone-only">
          <a class="sml-game-brand-mark" href="${APP_CONFIG.brandUrl}" target="_blank" rel="noopener noreferrer" data-cta="brand-topbar">
            <span class="sml-game-dot"></span>
            <span>${APP_CONFIG.brandName}</span>
          </a>
        </div>
        <div class="sml-game-actions">
          <button type="button" class="sml-game-icon-btn sml-game-standalone-only sml-game-install-btn" data-action="install" data-hidden="true" title="Install as App">
            Install
          </button>
          <button type="button" class="sml-game-icon-btn sml-game-standalone-only sml-game-topbar-extra" data-action="embed" title="Copy WordPress embed iframe">
            Embed
          </button>
          <a class="sml-game-icon-btn sml-game-standalone-only sml-game-topbar-extra" href="${APP_CONFIG.githubUrl}" target="_blank" rel="noopener noreferrer" data-cta="github-topbar">
            ${APP_CONFIG.githubLabel}
          </a>
          <button type="button" class="sml-game-icon-btn" data-action="mute" aria-label="Toggle audio">
            SFX ON
          </button>
          <button type="button" class="sml-game-icon-btn" data-action="pause" aria-label="Pause game">
            II
          </button>
        </div>
      </div>

      <div class="sml-game-hud">
        <div class="sml-game-score-panel">
          <div class="sml-game-score-val" data-ref="score">0</div>
          <div class="sml-game-meta-row">
            <span class="sml-game-mult-badge" data-ref="mult" data-overdrive="false">1x</span>
            <span data-ref="combo">0 combo</span>
          </div>
          <div class="sml-game-target-pill" data-ref="target-pill" data-show="false"></div>
        </div>

        <div class="sml-game-timer-panel">
          <div class="sml-game-timer-val" data-ref="timer">60.0</div>
          <div class="sml-game-key-label" data-ref="keylabel">Floor · 126 BPM</div>
          <div class="sml-game-section-pill" data-ref="section">INTRO</div>
          <a
            class="sml-game-spotify-pill"
            data-ref="hud-spotify"
            data-show="false"
            href="https://open.spotify.com/track/75ThIEuNKcLA3TF0YJ8Bz9"
            target="_blank"
            rel="noopener noreferrer"
          >
            Now Playing — Listen on Spotify ↗
          </a>
        </div>

        <div class="sml-game-banner" data-ref="banner" data-show="false"></div>
        <div class="sml-game-timing" data-ref="timing" data-show="false" data-grade="PERFECT">PERFECT</div>
        <div class="sml-game-hold-badge" data-ref="hold-badge" data-show="false" data-active="false">HOLD</div>

        <div class="sml-game-bottom-hud">
          <div class="sml-game-overdrive-bar-row">
            <div class="sml-game-overdrive-wrap">
              <div class="sml-game-overdrive-fill" data-ref="overdrive"></div>
            </div>
            <button type="button" class="sml-game-strum-btn" data-action="strum" data-ready="false">
              [SPACE] OVERDRIVE
            </button>
          </div>
          <div class="sml-game-slide-rail" data-ref="slide-rail" data-lanes="4" role="slider" aria-label="Slide across guitar lanes" aria-valuemin="1" aria-valuemax="4" aria-valuenow="1" tabindex="0">
            <div class="sml-game-slide-thumb" data-ref="slide-thumb"></div>
            <div class="sml-game-slide-lanes">
              ${[0, 1, 2, 3, 4, 5]
                .map(
                  (idx) => `
                    <div class="sml-game-slide-lane" data-slide-lane="${idx}" data-active="false" data-holding="false">
                      <span class="sml-game-slide-key">${APP_CONFIG.laneLabels6[idx]}</span>
                    </div>
                  `
                )
                .join('')}
            </div>
            <span class="sml-game-slide-hint" aria-hidden="true">⇄ SLIDE OR DRAG ACROSS LANES</span>
          </div>
          <div class="sml-game-tap-zones" data-ref="tap-zones" data-lanes="4" role="group" aria-label="Guitar lane tap zones">
            ${[0, 1, 2, 3, 4, 5]
              .map(
                (idx) => `
                  <button
                    type="button"
                    class="sml-game-tap-zone"
                    data-tap-lane="${idx}"
                    data-pressed="false"
                    data-active="false"
                    aria-label="Tap lane ${idx + 1}"
                  >
                    <span class="sml-game-tap-key">${APP_CONFIG.laneLabels6[idx]}</span>
                    <span class="sml-game-tap-sub">${APP_CONFIG.laneKeys6[idx]}</span>
                  </button>
                `
              )
              .join('')}
          </div>
          <div class="sml-game-lanes-row" aria-hidden="true">${lanePillsHtml}</div>
        </div>
      </div>

      <div class="sml-game-overlay" data-overlay="menu" data-hidden="false">
        <div class="sml-game-panel">
          <div>
            <p class="sml-game-kicker">Song-Synced Rhythm Highway</p>
            <h2 class="sml-game-title">${APP_CONFIG.title}</h2>
            <p class="sml-game-subtitle">
              Slide along to original songs by David Sandy or live Web Audio synthesis.
            </p>
            <div class="sml-game-streak-pill" data-ref="menu-streak">🔥 Start your Daily Streak · ❄️ 1 Freeze Ready</div>
          </div>

          <div class="sml-game-song-section">
            <div class="sml-game-song-header">
              <label class="sml-game-label" for="sml-song-select">Song</label>
              <span class="sml-game-song-hint" data-ref="song-hint">David Sandy · 126 BPM</span>
            </div>
            <div class="sml-game-song-grid" role="group" aria-label="Choose song">
              ${songButtonsHtml}
            </div>
            <select id="sml-song-select" class="sr-only" data-ref="select-song" aria-label="Select song track">
              ${songOptionsHtml}
            </select>
          </div>

          <button type="button" class="sml-game-primary-btn" data-action="start" data-ref="start-btn">
            Play
          </button>

          <div class="sml-game-config-grid" data-ref="synth-config">
            <div class="sml-game-field">
              <label class="sml-game-label" for="sml-key-select">Key</label>
              <select id="sml-key-select" class="sml-game-select" data-ref="select-key">
                <option value="C">C</option>
                <option value="D" selected>D</option>
                <option value="E">E</option>
                <option value="F">F</option>
                <option value="G">G</option>
                <option value="A">A</option>
              </select>
            </div>
            <div class="sml-game-field">
              <label class="sml-game-label" for="sml-mode-select">Biome</label>
              <select id="sml-mode-select" class="sml-game-select" data-ref="select-mode">
                <option value="Major" selected>Major</option>
                <option value="Minor">Minor</option>
                <option value="Dorian">Dorian</option>
              </select>
            </div>
            <div class="sml-game-field">
              <label class="sml-game-label" for="sml-bpm-select">Tempo</label>
              <select id="sml-bpm-select" class="sml-game-select" data-ref="select-bpm">
                <option value="96">96 BPM</option>
                <option value="118" selected>118 BPM</option>
                <option value="140">140 BPM</option>
              </select>
            </div>
          </div>

          <details class="sml-game-options">
            <summary class="sml-game-options-summary">Options &amp; Calibration</summary>
            <div class="sml-game-options-body">
              <div class="sml-game-field">
                <label class="sml-game-label" for="sml-quality-menu">Visual Quality</label>
                <select id="sml-quality-menu" class="sml-game-select" data-ref="select-quality">
                  <option value="low">Low — Max Mobile FPS</option>
                  <option value="balanced">Balanced — Rich Twilight</option>
                  <option value="ultra">Ultra — Full Cinematic</option>
                </select>
              </div>
              ${this.buildCalibrationMarkup('menu')}
              ${this.buildMicCheckMarkup('menu')}
              <label class="sml-game-toggle-row">
                <input type="checkbox" data-ref="daily-challenge" />
                <span>Daily Challenge (same chart for everyone today)</span>
              </label>
              <label class="sml-game-toggle-row">
                <input type="checkbox" data-ref="colorblind-mode" />
                <span>Colorblind-safe palette &amp; distinct shapes</span>
              </label>
              <label class="sml-game-toggle-row">
                <input type="checkbox" data-ref="reduced-motion" />
                <span>Reduced motion &amp; screen shake</span>
              </label>
            </div>
          </details>

          ${this.buildModeTogglesMarkup('menu')}
          ${this.buildControlLegendMarkup()}
        </div>
      </div>

      <div class="sml-game-overlay" data-overlay="pause" data-hidden="true">
        <div class="sml-game-panel">
          <div>
            <p class="sml-game-kicker">Session Paused</p>
            <h2 class="sml-game-title">Hold the Fret</h2>
          </div>
          ${this.buildControlLegendMarkup()}
          ${this.buildModeTogglesMarkup('pause')}
          ${this.buildCalibrationMarkup('pause')}
          ${this.buildMicCheckMarkup('pause')}
          <label class="sml-game-toggle-row">
            <input type="checkbox" data-ref="colorblind-mode" />
            <span>Colorblind-safe palette &amp; distinct shapes</span>
          </label>
          <label class="sml-game-toggle-row">
            <input type="checkbox" data-ref="reduced-motion" />
            <span>Reduced motion &amp; screen shake</span>
          </label>
          <button type="button" class="sml-game-primary-btn" data-action="resume">
            Resume Run
          </button>
          <div class="sml-game-btn-row">
            <button type="button" class="sml-game-secondary-btn" data-action="start">Restart</button>
            <button type="button" class="sml-game-secondary-btn" data-action="menu">Menu</button>
          </div>
        </div>
      </div>

      <div class="sml-game-overlay" data-overlay="gameover" data-hidden="true">
        <div class="sml-game-panel">
          <div class="sml-game-grade-row">
            <div>
              <p class="sml-game-kicker">Run Complete <span class="sml-game-best-badge" data-ref="sc-new-best" data-show="false">NEW BEST</span></p>
              <h2 class="sml-game-title" style="margin-bottom:2px;">Scorecard</h2>
              <p class="sml-game-subtitle" data-ref="sc-meta">Floor · 126 BPM</p>
            </div>
            <div class="sml-game-grade-badge" data-ref="sc-grade">S</div>
          </div>

          <a
            class="sml-game-spotify-card"
            data-ref="sc-spotify"
            data-show="false"
            href="https://open.spotify.com/track/75ThIEuNKcLA3TF0YJ8Bz9"
            target="_blank"
            rel="noopener noreferrer"
          >
            Now Playing — Listen on Spotify ↗
          </a>

          <div class="sml-game-stats-grid">
            <div class="sml-game-stat-box">
              <div class="sml-game-stat-label">Final Score</div>
              <div class="sml-game-stat-value" data-ref="sc-score">0</div>
              <div class="sml-game-stat-sub" data-ref="sc-best">Best: 0</div>
            </div>
            <div class="sml-game-stat-box">
              <div class="sml-game-stat-label">Max Combo</div>
              <div class="sml-game-stat-value" data-ref="sc-combo">0</div>
            </div>
            <div class="sml-game-stat-box">
              <div class="sml-game-stat-label">Accuracy</div>
              <div class="sml-game-stat-value" data-ref="sc-acc">100%</div>
            </div>
            <div class="sml-game-stat-box">
              <div class="sml-game-stat-label">Notes Hit</div>
              <div class="sml-game-stat-value" data-ref="sc-hits">0</div>
            </div>
          </div>

          <div class="sml-game-timing-grid">
            <div><span class="sml-game-stat-label">Perf</span> <strong data-ref="sc-perf">0</strong></div>
            <div><span class="sml-game-stat-label">Great</span> <strong data-ref="sc-great">0</strong></div>
            <div><span class="sml-game-stat-label">Good</span> <strong data-ref="sc-good">0</strong></div>
            <div><span class="sml-game-stat-label">Miss</span> <strong data-ref="sc-miss">0</strong></div>
          </div>

          <div class="sml-game-share-card" aria-label="Spoiler-free run summary">
            <div class="sml-game-emoji-strip" data-ref="sc-emoji-strip">🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩</div>
            <div class="sml-game-streak-pill" data-ref="sc-streak">🔥 1-day streak · ❄️ 1 Freeze Ready</div>
          </div>

          <div class="sml-game-btn-row">
            <button type="button" class="sml-game-secondary-btn" data-action="copy-score">Copy Challenge</button>
            <a class="sml-game-secondary-btn" data-ref="sc-x" href="#" target="_blank" rel="noopener noreferrer">Share on X</a>
          </div>

          <div class="sml-game-offer-card" data-ref="sc-offer-card" data-show="false" role="region" aria-label="Recommended guitar resource">
            <button type="button" class="sml-game-offer-dismiss" data-action="dismiss-offer" aria-label="Dismiss recommendation">×</button>
            <p class="sml-game-offer-eyebrow" data-ref="sc-offer-eyebrow">Sandy Music Lab</p>
            <p class="sml-game-offer-title" data-ref="sc-offer-title">Free Online Guitar Tuner</p>
            <p class="sml-game-offer-desc" data-ref="sc-offer-desc"></p>
            <a class="sml-game-offer-cta" data-ref="sc-offer-cta" href="https://sandymusiclab.com/tools/guitar-tuner/" target="_blank" rel="noopener noreferrer">Open Free Tuner ↗</a>
          </div>

          <details class="sml-game-options">
            <summary class="sml-game-options-summary">Options</summary>
            <div class="sml-game-options-body">
              <div class="sml-game-field">
                <label class="sml-game-label" for="sml-quality-end">Visual Quality</label>
                <select id="sml-quality-end" class="sml-game-select" data-ref="select-quality">
                  <option value="low">Low — Max Mobile FPS</option>
                  <option value="balanced">Balanced — Rich Twilight</option>
                  <option value="ultra">Ultra — Full Cinematic</option>
                </select>
              </div>
              <label class="sml-game-toggle-row">
                <input type="checkbox" data-ref="daily-challenge" />
                <span>Daily Challenge (same chart for everyone today)</span>
              </label>
              <label class="sml-game-toggle-row">
                <input type="checkbox" data-ref="colorblind-mode" />
                <span>Colorblind-safe palette &amp; distinct shapes</span>
              </label>
              <label class="sml-game-toggle-row">
                <input type="checkbox" data-ref="reduced-motion" />
                <span>Reduced motion &amp; screen shake</span>
              </label>
            </div>
          </details>

          <button type="button" class="sml-game-primary-btn" data-action="replay">
            Play Again
          </button>
        </div>
      </div>

      <div class="sml-game-context-lost" data-ref="context-lost" data-show="false">
        <div>
          <p class="sml-game-kicker">Graphics Paused</p>
          <p class="sml-game-subtitle">WebGL context was interrupted. Waiting for GPU recovery…</p>
        </div>
      </div>

      <style id="ds-attribution-mobile">
        @media (max-width: 560px) {
          .sml-game-footer {
            left: 10px;
            right: 10px;
            bottom: max(6px, env(safe-area-inset-bottom));
            z-index: 31;
            justify-content: center;
            flex-wrap: wrap;
            gap: 4px 8px;
            padding: 5px 10px;
            border-radius: 8px;
            background: #14141f;
            color: #ffffff;
            opacity: 1;
          }
          .sml-game-footer .sml-game-footer-link {
            color: #ffffff;
            font-weight: 600;
            text-decoration: underline;
            text-underline-offset: 2px;
          }
          .sml-game-footer .sml-game-footer-sep {
            color: #ffffff;
            opacity: 1;
          }
        }
        @media (max-width: 360px) {
          .sml-game-footer {
            left: 4px;
            right: 4px;
            gap: 3px 5px;
            padding: 5px 4px;
            font-size: 11px;
          }
        }
      </style>
      <div class="sml-game-footer">
        <a class="sml-game-footer-link" href="https://sandymusiclab.com/fretline-drift/" target="_blank" rel="noopener" id="ds-attribution">
          Fretline Drift
        </a>
        <span class="sml-game-footer-sep">·</span>
        <a class="sml-game-footer-link" href="${APP_CONFIG.brandUrl}" target="_blank" rel="noopener noreferrer" data-cta="brand-footer">
          ${this.isEmbed ? `Powered by ${APP_CONFIG.brandName}` : APP_CONFIG.brandName}
        </a>
        <span class="sml-game-footer-sep">·</span>
        <a class="sml-game-footer-link" href="${APP_CONFIG.githubUrl}" target="_blank" rel="noopener noreferrer" data-cta="github-footer">
          ${APP_CONFIG.githubLabel}
        </a>
      </div>

      <div class="sml-game-toast" data-show="false"></div>
    `;
  }

  private cacheRefs(): void {
    this.scoreEl = this.root.querySelector('[data-ref="score"]')!;
    this.comboEl = this.root.querySelector('[data-ref="combo"]')!;
    this.multEl = this.root.querySelector('[data-ref="mult"]')!;
    this.timerEl = this.root.querySelector('[data-ref="timer"]')!;
    this.keyLabelEl = this.root.querySelector('[data-ref="keylabel"]')!;
    this.sectionEl = this.root.querySelector('[data-ref="section"]')!;
    this.targetPillEl = this.root.querySelector('[data-ref="target-pill"]')!;
    this.hudSpotifyEl = this.root.querySelector('[data-ref="hud-spotify"]')!;
    this.scSpotifyEl = this.root.querySelector('[data-ref="sc-spotify"]')!;
    this.bannerEl = this.root.querySelector('[data-ref="banner"]')!;
    this.timingEl = this.root.querySelector('[data-ref="timing"]')!;
    this.progressFillEl = this.root.querySelector('.sml-game-progress-fill')!;
    this.overdriveFillEl = this.root.querySelector('[data-ref="overdrive"]')!;
    this.strumBtn = this.root.querySelector('[data-action="strum"]')!;
    this.lanePills = Array.from(this.root.querySelectorAll('.sml-game-lane-pill'));
    this.tapZonesRowEl = this.root.querySelector('[data-ref="tap-zones"]')!;
    this.tapZoneBtns = Array.from(this.root.querySelectorAll<HTMLButtonElement>('.sml-game-tap-zone'));
    this.slideRailEl = this.root.querySelector('[data-ref="slide-rail"]')!;
    this.slideLaneEls = Array.from(this.root.querySelectorAll<HTMLElement>('.sml-game-slide-lane'));
    this.slideThumbEl = this.root.querySelector('[data-ref="slide-thumb"]')!;
    this.lanesRowEl = this.root.querySelector('.sml-game-lanes-row')!;
    this.legendEls = Array.from(this.root.querySelectorAll<HTMLElement>('[data-ref="control-legend"]'));
    this.holdBadgeEl = this.root.querySelector('[data-ref="hold-badge"]')!;
    this.menuStreakEl = this.root.querySelector('[data-ref="menu-streak"]')!;
    this.scStreakEl = this.root.querySelector('[data-ref="sc-streak"]')!;
    this.scEmojiStripEl = this.root.querySelector('[data-ref="sc-emoji-strip"]')!;
    this.muteBtn = this.root.querySelector('[data-action="mute"]')!;
    this.installBtn = this.root.querySelector('[data-action="install"]')!;
    this.toastEl = this.root.querySelector('.sml-game-toast')!;
    this.contextLostEl = this.root.querySelector('[data-ref="context-lost"]')!;
    this.liveAnnouncerEl = this.root.querySelector('[data-ref="live-announcer"]')!;
    this.startBtnEl = this.root.querySelector('[data-ref="start-btn"]')!;
    this.synthConfigRow = this.root.querySelector('[data-ref="synth-config"]')!;
    this.songHintEl = this.root.querySelector('[data-ref="song-hint"]')!;
    this.calBtnRefs = Array.from(this.root.querySelectorAll<HTMLButtonElement>('[data-ref="cal-tap-btn"]'));

    this.menuOverlay = this.root.querySelector('[data-overlay="menu"]')!;
    this.pauseOverlay = this.root.querySelector('[data-overlay="pause"]')!;
    this.gameoverOverlay = this.root.querySelector('[data-overlay="gameover"]')!;

    this.scGradeEl = this.root.querySelector('[data-ref="sc-grade"]')!;
    this.scScoreEl = this.root.querySelector('[data-ref="sc-score"]')!;
    this.scBestEl = this.root.querySelector('[data-ref="sc-best"]')!;
    this.scNewBestEl = this.root.querySelector('[data-ref="sc-new-best"]')!;
    this.scComboEl = this.root.querySelector('[data-ref="sc-combo"]')!;
    this.scAccEl = this.root.querySelector('[data-ref="sc-acc"]')!;
    this.scHitsEl = this.root.querySelector('[data-ref="sc-hits"]')!;
    this.scMetaEl = this.root.querySelector('[data-ref="sc-meta"]')!;
    this.scPerfEl = this.root.querySelector('[data-ref="sc-perf"]')!;
    this.scGreatEl = this.root.querySelector('[data-ref="sc-great"]')!;
    this.scGoodEl = this.root.querySelector('[data-ref="sc-good"]')!;
    this.scMissEl = this.root.querySelector('[data-ref="sc-miss"]')!;
    this.scXLink = this.root.querySelector('[data-ref="sc-x"]')!;
    this.scOfferCardEl = this.root.querySelector('[data-ref="sc-offer-card"]')!;
    this.scOfferEyebrowEl = this.root.querySelector('[data-ref="sc-offer-eyebrow"]')!;
    this.scOfferTitleEl = this.root.querySelector('[data-ref="sc-offer-title"]')!;
    this.scOfferDescEl = this.root.querySelector('[data-ref="sc-offer-desc"]')!;
    this.scOfferCtaEl = this.root.querySelector('[data-ref="sc-offer-cta"]')!;
    this.micCheckPanels = Array.from(this.root.querySelectorAll<HTMLElement>('[data-ref="mic-check-panel"]'));
    this.micStatusEls = Array.from(this.root.querySelectorAll<HTMLElement>('[data-ref="mic-status"]'));
    this.micTestBtns = Array.from(this.root.querySelectorAll<HTMLButtonElement>('[data-ref="mic-test-btn"]'));
    this.micHzEls = Array.from(this.root.querySelectorAll<HTMLElement>('[data-ref="mic-hz"]'));
    this.micMeterEls = Array.from(this.root.querySelectorAll<HTMLElement>('[data-ref="mic-meter"]'));
    this.micStringEls = Array.from(this.root.querySelectorAll<HTMLElement>('[data-mic-string]'));
  }

  private announce(message: string): void {
    this.liveAnnouncerEl.textContent = '';
    window.setTimeout(() => {
      this.liveAnnouncerEl.textContent = message;
    }, 20);
  }

  private bindEvents(initial?: InitialChallengeParams): void {
    const songSel = this.root.querySelector<HTMLSelectElement>('[data-ref="select-song"]')!;
    const songBtns = Array.from(this.root.querySelectorAll<HTMLButtonElement>('[data-action="pick-song"]'));
    const keySel = this.root.querySelector<HTMLSelectElement>('[data-ref="select-key"]')!;
    const modeSel = this.root.querySelector<HTMLSelectElement>('[data-ref="select-mode"]')!;
    const bpmSel = this.root.querySelector<HTMLSelectElement>('[data-ref="select-bpm"]')!;
    const qualSels = Array.from(this.root.querySelectorAll<HTMLSelectElement>('[data-ref="select-quality"]'));
    const dailyToggles = Array.from(this.root.querySelectorAll<HTMLInputElement>('[data-ref="daily-challenge"]'));
    const cbToggles = Array.from(this.root.querySelectorAll<HTMLInputElement>('[data-ref="colorblind-mode"]'));
    const rmToggles = Array.from(this.root.querySelectorAll<HTMLInputElement>('[data-ref="reduced-motion"]'));
    const calSliders = Array.from(this.root.querySelectorAll<HTMLInputElement>('[data-ref="cal-slider"]'));
    const calVals = Array.from(this.root.querySelectorAll<HTMLElement>('[data-ref="cal-val"]'));
    const laneModeSels = Array.from(this.root.querySelectorAll<HTMLSelectElement>('[data-ref="select-lane-mode"]'));
    const ctrlModeSels = Array.from(this.root.querySelectorAll<HTMLSelectElement>('[data-ref="select-control-mode"]'));
    this.laneModeSels = laneModeSels;
    this.ctrlModeSels = ctrlModeSels;
    const micCalSliders = Array.from(this.root.querySelectorAll<HTMLInputElement>('[data-ref="mic-cal-slider"]'));
    const micCalVals = Array.from(this.root.querySelectorAll<HTMLElement>('[data-ref="mic-cal-val"]'));
    const menuOptionsEl = this.menuOverlay.querySelector<HTMLDetailsElement>('.sml-game-options');

    const syncMicCalUI = (ms: number) => {
      micCalSliders.forEach((sl) => (sl.value = String(ms)));
      micCalVals.forEach((v) => (v.textContent = `${ms > 0 ? '+' : ''}${ms} ms`));
    };
    syncMicCalUI(this.game.getMicLatencyMs());

    micCalSliders.forEach((sl) => {
      sl.addEventListener('input', () => {
        const ms = Number(sl.value);
        this.game.setMicLatencyMs(ms);
        syncMicCalUI(ms);
      });
    });

    this.game.setMicCallbacks({
      onReading: (reading: MicReading) => {
        const hzText =
          reading.freq > 0
            ? `${reading.stringLabel} · ${reading.freq.toFixed(1)} Hz`
            : '-- Hz';
        this.micHzEls.forEach((el) => (el.textContent = hzText));
        const pct = Math.round(Math.max(0, Math.min(1, reading.rms)) * 100);
        this.micMeterEls.forEach((el) => (el.style.width = `${pct}%`));
        this.micStringEls.forEach((el) => {
          const lane = Number(el.dataset.micString ?? '-1');
          el.dataset.active = reading.lane === lane ? 'true' : 'false';
        });
      },
      onFallback: (message: string) => {
        ctrlModeSels.forEach((o) => (o.value = 'slide'));
        this.syncLegends('slide');
        this.showToast(message);
        this.announce(message);
      },
    });

    this.micTestBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.game.isMicActive()) {
          this.game.stopMic();
          this.micHzEls.forEach((el) => (el.textContent = '-- Hz'));
          this.micMeterEls.forEach((el) => (el.style.width = '0%'));
          this.micStringEls.forEach((el) => (el.dataset.active = 'false'));
          this.showToast('Mic test stopped');
          return;
        }
        void this.game.startMic().then((res) => {
          if (res.ok) {
            this.showToast('Mic active — pluck open strings E A D G B e');
          } else {
            this.showToast(res.message);
          }
        });
      });
    });

    this.scOfferCtaEl.addEventListener('click', () => {
      if (!this.activeOffer || !this.lastSummary) return;
      trackEvent('offer_click', {
        offer_id: this.activeOffer.id,
        song: this.lastSummary.song,
        control_mode: this.lastSummary.controlMode,
      });
    });

    this.root.querySelector('[data-action="dismiss-offer"]')?.addEventListener('click', () => {
      this.scOfferCardEl.dataset.show = 'false';
      if (this.activeOffer && this.lastSummary) {
        trackEvent('offer_dismiss', {
          offer_id: this.activeOffer.id,
          song: this.lastSummary.song,
          control_mode: this.lastSummary.controlMode,
        });
      }
    });

    const defaultQuality: QualityTier = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)
      ? 'balanced'
      : 'ultra';
    qualSels.forEach((s) => (s.value = defaultQuality));

    if (initial?.song) songSel.value = initial.song;
    if (initial?.key) keySel.value = initial.key;
    if (initial?.mode) modeSel.value = initial.mode;
    if (initial?.bpm) bpmSel.value = String(initial.bpm);
    if (initial?.dailyChallenge !== undefined) {
      dailyToggles.forEach((t) => (t.checked = Boolean(initial.dailyChallenge)));
    }
    if (initial?.targetScore) {
      this.game.setTargetScore(initial.targetScore);
    }
    if (initial?.seed || initial?.dailyDate) {
      this.game.setChallengeSeed(initial.seed ?? null, initial.dailyDate);
    }

    const syncSongVisuals = (songId: SongId) => {
      const track = SONG_TRACKS[songId];
      songSel.value = songId;
      songBtns.forEach((btn) => {
        const active = btn.dataset.song === songId;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.dataset.active = active ? 'true' : 'false';
      });
      this.songHintEl.textContent =
        songId === 'synth'
          ? 'Procedural Web Audio · Custom Key & BPM'
          : `${track.artist} · ${track.bpm} BPM`;
      this.synthConfigRow.dataset.synthOnly = songId === 'synth' ? 'true' : 'false';
      keySel.disabled = songId !== 'synth';
      bpmSel.disabled = songId !== 'synth';
    };

    const syncCalibrationUI = (ms: number) => {
      calSliders.forEach((sl) => (sl.value = String(ms)));
      calVals.forEach((v) => (v.textContent = `${ms > 0 ? '+' : ''}${ms} ms`));
    };

    syncCalibrationUI(this.game.getCalibrationMs());
    const initCb = this.game.getColorblindMode();
    cbToggles.forEach((t) => (t.checked = initCb));

    const syncSettings = (source?: HTMLElement) => {
      const qual =
        source instanceof HTMLSelectElement && source.dataset.ref === 'select-quality'
          ? (source.value as QualityTier)
          : (qualSels[0].value as QualityTier);
      const daily =
        source instanceof HTMLInputElement && source.dataset.ref === 'daily-challenge'
          ? source.checked
          : dailyToggles[0].checked;
      const songId = songSel.value as SongId;

      qualSels.forEach((s) => (s.value = qual));
      dailyToggles.forEach((t) => (t.checked = daily));
      syncSongVisuals(songId);

      this.game.setSettings(
        keySel.value as MusicalKey,
        modeSel.value as MusicalMode,
        Number(bpmSel.value) as BpmTier,
        qual,
        daily,
        songId
      );
    };

    songSel.addEventListener('change', () => {
      const nextSong = songSel.value as SongId;
      const track = SONG_TRACKS[nextSong];
      if (nextSong !== 'synth') {
        keySel.value = track.defaultKey;
        modeSel.value = track.defaultMode;
      }
      syncSettings(songSel);
      trackEvent('fd_soundtrack_select', { song: nextSong });
    });

    keySel.addEventListener('change', () => syncSettings(keySel));
    modeSel.addEventListener('change', () => syncSettings(modeSel));
    bpmSel.addEventListener('change', () => syncSettings(bpmSel));
    qualSels.forEach((s) => s.addEventListener('change', () => syncSettings(s)));
    dailyToggles.forEach((t) => t.addEventListener('change', () => syncSettings(t)));

    laneModeSels.forEach((sel) => {
      sel.addEventListener('change', () => {
        const next = sel.value as LaneMode;
        laneModeSels.forEach((o) => (o.value = next));
        this.game.setLaneMode(next);
        this.announce(next === '4lane' ? 'Switched to 4-lane mode' : 'Switched to 6-string guitar mode');
      });
    });

    ctrlModeSels.forEach((sel) => {
      sel.addEventListener('change', () => {
        const next = sel.value as ControlMode;
        ctrlModeSels.forEach((o) => (o.value = next));
        if (next === 'mic') {
          laneModeSels.forEach((o) => (o.value = '6string'));
          if (menuOptionsEl) menuOptionsEl.open = true;
          this.micCheckPanels.forEach((p) => (p.dataset.open = 'true'));
        }
        this.game.setControlMode(next);
        this.syncLegends(next);
        this.announce(
          next === 'slide'
            ? 'Slide controls active'
            : next === 'tap'
              ? 'Tap-on-the-beat controls active'
              : next === 'mic'
                ? 'Real Guitar microphone mode selected, switched to 6-string view'
                : 'Classic Strum controls active'
        );
      });
    });

    // Multi-touch thumb-friendly lane tap zones (supports tap & hold!)
    this.tapZoneBtns.forEach((btn) => {
      const idx = Number(btn.dataset.tapLane ?? '0');
      const onDown = (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if synthetic event
        }
        this.game.pressLane(idx);
      };
      const onUp = (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        this.game.releaseLane(idx);
      };
      btn.addEventListener('pointerdown', onDown);
      btn.addEventListener('pointerup', onUp);
      btn.addEventListener('pointercancel', onUp);
    });

    // Smooth thumb slide rail for Slide (Default) mode
    let slideActivePointer: number | null = null;
    const applyRailPointer = (clientX: number) => {
      const rect = this.slideRailEl.getBoundingClientRect();
      const norm = (clientX - rect.left) / Math.max(1, rect.width);
      this.game.slideToNormalized(norm);
    };
    this.slideRailEl.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      slideActivePointer = e.pointerId;
      try {
        this.slideRailEl.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic event
      }
      applyRailPointer(e.clientX);
    });
    this.slideRailEl.addEventListener('pointermove', (e: PointerEvent) => {
      if (slideActivePointer !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      applyRailPointer(e.clientX);
    });
    const endRailPointer = (e: PointerEvent) => {
      if (slideActivePointer === e.pointerId) {
        slideActivePointer = null;
      }
    };
    this.slideRailEl.addEventListener('pointerup', endRailPointer);
    this.slideRailEl.addEventListener('pointercancel', endRailPointer);

    cbToggles.forEach((t) => {
      t.addEventListener('change', () => {
        const next = t.checked;
        cbToggles.forEach((other) => (other.checked = next));
        this.game.setColorblindMode(next);
        this.announce(next ? 'Colorblind-safe palette enabled' : 'Standard palette enabled');
        trackEvent('fd_setting_change', { setting: 'colorblind', value: next });
      });
    });

    calSliders.forEach((sl) => {
      sl.addEventListener('input', () => {
        const ms = Number(sl.value) || 0;
        this.game.setCalibrationMs(ms);
        syncCalibrationUI(ms);
      });
      sl.addEventListener('change', () => {
        const ms = Number(sl.value) || 0;
        this.announce(`Timing calibration set to ${ms} milliseconds`);
      });
    });

    syncSettings();

    let savedReduced: boolean | null = null;
    try {
      const raw = localStorage.getItem('sml_fd_reduced_motion');
      if (raw === '1') savedReduced = true;
      else if (raw === '0') savedReduced = false;
    } catch {
      // Ignore storage restrictions
    }
    const prefersReduced =
      savedReduced !== null
        ? savedReduced
        : Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    rmToggles.forEach((t) => (t.checked = prefersReduced));
    this.game.setReducedMotion(prefersReduced);
    rmToggles.forEach((t) => {
      t.addEventListener('change', () => {
        const next = t.checked;
        rmToggles.forEach((other) => (other.checked = next));
        this.game.setReducedMotion(next, true);
        this.announce(next ? 'Reduced motion enabled' : 'Reduced motion disabled');
        trackEvent('fd_setting_change', { setting: 'reduced_motion', value: next });
      });
    });

    // Track Spotify & CTA link clicks organically
    this.hudSpotifyEl.addEventListener('click', () => {
      trackEvent('spotify_click', { song: songSel.value, placement: 'hud' });
    });
    this.scSpotifyEl.addEventListener('click', () => {
      trackEvent('spotify_click', { song: this.lastSummary?.song || songSel.value, placement: 'scorecard' });
    });
    this.scXLink.addEventListener('click', () => {
      trackEvent('share', {
        method: 'x',
        content_type: 'scorecard',
        item_id: this.lastSummary?.dailyChallenge ? this.lastSummary.dailyLabel : 'challenge',
      });
    });

    this.root.addEventListener('click', (e) => {
      const ctaEl = (e.target as HTMLElement).closest<HTMLElement>('[data-cta]');
      if (ctaEl?.dataset.cta) {
        trackEvent('cta_click', { cta_id: ctaEl.dataset.cta, placement: this.isEmbed ? 'embed' : 'standalone' });
      }

      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (!target) return;
      const action = target.dataset.action;

      if (action === 'pick-song' && target.dataset.song) {
        const nextSong = target.dataset.song as SongId;
        songSel.value = nextSong;
        const track = SONG_TRACKS[nextSong];
        if (nextSong !== 'synth') {
          keySel.value = track.defaultKey;
          modeSel.value = track.defaultMode;
        }
        syncSettings(songSel);
        trackEvent('fd_soundtrack_select', { song: nextSong });
      } else if (action === 'start') {
        this.stopCalibrationTapper();
        syncSettings();
        void this.game.startRun();
      } else if (action === 'replay') {
        this.stopCalibrationTapper();
        syncSettings();
        trackEvent('replay_click', { song: songSel.value });
        void this.game.startRun();
      } else if (action === 'resume' || action === 'pause') {
        this.stopCalibrationTapper();
        this.game.togglePause();
      } else if (action === 'menu') {
        this.stopCalibrationTapper();
        this.game.returnToMenu();
      } else if (action === 'mute') {
        const muted = this.game.toggleMute();
        this.muteBtn.textContent = muted ? 'MUTED' : 'SFX ON';
      } else if (action === 'strum') {
        this.game.triggerStrum();
      } else if (action === 'embed') {
        void this.copyEmbedSnippet();
      } else if (action === 'install') {
        void this.handleInstallClick();
      } else if (action === 'copy-score') {
        void this.copyScoreSummary();
      } else if (action === 'tap-calibrate') {
        this.handleTapCalibrate((ms) => syncCalibrationUI(ms));
      }
    });
  }

  private handleTapCalibrate(onApplied: (ms: number) => void): void {
    if (!this.calActive) {
      this.calActive = true;
      this.calClickTimes = [];
      this.calDeltasMs = [];
      this.calBtnRefs.forEach((b) => (b.textContent = 'Tap on Beat (0/4)'));
      this.announce('Metronome started. Tap the button four times on the beat.');

      const fireClick = () => {
        const t = this.game.playCalibrationClick();
        if (t > 0) this.calClickTimes.push(t);
        if (this.calClickTimes.length >= 10) {
          this.stopCalibrationTapper();
          this.showToast('Calibration timed out — try again');
        }
      };

      fireClick();
      this.calInterval = window.setInterval(fireClick, 600);
      return;
    }

    const now = this.game.getAudioTime();
    if (this.calClickTimes.length === 0 || now <= 0) return;

    // Find closest scheduled metronome click
    let bestDeltaSec = 999;
    for (const ct of this.calClickTimes) {
      const d = now - ct;
      if (Math.abs(d) < Math.abs(bestDeltaSec)) {
        bestDeltaSec = d;
      }
    }

    const deltaMs = Math.max(-150, Math.min(150, Math.round(bestDeltaSec * 1000)));
    this.calDeltasMs.push(deltaMs);
    this.calBtnRefs.forEach((b) => (b.textContent = `Tap on Beat (${this.calDeltasMs.length}/4)`));

    if (this.calDeltasMs.length >= 4) {
      const sorted = [...this.calDeltasMs].sort((a, b) => a - b);
      const median = Math.round((sorted[1] + sorted[2]) / 2);
      // Negate measured player lateness so notes align cleanly with taps
      const offsetMs = Math.max(-150, Math.min(150, Math.round(-median / 5) * 5));
      this.stopCalibrationTapper();
      this.game.setCalibrationMs(offsetMs);
      onApplied(offsetMs);
      this.showToast(`Calibration saved: ${offsetMs > 0 ? '+' : ''}${offsetMs} ms`);
      this.announce(`Timing calibrated to ${offsetMs} milliseconds.`);
    }
  }

  private stopCalibrationTapper(): void {
    if (this.calInterval) {
      window.clearInterval(this.calInterval);
      this.calInterval = 0;
    }
    this.calActive = false;
    this.calClickTimes = [];
    this.calDeltasMs = [];
    this.calBtnRefs.forEach((b) => (b.textContent = 'Tap to Calibrate'));
  }

  private syncLegends(mode: ControlMode): void {
    if (this.lastLegendMode === mode) return;
    this.lastLegendMode = mode;
    const html = this.buildControlLegendRows(mode);
    this.legendEls.forEach((el) => {
      el.innerHTML = html;
    });
  }

  private updateHud(snap: HudSnapshot): void {
    this.root.dataset.phase = snap.phase;
    this.menuOverlay.dataset.hidden = snap.phase === 'menu' ? 'false' : 'true';
    this.pauseOverlay.dataset.hidden = snap.phase === 'paused' ? 'false' : 'true';
    this.gameoverOverlay.dataset.hidden = snap.phase === 'gameover' ? 'false' : 'true';
    this.contextLostEl.dataset.show = snap.contextLost ? 'true' : 'false';

    if (snap.phase !== this.lastPhase) {
      this.lastPhase = snap.phase;
      const track = SONG_TRACKS[snap.settings.song];
      if (snap.phase === 'playing') {
        this.announce(`Run started: ${track.title} at ${snap.activeBpm} BPM.`);
      } else if (snap.phase === 'paused') {
        this.announce('Game paused.');
      }
    }

    this.startBtnEl.disabled = snap.audioLoading;
    this.startBtnEl.textContent = snap.audioLoading ? 'Loading Track…' : 'Play';

    // Always keep mute button synced (covers keyboard [M] toggle)
    this.muteBtn.textContent = snap.muted ? 'MUTED' : 'SFX ON';

    const track = SONG_TRACKS[snap.settings.song];
    this.scoreEl.textContent = snap.score.toLocaleString();
    this.comboEl.textContent = `${snap.combo} combo`;
    this.multEl.textContent = snap.overdriveActive ? '8x OD' : `${snap.multiplier}x`;
    this.multEl.dataset.overdrive = snap.overdriveActive ? 'true' : 'false';
    this.timerEl.textContent = snap.timeRemaining.toFixed(1);
    this.keyLabelEl.textContent =
      snap.settings.song === 'synth'
        ? `${snap.settings.key} ${snap.settings.mode} · ${snap.activeBpm} BPM${snap.settings.dailyChallenge ? ' · DAILY' : ''}`
        : `${track.title} · ${snap.activeBpm} BPM${snap.settings.dailyChallenge ? ' · DAILY' : ''}`;
    this.sectionEl.textContent = snap.section;

    if (track.spotifyUrl) {
      this.hudSpotifyEl.href = track.spotifyUrl;
      this.hudSpotifyEl.textContent = `Now Playing: ${track.title} — Listen on Spotify ↗`;
      this.hudSpotifyEl.dataset.show = 'true';
    } else {
      this.hudSpotifyEl.dataset.show = 'false';
    }

    if (snap.targetScore) {
      const beaten = snap.score >= snap.targetScore;
      this.targetPillEl.dataset.show = 'true';
      this.targetPillEl.dataset.beaten = beaten ? 'true' : 'false';
      this.targetPillEl.textContent = beaten
        ? `TARGET BEATEN (${snap.targetScore.toLocaleString()})`
        : `TARGET ${snap.targetScore.toLocaleString()}`;
    } else {
      this.targetPillEl.dataset.show = 'false';
    }

    if (snap.banner && snap.banner.seq !== this.lastBannerSeq) {
      this.lastBannerSeq = snap.banner.seq;
      this.bannerEl.textContent = snap.banner.text;
      this.bannerEl.dataset.show = 'true';
      if (snap.banner.text.includes('COMBO') || snap.banner.text === 'OVERDRIVE') {
        this.announce(snap.banner.text);
      }
      window.clearTimeout(this.bannerTimer);
      this.bannerTimer = window.setTimeout(() => {
        this.bannerEl.dataset.show = 'false';
      }, 1100);
    }

    if (snap.lastTiming && snap.lastTiming.seq !== this.lastTimingSeq) {
      this.lastTimingSeq = snap.lastTiming.seq;
      this.timingEl.textContent = snap.lastTiming.drift
        ? `${snap.lastTiming.grade} · ${snap.lastTiming.drift}`
        : snap.lastTiming.grade;
      this.timingEl.dataset.grade = snap.lastTiming.grade;
      this.timingEl.dataset.show = 'true';
      window.clearTimeout(this.timingTimer);
      this.timingTimer = window.setTimeout(() => {
        this.timingEl.dataset.show = 'false';
      }, 480);
    }

    this.progressFillEl.style.width = `${(snap.progress * 100).toFixed(1)}%`;
    this.overdriveFillEl.style.width = `${Math.round(snap.overdriveCharge * 100)}%`;

    const odReady = snap.overdriveCharge >= 1.0 && !snap.overdriveActive;
    const odPct = Math.round(snap.overdriveCharge * 100);
    this.strumBtn.dataset.ready = odReady || snap.overdriveActive ? 'true' : 'false';
    if (snap.settings.controlMode === 'classic') {
      this.strumBtn.textContent = snap.overdriveActive
        ? 'OVERDRIVE ACTIVE'
        : odReady
          ? '[SPACE] OVERDRIVE!'
          : '[SPACE] STRUM';
    } else {
      this.strumBtn.textContent = snap.overdriveActive
        ? 'OVERDRIVE ACTIVE!'
        : odReady
          ? '[SPACE] OVERDRIVE!'
          : `[SPACE] OVERDRIVE (${odPct}%)`;
    }

    this.syncLegends(snap.settings.controlMode);

    // Hold Rail indicator badge
    const holding = snap.activeHoldLane !== null;
    this.holdBadgeEl.dataset.show = snap.phase === 'playing' && (holding || snap.approachingHold) ? 'true' : 'false';
    this.holdBadgeEl.dataset.active = holding ? 'true' : 'false';
    this.holdBadgeEl.textContent = holding
      ? 'HOLDING +15 ⚡'
      : snap.settings.controlMode === 'slide'
        ? 'STAY ON GLOWING RAIL'
        : 'HOLD LONG NOTE';

    // Toggle Slide Rail (Slide default) vs Tap Zones (Tap mode) vs Lane Pills (Classic / Real Guitar Mic mode)
    const laneCount = snap.laneCount;
    const ctrl = snap.settings.controlMode;
    this.slideRailEl.style.display = ctrl === 'slide' ? '' : 'none';
    this.tapZonesRowEl.style.display = ctrl === 'tap' ? '' : 'none';
    this.lanesRowEl.style.display = ctrl === 'classic' || ctrl === 'mic' ? '' : 'none';

    this.ctrlModeSels.forEach((s) => {
      if (s.value !== ctrl) s.value = ctrl;
    });
    this.laneModeSels.forEach((s) => {
      if (s.value !== snap.settings.laneMode) s.value = snap.settings.laneMode;
    });

    const micStatusLabel =
      snap.micStatus === 'active'
        ? 'Listening'
        : snap.micStatus === 'starting'
          ? 'Starting…'
          : snap.micStatus === 'denied'
            ? 'Permission Denied'
            : snap.micStatus === 'unavailable'
              ? 'No Mic Found'
              : 'Idle';
    this.micStatusEls.forEach((el) => {
      el.textContent = micStatusLabel;
      el.dataset.status = snap.micStatus;
    });
    this.micTestBtns.forEach((btn) => {
      btn.textContent = snap.micStatus === 'active' ? 'Stop Mic' : 'Test Mic';
    });

    if (ctrl === 'slide') {
      this.slideRailEl.dataset.lanes = String(laneCount);
      this.slideRailEl.setAttribute('aria-valuemax', String(laneCount));
      this.slideRailEl.setAttribute('aria-valuenow', String(snap.activeLane + 1));
      const thumbW = 100 / laneCount;
      this.slideThumbEl.style.width = `${thumbW}%`;
      this.slideThumbEl.style.transform = `translateX(${snap.activeLane * 100}%)`;
      this.slideThumbEl.dataset.holding = holding ? 'true' : 'false';
      this.slideLaneEls.forEach((el, i) => {
        const visible = i < laneCount;
        el.style.display = visible ? '' : 'none';
        if (!visible) return;
        el.dataset.active = i === snap.activeLane ? 'true' : 'false';
        el.dataset.holding = snap.activeHoldLane === i ? 'true' : 'false';
        const keyEl = el.querySelector('.sml-game-slide-key');
        if (keyEl) {
          if (laneCount === 4) {
            const sym = snap.colorblindMode ? `${APP_CONFIG.colorblindLaneSymbols4[i]} ` : '';
            keyEl.textContent = `${sym}${i + 1}`;
          } else {
            const sym = snap.colorblindMode ? `${APP_CONFIG.colorblindLaneSymbols[i]} ` : '';
            keyEl.textContent = `${sym}${APP_CONFIG.laneLabels6[i]}`;
          }
        }
      });
    }

    this.tapZonesRowEl.dataset.lanes = String(laneCount);
    this.tapZoneBtns.forEach((btn, i) => {
      const visible = i < laneCount;
      btn.style.display = visible ? '' : 'none';
      if (!visible) return;
      const isDown = Boolean(snap.activeLanesDown[i]);
      const isHold = snap.activeHoldLane === i;
      btn.dataset.pressed = isDown ? 'true' : 'false';
      btn.dataset.active = i === snap.activeLane ? 'true' : 'false';
      btn.dataset.holding = isHold ? 'true' : 'false';
      const keyEl = btn.querySelector('.sml-game-tap-key');
      const subEl = btn.querySelector('.sml-game-tap-sub');
      if (laneCount === 4) {
        const sym = snap.colorblindMode ? `${APP_CONFIG.colorblindLaneSymbols4[i]} ` : '';
        if (keyEl) keyEl.textContent = `${sym}${APP_CONFIG.laneLabels4[i]}`;
        if (subEl) subEl.textContent = isHold ? 'HOLD' : APP_CONFIG.laneNames4[i];
      } else {
        const sym = snap.colorblindMode ? `${APP_CONFIG.colorblindLaneSymbols[i]} ` : '';
        if (keyEl) keyEl.textContent = `${sym}${APP_CONFIG.laneLabels6[i]}`;
        if (subEl) subEl.textContent = isHold ? 'HOLD' : APP_CONFIG.laneKeys6[i];
      }
    });

    this.lanePills.forEach((pill, i) => {
      pill.style.display = i < laneCount ? '' : 'none';
      pill.dataset.active = i === snap.activeLane ? 'true' : 'false';
      const baseLbl = laneCount === 4 ? APP_CONFIG.laneLabels4[i] : APP_CONFIG.laneLabels6[i];
      const cbSym = laneCount === 4 ? APP_CONFIG.colorblindLaneSymbols4[i] : APP_CONFIG.colorblindLaneSymbols[i];
      pill.textContent = snap.colorblindMode ? `${cbSym} ${baseLbl}` : baseLbl;
    });

    // Keep Daily Streak badge fresh on menu
    this.menuStreakEl.textContent = this.formatStreakText(snap.dailyStreak);
  }

  private showScorecard(summary: RunSummary): void {
    this.lastSummary = summary;
    const track = SONG_TRACKS[summary.song];
    this.scGradeEl.textContent = summary.grade;
    this.scScoreEl.textContent = summary.score.toLocaleString();
    this.scBestEl.textContent = `Best: ${summary.personalBest.toLocaleString()}`;
    this.scNewBestEl.dataset.show = summary.isNewBest ? 'true' : 'false';
    this.scComboEl.textContent = String(summary.maxCombo);
    this.scAccEl.textContent = `${summary.accuracy}%`;
    this.scHitsEl.textContent = String(summary.hits);
    this.scMetaEl.textContent =
      summary.song === 'synth'
        ? `${summary.key} ${summary.mode} · ${summary.bpm} BPM${summary.dailyChallenge ? ` · Daily ${summary.dailyLabel}` : ''}`
        : `${track.title} · ${summary.bpm} BPM${summary.dailyChallenge ? ` · Daily ${summary.dailyLabel}` : ''}`;
    this.scPerfEl.textContent = String(summary.perfectCount);
    this.scGreatEl.textContent = String(summary.greatCount);
    this.scGoodEl.textContent = String(summary.goodCount);
    this.scMissEl.textContent = String(summary.misses);
    this.scEmojiStripEl.textContent = summary.segmentEmojis;
    this.scStreakEl.textContent = this.formatStreakText(summary.dailyStreak);

    if (track.spotifyUrl) {
      this.scSpotifyEl.href = track.spotifyUrl;
      this.scSpotifyEl.textContent = `Now Playing: ${track.title} by ${track.artist} — Listen on Spotify ↗`;
      this.scSpotifyEl.dataset.show = 'true';
    } else {
      this.scSpotifyEl.dataset.show = 'false';
    }

    const offer: FunnelOffer =
      summary.accuracy < 78 || summary.controlMode === 'mic'
        ? FUNNEL_OFFERS.tuner
        : summary.grade === 'S+' || summary.grade === 'S'
          ? FUNNEL_OFFERS.kit
          : (summary.seed + summary.hits) % 2 === 0
            ? FUNNEL_OFFERS.chords
            : FUNNEL_OFFERS.campfire;
    this.activeOffer = offer;
    this.scOfferEyebrowEl.textContent = offer.eyebrow;
    this.scOfferTitleEl.textContent = offer.title;
    this.scOfferDescEl.textContent = offer.description;
    this.scOfferCtaEl.textContent = offer.cta;
    this.scOfferCtaEl.href = offer.url;
    this.scOfferCardEl.dataset.show = 'true';
    trackEvent('offer_impression', {
      offer_id: offer.id,
      song: summary.song,
      accuracy_bucket: accuracyBucket(summary.accuracy),
      control_mode: summary.controlMode,
    });

    const tweetText = this.formatShareText(summary);
    this.scXLink.href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(tweetText)}&hashtags=${encodeURIComponent(APP_CONFIG.xShareHashtags)}`;

    this.announce(
      `Run complete. Grade ${summary.grade}. Final score ${summary.score.toLocaleString()}, max combo ${summary.maxCombo}, accuracy ${summary.accuracy} percent.`
    );
  }

  private buildChallengeUrl(s: RunSummary): string {
    const url = new URL(APP_CONFIG.canonicalUrl);
    url.searchParams.set('mode', s.dailyChallenge ? 'daily' : 'challenge');
    url.searchParams.set('song', s.song);
    url.searchParams.set('seed', String(s.seed));
    if (s.dailyChallenge) {
      url.searchParams.set('date', s.dailyLabel);
    }
    if (s.song === 'synth') {
      url.searchParams.set('key', s.key);
      url.searchParams.set('scale', s.mode);
      url.searchParams.set('bpm', String(s.bpm));
    }
    url.searchParams.set('target', String(s.score));
    return url.toString();
  }

  private formatShareText(s: RunSummary): string {
    const track = SONG_TRACKS[s.song];
    const dailyTag = s.dailyChallenge ? ` [Daily ${s.dailyLabel}]` : '';
    const songTag = s.song === 'synth' ? `${s.key} ${s.mode} ${s.bpm} BPM` : `${track.title} (${s.bpm} BPM)`;
    const streakTag = s.dailyStreak.streak > 0 ? ` · 🔥 ${s.dailyStreak.streak}d` : '';
    const challengeUrl = this.buildChallengeUrl(s);
    return `🎸 ${APP_CONFIG.title}${dailyTag} [${s.grade}] — ${s.score.toLocaleString()} pts | ${s.maxCombo} combo | ${s.accuracy}% acc${streakTag}\n${s.segmentEmojis}\n${songTag} · Beat my score: ${challengeUrl}`;
  }

  private async copyScoreSummary(): Promise<void> {
    if (!this.lastSummary) return;
    try {
      await navigator.clipboard.writeText(this.formatShareText(this.lastSummary));
      this.showToast('Challenge link & scorecard copied');
      trackEvent('share', {
        method: 'copy',
        content_type: 'scorecard',
        item_id: this.lastSummary.dailyChallenge ? this.lastSummary.dailyLabel : 'challenge',
      });
    } catch {
      this.showToast('Could not access clipboard');
    }
  }

  private async copyEmbedSnippet(): Promise<void> {
    const baseUrl = window.location.origin + window.location.pathname;
    const embedUrl = `${baseUrl}?embed=1`;
    const snippet = `<iframe src="${embedUrl}" title="${APP_CONFIG.title} — ${APP_CONFIG.brandName}" style="width:100%;height:620px;border:0;border-radius:12px;overflow:hidden;background:#090d16;" allow="autoplay; fullscreen" loading="lazy"></iframe>`;
    try {
      await navigator.clipboard.writeText(snippet);
      this.showToast('WordPress iframe snippet copied');
    } catch {
      this.showToast('Could not access clipboard');
    }
  }

  private showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.dataset.show = 'true';
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.dataset.show = 'false';
    }, 2400);
  }

  private setupInstallPrompt(): void {
    if (this.isEmbed) return;
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    if (isStandalone) return;

    const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
    if (isIos) {
      this.installBtn.dataset.hidden = 'false';
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredPrompt = e as unknown as Event & {
        prompt: () => Promise<void>;
        userChoice: Promise<{ outcome: string }>;
      };
      this.installBtn.dataset.hidden = 'false';
    });

    window.addEventListener('appinstalled', () => {
      this.deferredPrompt = null;
      this.installBtn.dataset.hidden = 'true';
      this.showToast('Fretline Drift installed!');
    });
  }

  private async handleInstallClick(): Promise<void> {
    if (this.deferredPrompt) {
      await this.deferredPrompt.prompt();
      const choice = await this.deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        this.installBtn.dataset.hidden = 'true';
      }
      this.deferredPrompt = null;
      return;
    }
    this.showToast('iOS: tap Share → Add to Home Screen');
  }

  public dispose(): void {
    this.stopCalibrationTapper();
    window.clearTimeout(this.toastTimer);
    window.clearTimeout(this.timingTimer);
    window.clearTimeout(this.bannerTimer);
    this.game.dispose();
  }
}
