"use strict";

const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

const WIDTH = canvas.width;
const HEIGHT = canvas.height;
const TAU = Math.PI * 2;
const GAME_STATES = Object.freeze({
  MAIN_MENU: "main-menu",
  LEVEL_SELECTION: "level-selection",
  INSTRUCTIONS: "instructions",
  SETTINGS: "settings",
  EXIT_CONFIRM: "exit-confirm",
  PLAYING: "playing",
  PAUSED: "paused",
  LEVEL_COMPLETED: "level-completed",
  GAME_OVER: "game-over",
  FINAL_VICTORY: "final-victory",
});
const STATE_TRANSITIONS = Object.freeze({
  [GAME_STATES.MAIN_MENU]: [
    GAME_STATES.LEVEL_SELECTION,
    GAME_STATES.INSTRUCTIONS,
    GAME_STATES.SETTINGS,
    GAME_STATES.EXIT_CONFIRM,
    GAME_STATES.PLAYING,
  ],
  [GAME_STATES.LEVEL_SELECTION]: [
    GAME_STATES.MAIN_MENU,
    GAME_STATES.PLAYING,
  ],
  [GAME_STATES.INSTRUCTIONS]: [GAME_STATES.MAIN_MENU],
  [GAME_STATES.SETTINGS]: [GAME_STATES.MAIN_MENU],
  [GAME_STATES.EXIT_CONFIRM]: [GAME_STATES.MAIN_MENU],
  [GAME_STATES.PLAYING]: [
    GAME_STATES.PAUSED,
    GAME_STATES.LEVEL_COMPLETED,
    GAME_STATES.GAME_OVER,
    GAME_STATES.FINAL_VICTORY,
  ],
  [GAME_STATES.PAUSED]: [
    GAME_STATES.PLAYING,
    GAME_STATES.MAIN_MENU,
  ],
  [GAME_STATES.LEVEL_COMPLETED]: [GAME_STATES.PLAYING],
  [GAME_STATES.GAME_OVER]: [GAME_STATES.PLAYING],
  [GAME_STATES.FINAL_VICTORY]: [GAME_STATES.PLAYING],
});
const LEVEL_NUMBERS = {
  "quiet-room": 1,
  "shifting-shadows": 2,
  "forgotten-hallway": 3,
  "haunted-chamber": 4,
  "final-silence": 5,
};
const LEVEL_IDS = Object.freeze([
  "quiet-room",
  "shifting-shadows",
  "forgotten-hallway",
  "haunted-chamber",
  "final-silence",
]);
const NEXT_LEVEL = Object.freeze({
  "quiet-room": "shifting-shadows",
  "shifting-shadows": "forgotten-hallway",
  "forgotten-hallway": "haunted-chamber",
  "haunted-chamber": "final-silence",
});

class Input {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set();

    window.addEventListener("keydown", (event) => {
      const controlled = [
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
        " ",
      ].includes(event.key);

      if (controlled) event.preventDefault();
      if (!this.keys.has(event.key)) this.pressed.add(event.key);
      this.keys.add(event.key);
    });

    window.addEventListener("keyup", (event) => {
      this.keys.delete(event.key);
    });

    window.addEventListener("blur", () => {
      this.keys.clear();
      this.pressed.clear();
    });
  }

  isDown(...keys) {
    return keys.some((key) => this.keys.has(key));
  }

  wasPressed(...keys) {
    return keys.some((key) => this.pressed.has(key));
  }

  endFrame() {
    this.pressed.clear();
  }
}

class AudioController {
  constructor() {
    this.context = null;
    this.masterGain = null;
    this.enabled = false;
    this.volume = 0.65;
    this.activeCategories = new Set();
    this.activeNodes = new Set();
    this.scheduledTimers = new Set();
    this.ambienceNodes = [];
    this.noiseBuffer = null;
    this.footstepTimer = 0;
  }

  unlock() {
    if (!this.enabled) return;
    if (!this.context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) this.context = new AudioContext();
      if (this.context) {
        this.masterGain = this.context.createGain();
        this.masterGain.gain.value = this.volume;
        this.masterGain.connect(this.context.destination);
        this.noiseBuffer = this.createNoiseBuffer();
      }
    }
    if (this.context?.state === "suspended") this.context.resume();
  }

  createNoiseBuffer() {
    const length = this.context.sampleRate * 0.35;
    const buffer = this.context.createBuffer(1, length, this.context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (!enabled) {
      this.stopAmbience(true);
      this.stopAll();
    } else {
      this.unlock();
    }
  }

  setVolume(value) {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.context && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.volume,
        this.context.currentTime,
        0.03,
      );
    }
  }

  schedule(callback, delay) {
    const timer = window.setTimeout(() => {
      this.scheduledTimers.delete(timer);
      callback();
    }, delay);
    this.scheduledTimers.add(timer);
  }

  playCategory(category, duration, callback) {
    if (!this.enabled || this.activeCategories.has(category)) return false;
    this.activeCategories.add(category);
    callback();
    this.schedule(() => {
      this.activeCategories.delete(category);
    }, duration);
    return true;
  }

  stopAll() {
    for (const timer of this.scheduledTimers) {
      window.clearTimeout(timer);
    }
    this.scheduledTimers.clear();
    this.activeCategories.clear();
    for (const node of this.ambienceNodes) {
      try {
        node.stop();
      } catch {
        // The node may already have stopped.
      }
    }
    this.ambienceNodes = [];
    for (const node of this.activeNodes) {
      try {
        node.stop();
      } catch {
        // The node may already have ended.
      }
    }
    this.activeNodes.clear();
  }

  tone(frequency, duration, volume = 0.05, type = "sine") {
    if (!this.enabled || !this.context || !this.masterGain) return;

    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(volume, this.context.currentTime);
    gain.gain.exponentialRampToValueAtTime(
      0.001,
      this.context.currentTime + duration,
    );
    oscillator.connect(gain);
    gain.connect(this.masterGain);
    this.activeNodes.add(oscillator);
    oscillator.onended = () => {
      this.activeNodes.delete(oscillator);
    };
    oscillator.start();
    oscillator.stop(this.context.currentTime + duration);
  }

  noiseBurst(duration, volume, filterFrequency) {
    if (!this.enabled || !this.context || !this.masterGain) return;

    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    source.buffer = this.noiseBuffer;
    filter.type = "lowpass";
    filter.frequency.value = filterFrequency;
    gain.gain.setValueAtTime(volume, this.context.currentTime);
    gain.gain.exponentialRampToValueAtTime(
      0.001,
      this.context.currentTime + duration,
    );
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    this.activeNodes.add(source);
    source.onended = () => {
      this.activeNodes.delete(source);
    };
    source.start();
    source.stop(this.context.currentTime + duration);
  }

  startAmbience() {
    if (!this.enabled || !this.context) return;
    if (this.ambienceNodes.length > 0) return;

    const lowGain = this.context.createGain();
    lowGain.gain.setValueAtTime(0.0001, this.context.currentTime);
    lowGain.gain.exponentialRampToValueAtTime(
      0.026,
      this.context.currentTime + 1.2,
    );
    lowGain.connect(this.masterGain);

    const hum = this.context.createOscillator();
    hum.type = "sine";
    hum.frequency.value = 43;
    hum.connect(lowGain);

    const overtone = this.context.createOscillator();
    overtone.type = "triangle";
    overtone.frequency.value = 61;
    overtone.detune.value = -7;
    overtone.connect(lowGain);

    hum.start();
    overtone.start();
    this.ambienceNodes = [hum, overtone, lowGain];
  }

  stopAmbience(immediate = false) {
    if (!this.context || this.ambienceNodes.length === 0) return;
    const [hum, overtone, gain] = this.ambienceNodes;
    gain.gain.cancelScheduledValues(this.context.currentTime);
    gain.gain.setValueAtTime(
      Math.max(gain.gain.value, 0.0001),
      this.context.currentTime,
    );
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      this.context.currentTime + 0.45,
    );
    const stopNodes = () => {
      for (const node of [hum, overtone]) {
        try {
          node.stop();
        } catch {
          // The node may already have stopped.
        }
      }
    };
    if (immediate) {
      stopNodes();
    } else {
      this.schedule(stopNodes, 480);
    }
    this.ambienceNodes = [];
  }

  button() {
    this.playCategory("ui", 120, () => {
      this.tone(260, 0.07, 0.025, "square");
      this.schedule(() => this.tone(380, 0.05, 0.018, "square"), 55);
    });
  }

  door() {
    this.playCategory("door", 650, () => {
      this.tone(92, 0.42, 0.07, "sawtooth");
      this.tone(61, 0.55, 0.045, "sine");
      this.schedule(() => this.tone(135, 0.16, 0.045, "square"), 340);
    });
  }

  alert() {
    this.playCategory("alert", 500, () => {
      this.tone(76, 0.35, 0.09, "sawtooth");
      this.schedule(() => this.tone(58, 0.28, 0.08, "square"), 180);
    });
  }

  gameOver() {
    this.playCategory("gameover", 950, () => {
      this.tone(76, 0.32, 0.09, "sawtooth");
      this.schedule(() => this.tone(54, 0.5, 0.1, "sawtooth"), 250);
      this.schedule(() => this.tone(38, 0.62, 0.12, "sine"), 480);
    });
  }

  levelComplete() {
    this.playCategory("completion", 1100, () => {
      this.tone(220, 0.22, 0.055, "triangle");
      this.schedule(() => this.tone(330, 0.24, 0.055, "triangle"), 180);
      this.schedule(() => this.tone(440, 0.38, 0.06, "triangle"), 390);
    });
  }

  collect() {
    this.playCategory("collect", 320, () => {
      this.tone(440, 0.09, 0.04);
      this.schedule(() => this.tone(660, 0.12, 0.04), 90);
    });
  }

  updateFootsteps(dt, player) {
    if (!player.moving) {
      this.footstepTimer = 0;
      return;
    }
    this.footstepTimer -= dt;
    if (this.footstepTimer > 0) return;

    const mode = player.movementMode;
    const interval =
      mode === "running"
        ? 0.31
        : mode === "crouching" || mode === "hidden"
          ? 0.62
          : mode === "safe"
            ? 0.72
            : 0.43;
    const surfaceMultiplier =
      player.surfaceType === "debris"
        ? 1.14
        : player.surfaceType === "metal"
          ? 0.84
          : player.surfaceType === "wood"
            ? 0.94
            : 1;
    this.footstepTimer = interval * surfaceMultiplier;
    this.footstep(player.surfaceType, mode);
  }

  footstep(surface, mode) {
    const surfaceSettings = {
      wood: { frequency: 170, volume: 0.045 },
      stone: { frequency: 110, volume: 0.055 },
      metal: { frequency: 480, volume: 0.07 },
      debris: { frequency: 230, volume: 0.075 },
      normal: { frequency: 140, volume: 0.04 },
    };
    const settings = surfaceSettings[surface] || surfaceSettings.normal;
    const modeMultiplier =
      mode === "running"
        ? 1.55
        : mode === "crouching" || mode === "hidden"
          ? 0.48
          : mode === "safe"
            ? 0.34
            : 1;
    this.playCategory("footstep", 150, () => {
      this.noiseBurst(
        mode === "running" ? 0.13 : 0.1,
        settings.volume * modeMultiplier,
        settings.frequency,
      );
      this.schedule(
        () => this.tone(settings.frequency * 0.55, 0.07, 0.018, "sine"),
        18,
      );
    });
  }
}

const LEVEL = {
  walls: [],
  objects: [],
  exit: { x: 0, y: 0, w: 0, h: 0 },
  objective: "",
};

const STANDARD_WALLS = [
  { x: 0, y: 0, w: WIDTH, h: 24 },
  { x: 0, y: HEIGHT - 24, w: WIDTH, h: 24 },
  { x: 0, y: 0, w: 24, h: HEIGHT },
  { x: WIDTH - 24, y: 0, w: 24, h: HEIGHT },
  { x: 150, y: 24, w: 24, h: 155 },
  { x: 150, y: 255, w: 24, h: 170 },
  { x: 295, y: 120, w: 230, h: 24 },
  { x: 295, y: 120, w: 24, h: 140 },
  { x: 295, y: 350, w: 24, h: 166 },
  { x: 520, y: 120, w: 24, h: 130 },
  { x: 520, y: 335, w: 24, h: 181 },
  { x: 625, y: 24, w: 24, h: 170 },
  { x: 625, y: 280, w: 24, h: 236 },
  { x: 745, y: 120, w: 191, h: 24 },
  { x: 745, y: 120, w: 24, h: 180 },
  { x: 745, y: 390, w: 24, h: 126 },
];

const STANDARD_OBJECTS = [
  { x: 82, y: 88, type: "key", label: "KEY 01" },
  { x: 422, y: 440, type: "key", label: "KEY 02" },
  { x: 840, y: 290, type: "key", label: "KEY 03" },
];

const ATMOSPHERES = {
  "quiet-room": {
    darkness: 0.66,
    tint: [92, 106, 112],
    tintAlpha: 0.05,
    fogAlpha: 0.07,
    fogColor: [116, 126, 128],
    fogSpeed: 4,
    fogCount: 8,
    flashlightRadius: 170,
    coneAngle: 1.08,
    flicker: 0.12,
    shadowAlpha: 0.16,
  },
  "shifting-shadows": {
    darkness: 0.72,
    tint: [76, 65, 112],
    tintAlpha: 0.07,
    fogAlpha: 0.12,
    fogColor: [102, 91, 142],
    fogSpeed: 5,
    fogCount: 11,
    flashlightRadius: 158,
    coneAngle: 1.16,
    flicker: 0.23,
    shadowAlpha: 0.22,
  },
  "forgotten-hallway": {
    darkness: 0.78,
    tint: [68, 91, 79],
    tintAlpha: 0.07,
    fogAlpha: 0.16,
    fogColor: [108, 124, 113],
    fogSpeed: 3,
    fogCount: 13,
    flashlightRadius: 145,
    coneAngle: 1.04,
    flicker: 0.32,
    shadowAlpha: 0.27,
  },
  "haunted-chamber": {
    darkness: 0.83,
    tint: [99, 70, 69],
    tintAlpha: 0.08,
    fogAlpha: 0.19,
    fogColor: [128, 112, 105],
    fogSpeed: 4,
    fogCount: 15,
    flashlightRadius: 135,
    coneAngle: 1.1,
    flicker: 0.48,
    shadowAlpha: 0.32,
  },
  "final-silence": {
    darkness: 0.89,
    tint: [50, 48, 65],
    tintAlpha: 0.09,
    fogAlpha: 0.23,
    fogColor: [104, 101, 122],
    fogSpeed: 2,
    fogCount: 18,
    flashlightRadius: 120,
    coneAngle: 0.94,
    flicker: 0.68,
    shadowAlpha: 0.38,
  },
};

const LEVEL_PRESETS = {
  "quiet-room": {
    name: "THE QUIET ROOM",
    enemySpeed: 52,
    simpleAI: true,
    timeLimit: 120,
    objective: "REACH THE EXIT WITHOUT BEING DETECTED",
    start: { x: 76, y: 270 },
    route: [
      { x: 690, y: 76 },
      { x: 870, y: 76 },
      { x: 870, y: 300 },
      { x: 690, y: 300 },
    ],
    walls: [
      { x: 0, y: 0, w: WIDTH, h: 24 },
      { x: 0, y: HEIGHT - 24, w: WIDTH, h: 24 },
      { x: 0, y: 0, w: 24, h: HEIGHT },
      { x: WIDTH - 24, y: 0, w: 24, h: HEIGHT },
      { x: 250, y: 115, w: 155, h: 72, kind: "furniture" },
      { x: 545, y: 96, w: 92, h: 125, kind: "furniture" },
      { x: 430, y: 345, w: 150, h: 68, kind: "furniture" },
      { x: 230, y: 350, w: 72, h: 72, kind: "furniture" },
      { x: 620, y: 332, w: 62, h: 62, kind: "obstacle" },
    ],
    objects: [],
    staminaCollectibles: [
      { x: 205, y: 270, amount: 35, label: "STAMINA PACK" },
      { x: 720, y: 300, amount: 35, label: "STAMINA PACK" },
    ],
    restZones: [
      { x: 75, y: 380, w: 74, h: 74 },
      { x: 520, y: 250, w: 74, h: 74 },
    ],
    exit: { x: 858, y: 442, w: 64, h: 74 },
  },
  "shifting-shadows": {
    name: "SHIFTING SHADOWS",
    enemySpeed: 76,
    hearingMultiplier: 1.45,
    timeLimit: 75,
    objective: "REACH THE EXIT BEFORE THE ROOM SHIFTS",
    start: { x: 72, y: 475 },
    route: [
      { x: 820, y: 82 },
      { x: 660, y: 82 },
      { x: 675, y: 315 },
      { x: 820, y: 250 },
    ],
    walls: [
      { x: 0, y: 0, w: WIDTH, h: 24 },
      { x: 0, y: HEIGHT - 24, w: WIDTH, h: 24 },
      { x: 0, y: 0, w: 24, h: HEIGHT },
      { x: WIDTH - 24, y: 0, w: 24, h: HEIGHT },
      { x: 160, y: 24, w: 24, h: 210, kind: "shifting" },
      { x: 160, y: 330, w: 24, h: 186, kind: "shifting" },
      { x: 310, y: 110, w: 190, h: 24, kind: "shifting" },
      { x: 310, y: 310, w: 190, h: 24, kind: "shifting" },
      { x: 620, y: 24, w: 24, h: 180, kind: "shifting" },
      { x: 620, y: 300, w: 24, h: 216, kind: "shifting" },
    ],
    shiftWalls: [
      { x: 220, y: 220, w: 175, h: 24, kind: "shift-a" },
      { x: 480, y: 170, w: 24, h: 165, kind: "shift-a" },
      { x: 300, y: 430, w: 210, h: 24, kind: "shift-b" },
      { x: 530, y: 250, w: 145, h: 24, kind: "shift-b" },
    ],
    movingObstacles: [
      { x: 375, y: 245, w: 74, h: 30, kind: "moving", axis: "x", range: 74, speed: 0.75 },
      { x: 705, y: 345, w: 35, h: 74, kind: "moving", axis: "y", range: 60, speed: 0.95 },
    ],
    surfaces: [
      { x: 24, y: 24, w: 136, h: 492, type: "wood", noiseMultiplier: 0.82, speedMultiplier: 0.92 },
      { x: 184, y: 24, w: 436, h: 492, type: "metal", noiseMultiplier: 1.18, speedMultiplier: 1 },
      { x: 644, y: 24, w: 292, h: 492, type: "debris", noiseMultiplier: 1.38, speedMultiplier: 0.78 },
    ],
    objects: [],
    staminaCollectibles: [
      { x: 480, y: 80, amount: 35, label: "STAMINA PACK" },
      { x: 800, y: 340, amount: 35, label: "STAMINA PACK" },
    ],
    restZones: [
      { x: 48, y: 40, w: 58, h: 58 },
      { x: 700, y: 470, w: 74, h: 46 },
    ],
    exit: { x: 858, y: 68, w: 64, h: 74 },
  },
  "forgotten-hallway": {
    name: "THE FORGOTTEN HALLWAY",
    enemySpeed: 84,
    hearingMultiplier: 1.7,
    timeLimit: 90,
    objective: "FIND A SAFE ROUTE TO THE EXIT",
    start: { x: 72, y: 474 },
    route: [
      { x: 90, y: 180 },
      { x: 420, y: 160 },
      { x: 420, y: 80 },
      { x: 108, y: 80 },
    ],
    route2: [
      { x: 540, y: 420 },
      { x: 895, y: 470 },
      { x: 870, y: 270 },
      { x: 580, y: 270 },
    ],
    walls: [
      { x: 0, y: 0, w: WIDTH, h: 24 },
      { x: 0, y: HEIGHT - 24, w: WIDTH, h: 24 },
      { x: 0, y: 0, w: 24, h: HEIGHT },
      { x: WIDTH - 24, y: 0, w: 24, h: HEIGHT },
      { x: 24, y: 210, w: 255, h: 24, kind: "hallway" },
      { x: 360, y: 210, w: 210, h: 24, kind: "hallway" },
      { x: 660, y: 210, w: 276, h: 24, kind: "hallway" },
      { x: 24, y: 330, w: 190, h: 24, kind: "hallway" },
      { x: 300, y: 330, w: 255, h: 24, kind: "hallway" },
      { x: 645, y: 330, w: 291, h: 24, kind: "hallway" },
      { x: 255, y: 24, w: 24, h: 142, kind: "hallway" },
      { x: 255, y: 255, w: 24, h: 115, kind: "hallway" },
      { x: 535, y: 24, w: 24, h: 142, kind: "hallway" },
      { x: 535, y: 255, w: 24, h: 115, kind: "hallway" },
      { x: 110, y: 102, w: 92, h: 58, kind: "furniture" },
      { x: 315, y: 252, w: 128, h: 46, kind: "furniture" },
      { x: 690, y: 112, w: 72, h: 72, kind: "furniture" },
      { x: 786, y: 372, w: 92, h: 58, kind: "furniture" },
      { x: 410, y: 390, w: 92, h: 92, kind: "obstacle" },
    ],
    hidingAreas: [
      { x: 52, y: 370, w: 94, h: 94, kind: "hiding" },
      { x: 280, y: 52, w: 86, h: 86, kind: "hiding" },
      { x: 750, y: 40, w: 112, h: 92, kind: "hiding" },
    ],
    darkCorners: [
      { x: 24, y: 24, w: 72, h: 72 },
      { x: 852, y: 24, w: 84, h: 72 },
      { x: 24, y: 444, w: 72, h: 72 },
      { x: 852, y: 444, w: 84, h: 72 },
    ],
    surfaces: [
      { x: 24, y: 24, w: 231, h: 492, type: "stone", noiseMultiplier: 1.18, speedMultiplier: 0.96 },
      { x: 279, y: 24, w: 256, h: 492, type: "wood", noiseMultiplier: 0.74, speedMultiplier: 0.88 },
      { x: 559, y: 24, w: 377, h: 492, type: "debris", noiseMultiplier: 1.42, speedMultiplier: 0.76 },
    ],
    objects: [],
    staminaCollectibles: [
      { x: 330, y: 80, amount: 35, label: "STAMINA PACK" },
      { x: 700, y: 470, amount: 35, label: "STAMINA PACK" },
    ],
    restZones: [
      { x: 48, y: 40, w: 58, h: 58 },
      { x: 700, y: 470, w: 74, h: 46 },
    ],
    exit: { x: 858, y: 448, w: 64, h: 68 },
  },
  "haunted-chamber": {
    name: "THE TOXIC SWAMP",
    enemySpeed: 92,
    hearingMultiplier: 1.9,
    timeLimit: 80,
    objective: "NAVIGATE THE SWAMP AND REACH THE EXIT BEFORE TIME EXPIRES",
    start: { x: 72, y: 340 },
    route: [
      { x: 72, y: 340 },
      { x: 250, y: 340 },
      { x: 250, y: 180 },
      { x: 520, y: 180 },
      { x: 520, y: 340 },
      { x: 650, y: 340 },
      { x: 650, y: 180 },
      { x: 850, y: 180 },
    ],
    route2: [
      { x: 815, y: 475 },
      { x: 815, y: 340 },
      { x: 650, y: 340 },
      { x: 650, y: 180 },
      { x: 850, y: 180 },
    ],
    walls: [
      { x: 0, y: 0, w: WIDTH, h: 24 },
      { x: 0, y: HEIGHT - 24, w: WIDTH, h: 24 },
      { x: 0, y: 0, w: 24, h: HEIGHT },
      { x: WIDTH - 24, y: 0, w: 24, h: HEIGHT },
      { x: 210, y: 24, w: 24, h: 155, kind: "swamp" },
      { x: 480, y: 24, w: 24, h: 155, kind: "swamp" },
      { x: 285, y: 370, w: 82, h: 54, kind: "furniture" },
      { x: 565, y: 92, w: 78, h: 54, kind: "furniture" },
    ],
    movingObstacles: [
      { x: 230, y: 190, w: 72, h: 28, kind: "moving", axis: "x", range: 48, speed: 1.15 },
      { x: 510, y: 325, w: 28, h: 72, kind: "moving", axis: "y", range: 42, speed: 1.25 },
    ],
    platforms: [
      { x: 220, y: 270, w: 106, h: 50, duration: 4, interval: 9, phase: 0, active: true },
      { x: 500, y: 270, w: 106, h: 50, duration: 4, interval: 9, phase: 3, active: true },
      { x: 190, y: 405, w: 102, h: 48, duration: 3.5, interval: 8, phase: 1.5, active: true },
      { x: 485, y: 405, w: 102, h: 48, duration: 3.5, interval: 8, phase: 5, active: true },
    ],
    completionCheckpoints: [
      { x: 250, y: 180, label: "ROUTE 01" },
      { x: 520, y: 340, label: "ROUTE 02" },
      { x: 650, y: 180, label: "ROUTE 03" },
    ],
    surfaces: [
      { x: 24, y: 24, w: 231, h: 492, type: "stone", noiseMultiplier: 1.24, speedMultiplier: 0.96 },
      { x: 279, y: 24, w: 256, h: 492, type: "wood", noiseMultiplier: 0.72, speedMultiplier: 0.86 },
      { x: 559, y: 24, w: 377, h: 492, type: "debris", noiseMultiplier: 1.48, speedMultiplier: 0.72 },
    ],
    safeZones: [],
    hazardZones: [
      { x: 24, y: 24, w: 186, h: 155, damage: 24 },
      { x: 270, y: 24, w: 210, h: 155, damage: 24 },
      { x: 540, y: 24, w: 180, h: 155, damage: 24 },
      { x: 24, y: 230, w: 205, h: 95, damage: 24 },
      { x: 350, y: 230, w: 150, h: 95, damage: 24 },
      { x: 620, y: 230, w: 316, h: 95, damage: 24 },
      { x: 24, y: 360, w: 180, h: 156, damage: 24 },
      { x: 310, y: 360, w: 170, h: 156, damage: 24 },
      { x: 610, y: 360, w: 150, h: 156, damage: 24 },
    ],
    lightSources: [
      { x: 175, y: 150, radius: 105, phase: 0 },
      { x: 470, y: 400, radius: 125, phase: 1.9 },
      { x: 790, y: 170, radius: 115, phase: 3.7 },
    ],
    distractions: [
      { x: 285, y: 125, radius: 70 },
      { x: 690, y: 430, radius: 70 },
      { x: 845, y: 110, radius: 70 },
    ],
    objects: [],
    staminaCollectibles: [
      { x: 330, y: 90, amount: 35, label: "STAMINA PACK" },
      { x: 700, y: 470, amount: 35, label: "STAMINA PACK" },
    ],
    restZones: [
      { x: 220, y: 340, w: 58, h: 58 },
      { x: 760, y: 480, w: 74, h: 36 },
    ],
    exit: { x: 858, y: 448, w: 64, h: 68 },
  },
  "final-silence": {
    name: "THE FINAL SWAMP",
    enemySpeed: 98,
    hearingMultiplier: 2.15,
    timeLimit: 65,
    objective: "COLLECT THE PACK, ACTIVATE EVERY BRIDGE, AND REACH THE FINAL EXIT",
    start: { x: 72, y: 340 },
    route: [
      { x: 250, y: 340 },
      { x: 350, y: 270 },
      { x: 520, y: 180 },
      { x: 520, y: 340 },
      { x: 650, y: 340 },
      { x: 650, y: 270 },
      { x: 850, y: 180 },
    ],
    route2: [
      { x: 815, y: 475 },
      { x: 815, y: 340 },
      { x: 650, y: 340 },
      { x: 650, y: 270 },
      { x: 850, y: 180 },
    ],
    walls: [
      { x: 0, y: 0, w: WIDTH, h: 24 },
      { x: 0, y: HEIGHT - 24, w: WIDTH, h: 24 },
      { x: 0, y: 0, w: 24, h: HEIGHT },
      { x: WIDTH - 24, y: 0, w: 24, h: HEIGHT },
      { x: 210, y: 24, w: 24, h: 155, kind: "swamp" },
      { x: 480, y: 24, w: 24, h: 155, kind: "swamp" },
      { x: 720, y: 24, w: 24, h: 155, kind: "swamp" },
      { x: 300, y: 385, w: 82, h: 54, kind: "furniture" },
      { x: 585, y: 92, w: 78, h: 54, kind: "furniture" },
    ],
    movingObstacles: [
      { x: 235, y: 250, w: 28, h: 72, kind: "moving", axis: "y", range: 42, speed: 1.35 },
      { x: 505, y: 250, w: 28, h: 72, kind: "moving", axis: "y", range: 42, speed: 1.45 },
      { x: 730, y: 300, w: 72, h: 28, kind: "moving", axis: "x", range: 52, speed: 1.2 },
    ],
    platforms: [
      { x: 270, y: 270, w: 80, h: 70, controlledBy: "bridge-a", active: false },
      { x: 350, y: 180, w: 170, h: 50, controlledBy: "bridge-b", active: false },
      { x: 540, y: 270, w: 110, h: 70, controlledBy: "bridge-c", active: false },
      { x: 650, y: 270, w: 210, h: 70, controlledBy: "bridge-d", active: false },
      { x: 760, y: 180, w: 96, h: 268, controlledBy: "bridge-e", active: false },
    ],
    environmentalSwitches: [
      { x: 250, y: 340, radius: 18, target: "bridge-a", duration: 8, active: false },
      { x: 350, y: 270, radius: 18, target: "bridge-b", duration: 8, active: false },
      { x: 520, y: 340, radius: 18, target: "bridge-c", duration: 8, active: false },
      { x: 650, y: 340, radius: 18, target: "bridge-d", duration: 8, active: false },
      { x: 650, y: 270, radius: 18, target: "bridge-e", duration: 8, active: false },
    ],
    completionCheckpoints: [
      { x: 250, y: 340, label: "ROUTE 01" },
      { x: 520, y: 180, label: "ROUTE 02" },
      { x: 650, y: 340, label: "ROUTE 03" },
      { x: 850, y: 180, label: "ROUTE 04" },
    ],
    surfaces: [
      { x: 24, y: 24, w: 186, h: 492, type: "mud", noiseMultiplier: 1.55, speedMultiplier: 0.58 },
      { x: 210, y: 24, w: 60, h: 492, type: "stone", noiseMultiplier: 1.1, speedMultiplier: 0.94 },
      { x: 270, y: 24, w: 210, h: 492, type: "mud", noiseMultiplier: 1.55, speedMultiplier: 0.58 },
      { x: 480, y: 24, w: 60, h: 492, type: "stone", noiseMultiplier: 1.1, speedMultiplier: 0.94 },
      { x: 540, y: 24, w: 180, h: 492, type: "mud", noiseMultiplier: 1.55, speedMultiplier: 0.58 },
      { x: 720, y: 24, w: 40, h: 492, type: "stone", noiseMultiplier: 1.1, speedMultiplier: 0.94 },
      { x: 760, y: 24, w: 176, h: 492, type: "mud", noiseMultiplier: 1.55, speedMultiplier: 0.58 },
    ],
    hidingAreas: [
      { x: 48, y: 392, w: 92, h: 92, kind: "hiding" },
      { x: 760, y: 48, w: 108, h: 92, kind: "hiding" },
    ],
    darkCorners: [
      { x: 24, y: 24, w: 82, h: 82 },
      { x: 854, y: 24, w: 82, h: 82 },
      { x: 24, y: 434, w: 82, h: 82 },
      { x: 854, y: 434, w: 82, h: 82 },
    ],
    safeZones: [],
    hazardZones: [
      { x: 24, y: 24, w: 186, h: 155, damage: 28 },
      { x: 270, y: 24, w: 210, h: 155, damage: 28 },
      { x: 540, y: 24, w: 180, h: 155, damage: 28 },
      { x: 760, y: 24, w: 176, h: 155, damage: 28 },
      { x: 24, y: 230, w: 205, h: 95, damage: 28 },
      { x: 350, y: 230, w: 150, h: 95, damage: 28 },
      { x: 620, y: 230, w: 316, h: 95, damage: 28 },
      { x: 24, y: 360, w: 180, h: 156, damage: 28 },
      { x: 310, y: 360, w: 170, h: 156, damage: 28 },
      { x: 610, y: 360, w: 150, h: 156, damage: 28 },
    ],
    lightSources: [
      { x: 165, y: 150, radius: 112, phase: 0 },
      { x: 480, y: 420, radius: 128, phase: 2 },
      { x: 790, y: 155, radius: 105, phase: 4 },
    ],
    distractions: [
      { x: 320, y: 120, radius: 72 },
      { x: 650, y: 455, radius: 72 },
      { x: 850, y: 120, radius: 72 },
    ],
    objects: [],
    staminaCollectibles: [
      { x: 250, y: 180, amount: 35, label: "STAMINA PACK" },
    ],
    restZones: [
      { x: 220, y: 340, w: 58, h: 58 },
    ],
    exit: { x: 858, y: 448, w: 64, h: 68 },
  },
};

const cloneLevelValue = (value) =>
  JSON.parse(JSON.stringify(value));

class LevelManager {
  constructor(presets) {
    this.presets = presets;
    this.activeLevelId = null;
    this.activeConfig = null;
  }

  has(levelId) {
    return Object.prototype.hasOwnProperty.call(this.presets, levelId);
  }

  get(levelId = this.activeLevelId) {
    if (!this.has(levelId)) return null;
    return this.presets[levelId];
  }

  load(levelId) {
    if (!this.has(levelId)) {
      throw new Error(`Unknown level: ${levelId}`);
    }

    this.unload();
    const config = cloneLevelValue(this.presets[levelId]);
    config.id = levelId;
    config.atmosphere = ATMOSPHERES[levelId];
    config.difficulty = {
      enemySpeed: config.enemySpeed,
      hearingMultiplier: config.hearingMultiplier || 1,
      timeLimit: config.timeLimit || null,
      simpleAI: config.simpleAI === true,
    };

    this.activeLevelId = levelId;
    this.activeConfig = config;
    Object.assign(LEVEL, {
      walls: config.walls,
      objects: config.objects,
      exit: config.exit,
      objective: config.objective,
      surfaces: config.surfaces || [],
      hidingAreas: config.hidingAreas || [],
      darkCorners: config.darkCorners || [],
      safeZones: config.safeZones || [],
      hazardZones: config.hazardZones || [],
      platforms: config.platforms || [],
      environmentalSwitches: config.environmentalSwitches || [],
      completionCheckpoints: config.completionCheckpoints || [],
      restZones: config.restZones || [],
      staminaCollectibles: config.staminaCollectibles || [],
      lightSources: config.lightSources || [],
      distractions: config.distractions || [],
      shiftWalls: config.shiftWalls || [],
      movingObstacles: (config.movingObstacles || []).map((obstacle) => ({
        ...obstacle,
        baseX: obstacle.x,
        baseY: obstacle.y,
      })),
      shiftPhase: 0,
      shiftTimer: 12,
      environmentTime: 0,
      distractionSource: null,
      distractionTimer: 0,
      safeZoneTimer: 0,
      atmosphere: config.atmosphere,
    });

    return config;
  }

  unload() {
    this.activeLevelId = null;
    this.activeConfig = null;
    Object.keys(LEVEL).forEach((key) => delete LEVEL[key]);
    Object.assign(LEVEL, {
      walls: [],
      objects: [],
      exit: { x: 0, y: 0, w: 0, h: 0 },
      objective: "",
      surfaces: [],
      hidingAreas: [],
      darkCorners: [],
      safeZones: [],
      hazardZones: [],
      platforms: [],
      environmentalSwitches: [],
      completionCheckpoints: [],
      restZones: [],
      staminaCollectibles: [],
      lightSources: [],
      distractions: [],
      shiftWalls: [],
      movingObstacles: [],
      shiftPhase: 0,
      shiftTimer: 12,
      environmentTime: 0,
      distractionSource: null,
      distractionTimer: 0,
      safeZoneTimer: 0,
      atmosphere: null,
    });
  }
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const circleRectOverlap = (circle, rect) => {
  const nearestX = clamp(circle.x, rect.x, rect.x + rect.w);
  const nearestY = clamp(circle.y, rect.y, rect.y + rect.h);
  return (
    (circle.x - nearestX) ** 2 + (circle.y - nearestY) ** 2 <=
    circle.radius ** 2
  );
};

function getSolidWalls() {
  return LEVEL.walls;
}

function resolveCircleAgainstWalls(entity, axis) {
  let moved = false;
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    for (const wall of getSolidWalls()) {
      if (!circleRectOverlap(entity, wall)) continue;

      if (axis === "x") {
        const left = wall.x - entity.radius;
        const right = wall.x + wall.w + entity.radius;
        entity.x = Math.abs(entity.x - left) < Math.abs(entity.x - right)
          ? left
          : right;
      } else {
        const top = wall.y - entity.radius;
        const bottom = wall.y + wall.h + entity.radius;
        entity.y = Math.abs(entity.y - top) < Math.abs(entity.y - bottom)
          ? top
          : bottom;
      }
      changed = true;
      moved = true;
    }
    if (!changed) break;
  }
  return moved;
}

function moveCircleEntity(entity, deltaX, deltaY) {
  const distanceToMove = Math.hypot(deltaX, deltaY);
  const maxStep = Math.max(2, entity.radius * 0.45);
  const steps = Math.max(1, Math.ceil(distanceToMove / maxStep));
  const stepX = deltaX / steps;
  const stepY = deltaY / steps;

  for (let step = 0; step < steps; step += 1) {
    entity.x += stepX;
    resolveCircleAgainstWalls(entity, "x");
    entity.y += stepY;
    resolveCircleAgainstWalls(entity, "y");
  }
}

function resolveCharacterCollision(player, enemy) {
  const dx = enemy.x - player.x;
  const dy = enemy.y - player.y;
  const distanceBetween = Math.hypot(dx, dy);
  const minimumDistance = player.radius + enemy.radius;
  if (distanceBetween >= minimumDistance) return false;

  const normalX = distanceBetween > 0 ? dx / distanceBetween : 1;
  const normalY = distanceBetween > 0 ? dy / distanceBetween : 0;
  const overlap = minimumDistance - distanceBetween;
  enemy.x += normalX * overlap;
  enemy.y += normalY * overlap;
  resolveCircleAgainstWalls(enemy, "x");
  resolveCircleAgainstWalls(enemy, "y");
  return true;
}

class Player {
  constructor(x, y) {
    this.x = x;
    this.y = y;
    this.radius = 11;
    this.speed = 150;
    this.runSpeed = 230;
    this.crouchSpeed = 62;
    this.angle = 0;
    this.noise = 0;
    this.noiseLevel = 0;
    this.movementMode = "idle";
    this.keys = 0;
    this.velocityX = 0;
    this.velocityY = 0;
    this.animationTime = 0;
    this.animationState = "idle";
    this.crouching = false;
    this.moving = false;
    this.hidden = false;
    this.safe = false;
    this.inHazard = false;
    this.health = 100;
    this.maxHealth = 100;
    this.resting = false;
    this.inRestZone = false;
    this.stamina = 100;
    this.maxStamina = 100;
    this.surfaceType = "normal";
    this.surfaceNoiseMultiplier = 1;
    this.surfaceSpeedMultiplier = 1;
  }

  update(dt, input) {
    let dx = 0;
    let dy = 0;
    if (input.isDown("w", "W", "ArrowUp")) dy -= 1;
    if (input.isDown("s", "S", "ArrowDown")) dy += 1;
    if (input.isDown("a", "A", "ArrowLeft")) dx -= 1;
    if (input.isDown("d", "D", "ArrowRight")) dx += 1;

    const moving = dx !== 0 || dy !== 0;
    this.moving = moving;
    const running = input.isDown("Shift") && this.stamina > 0;
    this.crouching = input.isDown("c", "C");
    this.hidden =
      this.crouching &&
      LEVEL.hidingAreas.some(
        (area) =>
          this.x >= area.x &&
          this.x <= area.x + area.w &&
          this.y >= area.y &&
          this.y <= area.y + area.h,
      );
    this.inRestZone = LEVEL.restZones.some(
      (zone) =>
        this.x >= zone.x &&
        this.x <= zone.x + zone.w &&
        this.y >= zone.y &&
        this.y <= zone.y + zone.h,
    );
    this.resting = this.inRestZone && !moving;
    this.safe =
      this.inRestZone ||
      LEVEL.safeZones.some(
      (zone) =>
        zone.active &&
        this.x >= zone.x &&
        this.x <= zone.x + zone.w &&
        this.y >= zone.y &&
        this.y <= zone.y + zone.h,
      );

    if (moving) {
      const length = Math.hypot(dx, dy);
      dx /= length;
      dy /= length;
      const speed = this.crouching
        ? this.crouchSpeed
        : running
          ? this.runSpeed
          : this.speed;
      const surface = this.getSurface();
      this.surfaceType = surface.type;
      this.surfaceNoiseMultiplier = surface.noiseMultiplier;
      this.surfaceSpeedMultiplier = surface.speedMultiplier;
      const surfaceSpeed = speed * this.surfaceSpeedMultiplier;
      const targetVelocityX = dx * surfaceSpeed;
      const targetVelocityY = dy * surfaceSpeed;
      const blend = 1 - Math.exp(-12 * dt);
      this.velocityX += (targetVelocityX - this.velocityX) * blend;
      this.velocityY += (targetVelocityY - this.velocityY) * blend;
      moveCircleEntity(
        this,
        this.velocityX * dt,
        this.velocityY * dt,
      );
      this.constrainToScreen();
      this.angle = Math.atan2(dy, dx);
      this.animationState = this.crouching ? "crouch" : "walk";
      this.animationTime += dt * (this.crouching ? 5 : running ? 11 : 9);
      this.movementMode = this.safe
        ? "safe"
        : this.hidden
        ? "hidden"
        : this.crouching
          ? "crouching"
        : running
          ? "running"
          : "walking";
      if (running) {
        this.stamina = clamp(this.stamina - 30 * dt, 0, this.maxStamina);
      }
      const targetNoise =
        (this.safe ? 2 : this.hidden ? 4 : this.crouching ? 12 : running ? 88 : 42) *
        this.surfaceNoiseMultiplier;
      const noiseBlend = 1 - Math.exp(-7 * dt);
      this.noiseLevel += (targetNoise - this.noiseLevel) * noiseBlend;
      this.noise = this.noiseLevel / 100;
    } else {
      const blend = 1 - Math.exp(-10 * dt);
      this.velocityX += (0 - this.velocityX) * blend;
      this.velocityY += (0 - this.velocityY) * blend;
      moveCircleEntity(
        this,
        this.velocityX * dt,
        this.velocityY * dt,
      );
      this.constrainToScreen();
      this.animationState = this.crouching ? "crouch" : "idle";
      this.animationTime += dt * (this.crouching ? 2 : 3);
      this.movementMode = this.resting ? "resting" : "idle";
      this.stamina = clamp(
        this.stamina + (this.resting ? 34 : 12) * dt,
        0,
        this.maxStamina,
      );
      this.noiseLevel = Math.max(0, this.noiseLevel - 28 * dt);
      this.noise = this.noiseLevel / 100;
    }
  }

  constrainToScreen() {
    const margin = 22;
    this.x = clamp(this.x, 24 + margin, WIDTH - 24 - margin);
    this.y = clamp(this.y, 24 + margin, HEIGHT - 24 - margin);
  }

  getSurface() {
    const surface = LEVEL.surfaces.find(
      (item) =>
        this.x >= item.x &&
        this.x <= item.x + item.w &&
        this.y >= item.y &&
        this.y <= item.y + item.h,
    );
    return (
      surface || {
        type: "normal",
        noiseMultiplier: 1,
        speedMultiplier: 1,
      }
    );
  }
}

const PATH_GRID_SIZE = 24;

function isPointBlocked(x, y, radius) {
  return LEVEL.walls.some((wall) =>
    circleRectOverlap({ x, y, radius }, wall),
  );
}

function nearestPassableGrid(x, y, radius) {
  const baseX = Math.floor(x / PATH_GRID_SIZE);
  const baseY = Math.floor(y / PATH_GRID_SIZE);
  for (let ring = 0; ring < 12; ring += 1) {
    for (let offsetX = -ring; offsetX <= ring; offsetX += 1) {
      for (let offsetY = -ring; offsetY <= ring; offsetY += 1) {
        if (Math.abs(offsetX) !== ring && Math.abs(offsetY) !== ring) continue;
        const gridX = baseX + offsetX;
        const gridY = baseY + offsetY;
        if (gridX < 1 || gridY < 1) continue;
        if (gridX > Math.floor(WIDTH / PATH_GRID_SIZE) - 2) continue;
        if (gridY > Math.floor(HEIGHT / PATH_GRID_SIZE) - 2) continue;
        const pointX = gridX * PATH_GRID_SIZE + PATH_GRID_SIZE / 2;
        const pointY = gridY * PATH_GRID_SIZE + PATH_GRID_SIZE / 2;
        if (!isPointBlocked(pointX, pointY, radius)) {
          return { x: gridX, y: gridY };
        }
      }
    }
  }
  return { x: baseX, y: baseY };
}

function findPath(start, target, radius) {
  const startGrid = nearestPassableGrid(start.x, start.y, radius);
  const targetGrid = nearestPassableGrid(target.x, target.y, radius);
  const key = (x, y) => `${x},${y}`;
  const queue = [startGrid];
  const visited = new Set([key(startGrid.x, startGrid.y)]);
  const previous = new Map();
  const directions = [
    { x: 1, y: 0 },
    { x: -1, y: 0 },
    { x: 0, y: 1 },
    { x: 0, y: -1 },
  ];
  let queueIndex = 0;

  while (queueIndex < queue.length) {
    const current = queue[queueIndex];
    queueIndex += 1;
    if (current.x === targetGrid.x && current.y === targetGrid.y) break;

    for (const direction of directions) {
      const next = {
        x: current.x + direction.x,
        y: current.y + direction.y,
      };
      const nextKey = key(next.x, next.y);
      if (visited.has(nextKey)) continue;
      if (next.x < 1 || next.y < 1) continue;
      if (next.x > Math.floor(WIDTH / PATH_GRID_SIZE) - 2) continue;
      if (next.y > Math.floor(HEIGHT / PATH_GRID_SIZE) - 2) continue;
      const pointX = next.x * PATH_GRID_SIZE + PATH_GRID_SIZE / 2;
      const pointY = next.y * PATH_GRID_SIZE + PATH_GRID_SIZE / 2;
      if (isPointBlocked(pointX, pointY, radius)) continue;
      visited.add(nextKey);
      previous.set(nextKey, current);
      queue.push(next);
    }
  }

  const path = [];
  let current = targetGrid;
  const targetKey = key(targetGrid.x, targetGrid.y);
  if (visited.has(targetKey)) {
    while (current) {
      path.unshift({
        x: current.x * PATH_GRID_SIZE + PATH_GRID_SIZE / 2,
        y: current.y * PATH_GRID_SIZE + PATH_GRID_SIZE / 2,
      });
      current = previous.get(key(current.x, current.y));
    }
  }

  path.unshift({ x: start.x, y: start.y });
  path.push({ x: target.x, y: target.y });
  return path;
}

class Enemy {
  constructor(points, speed = 68, simpleAI = false, hearingMultiplier = 1) {
    this.points = points;
    this.pointIndex = 0;
    this.x = points[0].x;
    this.y = points[0].y;
    this.radius = 14;
    this.angle = 0;
    this.state = "idle";
    this.speed = speed;
    this.simpleAI = simpleAI;
    this.hearingMultiplier = hearingMultiplier;
    this.idleTimer = 1.2;
    this.investigateTimer = 0;
    this.searchTimer = 0;
    this.searchIndex = 0;
    this.searchPoints = [];
    this.investigateTarget = { x: this.x, y: this.y };
    this.returnTarget = points[0];
    this.awareness = 0;
    this.heard = false;
    this.path = [];
    this.pathIndex = 0;
    this.destinationKey = "";
  }

  update(dt, player) {
    const playerDistance = distance(this, player);
    const visible = canSee(this, player);
    const hearingRange =
      (45 + player.noise * 170) * this.hearingMultiplier;
    this.heard = player.noise > 0.16 && playerDistance < hearingRange;

    const distraction = LEVEL.distractionSource;
    if (
      distraction &&
      this.state !== "investigate" &&
      distance(this, distraction) < 270
    ) {
      this.beginInvestigate(distraction);
    }

    if (visible) {
      game.caught();
      return;
    }

    if (this.simpleAI) {
      this.updateSimpleAI(dt, player);
      return;
    }

    if (this.heard) {
      const awarenessGain = 0.75 + player.noise * 1.8;
      this.awareness = Math.min(1, this.awareness + dt * awarenessGain);
      this.beginInvestigate(player);
    } else {
      this.awareness = Math.max(0, this.awareness - dt * 0.25);
    }

    if (this.state === "idle") {
      this.idleTimer -= dt;
      if (this.idleTimer <= 0) this.state = "patrol";
    } else if (this.state === "patrol") {
      this.updatePatrol(dt);
    } else if (this.state === "investigate") {
      this.updateInvestigate(dt);
    } else if (this.state === "search") {
      this.updateSearch(dt);
    } else if (this.state === "return") {
      this.updateReturn(dt);
    }
  }

  updateSimpleAI(dt, player) {
    if (this.heard) {
      this.awareness = Math.min(1, this.awareness + dt * 1.5);
      this.beginInvestigate(player);
    } else {
      this.awareness = Math.max(0, this.awareness - dt * 0.4);
    }

    if (this.state === "idle") {
      this.idleTimer -= dt;
      if (this.idleTimer <= 0) this.state = "patrol";
    } else if (this.state === "investigate") {
      this.investigateTimer -= dt;
      const reached = this.moveAlongPath(dt, this.speed * 1.1);
      if (reached || this.investigateTimer <= 0) {
        this.state = "patrol";
        this.awareness = 0;
        this.setDestination(this.points[this.pointIndex]);
      }
    } else if (this.state === "patrol") {
      this.updatePatrol(dt);
    }
  }

  beginInvestigate(player) {
    this.investigateTarget = { x: player.x, y: player.y };
    this.investigateTimer = 5;
    if (this.state !== "investigate") {
      this.state = "investigate";
      this.awareness = Math.max(this.awareness, 0.45);
    }
    this.setDestination(this.investigateTarget);
  }

  updateInvestigate(dt) {
    this.investigateTimer -= dt;
    const reached = this.moveAlongPath(dt, this.speed * 1.35);
    if (reached || this.investigateTimer <= 0) {
      this.beginSearch();
    }
  }

  beginSearch() {
    const origin = this.investigateTarget;
    this.searchPoints = [
      { x: origin.x, y: origin.y },
      { x: origin.x + 55, y: origin.y },
      { x: origin.x, y: origin.y + 55 },
      { x: origin.x - 55, y: origin.y },
      { x: origin.x, y: origin.y - 55 },
    ];
    this.searchIndex = 0;
    this.searchTimer = 5;
    this.state = "search";
    this.setDestination(this.searchPoints[0]);
  }

  updateSearch(dt) {
    this.searchTimer -= dt;
    const reached = this.moveAlongPath(dt, this.speed * 0.9);
    if (reached) {
      this.searchIndex += 1;
      if (this.searchIndex < this.searchPoints.length) {
        this.setDestination(this.searchPoints[this.searchIndex]);
      }
    }
    if (this.searchTimer <= 0 || this.searchIndex >= this.searchPoints.length) {
      this.beginReturn();
    }
  }

  beginReturn() {
    this.returnTarget = this.points[this.pointIndex];
    this.state = "return";
    this.setDestination(this.returnTarget);
  }

  updateReturn(dt) {
    const reached = this.moveAlongPath(dt, this.speed);
    if (reached) {
      this.state = "patrol";
      this.awareness = 0;
    }
  }

  updatePatrol(dt) {
    const target = this.points[this.pointIndex];
    this.setDestination(target);
    const reached = this.moveAlongPath(dt, this.speed);
    if (reached) {
      this.pointIndex = (this.pointIndex + 1) % this.points.length;
    }
  }

  setDestination(target) {
    const key = `${Math.round(target.x)},${Math.round(target.y)}`;
    if (key === this.destinationKey) return;
    this.destinationKey = key;
    this.path = findPath(this, target, this.radius);
    this.pathIndex = 0;
  }

  moveAlongPath(dt, speed) {
    if (this.pathIndex >= this.path.length) return true;
    const target = this.path[this.pathIndex];
    const reached = this.moveToward(target.x, target.y, dt, speed);
    if (reached) this.pathIndex += 1;
    return this.pathIndex >= this.path.length;
  }

  moveToward(targetX, targetY, dt, speed) {
    const dx = targetX - this.x;
    const dy = targetY - this.y;
    const length = Math.hypot(dx, dy);
    if (length < 2) return true;
    this.angle = Math.atan2(dy, dx);
    const step = Math.min(speed * dt, length);
    moveCircleEntity(
      this,
      (dx / length) * step,
      (dy / length) * step,
    );
    return Math.hypot(targetX - this.x, targetY - this.y) < 2;
  }
}

function resolveWallCollision(entity, axis) {
  resolveCircleAgainstWalls(entity, axis);
}

function canSee(enemy, player) {
  if (player.hidden || player.safe) return false;
  const dx = player.x - enemy.x;
  const dy = player.y - enemy.y;
  const distanceToPlayer = Math.hypot(dx, dy);
  if (distanceToPlayer > 210) return false;

  const direction = Math.atan2(dy, dx);
  let angleDifference = Math.abs(direction - enemy.angle);
  angleDifference = Math.min(angleDifference, TAU - angleDifference);
  if (angleDifference > 0.62) return false;

  const steps = Math.ceil(distanceToPlayer / 12);
  for (let i = 1; i < steps; i++) {
    const x = enemy.x + (dx * i) / steps;
    const y = enemy.y + (dy * i) / steps;
    if (
      LEVEL.walls.some(
        (wall) => x >= wall.x && x <= wall.x + wall.w && y >= wall.y && y <= wall.y + wall.h,
      )
    ) {
      return false;
    }
  }
  return true;
}

class Game {
  constructor() {
    this.input = new Input();
    this.audio = new AudioController();
    this.state = GAME_STATES.MAIN_MENU;
    this.selectedLevel = "quiet-room";
    this.levelManager = new LevelManager(LEVEL_PRESETS);
    this.progress = this.loadProgress();
    this.settings = this.loadSettings();
    this.audio.setEnabled(this.settings.volume);
    this.audio.setVolume(this.settings.masterVolume);
    this.atmosphereCanvas = document.createElement("canvas");
    this.atmosphereCanvas.width = WIDTH;
    this.atmosphereCanvas.height = HEIGHT;
    this.atmosphereContext = this.atmosphereCanvas.getContext("2d");
    this.atmosphereBlend = 0;
    this.gameplayVisualTime = 0;
    this.menuOverlay = document.getElementById("menuOverlay");
    this.pauseButton = document.getElementById("pauseButton");
    this.pauseButton.hidden = true;
    this.menuPanels = [...document.querySelectorAll("[data-panel]")];
    this.setupMenu();
    this.lastTime = performance.now();
    this.animationFrameId = null;
    this.loopRunning = false;
    this.reset();
    this.startLoop();
  }

  reset() {
    const preset = this.levelManager.load(this.selectedLevel);
    this.player = new Player(preset.start.x, preset.start.y);
    this.enemies = [
      new Enemy(
      preset.route,
      preset.enemySpeed,
      preset.simpleAI === true,
      preset.hearingMultiplier || 1,
      ),
    ];
    if (preset.route2) {
      this.enemies.push(
        new Enemy(
          preset.route2,
          preset.enemySpeed * 0.93,
          false,
          preset.hearingMultiplier || 1,
        ),
      );
    }
    this.enemy = this.enemies[0];
    this.objects = LEVEL.objects.map((object) => ({ ...object, collected: false }));
    this.staminaCollectibles = LEVEL.staminaCollectibles.map((object) => ({
      ...object,
      collected: false,
    }));
    this.completionCheckpoints = LEVEL.completionCheckpoints.map(
      (checkpoint) => ({ ...checkpoint, visited: false }),
    );
    this.collected = 0;
    this.message = "";
    this.messageTimer = 0;
    this.flash = 0;
    this.timeRemaining = preset.timeLimit || null;
    this.timeLimit = preset.timeLimit || null;
    this.environmentPhase = 0;
    this.atmosphereBlend = 0;
    this.gameplayVisualTime = 0;
    this.score = 0;
    this.quietMovementSeconds = 0;
    this.finalScore = 0;
    this.scoreBreakdown = null;
    this.gameOverReason = "YOU WERE FOUND";
  }

  loadProgress() {
    try {
      const saved = JSON.parse(localStorage.getItem("silent-room-progress"));
      const unlockedLevels = Array.isArray(saved?.unlockedLevels)
        ? saved.unlockedLevels.filter((level) => LEVEL_IDS.includes(level))
        : [];
      if (saved?.level2Unlocked) unlockedLevels.push("shifting-shadows");
      if (saved?.level3Unlocked) unlockedLevels.push("forgotten-hallway");
      if (saved?.level4Unlocked) unlockedLevels.push("haunted-chamber");
      if (saved?.level5Unlocked) unlockedLevels.push("final-silence");

      return {
        unlockedLevels: [...new Set(["quiet-room", ...unlockedLevels])],
        highestScores:
          saved?.highestScores && typeof saved.highestScores === "object"
            ? Object.fromEntries(
                Object.entries(saved.highestScores)
                  .filter(
                    ([level, score]) =>
                      LEVEL_IDS.includes(level) &&
                      Number.isFinite(score) &&
                      score >= 0,
                  )
                  .map(([level, score]) => [level, Math.floor(score)]),
              )
            : {},
      };
    } catch (error) {
      console.error("Could not load level progress.", error);
      return {
        unlockedLevels: ["quiet-room"],
        highestScores: {},
      };
    }
  }

  saveProgress() {
    try {
      localStorage.setItem(
        "silent-room-progress",
        JSON.stringify(this.progress),
      );
    } catch (error) {
      console.error("Could not save level progress.", error);
    }
  }

  isLevelUnlocked(level) {
    return this.progress.unlockedLevels.includes(level);
  }

  recordLevelCompletion(level, score) {
    const previousBest = this.progress.highestScores[level] || 0;
    if (score > previousBest) {
      this.progress.highestScores[level] = score;
    }

    const nextLevel = NEXT_LEVEL[level];
    if (nextLevel && !this.isLevelUnlocked(nextLevel)) {
      this.progress.unlockedLevels.push(nextLevel);
    }

    this.saveProgress();
    this.updateLevelCards();
  }

  loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem("silent-room-settings"));
      return {
        volume: saved?.volume !== false,
        masterVolume:
          typeof saved?.masterVolume === "number"
            ? Math.max(0, Math.min(1, saved.masterVolume))
            : 0.65,
        reducedEffects: saved?.reducedEffects === true,
      };
    } catch (error) {
      console.error("Could not load audio settings.", error);
      return {
        volume: true,
        masterVolume: 0.65,
        reducedEffects: false,
      };
    }
  }

  saveSettings() {
    try {
      localStorage.setItem(
        "silent-room-settings",
        JSON.stringify(this.settings),
      );
    } catch {
      const status = document.getElementById("settingsStatus");
      status.textContent = "Settings could not be saved in this browser.";
    }
  }

  setupMenu() {
    document.querySelectorAll("[data-action]").forEach((button) => {
      button.addEventListener("click", () => {
        this.handleMenuAction(button.dataset.action);
      });
    });

    document.querySelectorAll("[data-level]").forEach((button) => {
      button.addEventListener("click", () => {
        if (button.classList.contains("is-locked")) return;
        this.selectedLevel = button.dataset.level;
        document.querySelectorAll("[data-level]").forEach((card) => {
          card.classList.toggle("is-selected", card === button);
        });
      });
    });

    document.querySelectorAll("[data-setting]").forEach((button) => {
      button.addEventListener("click", () => {
        this.handleSetting(button.dataset.setting);
      });
    });

    const volumeSlider = document.getElementById("volumeSlider");
    volumeSlider.addEventListener("input", () => {
      this.settings.masterVolume = Number(volumeSlider.value) / 100;
      this.audio.setVolume(this.settings.masterVolume);
      this.saveSettings();
    });

    document.addEventListener("fullscreenchange", () => {
      const state = document.fullscreenElement ? "EXIT" : "ENTER";
      document.querySelector("#fullscreenSetting .setting-state").textContent =
        state;
    });

    this.updateSettingsUI();
    this.updateLevelCards();
  }

  updateLevelCards() {
    document.querySelectorAll("[data-level]").forEach((card) => {
      const level = card.dataset.level;
      const unlocked = this.isLevelUnlocked(level);
      const highScore = this.progress.highestScores[level];
      card.classList.toggle("is-locked", !unlocked);
      card.setAttribute("aria-disabled", String(!unlocked));
      const status = card.querySelector("small");
      if (status) {
        if (level === "quiet-room") {
          status.textContent = highScore
            ? `Unlocked · Best ${String(highScore).padStart(6, "0")}`
            : "Tutorial · Reach the exit";
        } else if (level === "shifting-shadows") {
          status.textContent = unlocked
            ? `Unlocked · Best ${String(highScore || 0).padStart(6, "0")}`
            : "LOCKED · Complete THE QUIET ROOM";
        } else if (level === "forgotten-hallway") {
          status.textContent = unlocked
            ? `Unlocked · Best ${String(highScore || 0).padStart(6, "0")}`
            : "LOCKED · Complete SHIFTING SHADOWS";
        } else if (level === "haunted-chamber") {
          status.textContent = unlocked
            ? `Unlocked · Best ${String(highScore || 0).padStart(6, "0")}`
            : "LOCKED · Complete THE FORGOTTEN HALLWAY";
        } else if (level === "final-silence") {
          status.textContent = unlocked
            ? `Unlocked · Best ${String(highScore || 0).padStart(6, "0")}`
            : "LOCKED · Complete THE TOXIC SWAMP";
        }
      }
    });
  }

  handleMenuAction(action) {
    if (action !== "play" && action !== "start-level") {
      this.audio.button();
    }
    if (action === "play") {
      this.startGame();
    } else if (action === "start-level") {
      this.startGame();
    } else if (action === "back") {
      this.transitionTo(GAME_STATES.MAIN_MENU);
    } else if (action === "confirm-exit") {
      this.confirmExit();
    } else if (action === "levels") {
      this.transitionTo(GAME_STATES.LEVEL_SELECTION);
    } else if (action === "instructions") {
      this.transitionTo(GAME_STATES.INSTRUCTIONS);
    } else if (action === "settings") {
      this.transitionTo(GAME_STATES.SETTINGS);
    } else if (action === "exit") {
      this.transitionTo(GAME_STATES.EXIT_CONFIRM);
    } else if (action === "resume") {
      this.transitionTo(GAME_STATES.PLAYING);
    } else if (action === "restart-level") {
      this.startGame();
    } else if (action === "main-menu") {
      this.transitionTo(GAME_STATES.MAIN_MENU);
    } else if (action === "pause") {
      this.transitionTo(GAME_STATES.PAUSED);
    } else {
      this.transitionTo(GAME_STATES.MAIN_MENU);
    }
  }

  handleSetting(setting) {
    const status = document.getElementById("settingsStatus");
    if (setting === "volume") {
      if (this.settings.volume) this.audio.button();
      this.settings.volume = !this.settings.volume;
      this.audio.setEnabled(this.settings.volume);
      if (this.settings.volume) {
        this.audio.button();
        if (this.state === GAME_STATES.PLAYING) {
          this.audio.startAmbience();
        }
      }
    } else if (setting === "effects") {
      this.audio.button();
      this.settings.reducedEffects = !this.settings.reducedEffects;
    } else if (setting === "fullscreen") {
      this.audio.button();
      if (!document.documentElement.requestFullscreen) {
        status.textContent = "Fullscreen is unavailable in this browser.";
        return;
      }
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {
          status.textContent = "Fullscreen could not be exited.";
        });
      } else {
        document.documentElement.requestFullscreen().catch(() => {
          status.textContent = "Fullscreen is unavailable in this browser.";
        });
      }
      return;
    }

    this.saveSettings();
    this.updateSettingsUI();
  }

  updateSettingsUI() {
    document.querySelector("#volumeSetting .setting-state").textContent =
      this.settings.volume ? "ON" : "OFF";
    document.querySelector("#effectsSetting .setting-state").textContent =
      this.settings.reducedEffects ? "ON" : "OFF";
    document.getElementById("volumeSlider").value =
      String(Math.round(this.settings.masterVolume * 100));
  }

  showMenuPanel(name) {
    this.menuPanels.forEach((panel) => {
      const active = panel.dataset.panel === name;
      panel.hidden = !active;
      panel.classList.toggle("is-active", active);
    });
  }

  transitionTo(nextState) {
    const validStates = Object.values(GAME_STATES);
    if (!validStates.includes(nextState)) {
      throw new Error(`Unknown game state: ${nextState}`);
    }
    const allowed = STATE_TRANSITIONS[this.state] || [];
    if (this.state !== nextState && !allowed.includes(nextState)) {
      throw new Error(
        `Invalid game state transition: ${this.state} -> ${nextState}`,
      );
    }

    const previousState = this.state;
    this.state = nextState;
    const menuPanels = {
      [GAME_STATES.MAIN_MENU]: "main",
      [GAME_STATES.LEVEL_SELECTION]: "levels",
      [GAME_STATES.INSTRUCTIONS]: "instructions",
      [GAME_STATES.SETTINGS]: "settings",
      [GAME_STATES.EXIT_CONFIRM]: "exit",
      [GAME_STATES.PAUSED]: "pause",
    };
    const panel = menuPanels[nextState];
    const isMenuState = panel !== undefined;

    this.menuOverlay.classList.toggle("is-hidden", !isMenuState);
    this.pauseButton.hidden = nextState !== GAME_STATES.PLAYING;
    if (panel) this.showMenuPanel(panel);

    if (
      nextState === GAME_STATES.PAUSED &&
      previousState === GAME_STATES.PLAYING
    ) {
      this.audio.stopAmbience();
    } else if (
      nextState === GAME_STATES.PLAYING &&
      previousState === GAME_STATES.PAUSED
    ) {
      this.audio.startAmbience();
    } else if (
      nextState === GAME_STATES.MAIN_MENU &&
      previousState === GAME_STATES.PAUSED
    ) {
      this.audio.stopAmbience();
    }
  }

  startGame() {
    this.audio.setEnabled(this.settings.volume);
    this.audio.setVolume(this.settings.masterVolume);
    this.audio.unlock();
    this.audio.stopAmbience(true);
    this.reset();
    this.transitionTo(GAME_STATES.PLAYING);
    this.audio.door();
    this.audio.startAmbience();
  }

  confirmExit() {
    const status = document.getElementById("exitStatus");
    status.textContent =
      "Exit requested. If the browser blocks closing, use its tab controls.";
    window.close();
  }

  startLoop() {
    if (this.loopRunning) return;
    this.loopRunning = true;
    this.lastTime = performance.now();
    this.animationFrameId = requestAnimationFrame((time) => this.loop(time));
  }

  loop(time) {
    this.animationFrameId = null;
    const dt = Math.min((time - this.lastTime) / 1000, 0.05);
    this.lastTime = time;
    this.update(dt);
    this.render();
    this.input.endFrame();
    this.animationFrameId = requestAnimationFrame((nextTime) =>
      this.loop(nextTime),
    );
  }

  update(dt) {
    if (this.input.wasPressed("Enter", " ")) {
      if (
        this.state === GAME_STATES.LEVEL_COMPLETED ||
        this.state === GAME_STATES.GAME_OVER ||
        this.state === GAME_STATES.FINAL_VICTORY
      ) {
        this.audio.unlock();
        this.reset();
        this.transitionTo(GAME_STATES.PLAYING);
      }
    }

    if (
      this.input.wasPressed("Escape") &&
      (this.state === GAME_STATES.PLAYING ||
        this.state === GAME_STATES.PAUSED)
    ) {
      this.transitionTo(
        this.state === GAME_STATES.PAUSED
          ? GAME_STATES.PLAYING
          : GAME_STATES.PAUSED,
      );
    }

    if (
      this.input.wasPressed("r", "R") &&
      this.state !== GAME_STATES.MAIN_MENU &&
      this.state !== GAME_STATES.LEVEL_SELECTION &&
      this.state !== GAME_STATES.INSTRUCTIONS &&
      this.state !== GAME_STATES.SETTINGS &&
      this.state !== GAME_STATES.EXIT_CONFIRM
    ) {
      this.reset();
      this.transitionTo(GAME_STATES.PLAYING);
    }

    if (this.state !== GAME_STATES.PLAYING) return;

    this.atmosphereBlend = Math.min(1, this.atmosphereBlend + dt * 1.35);
    this.gameplayVisualTime += dt;
    this.updateEnvironment(dt);
    if (this.timeRemaining !== null) {
      this.timeRemaining = Math.max(0, this.timeRemaining - dt);
      if (this.timeRemaining <= 0) {
        this.gameOverReason = "TIME EXPIRED";
        this.transitionTo(GAME_STATES.GAME_OVER);
        this.audio.stopAmbience();
        this.audio.gameOver();
        return;
      }
    }

    this.player.update(dt, this.input);
    this.updateHazards(dt);
    if (this.state !== GAME_STATES.PLAYING) return;
    this.updateRouteCompletion();
    if (this.state !== GAME_STATES.PLAYING) return;
    this.updateScore(dt);
    this.audio.updateFootsteps(dt, this.player);
    for (const enemy of this.enemies) {
      enemy.update(dt, this.player);
      if (resolveCharacterCollision(this.player, enemy)) {
        this.caught();
      }
    }
    this.updateObjects();
    this.messageTimer = Math.max(0, this.messageTimer - dt);
    this.flash = Math.max(0, this.flash - dt);

    if (this.input.wasPressed("e", "E")) {
      this.interact();
    }

  }

  updateEnvironment(dt) {
    if (this.selectedLevel === "final-silence") {
      this.updateFinalEnvironment(dt);
      return;
    }

    if (this.selectedLevel === "haunted-chamber") {
      this.updateHauntedEnvironment(dt);
      return;
    }

    if (this.selectedLevel !== "shifting-shadows") return;
      LEVEL.environmentTime += dt;
      LEVEL.shiftTimer -= dt;

      if (LEVEL.shiftTimer <= 0) {
        LEVEL.shiftPhase = (LEVEL.shiftPhase + 1) % 2;
        LEVEL.shiftTimer = 12;
        this.message = "THE ROOM HAS SHIFTED";
        this.messageTimer = 2.2;
        this.audio.tone(96, 0.22, 0.08, "sawtooth");
      }

      for (const obstacle of LEVEL.movingObstacles) {
        const offset =
          Math.sin(LEVEL.environmentTime * obstacle.speed) * obstacle.range;
        obstacle.x =
          obstacle.baseX + (obstacle.axis === "x" ? offset : 0);
        obstacle.y =
          obstacle.baseY + (obstacle.axis === "y" ? offset : 0);
      }

      const activeKind = LEVEL.shiftPhase === 0 ? "shift-a" : "shift-b";
      LEVEL.walls = this.levelManager.activeConfig.walls
        .map((wall) => ({ ...wall }))
        .concat(
          LEVEL.shiftWalls.filter((wall) => wall.kind === activeKind),
          LEVEL.movingObstacles,
        );
  }

  updateHazards(dt) {
    const onActivePlatform = LEVEL.platforms.some(
      (platform) =>
        platform.active && circleRectOverlap(this.player, platform),
    );
    const hazard = onActivePlatform
      ? null
      : LEVEL.hazardZones.find((zone) =>
          circleRectOverlap(this.player, zone),
        );
    const inHazard = Boolean(hazard);

    if (inHazard) {
      if (!this.player.inHazard) {
        this.message = "TOXIC WATER — HEALTH DROPPING";
        this.messageTimer = 2.2;
        this.audio.tone(74, 0.24, 0.08, "sawtooth");
      }
      this.player.health = clamp(
        this.player.health - (hazard?.damage || 24) * dt,
        0,
        this.player.maxHealth,
      );
      if (this.player.health <= 0) {
        this.gameOverReason = "TOXIC WATER";
        this.transitionTo(GAME_STATES.GAME_OVER);
        this.flash = 1;
        this.audio.stopAmbience();
        this.audio.gameOver();
      }
    }
    this.player.inHazard = inHazard;
  }

  updateFinalEnvironment(dt) {
    this.updateHauntedEnvironment(dt);
    this.updateEnvironmentalSwitches();
  }

  updateHauntedEnvironment(dt) {
    LEVEL.environmentTime += dt;
    LEVEL.distractionTimer -= dt;
    LEVEL.safeZoneTimer += dt;

    if (LEVEL.distractionTimer <= 0) {
      const distraction =
        LEVEL.distractions[
          Math.floor(LEVEL.environmentTime / 12) % LEVEL.distractions.length
        ];
      LEVEL.distractionSource = { x: distraction.x, y: distraction.y };
      LEVEL.distractionTimer = 9;
      this.message = "A SOUND ECHOES ELSEWHERE";
      this.messageTimer = 2;
      this.audio.tone(132, 0.18, 0.07, "triangle");
    }

    if (LEVEL.distractionTimer < 2.5) LEVEL.distractionSource = null;

    for (const zone of LEVEL.safeZones) {
      const cycle = (LEVEL.safeZoneTimer + zone.interval) % (zone.interval * 2);
      zone.active = cycle < zone.duration;
    }

    for (const obstacle of LEVEL.movingObstacles) {
      const offset =
        Math.sin(LEVEL.environmentTime * obstacle.speed) * obstacle.range;
      obstacle.x =
        obstacle.baseX + (obstacle.axis === "x" ? offset : 0);
      obstacle.y =
        obstacle.baseY + (obstacle.axis === "y" ? offset : 0);
    }

    for (const platform of LEVEL.platforms) {
      if (platform.controlledBy) {
        platform.active = platform.activeUntil > LEVEL.environmentTime;
      } else {
        const cycle =
          (LEVEL.environmentTime + platform.phase) % platform.interval;
        platform.active = cycle < platform.duration;
      }
    }

    LEVEL.walls = this.levelManager.activeConfig.walls
      .map((wall) => ({ ...wall }))
      .concat(
        LEVEL.movingObstacles,
        LEVEL.platforms
          .filter((platform) => platform.active)
          .map((platform) => ({ ...platform, kind: "platform" })),
      );
  }

  updateEnvironmentalSwitches() {
    for (const environmentalSwitch of LEVEL.environmentalSwitches) {
      if (
        environmentalSwitch.active ||
        distance(this.player, environmentalSwitch) >
          environmentalSwitch.radius + this.player.radius
      ) {
        continue;
      }

      environmentalSwitch.active = true;
      const platform = LEVEL.platforms.find(
        (item) => item.controlledBy === environmentalSwitch.target,
      );
      if (platform) {
        platform.activeUntil =
          LEVEL.environmentTime + environmentalSwitch.duration;
        platform.active = true;
      }
      this.message = "ENVIRONMENTAL SWITCH ACTIVATED";
      this.messageTimer = 2.2;
      this.audio.tone(96, 0.22, 0.08, "sawtooth");
    }
  }

  updateObjects() {
    for (const object of this.objects) {
      if (!object.collected && distance(this.player, object) < 34) {
        object.collected = true;
        this.collected += 1;
        this.audio.collect();
        this.message = `${object.label} ACQUIRED`;
        this.messageTimer = 2;
      }

    }

    for (const object of this.staminaCollectibles) {
      if (!object.collected && distance(this.player, object) < 34) {
        object.collected = true;
        this.player.stamina = clamp(
          this.player.stamina + object.amount,
          0,
          this.player.maxStamina,
        );
        this.audio.collect();
        this.message = `${object.label} ACQUIRED`;
        this.messageTimer = 2;
      }
    }

    const exit = LEVEL.exit;
    if (
      !["haunted-chamber", "final-silence"].includes(this.selectedLevel) &&
      this.collected === this.objects.length &&
      this.player.x > exit.x &&
      this.player.x < exit.x + exit.w &&
      this.player.y > exit.y &&
      this.player.y < exit.y + exit.h
    ) {
      this.completeLevel();
    }
  }

  updateRouteCompletion() {
    if (
      this.selectedLevel !== "haunted-chamber" &&
      this.selectedLevel !== "final-silence"
    ) {
      return;
    }

    for (const checkpoint of this.completionCheckpoints) {
      if (
        !checkpoint.visited &&
        distance(this.player, checkpoint) < 34
      ) {
        checkpoint.visited = true;
        this.message = `${checkpoint.label} REACHED`;
        this.messageTimer = 2;
        this.audio.collect();
      }
    }

    const exit = LEVEL.exit;
    const atExit =
      this.player.x > exit.x &&
      this.player.x < exit.x + exit.w &&
      this.player.y > exit.y &&
      this.player.y < exit.y + exit.h;
    if (!atExit) return;

    const remaining = this.completionCheckpoints.filter(
      (checkpoint) => !checkpoint.visited,
    ).length;
    if (remaining > 0) {
      this.message = `${remaining} ROUTE CHECKPOINT(S) REMAIN`;
      this.messageTimer = 2;
      return;
    }

    if (this.selectedLevel === "final-silence") {
      const remainingResources = this.staminaCollectibles.filter(
        (object) => !object.collected,
      ).length;
      if (remainingResources > 0) {
        this.message = `${remainingResources} STAMINA PACK(S) REMAIN`;
        this.messageTimer = 2;
        return;
      }

      const remainingSwitches = LEVEL.environmentalSwitches.filter(
        (environmentalSwitch) => !environmentalSwitch.active,
      ).length;
      if (remainingSwitches > 0) {
        this.message = `${remainingSwitches} BRIDGE SWITCH(ES) REMAIN`;
        this.messageTimer = 2;
        return;
      }
    }

    if (this.player.stamina <= 0) {
      this.message = "STAMINA DEPLETED — REST BEFORE EXITING";
      this.messageTimer = 2;
      return;
    }

    if (this.timeRemaining > 0 && this.player.health > 0) {
      this.completeLevel();
    }
  }

  updateScore(dt) {
    if (!this.player.moving) return;
    const noise = this.player.noiseLevel;
    if (noise < 25) {
      this.quietMovementSeconds += dt;
      this.score += dt * 12;
    } else if (noise < 55) {
      this.score += dt * 5;
    }
  }

  completeLevel() {
    if (this.state !== GAME_STATES.PLAYING) return;
    this.transitionTo(
      this.selectedLevel === "final-silence"
        ? GAME_STATES.FINAL_VICTORY
        : GAME_STATES.LEVEL_COMPLETED,
    );
    const completionBonus = 1000;
    const timeBonus = Math.floor(
      Math.max(0, this.timeRemaining || 0) * 50,
    );
    const quietBonus = Math.floor(this.quietMovementSeconds * 25);
    this.scoreBreakdown = {
      quietMovement: Math.floor(this.score),
      completionBonus,
      timeBonus,
      quietBonus,
    };
    this.finalScore =
      this.scoreBreakdown.quietMovement +
      completionBonus +
      timeBonus +
      quietBonus;
    this.recordLevelCompletion(this.selectedLevel, this.finalScore);
    this.audio.stopAmbience();
    this.audio.levelComplete();
  }

  interact() {
    const exit = LEVEL.exit;
    const nearExit =
      this.player.x > exit.x - 35 &&
      this.player.x < exit.x + exit.w + 35 &&
      this.player.y > exit.y - 35 &&
      this.player.y < exit.y + exit.h + 35;

    if (nearExit && this.collected < this.objects.length) {
      this.message = `${this.objects.length - this.collected} KEY(S) REMAIN`;
      this.messageTimer = 2;
    }
  }

  caught() {
    if (this.state !== GAME_STATES.PLAYING) return;
    this.gameOverReason = "YOU WERE FOUND";
    this.transitionTo(GAME_STATES.GAME_OVER);
    this.flash = 1;
    this.audio.stopAmbience();
    this.audio.gameOver();
  }

  render() {
    ctx.fillStyle = "#050505";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    if (
      this.state === GAME_STATES.MAIN_MENU ||
      this.state === GAME_STATES.LEVEL_SELECTION ||
      this.state === GAME_STATES.INSTRUCTIONS ||
      this.state === GAME_STATES.SETTINGS ||
      this.state === GAME_STATES.EXIT_CONFIRM
    ) {
      this.renderTitle();
      return;
    }

    this.renderLevel();
    this.renderHUD();

    if (this.state === GAME_STATES.GAME_OVER) {
      this.renderOverlay(
        this.gameOverReason,
        "ENTER / R TO RESTART",
      );
    }
    if (this.state === GAME_STATES.FINAL_VICTORY) {
      this.renderFinalVictory();
    }
    if (this.state === GAME_STATES.LEVEL_COMPLETED) {
      const subtitle =
        this.selectedLevel === "quiet-room"
          ? "LEVEL 2 UNLOCKED • ENTER / R TO PLAY AGAIN"
          : "ENTER / R TO PLAY AGAIN";
      this.renderLevelComplete(subtitle);
    }

    if (this.flash > 0) {
      ctx.fillStyle = `rgba(150, 0, 0, ${this.flash * 0.45})`;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
  }

  renderTitle() {
    const time = performance.now() / 1000;
    const flicker = this.settings.reducedEffects
      ? 0.9
      : 0.82 + Math.sin(time * 11) * 0.04 + (Math.sin(time * 2.3) > 0.985 ? 0.13 : 0);

    ctx.fillStyle = "#070707";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    const wallGradient = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
    wallGradient.addColorStop(0, "#0a0a0a");
    wallGradient.addColorStop(0.48, "#141414");
    wallGradient.addColorStop(1, "#050505");
    ctx.fillStyle = wallGradient;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    ctx.fillStyle = "#171717";
    ctx.fillRect(0, 0, WIDTH, 42);
    ctx.fillRect(0, HEIGHT - 48, WIDTH, 48);
    ctx.fillStyle = "#090909";
    ctx.beginPath();
    ctx.moveTo(0, HEIGHT);
    ctx.lineTo(WIDTH, HEIGHT);
    ctx.lineTo(WIDTH, 300);
    ctx.lineTo(600, 205);
    ctx.lineTo(0, 300);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = "#242424";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(600, 205);
    ctx.lineTo(600, HEIGHT);
    ctx.moveTo(790, 250);
    ctx.lineTo(790, HEIGHT);
    ctx.moveTo(600, 205);
    ctx.lineTo(790, 250);
    ctx.stroke();

    ctx.fillStyle = "#111";
    ctx.fillRect(706, 90, 150, 250);
    ctx.strokeStyle = "#2c2c2c";
    ctx.strokeRect(706, 90, 150, 250);
    ctx.fillStyle = "#080808";
    ctx.fillRect(720, 104, 122, 220);
    ctx.fillStyle = `rgba(126, 150, 148, ${0.12 * flicker})`;
    ctx.fillRect(730, 114, 102, 90);
    ctx.fillStyle = "#1d1d1d";
    ctx.fillRect(730, 215, 102, 4);
    ctx.fillRect(778, 114, 4, 100);

    const light = ctx.createRadialGradient(790, 225, 10, 790, 225, 250);
    light.addColorStop(0, `rgba(173, 187, 178, ${0.17 * flicker})`);
    light.addColorStop(0.45, "rgba(110, 122, 115, 0.06)");
    light.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = light;
    ctx.fillRect(540, 0, WIDTH - 540, HEIGHT);

    ctx.fillStyle = "#171717";
    ctx.fillRect(880, 242, 10, 180);
    ctx.fillRect(860, 270, 50, 12);
    ctx.fillStyle = "#060606";
    ctx.beginPath();
    ctx.arc(884, 290, 12, 0, TAU);
    ctx.fill();

    ctx.fillStyle = "rgba(184, 174, 158, 0.28)";
    for (let i = 0; i < 32; i++) {
      const x = (i * 151 + time * (5 + (i % 3))) % WIDTH;
      const y = (i * 89 + time * (2 + (i % 5))) % HEIGHT;
      ctx.fillRect(x, y, 1 + (i % 2), 1 + (i % 2));
    }

    ctx.fillStyle = "rgba(110, 10, 10, 0.08)";
    ctx.fillRect(0, 0, WIDTH, 4);
    ctx.fillRect(0, HEIGHT - 4, WIDTH, 4);
  }

  renderLevel() {
    ctx.fillStyle = "#0d0d0d";
    ctx.fillRect(24, 24, WIDTH - 48, HEIGHT - 48);

    this.renderWallShadows();
    this.renderSurfaces();
    this.renderHazardZones();
    this.renderPlatforms();
    this.renderEnvironmentalSwitches();

    ctx.strokeStyle = "#151515";
    ctx.lineWidth = 1;
    for (let x = 24; x < WIDTH; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 24);
      ctx.lineTo(x, HEIGHT - 24);
      ctx.stroke();
    }

    for (let y = 24; y < HEIGHT; y += 32) {
      ctx.beginPath();
      ctx.moveTo(24, y);
      ctx.lineTo(WIDTH - 24, y);
      ctx.stroke();
    }

    ctx.fillStyle = "#282828";
    ctx.strokeStyle = "#3c3c3c";
    ctx.lineWidth = 2;
    for (const wall of LEVEL.walls) {
      if (wall.kind === "furniture") {
        ctx.fillStyle = "#38322d";
        ctx.strokeStyle = "#594d42";
      } else if (wall.kind === "obstacle") {
        ctx.fillStyle = "#2f3030";
        ctx.strokeStyle = "#4c4c4c";
      } else if (wall.kind === "moving") {
        ctx.fillStyle = "#623b3b";
        ctx.strokeStyle = "#b27171";
      } else if (wall.kind === "platform") {
        ctx.fillStyle = "#3f5b45";
        ctx.strokeStyle = "#83af89";
      } else if (wall.kind === "shift-a" || wall.kind === "shift-b") {
        ctx.fillStyle = "#433a51";
        ctx.strokeStyle = "#806d95";
      } else {
        ctx.fillStyle = "#282828";
        ctx.strokeStyle = "#3c3c3c";
      }
      ctx.fillRect(wall.x, wall.y, wall.w, wall.h);
      ctx.strokeRect(wall.x, wall.y, wall.w, wall.h);
      if (wall.kind === "furniture") {
        ctx.fillStyle = "rgba(110, 96, 82, 0.28)";
        ctx.fillRect(wall.x + 8, wall.y + 8, wall.w - 16, 4);
        ctx.fillRect(wall.x + 8, wall.y + wall.h - 12, wall.w - 16, 3);
      }
    }

    this.renderHidingAreas();
    this.renderDarkCorners();
    this.renderSafeZones();
    this.renderRestZones();
    this.renderDynamicLighting();
    this.renderExit();
    this.renderObjects();
    this.renderStaminaCollectibles();
    this.renderCompletionCheckpoints();
    for (const enemy of this.enemies) {
      this.renderEnemy(enemy);
    }
    this.renderPlayer();
    this.renderAtmosphere();
  }

  renderWallShadows() {
    const profile = LEVEL.atmosphere;
    if (!profile) return;

    ctx.save();
    ctx.shadowColor = `rgba(0, 0, 0, ${profile.shadowAlpha})`;
    ctx.shadowBlur = 18;
    ctx.fillStyle = `rgba(0, 0, 0, ${profile.shadowAlpha})`;
    for (const wall of LEVEL.walls) {
      const dx = wall.x + wall.w / 2 - this.player.x;
      const dy = wall.y + wall.h / 2 - this.player.y;
      const distanceFromPlayer = Math.max(1, Math.hypot(dx, dy));
      ctx.shadowOffsetX = (dx / distanceFromPlayer) * 12;
      ctx.shadowOffsetY = (dy / distanceFromPlayer) * 12;
      ctx.fillRect(wall.x, wall.y, wall.w, wall.h);
    }
    ctx.restore();
  }

  renderSurfaces() {
    const surfaceColors = {
      wood: "rgba(74, 52, 36, 0.32)",
      metal: "rgba(93, 105, 103, 0.24)",
      debris: "rgba(91, 71, 45, 0.34)",
      stone: "rgba(91, 91, 91, 0.24)",
      mud: "rgba(92, 68, 38, 0.45)",
    };
    for (const surface of LEVEL.surfaces) {
      ctx.fillStyle = surfaceColors[surface.type] || "rgba(30, 30, 30, 0.2)";
      ctx.fillRect(surface.x, surface.y, surface.w, surface.h);
      ctx.strokeStyle = "rgba(180, 180, 180, 0.08)";
      ctx.strokeRect(surface.x, surface.y, surface.w, surface.h);
    }
  }

  renderExit() {
    const exit = LEVEL.exit;
    const routeComplete =
      ["haunted-chamber", "final-silence"].includes(this.selectedLevel) &&
      this.completionCheckpoints.every((checkpoint) => checkpoint.visited);
    const exitReady =
      ["haunted-chamber", "final-silence"].includes(this.selectedLevel)
        ? routeComplete
        : this.collected === this.objects.length;
    ctx.fillStyle = exitReady ? "#29402e" : "#351515";
    ctx.fillRect(exit.x, exit.y, exit.w, exit.h);
    ctx.strokeStyle = exitReady ? "#72b17d" : "#7b2727";
    ctx.strokeRect(exit.x + 3, exit.y + 3, exit.w - 6, exit.h - 6);
    ctx.fillStyle = "#bbb";
    ctx.font = "11px Courier New";
    ctx.textAlign = "center";
    ctx.fillText("EXIT", exit.x + exit.w / 2, exit.y + exit.h / 2 + 4);
  }

  renderObjects() {
    for (const object of this.objects) {
      if (object.collected) continue;
      ctx.save();
      ctx.translate(object.x, object.y);
      ctx.rotate(this.gameplayVisualTime / 900);
      ctx.fillStyle = "#bda557";
      ctx.fillRect(-7, -7, 14, 14);
      ctx.strokeStyle = "#f2dc91";
      ctx.strokeRect(-9, -9, 18, 18);
      ctx.restore();
    }
  }

  renderStaminaCollectibles() {
    for (const object of this.staminaCollectibles) {
      if (object.collected) continue;
      ctx.save();
      ctx.translate(object.x, object.y);
      ctx.fillStyle = "#4d7d75";
      ctx.fillRect(-8, -11, 16, 22);
      ctx.strokeStyle = "#88c7bc";
      ctx.strokeRect(-10, -13, 20, 26);
      ctx.fillStyle = "#b6ded7";
      ctx.fillRect(-2, -7, 4, 14);
      ctx.fillRect(-7, -2, 14, 4);
      ctx.restore();
    }
  }

  renderCompletionCheckpoints() {
    for (const checkpoint of this.completionCheckpoints) {
      ctx.save();
      ctx.translate(checkpoint.x, checkpoint.y);
      ctx.fillStyle = checkpoint.visited
        ? "rgba(98, 142, 108, 0.42)"
        : "rgba(178, 154, 82, 0.34)";
      ctx.beginPath();
      ctx.arc(0, 0, checkpoint.visited ? 13 : 17, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = checkpoint.visited ? "#75a687" : "#d2b762";
      ctx.setLineDash(checkpoint.visited ? [] : [4, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, checkpoint.visited ? 13 : 17, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
  }

  renderEnemy(enemy = this.enemy) {
    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    ctx.rotate(enemy.angle);

    const gradient = ctx.createRadialGradient(0, 0, 10, 0, 0, 210);
    gradient.addColorStop(0, "rgba(130, 20, 20, 0.12)");
    gradient.addColorStop(1, "rgba(130, 20, 20, 0)");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 210, -0.62, 0.62);
    ctx.closePath();
    ctx.fill();

    const enemyColors = {
      idle: "#4d4d4d",
      patrol: "#5d1515",
      investigate: "#8a4424",
      search: "#9a7425",
      return: "#355d50",
    };
    ctx.fillStyle = enemyColors[enemy.state] || "#5d1515";
    ctx.beginPath();
    ctx.arc(0, 0, enemy.radius, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#ddd";
    ctx.fillRect(7, -5, 4, 3);
    ctx.fillRect(7, 2, 4, 3);
    ctx.restore();
  }

  renderHidingAreas() {
    for (const area of LEVEL.hidingAreas) {
      ctx.fillStyle = "rgba(20, 24, 20, 0.72)";
      ctx.fillRect(area.x, area.y, area.w, area.h);
      ctx.strokeStyle = "rgba(87, 118, 94, 0.55)";
      ctx.setLineDash([5, 5]);
      ctx.strokeRect(area.x, area.y, area.w, area.h);
      ctx.setLineDash([]);
      ctx.fillStyle = "#536258";
      ctx.font = "9px Courier New";
      ctx.textAlign = "center";
      ctx.fillText("HIDE", area.x + area.w / 2, area.y + area.h / 2);
    }

  }

  renderDarkCorners() {
    for (const corner of LEVEL.darkCorners) {
      const gradient = ctx.createRadialGradient(
        corner.x + corner.w / 2,
        corner.y + corner.h / 2,
        4,
        corner.x + corner.w / 2,
        corner.y + corner.h / 2,
        Math.max(corner.w, corner.h) * 0.72,
      );
      gradient.addColorStop(0, "rgba(0, 0, 0, 0.82)");
      gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = gradient;
      ctx.fillRect(corner.x, corner.y, corner.w, corner.h);
    }
  }

  renderSafeZones() {
    for (const zone of LEVEL.safeZones) {
      if (!zone.active) continue;
      ctx.fillStyle = "rgba(91, 166, 136, 0.16)";
      ctx.fillRect(zone.x, zone.y, zone.w, zone.h);
      ctx.strokeStyle = "rgba(124, 210, 176, 0.72)";
      ctx.setLineDash([6, 5]);
      ctx.strokeRect(zone.x, zone.y, zone.w, zone.h);
      ctx.setLineDash([]);
      ctx.fillStyle = "#7cc6a9";
      ctx.font = "9px Courier New";
      ctx.textAlign = "center";
      ctx.fillText("SAFE", zone.x + zone.w / 2, zone.y + zone.h / 2);
    }

  }

  renderHazardZones() {
    for (const zone of LEVEL.hazardZones) {
      ctx.fillStyle = "rgba(44, 112, 70, 0.42)";
      ctx.fillRect(zone.x, zone.y, zone.w, zone.h);
      ctx.strokeStyle = "rgba(91, 184, 112, 0.78)";
      ctx.setLineDash([8, 7]);
      ctx.strokeRect(zone.x, zone.y, zone.w, zone.h);
      ctx.setLineDash([]);
      ctx.fillStyle = "#65a978";
      ctx.font = "9px Courier New";
      ctx.textAlign = "center";
      ctx.fillText(
        "TOXIC",
        zone.x + zone.w / 2,
        zone.y + zone.h / 2,
      );
    }
  }

  renderPlatforms() {
    for (const platform of LEVEL.platforms) {
      if (platform.active) continue;
      ctx.fillStyle = "rgba(77, 111, 82, 0.14)";
      ctx.fillRect(platform.x, platform.y, platform.w, platform.h);
      ctx.strokeStyle = "rgba(126, 171, 132, 0.7)";
      ctx.setLineDash([7, 6]);
      ctx.strokeRect(platform.x, platform.y, platform.w, platform.h);
      ctx.setLineDash([]);
      ctx.fillStyle = "#86ad8b";
      ctx.font = "9px Courier New";
      ctx.textAlign = "center";
      ctx.fillText(
        "UNSTABLE",
        platform.x + platform.w / 2,
        platform.y + platform.h / 2,
      );
    }
  }

  renderEnvironmentalSwitches() {
    for (const environmentalSwitch of LEVEL.environmentalSwitches) {
      ctx.save();
      ctx.translate(environmentalSwitch.x, environmentalSwitch.y);
      ctx.fillStyle = environmentalSwitch.active
        ? "rgba(91, 166, 136, 0.62)"
        : "rgba(177, 150, 84, 0.5)";
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = environmentalSwitch.active ? "#75c29c" : "#d1b568";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = "#c8c8c8";
      ctx.font = "bold 8px Courier New";
      ctx.textAlign = "center";
      ctx.fillText(environmentalSwitch.active ? "ON" : "SW", 0, 3);
      ctx.restore();
    }
  }

  renderRestZones() {
    for (const zone of LEVEL.restZones) {
      ctx.fillStyle = "rgba(65, 128, 112, 0.14)";
      ctx.fillRect(zone.x, zone.y, zone.w, zone.h);
      ctx.strokeStyle = "rgba(116, 190, 173, 0.68)";
      ctx.setLineDash([5, 5]);
      ctx.strokeRect(zone.x, zone.y, zone.w, zone.h);
      ctx.setLineDash([]);
      ctx.fillStyle = "#79b7a8";
      ctx.font = "9px Courier New";
      ctx.textAlign = "center";
      ctx.fillText("REST", zone.x + zone.w / 2, zone.y + zone.h / 2);
    }
  }

  renderDynamicLighting() {
    if (
      this.selectedLevel !== "haunted-chamber" &&
      this.selectedLevel !== "final-silence"
    ) {
      return;
    }

    const time = LEVEL.environmentTime;
    for (const light of LEVEL.lightSources) {
      const pulse = 0.82 + Math.sin(time * 1.7 + light.phase) * 0.18;
      const radius = light.radius * pulse;
      const gradient = ctx.createRadialGradient(
        light.x,
        light.y,
        4,
        light.x,
        light.y,
        radius,
      );
      gradient.addColorStop(0, "rgba(158, 172, 155, 0.15)");
      gradient.addColorStop(0.55, "rgba(111, 126, 114, 0.07)");
      gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = gradient;
      ctx.fillRect(
        light.x - radius,
        light.y - radius,
        radius * 2,
        radius * 2,
      );
    }
  }

  renderAtmosphere() {
    const profile = LEVEL.atmosphere;
    if (!profile) return;

    const atmosphereCtx = this.atmosphereContext;
    const time = this.gameplayVisualTime;
    const reducedEffects = this.settings.reducedEffects;
    const flicker =
      profile.flicker *
      (reducedEffects
        ? 0.18
        : 0.5 +
          Math.sin(time * 12.7) * 0.28 +
          Math.sin(time * 29.3) * 0.22);
    const blend = this.atmosphereBlend;
    const darkness = profile.darkness * (1 + flicker * 0.18) * blend;

    atmosphereCtx.clearRect(0, 0, WIDTH, HEIGHT);
    atmosphereCtx.globalCompositeOperation = "source-over";
    atmosphereCtx.globalAlpha = 1;
    atmosphereCtx.fillStyle = `rgba(0, 0, 0, ${darkness})`;
    atmosphereCtx.fillRect(0, 0, WIDTH, HEIGHT);

    atmosphereCtx.fillStyle =
      `rgba(${profile.tint.join(",")}, ${profile.tintAlpha * blend})`;
    atmosphereCtx.fillRect(0, 0, WIDTH, HEIGHT);

    this.renderFog(atmosphereCtx, profile, time, blend);

    atmosphereCtx.globalCompositeOperation = "destination-out";
    this.cutOutFlashlight(atmosphereCtx, profile, flicker, blend);
    this.cutOutCircle(atmosphereCtx, this.player.x, this.player.y, 38);
    for (const enemy of this.enemies) {
      this.cutOutCircle(atmosphereCtx, enemy.x, enemy.y, 46);
    }
    this.cutOutCircle(
      atmosphereCtx,
      LEVEL.exit.x + LEVEL.exit.w / 2,
      LEVEL.exit.y + LEVEL.exit.h / 2,
      54,
    );
    for (const object of this.objects) {
      if (!object.collected) {
        this.cutOutCircle(atmosphereCtx, object.x, object.y, 28);
      }
    }

    atmosphereCtx.globalCompositeOperation = "source-over";
    atmosphereCtx.globalAlpha = 1;
    ctx.drawImage(this.atmosphereCanvas, 0, 0);
  }

  renderFog(atmosphereCtx, profile, time, blend) {
    const fogAlpha = profile.fogAlpha * blend;
    atmosphereCtx.fillStyle = `rgb(${profile.fogColor.join(",")})`;
    for (let i = 0; i < profile.fogCount; i += 1) {
      const x =
        (i * 197 +
          time * profile.fogSpeed * (1 + (i % 3) * 0.28)) %
          (WIDTH + 180) -
        90;
      const y =
        50 +
        ((i * 83 + Math.sin(time * 0.32 + i) * 34) % (HEIGHT - 100));
      const radius = 34 + (i % 5) * 13;
      atmosphereCtx.globalAlpha =
        fogAlpha * (0.42 + (i % 4) * 0.14);
      atmosphereCtx.beginPath();
      atmosphereCtx.ellipse(
        x,
        y,
        radius * 1.8,
        radius * 0.55,
        Math.sin(i * 2.1) * 0.3,
        0,
        TAU,
      );
      atmosphereCtx.fill();
    }
    atmosphereCtx.globalAlpha = 1;
  }

  cutOutFlashlight(atmosphereCtx, profile, flicker, blend) {
    const player = this.player;
    const radius =
      profile.flashlightRadius * (1 - flicker * 0.34) * blend;
    const coneAngle = profile.coneAngle;
    atmosphereCtx.save();
    atmosphereCtx.translate(player.x, player.y);
    atmosphereCtx.rotate(player.angle);
    const gradient = atmosphereCtx.createRadialGradient(
      0,
      0,
      10,
      0,
      0,
      radius,
    );
    gradient.addColorStop(0, "rgba(0, 0, 0, 0.96)");
    gradient.addColorStop(0.58, "rgba(0, 0, 0, 0.72)");
    gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
    atmosphereCtx.fillStyle = gradient;
    atmosphereCtx.beginPath();
    atmosphereCtx.moveTo(0, 0);
    atmosphereCtx.arc(0, 0, radius, -coneAngle / 2, coneAngle / 2);
    atmosphereCtx.closePath();
    atmosphereCtx.fill();
    atmosphereCtx.restore();
  }

  cutOutCircle(atmosphereCtx, x, y, radius) {
    const gradient = atmosphereCtx.createRadialGradient(
      x,
      y,
      2,
      x,
      y,
      radius,
    );
    gradient.addColorStop(0, "rgba(0, 0, 0, 0.92)");
    gradient.addColorStop(0.62, "rgba(0, 0, 0, 0.72)");
    gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
    atmosphereCtx.fillStyle = gradient;
    atmosphereCtx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  renderFinalVictory() {
    ctx.fillStyle = "rgba(1, 3, 2, 0.91)";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    const glow = ctx.createRadialGradient(
      WIDTH / 2,
      HEIGHT / 2,
      20,
      WIDTH / 2,
      HEIGHT / 2,
      300,
    );
    glow.addColorStop(0, "rgba(96, 170, 140, 0.22)");
    glow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    ctx.textAlign = "center";
    ctx.fillStyle = "#78b89f";
    ctx.font = "bold 15px Courier New";
    ctx.fillText("FINAL VICTORY", WIDTH / 2, 195);
    ctx.fillStyle = "#d8d6d1";
    ctx.font = "bold 52px Courier New";
    ctx.fillText("THE FINAL SWAMP", WIDTH / 2, 258);
    ctx.fillStyle = "#8f928d";
    ctx.font = "16px Courier New";
    ctx.fillText("YOU ESCAPED THE FINAL SWAMP.", WIDTH / 2, 306);
    ctx.fillStyle = "#5d746b";
    ctx.font = "13px Courier New";
    ctx.fillText("SWAMP CLEARED // ROOM 0234 COMPLETE", WIDTH / 2, 355);
    ctx.fillStyle = "#777";
    ctx.font = "12px Courier New";
    ctx.fillText("ENTER / R TO RETURN TO THE FINAL ROOM", WIDTH / 2, 412);
    ctx.fillStyle = "#d3b86f";
    ctx.font = "bold 19px Courier New";
    ctx.fillText(
      `FINAL SCORE  ${String(this.finalScore).padStart(6, "0")}`,
      WIDTH / 2,
      455,
    );
  }

  renderPlayer() {
    const player = this.player;
    const phase = player.animationTime;
    const walking = player.animationState === "walk";
    const crouching = player.animationState === "crouch";
    const idleBob = player.animationState === "idle"
      ? Math.sin(phase * 2) * 0.8
      : 0;
    const stride = walking
      ? Math.sin(phase) * 5
      : crouching && player.moving
        ? Math.sin(phase) * 3
        : 0;
    const crouchOffset = crouching ? 7 : 0;
    const crouchBob = crouching && player.moving
      ? Math.sin(phase * 2) * 1.2
      : 0;

    ctx.save();
    ctx.translate(player.x, player.y);
    ctx.rotate(player.angle);
    ctx.lineCap = "round";

    ctx.fillStyle = "rgba(0, 0, 0, 0.38)";
    ctx.beginPath();
    ctx.ellipse(0, 8, crouching ? 13 : 10, 5, 0, 0, TAU);
    ctx.fill();

    ctx.strokeStyle = "#8f8f8f";
    ctx.lineWidth = crouching ? 5 : 6;
    ctx.beginPath();
    ctx.moveTo(-3, 3 + crouchOffset);
    ctx.lineTo(-7 + stride, 14 + crouchOffset);
    ctx.moveTo(3, 3 + crouchOffset);
    ctx.lineTo(7 - stride, 14 + crouchOffset);
    ctx.stroke();

    ctx.fillStyle = "#b8b8b8";
    ctx.beginPath();
    ctx.ellipse(
      0,
      -4 + idleBob + crouchBob + crouchOffset * 0.45,
      crouching ? 8 : 7,
      crouching ? 9 : 11,
      0,
      0,
      TAU,
    );
    ctx.fill();

    ctx.fillStyle = "#d1d1d1";
    ctx.beginPath();
    ctx.arc(
      2,
      -15 + idleBob + crouchBob + crouchOffset * 0.45,
      6,
      0,
      TAU,
    );
    ctx.fill();

    ctx.strokeStyle = "#a7a7a7";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(2, -6 + idleBob + crouchBob + crouchOffset * 0.45);
    ctx.lineTo(10 + (walking ? stride * 0.35 : 0), 2 + crouchOffset * 0.25);
    ctx.moveTo(-2, -5 + idleBob + crouchBob + crouchOffset * 0.45);
    ctx.lineTo(-9 - (walking ? stride * 0.35 : 0), 3 + crouchOffset * 0.25);
    ctx.stroke();

    ctx.fillStyle = "#c5c5c5";
    ctx.fillRect(7, -3 + idleBob, 13, 5);
    ctx.restore();

    if (player.noise > 0) {
      ctx.strokeStyle = `rgba(190, 190, 190, ${0.16 * player.noise})`;
      ctx.beginPath();
      ctx.arc(player.x, player.y, 24 + player.noise * 24, 0, TAU);
      ctx.stroke();
    }
  }

  renderHUD() {
    const levelNumber = LEVEL_NUMBERS[this.selectedLevel] || 0;
    const levelName = this.levelManager.activeConfig.name;
    const objective =
      this.selectedLevel === "final-silence"
        ? "FINAL EXIT — REACH BEFORE TIME EXPIRES"
        : LEVEL.objects.length === 0
          ? "REACH THE EXIT"
          : `COLLECT KEYS  ${this.collected} / ${this.objects.length}`;
    const staminaCollected = this.staminaCollectibles.filter(
      (object) => object.collected,
    ).length;
    const checkpointsReached = this.completionCheckpoints.filter(
      (checkpoint) => checkpoint.visited,
    ).length;
    const switchesActivated = LEVEL.environmentalSwitches.filter(
      (environmentalSwitch) => environmentalSwitch.active,
    ).length;
    const resourceSummary =
      this.selectedLevel === "final-silence"
        ? `PACKS ${staminaCollected}/${this.staminaCollectibles.length} · ` +
          `ROUTES ${checkpointsReached}/${this.completionCheckpoints.length} · ` +
          `SW ${switchesActivated}/${LEVEL.environmentalSwitches.length}`
        : `KEYS ${this.collected}/${this.objects.length} · ` +
          `PACKS ${staminaCollected}/${this.staminaCollectibles.length}` +
          (this.selectedLevel === "haunted-chamber"
            ? ` · ROUTES ${checkpointsReached}/${this.completionCheckpoints.length}`
            : "");

    ctx.fillStyle = "rgba(0, 0, 0, 0.82)";
    ctx.fillRect(24, 24, 350, 64);
    ctx.fillRect(386, 24, 288, 64);
    ctx.fillRect(WIDTH - 246, 24, 222, 64);

    ctx.textAlign = "left";
    ctx.fillStyle = "#7f2929";
    ctx.font = "bold 10px Courier New";
    ctx.fillText(`LEVEL ${String(levelNumber).padStart(2, "0")}`, 42, 45);
    ctx.fillStyle = "#d4d0c9";
    ctx.font = "bold 15px Courier New";
    ctx.fillText(levelName, 42, 66);

    ctx.fillStyle = "#777";
    ctx.font = "10px Courier New";
    ctx.fillText("CURRENT OBJECTIVE", 404, 45);
    ctx.fillStyle = "#c8c5bf";
    ctx.font = "bold 12px Courier New";
    ctx.fillText(objective, 404, 67);
    ctx.fillStyle = "#6f9e91";
    ctx.font = "9px Courier New";
    ctx.fillText(resourceSummary, 404, 82);

    ctx.textAlign = "right";
    ctx.fillStyle = "#777";
    ctx.font = "10px Courier New";
    ctx.fillText("SCORE", WIDTH - 42, 45);
    ctx.fillStyle = "#d3b86f";
    ctx.font = "bold 18px Courier New";
    ctx.fillText(String(Math.floor(this.score)).padStart(6, "0"), WIDTH - 42, 69);

    ctx.textAlign = "left";
    ctx.fillStyle = "#777";
    ctx.font = "10px Courier New";
    ctx.fillText("MISSION", 42, 108);
    ctx.fillStyle = "#aaa";
    ctx.font = "11px Courier New";
    ctx.fillText(LEVEL.objective, 42, 125);

    const stateLabels = {
      idle: "IDLE",
      patrol: "PATROL",
      investigate: "INVESTIGATING",
      search: "SEARCHING",
      return: "RETURNING",
    };
    const highestAwareness = Math.max(
      ...this.enemies.map((enemy) => enemy.awareness),
    );
    const mostAwareEnemy =
      this.enemies.find((enemy) => enemy.awareness === highestAwareness) ||
      this.enemy;
    ctx.fillStyle = mostAwareEnemy.state === "investigate" ||
      mostAwareEnemy.state === "search"
      ? "#aa2929"
      : "#777";
    ctx.fillText(
      `ENEMY: ${stateLabels[mostAwareEnemy.state] || "UNKNOWN"}`,
      404,
      125,
    );

    if (this.messageTimer > 0) {
      ctx.textAlign = "center";
      ctx.fillStyle = "#d5d5d5";
      ctx.font = "bold 16px Courier New";
      ctx.fillText(this.message, WIDTH / 2, 89);
    }

    if (this.timeRemaining !== null) {
      const totalSeconds = Math.ceil(this.timeRemaining);
      const minutes = Math.floor(totalSeconds / 60);
      const seconds = totalSeconds % 60;
      ctx.textAlign = "right";
      ctx.fillStyle = totalSeconds <= 15 ? "#b43131" : "#c1aa72";
      ctx.font = "bold 19px Courier New";
      ctx.fillText(
        `TIME  ${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`,
        WIDTH - 42,
        82,
      );
    }

    this.renderNoiseMeter();
    this.renderAwarenessIndicator();
    this.renderStaminaMeter();
    this.renderHealthMeter();
  }

  renderNoiseMeter() {
    const noise = this.player.noiseLevel;
    const mode =
      `${this.player.movementMode.toUpperCase()} / ${this.player.surfaceType.toUpperCase()}`;
    const status = noise < 25 ? "QUIET" : noise < 55 ? "AUDIBLE" : "LOUD";
    const meterX = 24;
    const meterY = 146;
    const meterWidth = 210;
    const meterHeight = 28;

    ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
    ctx.fillRect(meterX, meterY, meterWidth, meterHeight);
    ctx.textAlign = "left";
    ctx.fillStyle = "#777";
    ctx.font = "10px Courier New";
    ctx.fillText(`NOISE  ${mode}`, meterX + 10, meterY + 11);

    const barX = meterX + 82;
    const barY = meterY + 7;
    const barWidth = meterWidth - 92;
    const barHeight = 9;
    ctx.fillStyle = "#202020";
    ctx.fillRect(barX, barY, barWidth, barHeight);

    const fillWidth = (barWidth * noise) / 100;
    ctx.fillStyle =
      noise < 25 ? "#698c72" : noise < 55 ? "#b7a05d" : "#9d3030";
    ctx.fillRect(barX, barY, fillWidth, barHeight);
    ctx.strokeStyle = "#444";
    ctx.strokeRect(barX, barY, barWidth, barHeight);

    ctx.fillStyle = "#777";
    ctx.font = "9px Courier New";
    ctx.textAlign = "right";
    ctx.fillText(
      `${status} ${Math.round(noise)}%`,
      meterX + meterWidth - 10,
      meterY + 22,
    );
  }

  renderAwarenessIndicator() {
    const awareness = Math.max(
      ...this.enemies.map((enemy) => enemy.awareness * 100),
    );
    const meterX = 24;
    const meterY = 178;
    const meterWidth = 210;
    const meterHeight = 26;

    ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
    ctx.fillRect(meterX, meterY, meterWidth, meterHeight);
    ctx.textAlign = "left";
    ctx.fillStyle = "#777";
    ctx.font = "10px Courier New";
    ctx.fillText("AWARENESS", meterX + 10, meterY + 11);

    const barX = meterX + 82;
    const barY = meterY + 7;
    const barWidth = meterWidth - 92;
    const barHeight = 9;
    ctx.fillStyle = "#202020";
    ctx.fillRect(barX, barY, barWidth, barHeight);
    ctx.fillStyle =
      awareness < 35 ? "#698c72" : awareness < 65 ? "#b7a05d" : "#9d3030";
    ctx.fillRect(barX, barY, (barWidth * awareness) / 100, barHeight);
    ctx.strokeStyle = "#444";
    ctx.strokeRect(barX, barY, barWidth, barHeight);

    ctx.fillStyle = "#777";
    ctx.font = "9px Courier New";
    ctx.textAlign = "right";
    ctx.fillText(`${Math.round(awareness)}%`, meterX + meterWidth - 10, meterY + 22);
  }

  renderStaminaMeter() {
    const stamina = this.player.stamina;
    const meterX = 24;
    const meterY = 210;
    const meterWidth = 210;
    const meterHeight = 26;

    const isLow = stamina <= 25;
    const pulse = isLow && Math.sin(this.gameplayVisualTime * 9) > 0;
    ctx.fillStyle = pulse ? "rgba(90, 20, 20, 0.88)" : "rgba(0, 0, 0, 0.72)";
    ctx.fillRect(meterX, meterY, meterWidth, meterHeight);
    ctx.textAlign = "left";
    ctx.fillStyle = "#777";
    ctx.font = "10px Courier New";
    ctx.fillText("STAMINA", meterX + 10, meterY + 11);

    const barX = meterX + 82;
    const barY = meterY + 7;
    const barWidth = meterWidth - 92;
    const barHeight = 9;
    ctx.fillStyle = "#202020";
    ctx.fillRect(barX, barY, barWidth, barHeight);
    ctx.fillStyle =
      stamina > 55 ? "#698c72" : stamina > 25 ? "#b7a05d" : "#d54545";
    ctx.fillRect(
      barX,
      barY,
      (barWidth * stamina) / this.player.maxStamina,
      barHeight,
    );
    ctx.strokeStyle = isLow ? (pulse ? "#ef5454" : "#9d3030") : "#444";
    ctx.lineWidth = isLow ? 2 : 1;
    ctx.strokeRect(barX, barY, barWidth, barHeight);
    ctx.lineWidth = 1;

    ctx.fillStyle = "#777";
    ctx.font = "9px Courier New";
    ctx.textAlign = "right";
    ctx.fillText(
      `${Math.round(stamina)}%`,
      meterX + meterWidth - 10,
      meterY + 22,
    );
    if (isLow) {
      ctx.fillStyle = pulse ? "#ff7777" : "#bb4a4a";
      ctx.font = "bold 9px Courier New";
      ctx.fillText("LOW", meterX + 10, meterY + 22);
    }
  }

  renderHealthMeter() {
    const health = this.player.health;
    const meterX = 24;
    const meterY = 242;
    const meterWidth = 210;
    const meterHeight = 26;

    const isLow = health <= 25;
    const pulse = isLow && Math.sin(this.gameplayVisualTime * 9) > 0;
    ctx.fillStyle = pulse ? "rgba(90, 20, 20, 0.88)" : "rgba(0, 0, 0, 0.72)";
    ctx.fillRect(meterX, meterY, meterWidth, meterHeight);
    ctx.textAlign = "left";
    ctx.fillStyle = "#777";
    ctx.font = "10px Courier New";
    ctx.fillText("HEALTH", meterX + 10, meterY + 11);

    const barX = meterX + 82;
    const barY = meterY + 7;
    const barWidth = meterWidth - 92;
    const barHeight = 9;
    ctx.fillStyle = "#202020";
    ctx.fillRect(barX, barY, barWidth, barHeight);
    ctx.fillStyle =
      health > 55 ? "#698c72" : health > 25 ? "#b7a05d" : "#d54545";
    ctx.fillRect(
      barX,
      barY,
      (barWidth * health) / this.player.maxHealth,
      barHeight,
    );
    ctx.strokeStyle = isLow ? (pulse ? "#ef5454" : "#9d3030") : "#444";
    ctx.lineWidth = isLow ? 2 : 1;
    ctx.strokeRect(barX, barY, barWidth, barHeight);
    ctx.lineWidth = 1;

    ctx.fillStyle = "#777";
    ctx.font = "9px Courier New";
    ctx.textAlign = "right";
    ctx.fillText(
      `${Math.round(health)}%`,
      meterX + meterWidth - 10,
      meterY + 22,
    );
    if (isLow) {
      ctx.fillStyle = pulse ? "#ff7777" : "#bb4a4a";
      ctx.font = "bold 9px Courier New";
      ctx.fillText("LOW", meterX + 10, meterY + 22);
    }
  }

  renderLevelComplete(subtitle) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.86)";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.textAlign = "center";
    ctx.fillStyle = "#9a3434";
    ctx.font = "bold 38px Courier New";
    ctx.fillText(
      `${this.levelManager.activeConfig.name} CLEARED`,
      WIDTH / 2,
      172,
    );
    ctx.fillStyle = "#777";
    ctx.font = "13px Courier New";
    ctx.fillText(subtitle, WIDTH / 2, 205);

    this.renderScoreBreakdown(WIDTH / 2, 270);
  }

  renderScoreBreakdown(centerX, startY) {
    if (!this.scoreBreakdown) return;
    const breakdown = this.scoreBreakdown;
    const rows = [
      ["QUIET MOVEMENT", breakdown.quietMovement],
      ["LEVEL COMPLETION", breakdown.completionBonus],
      ["TIME BONUS", breakdown.timeBonus],
      ["QUIET BONUS", breakdown.quietBonus],
    ];

    ctx.fillStyle = "rgba(12, 12, 12, 0.92)";
    ctx.fillRect(centerX - 190, startY - 30, 380, 205);
    ctx.strokeStyle = "#3c3030";
    ctx.strokeRect(centerX - 190, startY - 30, 380, 205);
    ctx.textAlign = "left";
    ctx.font = "12px Courier New";
    rows.forEach(([label, value], index) => {
      const y = startY + index * 32;
      ctx.fillStyle = "#8e8a84";
      ctx.fillText(label, centerX - 165, y);
      ctx.textAlign = "right";
      ctx.fillStyle = "#c9c5bd";
      ctx.fillText(String(value).padStart(6, "0"), centerX + 165, y);
      ctx.textAlign = "left";
    });
    ctx.fillStyle = "#6a2525";
    ctx.fillRect(centerX - 165, startY + 135, 330, 2);
    ctx.fillStyle = "#d3b86f";
    ctx.font = "bold 18px Courier New";
    ctx.fillText("FINAL SCORE", centerX - 165, startY + 168);
    ctx.textAlign = "right";
    ctx.fillText(String(this.finalScore).padStart(6, "0"), centerX + 165, startY + 168);
  }

  renderOverlay(title, subtitle) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.78)";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.textAlign = "center";
    ctx.fillStyle = "#a02020";
    ctx.font = "bold 42px Courier New";
    ctx.fillText(title, WIDTH / 2, HEIGHT / 2 - 20);
    ctx.fillStyle = "#aaa";
    ctx.font = "15px Courier New";
    ctx.fillText(subtitle, WIDTH / 2, HEIGHT / 2 + 24);
  }
}

const game = new Game();
