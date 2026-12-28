<script setup>
/**
 * ChristmasEffects — เอฟเฟกต์ธีมคริสต์มาส/ปีใหม่ชั่วคราว (26 ธ.ค. 69 – 4 ม.ค. 70)
 *
 *   · หน้าเข้าสู่ระบบ (loginOpen): หิมะตกต่อเนื่องเบา ๆ + ซานตาบินผ่านแถบด้านบน
 *   · หลังเข้าสู่ระบบ: หิมะตกต่อเนื่องตลอด (บางกว่าหน้า login — ผู้ใช้สั่ง 26 ธ.ค. 2569),
 *     ซานตาบินผ่านช่องว่างใต้แถบบนเป็นครั้งคราว, กล่องของขวัญมุมล่างขวา
 *
 * ทุก layer เป็น pointer-events: none และไม่บังการคลิก/พิมพ์
 * หลัง 4 ม.ค. 2570 23:59:59 ธีมจะปิดเองอัตโนมัติ (christmasActive = false)
 */
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { session } from '../stores/session.js';
import { useAuthStore } from '../stores/auth.js';
import { useChristmasTheme } from '../lib/use-christmas-theme.js';
// รูปซานตาคลอส + กวาง 2 ตัว + เลื่อน + ดาวหาง (ผู้ใช้ให้รูปมา 28 ธ.ค. 2569 · พลิกซ้าย-ขวาให้กวางหันขวา)
import santaSleighUrl from '../assets/xmas-santa-sleigh.png';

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

/*
 * ดาวระยิบระยับเป็นทางยาวด้านหลังรูปซานต้า (ผู้ใช้สั่ง 28 ธ.ค. 2569 · ดูตัวอย่างก่อนแล้วอนุมัติ)
 *   x = 0% (ท้ายทางไกลสุด) → 100% (ใกล้ตัวเลื่อน) · y = 0% (บน) → 100% (ล่าง)
 *   อยู่ภายใน div เดียวกับรูป (.xmas-santa-flight) → เคลื่อนที่ตามรูปอัตโนมัติ
 *   แต่ละดวงกระพริบคนละจังหวะ (duration 1.4–2.6s · delay ต่างกัน) ด้วย @keyframes xmasStarTwinkle
 */
const trailStars = [
  { x: 91, y: 56, s: 12, d: 1.5, dl: 0.2, ch: '✦', c: '#fef08a' },
  { x: 84, y: 34, s: 9, d: 1.9, dl: 0.8, ch: '✧', c: '#ffffff' },
  { x: 81, y: 68, s: 14, d: 1.6, dl: 0.4, ch: '✦', c: '#fde047' },
  { x: 74, y: 48, s: 8, d: 2.1, dl: 1.1, ch: '✦', c: '#fff7c2' },
  { x: 69, y: 28, s: 11, d: 1.7, dl: 0.0, ch: '★', c: '#fde047' },
  { x: 65, y: 72, s: 10, d: 1.8, dl: 0.6, ch: '✧', c: '#ffffff' },
  { x: 59, y: 49, s: 15, d: 1.4, dl: 0.9, ch: '✦', c: '#fde047' },
  { x: 54, y: 30, s: 8, d: 2.2, dl: 0.3, ch: '✦', c: '#fef08a' },
  { x: 49, y: 67, s: 9, d: 2.0, dl: 1.3, ch: '★', c: '#fde047' },
  { x: 44, y: 44, s: 12, d: 1.6, dl: 0.5, ch: '✦', c: '#fff7c2' },
  { x: 39, y: 76, s: 7, d: 2.3, dl: 0.1, ch: '✧', c: '#ffffff' },
  { x: 35, y: 33, s: 10, d: 1.8, dl: 1.0, ch: '✦', c: '#fde047' },
  { x: 29, y: 58, s: 9, d: 2.0, dl: 0.7, ch: '★', c: '#fef08a' },
  { x: 24, y: 40, s: 7, d: 2.4, dl: 1.5, ch: '✦', c: '#ffffff' },
  { x: 19, y: 70, s: 8, d: 2.1, dl: 0.2, ch: '✦', c: '#fde047' },
  { x: 14, y: 50, s: 6, d: 2.5, dl: 1.2, ch: '✧', c: '#fff7c2' },
  { x: 9, y: 63, s: 7, d: 2.2, dl: 0.9, ch: '✦', c: '#fde047' },
  { x: 4, y: 46, s: 5, d: 2.6, dl: 0.4, ch: '✧', c: '#ffffff' },
];

/* ---------- หิมะ ---------- */
let ctx = null;
let flakes = [];
let rafId = null;
let lastT = 0;
let snowTarget = 0;
let snowStrength = 0;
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

function configureSnow() {
  // หิมะตกต่อเนื่องตลอดทั้งช่วงธีม Christmas — ไม่มีช่วงหยุด (ผู้ใช้สั่ง 26 ธ.ค. 2569)
  if (mode.value === 'login') {
    snowTarget = reduceMotion ? 0.55 : 0.85;
  } else if (mode.value === 'app') {
    snowTarget = reduceMotion ? 0.35 : 0.5;
  } else {
    snowTarget = 0;
  }
}

/* ---------- ซานต้าบิน ---------- */
/*
 * จังหวะการบิน (ผู้ใช้สั่ง 28 ธ.ค. 2569):
 *   · ครั้งแรกหลังเข้าโหมด: หน้า login 9 วิ · หลัง login 11 วิ (เหมือนเดิม)
 *   · เมื่อบินครบรอบ (animation จบจริงตาม duration 11 วิ / 10 วิ) → รอ 10 วินาที แล้วเริ่มรอบใหม่ทันที
 *     (เดิมใช้ setInterval 23/38 วิ ทำให้หลังบินจบต้องรอนานถึง 12/28 วิ)
 *   ใช้ recursive timeout ต่อจาก anim.finished แทน setInterval · มี token กัน callback เก่าทำงานหลังเปลี่ยนโหมด/ปิดธีม
 */
const NEXT_ROUND_DELAY_MS = 10000;
let santaTimer = null;
let santaToken = 0;
let santaAnim = null;

function clearSantaTimer() {
  if (santaTimer) {
    clearTimeout(santaTimer);
    santaTimer = null;
  }
}

function stopSanta() {
  santaToken += 1;
  clearSantaTimer();
  if (santaAnim) {
    const old = santaAnim;
    santaAnim = null;
    try { old.cancel(); } catch (e) { /* ignore */ }
  }
}

function waitThenLaunch(delay, token) {
  clearSantaTimer();
  santaTimer = setTimeout(() => {
    santaTimer = null;
    if (token !== santaToken) return;
    if (!christmasActive.value || mode.value === 'off' || reduceMotion) return;
    if (document.hidden) {
      // แท็บถูกซ่อนอยู่ → เลื่อนรอบใหม่ออกไปอีก 10 วินาที (ไม่ให้ซานต้า "บินเงียบ ๆ" ตอนมองไม่เห็น)
      waitThenLaunch(NEXT_ROUND_DELAY_MS, token);
      return;
    }
    launchSanta(token);
  }, delay);
}

function launchSanta(token) {
  const el = santaEl.value;
  if (!el || !christmasActive.value || mode.value === 'off' || reduceMotion) return;
  const myToken = typeof token === 'number' ? token : santaToken;
  const isApp = mode.value === 'app';
  const startY = isApp ? 72 + Math.random() * 10 : 64 + Math.random() * 24;
  const endY = startY - (isApp ? 14 : 22);
  if (santaAnim) {
    const old = santaAnim;
    santaAnim = null;
    try { old.cancel(); } catch (e) { /* ignore */ }
  }
  const anim = el.animate(
    [
      { transform: `translate(${-22}vw, ${startY}px) scale(${isApp ? 0.82 : 1})`, opacity: 0 },
      { opacity: 1, offset: 0.12 },
      { opacity: 1, offset: 0.86 },
      { transform: `translate(${118}vw, ${endY}px) scale(${isApp ? 0.82 : 1})`, opacity: 0 },
    ],
    // รูปใหญ่ขึ้น + เลื่อนช้าลง (ผู้ใช้สั่ง 28 ธ.ค. 2569): หลัง login 10 วิ · หน้า login 11 วิ
    { duration: isApp ? 10000 : 11000, easing: 'linear' },
  );
  santaAnim = anim;
  // เมื่อรอบนี้บินจบ → รอ 10 วินาที แล้วเริ่มรอบใหม่
  anim.finished.then(() => {
    if (myToken !== santaToken || santaAnim !== anim) return;
    santaAnim = null;
    waitThenLaunch(NEXT_ROUND_DELAY_MS, myToken);
  }).catch(() => {});
}

function scheduleSanta() {
  stopSanta();
  if (mode.value === 'off' || reduceMotion) return;
  const token = santaToken;
  const isApp = mode.value === 'app';
  waitThenLaunch(isApp ? 11000 : 9000, token);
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
  stopSanta();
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
      <div class="xmas-star-trail" aria-hidden="true">
        <span
          v-for="(st, i) in trailStars"
          :key="i"
          class="trail-star"
          :style="{
            left: st.x + '%',
            top: st.y + '%',
            fontSize: st.s + 'px',
            color: st.c,
            animationDuration: st.d + 's',
            animationDelay: '-' + st.dl + 's',
          }"
        >{{ st.ch }}</span>
      </div>
      <img class="xmas-santa-img" :src="santaSleighUrl" alt="" draggable="false" />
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
  line-height: 1;
  filter: drop-shadow(0 6px 8px rgba(0, 0, 0, 0.25));
  will-change: transform, opacity;
}
/* หน้า login: บินเหนือฉากหลัง (z 190) และหิมะ (z 195) แต่ใต้ modal backdrop (z 200) */
.xmas-santa-flight.xmas-santa-login { z-index: 196; }
.xmas-santa-flight.xmas-santa-idle { display: none; }
/*
 * รูปซานต้า+กวาง+เลื่อน (PNG โปร่งใส 640×265) — กำหนดความสูงคุมขนาดทั้งภาพ
 *   หน้า login ใหญ่ 84px · หลัง login เล็กลง 64px (และถูก scale 0.82 ตอนบินอีกชั้น)
 *   scaleX(-1) = กลับด้านรูปซ้าย-ขวา (ต้นฉบับกวางอยู่ซ้ายหันซ้าย → หันขวา)
 *   วางบน <img> ด้านใน ส่วนการเคลื่อนที่ translate อยู่ที่ div ด้านนอก จึงไม่ตีกัน
 *   (ผู้ใช้สั่ง 28 ธ.ค. 2569: รูปใหญ่ขึ้น + เลื่อนช้าลง)
 */
.xmas-santa-img {
  display: block;
  height: 84px;
  width: auto;
  max-width: none;
  transform: scaleX(-1);
  pointer-events: none;
  user-select: none;
  -webkit-user-drag: none;
}
.xmas-santa-flight.xmas-santa-app .xmas-santa-img { height: 64px; }

/* ดาวระยิบระยับเป็นทางยาวด้านหลังรูป (เคลื่อนตามรูปเพราะอยู่ใน .xmas-santa-flight เดียวกัน) */
.xmas-star-trail {
  position: absolute;
  top: 0;
  bottom: 0;
  right: 100%;
  width: 320px;
  pointer-events: none;
}
.xmas-santa-flight.xmas-santa-app .xmas-star-trail { width: 240px; }
.trail-star {
  position: absolute;
  line-height: 1;
  opacity: 0;
  transform: translate(-50%, -50%);
  text-shadow: 0 0 6px rgba(253, 224, 71, 0.95), 0 0 14px rgba(250, 204, 21, 0.65);
  animation-name: xmasStarTwinkle;
  animation-timing-function: ease-in-out;
  animation-iteration-count: infinite;
  will-change: transform, opacity;
}
@keyframes xmasStarTwinkle {
  0%, 100% { opacity: 0.12; transform: translate(-50%, -50%) scale(0.55) rotate(0deg); }
  50% { opacity: 1; transform: translate(-50%, -50%) scale(1.2) rotate(25deg); }
}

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
  .xmas-santa-flight.xmas-santa-app .xmas-santa-img { height: 52px; }
}
@media (prefers-reduced-motion: reduce) {
  .xmas-santa-flight { display: none !important; }
}
</style>
