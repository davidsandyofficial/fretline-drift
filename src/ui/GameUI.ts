import { APP_CONFIG } from '../config';
import { FretlineGame } from '../game/FretlineGame';
import type { BpmTier, HudSnapshot, MusicalKey, MusicalMode, QualityTier, RunSummary } from '../types';

export interface InitialChallengeParams {
  key?: MusicalKey;
  mode?: MusicalMode;
  bpm?: BpmTier;
  dailyChallenge?: boolean;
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
  private timingEl!: HTMLElement;
  private bannerEl!: HTMLElement;
  private sectionEl!: HTMLElement;
  private targetPillEl!: HTMLElement;
  private scPerfEl!: HTMLElement;
  private scGreatEl!: HTMLElement;
  private scGoodEl!: HTMLElement;
  private scMissEl!: HTMLElement;
  private scBestEl!: HTMLElement;
  private scNewBestEl!: HTMLElement;
  private contextLostEl!: HTMLElement;
  private deferredPrompt: (Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }) | null = null;
  private installBtn!: HTMLButtonElement;

  // Cached DOM refs
  private scoreEl!: HTMLElement;
  private comboEl!: HTMLElement;
  private multEl!: HTMLElement;
  private timerEl!: HTMLElement;
  private keyLabelEl!: HTMLElement;
  private progressFillEl!: HTMLElement;
  private overdriveFillEl!: HTMLElement;
  private strumBtn!: HTMLButtonElement;
  private lanePills: HTMLElement[] = [];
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

  private buildMarkup(): string {
    const lanePillsHtml = APP_CONFIG.laneLabels
      .map((lbl, idx) => `<span class="sml-game-lane-pill" data-lane="${idx}">${lbl}</span>`)
      .join('');

    return `
      <div class="sml-game-stage"></div>
      <div class="sml-game-progress-track">
        <div class="sml-game-progress-fill"></div>
      </div>

      <div class="sml-game-topbar">
        <div class="sml-game-brand-group sml-game-standalone-only">
          <a class="sml-game-brand-mark" href="${APP_CONFIG.brandUrl}" target="_blank" rel="noopener noreferrer">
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
          <a class="sml-game-icon-btn sml-game-standalone-only sml-game-topbar-extra" href="${APP_CONFIG.githubUrl}" target="_blank" rel="noopener noreferrer">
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
          <div class="sml-game-key-label" data-ref="keylabel">D Major · 118 BPM</div>
          <div class="sml-game-section-pill" data-ref="section">INTRO</div>
        </div>

        <div class="sml-game-banner" data-ref="banner" data-show="false"></div>
        <div class="sml-game-timing" data-ref="timing" data-show="false" data-grade="PERFECT">PERFECT</div>

        <div class="sml-game-bottom-hud">
          <div class="sml-game-lanes-row">${lanePillsHtml}</div>
          <div class="sml-game-overdrive-wrap">
            <div class="sml-game-overdrive-fill" data-ref="overdrive"></div>
          </div>
          <button type="button" class="sml-game-strum-btn" data-action="strum" data-ready="false">
            STRUM
          </button>
        </div>
      </div>

      <div class="sml-game-overlay" data-overlay="menu" data-hidden="false">
        <div class="sml-game-panel">
          <div>
            <p class="sml-game-kicker">6-String Harmonic Runner</p>
            <h2 class="sml-game-title">${APP_CONFIG.title}</h2>
            <p class="sml-game-subtitle">
              Glide across six live-synthesized strings. Catch harmonic gems, strum chord gates, and unleash Overdrive.
            </p>
          </div>

          <button type="button" class="sml-game-primary-btn" data-action="start">
            Play
          </button>

          <div class="sml-game-config-grid">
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
              <label class="sml-game-label" for="sml-mode-select">Mode</label>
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
            <summary class="sml-game-options-summary">Options</summary>
            <div class="sml-game-options-body">
              <div class="sml-game-field">
                <label class="sml-game-label" for="sml-quality-menu">Visual Quality</label>
                <select id="sml-quality-menu" class="sml-game-select" data-ref="select-quality">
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
                <input type="checkbox" data-ref="reduced-motion" />
                <span>Reduced motion &amp; screen shake</span>
              </label>
            </div>
          </details>

          <div class="sml-game-controls-hint">
            <span><span class="sml-game-kbd">A/D</span> or <span class="sml-game-kbd">←/→</span> Strings</span>
            <span><span class="sml-game-kbd">Space</span> Strum / OD</span>
            <span>Touch drag on mobile</span>
          </div>
        </div>
      </div>

      <div class="sml-game-overlay" data-overlay="pause" data-hidden="true">
        <div class="sml-game-panel">
          <div>
            <p class="sml-game-kicker">Session Paused</p>
            <h2 class="sml-game-title">Hold the Fret</h2>
          </div>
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
              <p class="sml-game-subtitle" data-ref="sc-meta">D Major · 118 BPM</p>
            </div>
            <div class="sml-game-grade-badge" data-ref="sc-grade">S</div>
          </div>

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

          <div class="sml-game-btn-row">
            <button type="button" class="sml-game-secondary-btn" data-action="copy-score">Copy Challenge</button>
            <a class="sml-game-secondary-btn" data-ref="sc-x" href="#" target="_blank" rel="noopener noreferrer">Share on X</a>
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
                <input type="checkbox" data-ref="reduced-motion" />
                <span>Reduced motion &amp; screen shake</span>
              </label>
            </div>
          </details>

          <button type="button" class="sml-game-primary-btn" data-action="start">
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

      <div class="sml-game-footer">
        <a class="sml-game-footer-link" href="${APP_CONFIG.brandUrl}" target="_blank" rel="noopener noreferrer">
          ${this.isEmbed ? `Powered by ${APP_CONFIG.brandName}` : APP_CONFIG.brandName}
        </a>
        <span class="sml-game-footer-sep">·</span>
        <a class="sml-game-footer-link" href="${APP_CONFIG.githubUrl}" target="_blank" rel="noopener noreferrer">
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
    this.bannerEl = this.root.querySelector('[data-ref="banner"]')!;
    this.timingEl = this.root.querySelector('[data-ref="timing"]')!;
    this.progressFillEl = this.root.querySelector('.sml-game-progress-fill')!;
    this.overdriveFillEl = this.root.querySelector('[data-ref="overdrive"]')!;
    this.strumBtn = this.root.querySelector('[data-action="strum"]')!;
    this.lanePills = Array.from(this.root.querySelectorAll('.sml-game-lane-pill'));
    this.muteBtn = this.root.querySelector('[data-action="mute"]')!;
    this.installBtn = this.root.querySelector('[data-action="install"]')!;
    this.toastEl = this.root.querySelector('.sml-game-toast')!;
    this.contextLostEl = this.root.querySelector('[data-ref="context-lost"]')!;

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
  }

  private bindEvents(initial?: InitialChallengeParams): void {
    const keySel = this.root.querySelector<HTMLSelectElement>('[data-ref="select-key"]')!;
    const modeSel = this.root.querySelector<HTMLSelectElement>('[data-ref="select-mode"]')!;
    const bpmSel = this.root.querySelector<HTMLSelectElement>('[data-ref="select-bpm"]')!;
    const qualSels = Array.from(this.root.querySelectorAll<HTMLSelectElement>('[data-ref="select-quality"]'));
    const dailyToggles = Array.from(this.root.querySelectorAll<HTMLInputElement>('[data-ref="daily-challenge"]'));
    const rmToggles = Array.from(this.root.querySelectorAll<HTMLInputElement>('[data-ref="reduced-motion"]'));

    const defaultQuality: QualityTier = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)
      ? 'balanced'
      : 'ultra';
    qualSels.forEach((s) => (s.value = defaultQuality));

    if (initial?.key) keySel.value = initial.key;
    if (initial?.mode) modeSel.value = initial.mode;
    if (initial?.bpm) bpmSel.value = String(initial.bpm);
    if (initial?.dailyChallenge !== undefined) {
      dailyToggles.forEach((t) => (t.checked = Boolean(initial.dailyChallenge)));
    }
    if (initial?.targetScore) {
      this.game.setTargetScore(initial.targetScore);
    }

    const syncSettings = (source?: HTMLElement) => {
      const qual =
        source instanceof HTMLSelectElement && source.dataset.ref === 'select-quality'
          ? (source.value as QualityTier)
          : (qualSels[0].value as QualityTier);
      const daily =
        source instanceof HTMLInputElement && source.dataset.ref === 'daily-challenge'
          ? source.checked
          : dailyToggles[0].checked;

      qualSels.forEach((s) => (s.value = qual));
      dailyToggles.forEach((t) => (t.checked = daily));

      this.game.setSettings(
        keySel.value as MusicalKey,
        modeSel.value as MusicalMode,
        Number(bpmSel.value) as BpmTier,
        qual,
        daily
      );
    };

    keySel.addEventListener('change', () => syncSettings(keySel));
    modeSel.addEventListener('change', () => syncSettings(modeSel));
    bpmSel.addEventListener('change', () => syncSettings(bpmSel));
    qualSels.forEach((s) => s.addEventListener('change', () => syncSettings(s)));
    dailyToggles.forEach((t) => t.addEventListener('change', () => syncSettings(t)));
    syncSettings();

    const prefersReduced =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    rmToggles.forEach((t) => (t.checked = prefersReduced));
    this.game.setReducedMotion(prefersReduced);
    rmToggles.forEach((t) => {
      t.addEventListener('change', () => {
        const next = t.checked;
        rmToggles.forEach((other) => (other.checked = next));
        this.game.setReducedMotion(next);
      });
    });

    this.root.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (!target) return;
      const action = target.dataset.action;

      if (action === 'start') {
        syncSettings();
        this.game.startRun();
      } else if (action === 'resume' || action === 'pause') {
        this.game.togglePause();
      } else if (action === 'menu') {
        this.game.returnToMenu();
      } else if (action === 'mute') {
        const muted = this.game.toggleMute();
        this.muteBtn.textContent = muted ? 'MUTED' : 'SFX ON';
      } else if (action === 'strum') {
        this.game.triggerStrum();
      } else if (action === 'install') {
        void this.handleInstallClick();
      } else if (action === 'embed') {
        void this.copyEmbedSnippet();
      } else if (action === 'copy-score') {
        void this.copyScoreSummary();
      }
    });
  }

  private updateHud(snap: HudSnapshot): void {
    this.root.dataset.phase = snap.phase;
    this.menuOverlay.dataset.hidden = snap.phase === 'menu' ? 'false' : 'true';
    this.pauseOverlay.dataset.hidden = snap.phase === 'paused' ? 'false' : 'true';
    this.gameoverOverlay.dataset.hidden = snap.phase === 'gameover' ? 'false' : 'true';
    this.contextLostEl.dataset.show = snap.contextLost ? 'true' : 'false';

    // Always keep mute button synced (covers keyboard [M] toggle)
    this.muteBtn.textContent = snap.muted ? 'MUTED' : 'SFX ON';

    this.scoreEl.textContent = snap.score.toLocaleString();
    this.comboEl.textContent = `${snap.combo} combo`;
    this.multEl.textContent = snap.overdriveActive ? '8x OD' : `${snap.multiplier}x`;
    this.multEl.dataset.overdrive = snap.overdriveActive ? 'true' : 'false';
    this.timerEl.textContent = snap.timeRemaining.toFixed(1);
    this.keyLabelEl.textContent = `${snap.settings.key} ${snap.settings.mode} · ${snap.settings.bpm} BPM${snap.settings.dailyChallenge ? ' · DAILY' : ''}`;
    this.sectionEl.textContent = snap.section;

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
    this.strumBtn.dataset.ready = odReady || snap.overdriveActive ? 'true' : 'false';
    this.strumBtn.textContent = snap.overdriveActive
      ? 'OVERDRIVE'
      : odReady
        ? 'OVERDRIVE [SPACE]'
        : 'STRUM';

    this.lanePills.forEach((pill, i) => {
      pill.dataset.active = i === snap.activeLane ? 'true' : 'false';
    });
  }

  private showScorecard(summary: RunSummary): void {
    this.lastSummary = summary;
    this.scGradeEl.textContent = summary.grade;
    this.scScoreEl.textContent = summary.score.toLocaleString();
    this.scBestEl.textContent = `Best: ${summary.personalBest.toLocaleString()}`;
    this.scNewBestEl.dataset.show = summary.isNewBest ? 'true' : 'false';
    this.scComboEl.textContent = String(summary.maxCombo);
    this.scAccEl.textContent = `${summary.accuracy}%`;
    this.scHitsEl.textContent = String(summary.hits);
    this.scMetaEl.textContent = `${summary.key} ${summary.mode} · ${summary.bpm} BPM${summary.dailyChallenge ? ` · Daily ${summary.dailyLabel}` : ''}`;
    this.scPerfEl.textContent = String(summary.perfectCount);
    this.scGreatEl.textContent = String(summary.greatCount);
    this.scGoodEl.textContent = String(summary.goodCount);
    this.scMissEl.textContent = String(summary.misses);

    const tweetText = this.formatShareText(summary);
    this.scXLink.href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(tweetText)}&hashtags=${encodeURIComponent(APP_CONFIG.xShareHashtags)}`;
  }

  private buildChallengeUrl(s: RunSummary): string {
    const url = new URL(window.location.href);
    url.search = '';
    url.searchParams.set('key', s.key);
    url.searchParams.set('mode', s.mode);
    url.searchParams.set('bpm', String(s.bpm));
    if (s.dailyChallenge) url.searchParams.set('daily', '1');
    url.searchParams.set('target', String(s.score));
    return url.toString();
  }

  private formatShareText(s: RunSummary): string {
    const dailyTag = s.dailyChallenge ? ` [Daily ${s.dailyLabel}]` : '';
    const challengeUrl = this.buildChallengeUrl(s);
    return `${APP_CONFIG.title}${dailyTag} [${s.grade}] — ${s.score.toLocaleString()} pts | ${s.maxCombo} combo | ${s.accuracy}% acc (${s.perfectCount}P/${s.greatCount}Gr/${s.goodCount}G/${s.misses}M) · ${s.key} ${s.mode} ${s.bpm} BPM\nBeat my score: ${challengeUrl}`;
  }

  private async copyScoreSummary(): Promise<void> {
    if (!this.lastSummary) return;
    try {
      await navigator.clipboard.writeText(this.formatShareText(this.lastSummary));
      this.showToast('Challenge link & scorecard copied');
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
    window.clearTimeout(this.toastTimer);
    window.clearTimeout(this.timingTimer);
    window.clearTimeout(this.bannerTimer);
    this.game.dispose();
  }
}
