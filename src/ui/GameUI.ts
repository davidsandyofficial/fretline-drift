import { APP_CONFIG } from '../config';
import { FretlineGame } from '../game/FretlineGame';
import type { BpmTier, HudSnapshot, MusicalKey, MusicalMode, QualityTier, RunSummary } from '../types';

export class GameUI {
  private root: HTMLElement;
  private isEmbed: boolean;
  private game: FretlineGame;
  private lastSummary: RunSummary | null = null;
  private toastTimer = 0;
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

  constructor(root: HTMLElement, isEmbed: boolean) {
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

    this.bindEvents();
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
          <button type="button" class="sml-game-icon-btn sml-game-standalone-only" data-action="embed" title="Copy WordPress embed iframe">
            Embed
          </button>
          <a class="sml-game-icon-btn sml-game-standalone-only" href="${APP_CONFIG.githubUrl}" target="_blank" rel="noopener noreferrer">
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
        </div>

        <div class="sml-game-timer-panel">
          <div class="sml-game-timer-val" data-ref="timer">60.0</div>
          <div class="sml-game-key-label" data-ref="keylabel">D Major · 118 BPM</div>
        </div>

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
              Surf a luminous pick across six live-synthesized strings. Catch harmonic gems, strum golden chord gates, and shatter dissonance in overdrive.
            </p>
          </div>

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

          <div class="sml-game-field">
            <label class="sml-game-label" for="sml-quality-select">Graphics Quality (WebGL2 default)</label>
            <select id="sml-quality-select" class="sml-game-select" data-ref="select-quality">
              <option value="low">Low — Max Mobile FPS</option>
              <option value="balanced">Balanced — Bloom + PBR + Clouds</option>
              <option value="ultra">Ultra — CSM + Raymarch + SSAO/SSR</option>
            </select>
          </div>

          <label class="sml-game-toggle-row">
            <input type="checkbox" data-ref="reduced-motion" />
            <span>Reduced motion / screen shake</span>
          </label>

          <button type="button" class="sml-game-primary-btn" data-action="start">
            Launch 60s Run
          </button>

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
            <button type="button" class="sml-game-secondary-btn" data-action="menu">Settings</button>
          </div>
        </div>
      </div>

      <div class="sml-game-overlay" data-overlay="gameover" data-hidden="true">
        <div class="sml-game-panel">
          <div class="sml-game-grade-row">
            <div>
              <p class="sml-game-kicker">Run Complete</p>
              <h2 class="sml-game-title" style="margin-bottom:2px;">Scorecard</h2>
              <p class="sml-game-subtitle" data-ref="sc-meta">D Major · 118 BPM</p>
            </div>
            <div class="sml-game-grade-badge" data-ref="sc-grade">S</div>
          </div>

          <div class="sml-game-stats-grid">
            <div class="sml-game-stat-box">
              <div class="sml-game-stat-label">Final Score</div>
              <div class="sml-game-stat-value" data-ref="sc-score">0</div>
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

          <div class="sml-game-btn-row">
            <button type="button" class="sml-game-secondary-btn" data-action="copy-score">Copy Summary</button>
            <a class="sml-game-secondary-btn" data-ref="sc-x" href="#" target="_blank" rel="noopener noreferrer">Share on X</a>
          </div>

          <div class="sml-game-field">
            <label class="sml-game-label" for="sml-quality-select">Graphics Quality (WebGL2 default)</label>
            <select id="sml-quality-select" class="sml-game-select" data-ref="select-quality">
              <option value="low">Low — Max Mobile FPS</option>
              <option value="balanced">Balanced — Bloom + PBR + Clouds</option>
              <option value="ultra">Ultra — CSM + Raymarch + SSAO/SSR</option>
            </select>
          </div>

          <label class="sml-game-toggle-row">
            <input type="checkbox" data-ref="reduced-motion" />
            <span>Reduced motion / screen shake</span>
          </label>

          <button type="button" class="sml-game-primary-btn" data-action="start">
            Play Again
          </button>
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
    this.progressFillEl = this.root.querySelector('.sml-game-progress-fill')!;
    this.overdriveFillEl = this.root.querySelector('[data-ref="overdrive"]')!;
    this.strumBtn = this.root.querySelector('[data-action="strum"]')!;
    this.lanePills = Array.from(this.root.querySelectorAll('.sml-game-lane-pill'));
    this.muteBtn = this.root.querySelector('[data-action="mute"]')!;
    this.installBtn = this.root.querySelector('[data-action="install"]')!;
    this.toastEl = this.root.querySelector('.sml-game-toast')!;

    this.menuOverlay = this.root.querySelector('[data-overlay="menu"]')!;
    this.pauseOverlay = this.root.querySelector('[data-overlay="pause"]')!;
    this.gameoverOverlay = this.root.querySelector('[data-overlay="gameover"]')!;

    this.scGradeEl = this.root.querySelector('[data-ref="sc-grade"]')!;
    this.scScoreEl = this.root.querySelector('[data-ref="sc-score"]')!;
    this.scComboEl = this.root.querySelector('[data-ref="sc-combo"]')!;
    this.scAccEl = this.root.querySelector('[data-ref="sc-acc"]')!;
    this.scHitsEl = this.root.querySelector('[data-ref="sc-hits"]')!;
    this.scMetaEl = this.root.querySelector('[data-ref="sc-meta"]')!;
    this.scXLink = this.root.querySelector('[data-ref="sc-x"]')!;
  }

  private bindEvents(): void {
    const keySel = this.root.querySelector<HTMLSelectElement>('[data-ref="select-key"]')!;
    const modeSel = this.root.querySelector<HTMLSelectElement>('[data-ref="select-mode"]')!;
    const bpmSel = this.root.querySelector<HTMLSelectElement>('[data-ref="select-bpm"]')!;
    const qualSel = this.root.querySelector<HTMLSelectElement>('[data-ref="select-quality"]')!;
    qualSel.value = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? 'balanced' : 'ultra';

    const syncSettings = () => {
      this.game.setSettings(
        keySel.value as MusicalKey,
        modeSel.value as MusicalMode,
        Number(bpmSel.value) as BpmTier,
        qualSel.value as QualityTier
      );
    };
    keySel.addEventListener('change', syncSettings);
    modeSel.addEventListener('change', syncSettings);
    bpmSel.addEventListener('change', syncSettings);
    qualSel.addEventListener('change', syncSettings);

    const rmToggle = this.root.querySelector<HTMLInputElement>('[data-ref="reduced-motion"]');
    if (rmToggle) {
      const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      rmToggle.checked = prefersReduced;
      this.game.setReducedMotion(prefersReduced);
      rmToggle.addEventListener('change', () => this.game.setReducedMotion(rmToggle.checked));
    }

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

    this.scoreEl.textContent = snap.score.toLocaleString();
    this.comboEl.textContent = `${snap.combo} combo`;
    this.multEl.textContent = snap.overdriveActive ? '8x OD' : `${snap.multiplier}x`;
    this.multEl.dataset.overdrive = snap.overdriveActive ? 'true' : 'false';
    this.timerEl.textContent = snap.timeRemaining.toFixed(1);
    this.keyLabelEl.textContent = `${snap.settings.key} ${snap.settings.mode} · ${snap.settings.bpm} BPM`;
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
    this.scComboEl.textContent = String(summary.maxCombo);
    this.scAccEl.textContent = `${summary.accuracy}%`;
    this.scHitsEl.textContent = String(summary.hits);
    this.scMetaEl.textContent = `${summary.key} ${summary.mode} · ${summary.bpm} BPM`;

    const tweetText = this.formatShareText(summary);
    this.scXLink.href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(tweetText)}&hashtags=${encodeURIComponent(APP_CONFIG.xShareHashtags)}`;
  }

  private formatShareText(s: RunSummary): string {
    return `${APP_CONFIG.title} [${s.grade}] — ${s.score.toLocaleString()} pts | ${s.maxCombo} max combo | ${s.accuracy}% acc (${s.key} ${s.mode}, ${s.bpm} BPM)\nPlay free at ${APP_CONFIG.brandUrl}`;
  }

  private async copyScoreSummary(): Promise<void> {
    if (!this.lastSummary) return;
    try {
      await navigator.clipboard.writeText(this.formatShareText(this.lastSummary));
      this.showToast('Scorecard copied to clipboard');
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
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches
      || (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    if (isStandalone) return;

    const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
    if (isIos) {
      this.installBtn.dataset.hidden = 'false';
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredPrompt = e as unknown as (Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> });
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
    this.game.dispose();
  }
}
