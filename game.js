"use strict";

const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

const WIDTH = canvas.width;
const HEIGHT = canvas.height;
const TAU = Math.PI * 2;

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
  }

  unlock() {
    if (!this.context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) this.context = new AudioContext();
    }
    if (this.context?.state === "suspended") this.context.resume();
  }

  tone(frequency, duration, volume = 0.05, type = "sine") {
    if (!this.context) return;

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
    gain.connect(this.context.destination);
    oscillator.start();
    oscillator.stop(this.context.currentTime + duration);
  }

  alert() {
    this.tone(76, 0.35, 0.09, "sawtooth");
  }

  collect() {
    this.tone(440, 0.09, 0.04);
    window.setTimeout(() => this.tone(660, 0.12, 0.04), 90);
  }
}

const LEVEL = {
  walls: [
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
  ],
  objects: [
    { x: 82, y: 88, type: "key", label: "KEY 01" },
    { x: 422, y: 440, type: "key", label: "KEY 02" },
    { x: 840, y: 290, type: "key", label: "KEY 03" },
  ],
  exit: { x: 864, y: 454, w: 52, h: 54 },
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const circleRectOverlap = (circle, rect) => {
  const nearestX = clamp(circle.x, rect.x, rect.x + rect.w);
  const nearestY = clamp(circle.y, rect.y, rect.y + rect.h);
  return (
    (circle.x - nearestX) ** 2 + (circle.y - nearestY) ** 2 <
    circle.radius ** 2
  );
};

class Player {
  constructor(x, y) {
    this.x = x;
    this.y = y;
    this.radius = 11;
    this.speed = 150;
    this.sprintSpeed = 230;
    this.angle = 0;
    this.noise = 0;
    this.keys = 0;
  }

  update(dt, input) {
    let dx = 0;
    let dy = 0;
    if (input.isDown("w", "W", "ArrowUp")) dy -= 1;
    if (input.isDown("s", "S", "ArrowDown")) dy += 1;
    if (input.isDown("a", "A", "ArrowLeft")) dx -= 1;
    if (input.isDown("d", "D", "ArrowRight")) dx += 1;

    const moving = dx !== 0 || dy !== 0;
    if (moving) {
      const length = Math.hypot(dx, dy);
      dx /= length;
      dy /= length;
      const sprinting = input.isDown("Shift");
      const speed = sprinting ? this.sprintSpeed : this.speed;
      this.x += dx * speed * dt;
      resolveWallCollision(this, "x");
      this.y += dy * speed * dt;
      resolveWallCollision(this, "y");
      this.angle = Math.atan2(dy, dx);
      this.noise = sprinting ? 1 : 0.45;
    } else {
      this.noise = 0;
    }
  }
}

class Enemy {
  constructor(points) {
    this.points = points;
    this.pointIndex = 0;
    this.x = points[0].x;
    this.y = points[0].y;
    this.radius = 14;
    this.angle = 0;
    this.state = "patrol";
    this.speed = 68;
    this.alertTimer = 0;
    this.lastSeen = { x: this.x, y: this.y };
  }

  update(dt, player) {
    const playerDistance = distance(this, player);
    const visible = canSee(this, player);
    const heard = player.noise > 0 && playerDistance < 145 * player.noise;

    if (visible || heard) {
      this.state = "chase";
      this.alertTimer = 3.5;
      this.lastSeen.x = player.x;
      this.lastSeen.y = player.y;
    } else if (this.state === "chase") {
      this.alertTimer -= dt;
      if (this.alertTimer <= 0) this.state = "patrol";
    }

    if (this.state === "chase") {
      this.moveToward(this.lastSeen.x, this.lastSeen.y, dt, 112);
      if (distance(this, player) < this.radius + player.radius + 3) {
        game.caught();
      }
    } else {
      const target = this.points[this.pointIndex];
      this.moveToward(target.x, target.y, dt, this.speed);
      if (distance(this, target) < 12) {
        this.pointIndex = (this.pointIndex + 1) % this.points.length;
      }
    }
  }

  moveToward(targetX, targetY, dt, speed) {
    const dx = targetX - this.x;
    const dy = targetY - this.y;
    const length = Math.hypot(dx, dy);
    if (length < 1) return;
    this.angle = Math.atan2(dy, dx);
    this.x += (dx / length) * speed * dt;
    resolveWallCollision(this, "x");
    this.y += (dy / length) * speed * dt;
    resolveWallCollision(this, "y");
  }
}

function resolveWallCollision(entity, axis) {
  for (const wall of LEVEL.walls) {
    if (circleRectOverlap(entity, wall)) {
      if (axis === "x") {
        if (entity.x < wall.x + wall.w / 2) {
          entity.x = wall.x - entity.radius;
        } else {
          entity.x = wall.x + wall.w + entity.radius;
        }
      } else if (entity.y < wall.y + wall.h / 2) {
        entity.y = wall.y - entity.radius;
      } else {
        entity.y = wall.y + wall.h + entity.radius;
      }
    }
  }
}

function canSee(enemy, player) {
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
    this.state = "title";
    this.lastTime = performance.now();
    this.reset();
    requestAnimationFrame((time) => this.loop(time));
  }

  reset() {
    this.player = new Player(76, 290);
    this.enemy = new Enemy([
      { x: 680, y: 74 },
      { x: 890, y: 74 },
      { x: 890, y: 360 },
      { x: 690, y: 360 },
    ]);
    this.objects = LEVEL.objects.map((object) => ({ ...object, collected: false }));
    this.collected = 0;
    this.message = "";
    this.messageTimer = 0;
    this.flash = 0;
  }

  loop(time) {
    const dt = Math.min((time - this.lastTime) / 1000, 0.05);
    this.lastTime = time;
    this.update(dt);
    this.render();
    this.input.endFrame();
    requestAnimationFrame((nextTime) => this.loop(nextTime));
  }

  update(dt) {
    if (this.input.wasPressed("Enter", " ")) {
      if (this.state === "title" || this.state === "won" || this.state === "lost") {
        this.audio.unlock();
        this.reset();
        this.state = "playing";
      }
    }

    if (this.input.wasPressed("Escape") && this.state !== "title") {
      this.state = this.state === "paused" ? "playing" : "paused";
    }

    if (this.input.wasPressed("r", "R") && this.state !== "title") {
      this.reset();
      this.state = "playing";
    }

    if (this.state !== "playing") return;

    this.player.update(dt, this.input);
    this.enemy.update(dt, this.player);
    this.updateObjects();
    this.messageTimer = Math.max(0, this.messageTimer - dt);
    this.flash = Math.max(0, this.flash - dt);

    if (this.input.wasPressed("e", "E")) {
      this.interact();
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

    const exit = LEVEL.exit;
    if (
      this.collected === this.objects.length &&
      this.player.x > exit.x &&
      this.player.x < exit.x + exit.w &&
      this.player.y > exit.y &&
      this.player.y < exit.y + exit.h
    ) {
      this.state = "won";
      this.audio.tone(220, 0.6, 0.06, "triangle");
    }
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
    if (this.state !== "playing") return;
    this.state = "lost";
    this.flash = 1;
    this.audio.alert();
  }

  render() {
    ctx.fillStyle = "#050505";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    if (this.state === "title") {
      this.renderTitle();
      return;
    }

    this.renderLevel();
    this.renderHUD();

    if (this.state === "paused") this.renderOverlay("PAUSED", "ESC TO RESUME");
    if (this.state === "lost") this.renderOverlay("YOU WERE FOUND", "ENTER / R TO RESTART");
    if (this.state === "won") this.renderOverlay("ROOM 0234 CLEARED", "ENTER / R TO PLAY AGAIN");

    if (this.flash > 0) {
      ctx.fillStyle = `rgba(150, 0, 0, ${this.flash * 0.45})`;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
  }

  renderTitle() {
    ctx.fillStyle = "#090909";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = "#121212";
    for (let i = 0; i < 70; i++) {
      ctx.fillRect(
        (i * 137) % WIDTH,
        (i * 83) % HEIGHT,
        1 + (i % 3),
        1 + (i % 2),
      );
    }

    ctx.textAlign = "center";
    ctx.fillStyle = "#7b1111";
    ctx.font = "bold 38px Courier New";
    ctx.fillText("0234:", WIDTH / 2, 206);
    ctx.fillStyle = "#d5d5d5";
    ctx.font = "bold 62px Courier New";
    ctx.fillText("SILENT ROOM", WIDTH / 2, 270);
    ctx.fillStyle = "#777";
    ctx.font = "16px Courier New";
    ctx.fillText("COLLECT ALL THREE KEYS. DO NOT LET IT HEAR YOU.", WIDTH / 2, 318);
    ctx.fillStyle = "#aaa";
    ctx.font = "18px Courier New";
    ctx.fillText("PRESS ENTER TO ENTER", WIDTH / 2, 382);
    ctx.fillStyle = "#555";
    ctx.font = "13px Courier New";
    ctx.fillText("WASD / ARROWS  MOVE   SHIFT  SPRINT   E  INTERACT", WIDTH / 2, 434);
  }

  renderLevel() {
    ctx.fillStyle = "#0d0d0d";
    ctx.fillRect(24, 24, WIDTH - 48, HEIGHT - 48);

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
      ctx.fillRect(wall.x, wall.y, wall.w, wall.h);
      ctx.strokeRect(wall.x, wall.y, wall.w, wall.h);
    }

    this.renderExit();
    this.renderObjects();
    this.renderEnemy();
    this.renderPlayer();
  }

  renderExit() {
    const exit = LEVEL.exit;
    ctx.fillStyle = this.collected === this.objects.length ? "#29402e" : "#351515";
    ctx.fillRect(exit.x, exit.y, exit.w, exit.h);
    ctx.strokeStyle = this.collected === this.objects.length ? "#72b17d" : "#7b2727";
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
      ctx.rotate(performance.now() / 900);
      ctx.fillStyle = "#bda557";
      ctx.fillRect(-7, -7, 14, 14);
      ctx.strokeStyle = "#f2dc91";
      ctx.strokeRect(-9, -9, 18, 18);
      ctx.restore();
    }
  }

  renderEnemy() {
    ctx.save();
    ctx.translate(this.enemy.x, this.enemy.y);
    ctx.rotate(this.enemy.angle);

    const gradient = ctx.createRadialGradient(0, 0, 10, 0, 0, 210);
    gradient.addColorStop(0, "rgba(130, 20, 20, 0.12)");
    gradient.addColorStop(1, "rgba(130, 20, 20, 0)");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 210, -0.62, 0.62);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = this.enemy.state === "chase" ? "#a31c1c" : "#5d1515";
    ctx.beginPath();
    ctx.arc(0, 0, this.enemy.radius, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#ddd";
    ctx.fillRect(7, -5, 4, 3);
    ctx.fillRect(7, 2, 4, 3);
    ctx.restore();
  }

  renderPlayer() {
    ctx.save();
    ctx.translate(this.player.x, this.player.y);
    ctx.rotate(this.player.angle);
    ctx.fillStyle = "#bdbdbd";
    ctx.beginPath();
    ctx.arc(0, 0, this.player.radius, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#e8e8e8";
    ctx.fillRect(5, -3, 12, 6);
    ctx.restore();

    if (this.player.noise > 0) {
      ctx.strokeStyle = `rgba(190, 190, 190, ${0.16 * this.player.noise})`;
      ctx.beginPath();
      ctx.arc(this.player.x, this.player.y, 24 + this.player.noise * 24, 0, TAU);
      ctx.stroke();
    }
  }

  renderHUD() {
    ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
    ctx.fillRect(24, 24, 260, 50);
    ctx.fillStyle = "#aaa";
    ctx.font = "13px Courier New";
    ctx.textAlign = "left";
    ctx.fillText(`KEYS: ${this.collected} / ${this.objects.length}`, 42, 55);
    ctx.fillStyle = this.enemy.state === "chase" ? "#aa2929" : "#777";
    ctx.fillText(
      this.enemy.state === "chase" ? "PRESENCE: HUNTING" : "PRESENCE: UNKNOWN",
      130,
      55,
    );

    if (this.messageTimer > 0) {
      ctx.textAlign = "center";
      ctx.fillStyle = "#d5d5d5";
      ctx.font = "bold 16px Courier New";
      ctx.fillText(this.message, WIDTH / 2, 89);
    }

    ctx.textAlign = "right";
    ctx.fillStyle = "#555";
    ctx.font = "12px Courier New";
    ctx.fillText("SHIFT: SPRINT  |  ESC: PAUSE  |  R: RESTART", WIDTH - 42, 55);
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
