<script setup>
/**
 * ChristmasEffects — เอฟเฟกต์ธีมคริสต์มาส/ปีใหม่ชั่วคราว (26 ธ.ค. 69 – 4 ม.ค. 70)
 *
 *   · หน้าเข้าสู่ระบบ (loginOpen): หิมะตกต่อเนื่องเบา ๆ + ซานตาบินผ่านแถบด้านบน
 *   · หลังเข้าสู่ระบบ: หิมะตกเป็นช่วง ๆ (9 วินาที แล้วเงียบ ~26–34 วินาที),
 *     ซานตาบินผ่านช่องว่างใต้แถบบนเป็นครั้งคราว, กล่องของขวัญมุมล่างขวา
 *
 * ทุก layer เป็น pointer-events: none และไม่บังการคลิก/พิมพ์
 * หลัง 4 ม.ค. 2570 23:59:59 ธีมจะปิดเองอัตโนมัติ (christmasActive = false)
 */
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { session } from '../stores/session.js';
import { useAuthStore } from '../stores/auth.js';
import { useChristmasTheme } from '../lib/use-christmas-theme.js';

const authStore = useAuthStore();
const { christmasActive } = useChristmasTheme();

const loginOpen = computed(() => authStore.loginOpen);
const loggedIn = computed(() => session.loggedIn);
const mode = computed(() => {
  if (!christmasActive.value) return 'off';
  if (loginOpen.value) return 'login';
  if (loggedIn.value) return 'app';
  return 'off';
});

const canvasEl = ref(null);
const santaEl = ref(null);

/* ---------- หิมะ ---------- */
let ctx = null;
let flakes = [];
let rafId = null;
let lastT = 0;
let snowTarget = 0;
let snowStrength = 0;
let burstTimeout = null;
let nextBurstTimeout = null;
const reduceMotion = (() => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
})();

function resize() {
  const c = canvasEl.value;
  if (!c) return;
  const dpr = window.devicePixelRatio || 1;
  c.width = window.innerWidth * dpr;
  c.height = window.innerHeight * dpr;
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  makeFlakes();
}

function makeFlakes() {
  const n = window.innerWidth < 700 ? 42 : 80;
  flakes = [];
  for (let i = 0; i < n; i++) {
    flakes.push({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      r: 1.2 + Math.random() * 2.8,
      vy: 22 + Math.random() * 46,
      drift: (Math.random() - 0.5) * 24,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.45 + Math.random() * 0.5,
    });
  }
}

function drawSnow(dt) {
  const c = canvasEl.value;
  if (!c || !ctx) return;
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  if (mode.value === 'off' || snowStrength <= 0.01) return;
  const t = performance.now() / 1000;
  ctx.fillStyle = '#fff';
  for (const f of flakes) {
    f.y += f.vy * dt * (0.6 + snowStrength * 0.55);
    f.x += Math.sin(t * 0.8 + f.phase) * f.drift * dt;
    if (f.y > window.innerHeight + 8) {
      f.y = -8;
      f.x = Math.random() * window.innerWidth;
    }
    if (f.x < -10) f.x = window.innerWidth + 10;
    if (f.x > window.innerWidth + 10) f.x = -10;
    ctx.globalAlpha = f.alpha * Math.min(1, snowStrength * 1.15);
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function frame(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000 || 0.016);
  lastT = now;
  if (christmasActive.value) {
    snowStrength += (snowTarget - snowStrength) * Math.min(1, dt * 1.4);
    drawSnow(dt);
  }
  rafId = requestAnimationFrame(frame);
}

function clearBursts() {
  if (burstTimeout) clearTimeout(burstTimeout);
  if (nextBurstTimeout) clearTimeout(nextBurstTimeout);
  burstTimeout = null;
  nextBurstTimeout = null;
}

function scheduleBurst(delay) {
  nextBurstTimeout = setTimeout(() => {
    if (mode.value !== 'app') return;
    snowTarget = reduceMotion ? 0.35 : 0.55;
    burstTimeout = setTimeout(() => {
      if (mode.value === 'app') snowTarget = 0;
    }, 9000);
    scheduleBurst(26000 + Math.random() * 8000);
  }, delay);
}

function configureSnow() {
  clearBursts();
  if (mode.value === 'login') {
    snowTarget = 0.85;
  } else if (mode.value === 'app') {
    snowTarget = 0;
    scheduleBurst(3500);
  } else {
    snowTarget = 0;
  }
}

/* ---------- ซานต้าบิน ---------- */
let santaTimer = null;
let santaFirstTimer = null;
let santaAnim = null;

function launchSanta() {
  const el = santaEl.value;
  if (!el || !christmasActive.value || mode.value === 'off' || reduceMotion) return;
  const isApp = mode.value === 'app';
  const startY = isApp ? 72 + Math.random() * 10 : 64 + Math.random() * 24;
  const endY = startY - (isApp ? 14 : 22);
  if (santaAnim) santaAnim.cancel();
  santaAnim = el.animate(
    [
      { transform: `translate(${-22}vw, ${startY}px) scale(${isApp ? 0.82 : 1})`, opacity: 0 },
      { opacity: 1, offset: 0.12 },
      { opacity: 1, offset: 0.86 },
      { transform: `translate(${118}vw, ${endY}px) scale(${isApp ? 0.82 : 1})`, opacity: 0 },
    ],
    { duration: isApp ? 6500 : 7200, easing: 'linear' },
  );
}

function scheduleSanta() {
  if (santaTimer) clearInterval(santaTimer);
  if (santaFirstTimer) clearTimeout(santaFirstTimer);
  santaTimer = null;
  santaFirstTimer = null;
  if (mode.value === 'off' || reduceMotion) {
    if (santaAnim) santaAnim.cancel();
    return;
  }
  const isApp = mode.value === 'app';
  santaFirstTimer = setTimeout(() => {
    if (!document.hidden) launchSanta();
  }, isApp ? 11000 : 9000);
  santaTimer = setInterval(() => {
    if (!document.hidden) launchSanta();
  }, isApp ? 38000 : 23000);
}

function applyMode() {
  configureSnow();
  scheduleSanta();
}

watch(mode, applyMode);

onMounted(() => {
  const c = canvasEl.value;
  if (c) {
    ctx = c.getContext('2d');
    resize();
  }
  window.addEventListener('resize', resize);
  applyMode();
  rafId = requestAnimationFrame(frame);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', resize);
  if (rafId) cancelAnimationFrame(rafId);
  clearBursts();
  if (santaTimer) clearInterval(santaTimer);
  if (santaFirstTimer) clearTimeout(santaFirstTimer);
  if (santaAnim) santaAnim.cancel();
});
</script>

<template>
  <div v-show="christmasActive" class="xmas-effects-root" aria-hidden="true">
    <canvas
      ref="canvasEl"
      class="xmas-snow-canvas"
      :class="{ 'xmas-snow-login': loginOpen, 'xmas-snow-idle': mode === 'off' }"
    ></canvas>

    <div
      ref="santaEl"
      class="xmas-santa-flight"
      :class="{
        'xmas-santa-app': mode === 'app',
        'xmas-santa-login': mode === 'login',
        'xmas-santa-idle': mode === 'off',
      }"
    >
      <span class="magic">✨</span>🎅<span class="sleigh">🛷</span>🦌🦌<span class="magic">✨</span>
    </div>

    <div v-if="loggedIn && !loginOpen && mode === 'app'" class="xmas-app-gifts">
      <div class="xmas-gift g3"><span class="bow" style="font-size: 13px">🎀</span></div>
      <div class="xmas-gift g2"><span class="bow" style="font-size: 15px">🎀</span></div>
      <div class="xmas-gift g1"><span class="bow">🎀</span></div>
    </div>
  </div>
</template>

<style scoped>
.xmas-effects-root {
  /* ห้ามใส่ position/z-index ที่นี่ — จะสร้าง stacking context ทำให้ z-index ของ canvas/santa (195/55) ถูกจำกัด */
  pointer-events: none;
}

.xmas-snow-canvas {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 40;
}
.xmas-snow-canvas.xmas-snow-login { z-index: 195; }
.xmas-snow-canvas.xmas-snow-idle { display: none; }

.xmas-santa-flight {
  position: fixed;
  left: 0;
  top: 0;
  z-index: 55;
  pointer-events: none;
  opacity: 0;
  white-space: nowrap;
  font-size: 40px;
  line-height: 1;
  filter: drop-shadow(0 6px 8px rgba(0, 0, 0, 0.25));
  text-shadow: 0 0 16px rgba(255, 255, 255, 0.35);
  will-change: transform, opacity;
}
/* หน้า login: บินเหนือฉากหลัง (z 190) และหิมะ (z 195) แต่ใต้ modal backdrop (z 200) */
.xmas-santa-flight.xmas-santa-login { z-index: 196; }
.xmas-santa-flight.xmas-santa-app { font-size: 30px; }
.xmas-santa-flight.xmas-santa-idle { display: none; }
.xmas-santa-flight .magic { font-size: 18px; opacity: 0.9; vertical-align: middle; margin-right: 2px; }
.xmas-santa-flight .sleigh { font-size: 34px; }
.xmas-santa-flight.xmas-santa-app .sleigh { font-size: 26px; }

.xmas-app-gifts {
  position: fixed;
  right: 22px;
  bottom: 16px;
  z-index: 45;
  display: flex;
  align-items: flex-end;
  gap: 5px;
  pointer-events: none;
  opacity: 0.95;
}
.xmas-gift {
  position: relative;
  border-radius: 5px;
  box-shadow: 0 8px 12px rgba(0, 0, 0, 0.25);
}
.xmas-gift::before {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 9px;
  transform: translateX(-50%);
  background: rgba(253, 224, 71, 0.92);
}
.xmas-gift::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 42%;
  height: 9px;
  background: rgba(253, 224, 71, 0.92);
}
.xmas-gift .bow {
  position: absolute;
  top: -11px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 18px;
  line-height: 1;
  z-index: 2;
}
.xmas-gift.g1 { width: 38px; height: 32px; background: #dc2626; }
.xmas-gift.g2 { width: 28px; height: 24px; background: #15803d; }
.xmas-gift.g3 { width: 22px; height: 19px; background: #2563eb; }

@media (max-width: 700px) {
  .xmas-app-gifts { right: 10px; bottom: 8px; transform: scale(0.85); transform-origin: bottom right; }
  .xmas-santa-flight.xmas-santa-app { font-size: 24px; }
}
@media (prefers-reduced-motion: reduce) {
  .xmas-santa-flight { display: none !important; }
}
</style>
