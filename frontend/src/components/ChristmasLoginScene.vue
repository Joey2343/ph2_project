<script setup>
/**
 * ChristmasLoginScene — ฉากหลังธีมคริสต์มาสสำหรับหน้าเข้าสู่ระบบ (ชั่วคราว 26 ธ.ค. 69 – 4 ม.ค. 70)
 *
 * แสดงเฉพาะตอนเปิดหน้าต่างเข้าสู่ระบบและอยู่ในช่วงวันที่กำหนด (ควบคุมจาก App.vue)
 * เป็นฉากพื้นหลังล้วน (pointer-events: none) ไม่บังการพิมพ์/คลิกในฟอร์ม
 */
</script>

<template>
  <div class="xmas-login-scene" aria-hidden="true">
    <div class="light-string">
      <span
        v-for="i in 26"
        :key="i"
        class="bulb"
        :class="'c' + (i % 4)"
        :style="{ animationDelay: (i * 0.12) + 's' }"
      ></span>
    </div>

    <!-- ต้นคริสต์มาส -->
    <div class="tree-wrap left">
      <div class="tree">
        <div class="star">⭐</div>
        <div class="tier t1"></div>
        <div class="tier t2"></div>
        <div class="tier t3"></div>
        <div class="snowcap"></div>
        <div class="trunk"></div>
        <span class="dot" style="top: 74px; left: 42%"></span>
        <span class="dot red" style="top: 104px; left: 58%"></span>
        <span class="dot blue" style="top: 120px; left: 33%"></span>
        <span class="dot" style="top: 152px; left: 60%"></span>
        <span class="dot red" style="top: 176px; left: 38%"></span>
        <span class="dot blue" style="top: 194px; left: 62%"></span>
        <span class="dot" style="top: 138px; left: 48%"></span>
      </div>
    </div>
    <div class="tree-wrap mid">
      <div class="tree">
        <div class="star">⭐</div>
        <div class="tier t1"></div>
        <div class="tier t2"></div>
        <div class="tier t3"></div>
        <div class="snowcap"></div>
        <div class="trunk"></div>
        <span class="dot red" style="top: 108px; left: 52%"></span>
        <span class="dot blue" style="top: 160px; left: 40%"></span>
      </div>
    </div>
    <div class="tree-wrap right">
      <div class="tree">
        <div class="star">⭐</div>
        <div class="tier t1"></div>
        <div class="tier t2"></div>
        <div class="tier t3"></div>
        <div class="snowcap"></div>
        <div class="trunk"></div>
        <span class="dot blue" style="top: 70px; left: 55%"></span>
        <span class="dot" style="top: 118px; left: 35%"></span>
        <span class="dot red" style="top: 156px; left: 61%"></span>
        <span class="dot" style="top: 186px; left: 40%"></span>
      </div>
    </div>

    <!-- กล่องของขวัญ -->
    <div class="gifts left-gifts">
      <div class="gift g1"><span class="bow">🎀</span></div>
      <div class="gift g2"><span class="bow">🎀</span></div>
      <div class="gift g3"><span class="bow">🎀</span></div>
    </div>
    <div class="gifts right-gifts">
      <div class="gift g2"><span class="bow">🎀</span></div>
      <div class="gift g1"><span class="bow">🎀</span></div>
    </div>

    <div class="santa-stand">🎅</div>
    <div class="snow-ground"></div>
  </div>
</template>

<style scoped>
.xmas-login-scene {
  position: fixed;
  inset: 0;
  z-index: 190;
  overflow: hidden;
  pointer-events: none;
  /* เพิ่มความเข้มของพื้นหลังให้ลึก/ชัดขึ้นเล็กน้อย (ผู้ใช้สั่ง 26 ธ.ค. 2569) */
  background:
    radial-gradient(circle at 18% 12%, rgba(255, 255, 255, 0.2) 0 1px, transparent 2px),
    radial-gradient(circle at 72% 8%, rgba(255, 255, 255, 0.18) 0 1px, transparent 2px),
    radial-gradient(circle at 36% 26%, rgba(255, 255, 255, 0.13) 0 1px, transparent 2px),
    radial-gradient(1200px 600px at 50% 110%, #12645c 0%, transparent 60%),
    linear-gradient(160deg, #021a19 0%, #063e3a 46%, #032725 100%);
  box-shadow: inset 0 0 190px 55px rgba(0, 0, 0, 0.36);
}
.xmas-login-scene::before {
  content: "";
  position: absolute;
  inset: 0;
  background: radial-gradient(520px 260px at 78% 2%, rgba(253, 230, 138, 0.2), transparent 70%);
  pointer-events: none;
}
.snow-ground {
  position: absolute;
  left: -5%;
  right: -5%;
  bottom: -30px;
  height: 170px;
  background:
    radial-gradient(120px 60px at 12% 100%, #f8fafc 60%, transparent 62%),
    radial-gradient(180px 80px at 32% 100%, #f1f5f9 60%, transparent 62%),
    radial-gradient(150px 70px at 56% 100%, #f8fafc 60%, transparent 62%),
    radial-gradient(200px 85px at 82% 100%, #f1f5f9 60%, transparent 62%);
  filter: drop-shadow(0 -6px 18px rgba(255, 255, 255, 0.18));
}

/* ไฟกระพริบด้านบน */
.light-string {
  position: absolute;
  top: 10px;
  left: 0;
  right: 0;
  height: 46px;
  z-index: 12;
  display: flex;
  justify-content: space-around;
  align-items: flex-start;
  padding: 0 3vw;
}
.light-string::before {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 6px;
  height: 22px;
  border-bottom: 2px solid rgba(255, 255, 255, 0.28);
  border-radius: 0 0 50% 50% / 0 0 100% 100%;
}
.bulb {
  width: 10px;
  height: 16px;
  border-radius: 50% 50% 50% 50% / 62% 62% 38% 38%;
  background: #fbbf24;
  box-shadow: 0 0 12px 3px rgba(251, 191, 36, 0.75);
  animation: xmasBulbBlink 1.8s ease-in-out infinite;
  position: relative;
  top: 20px;
}
.bulb::before {
  content: "";
  position: absolute;
  top: -5px;
  left: 3px;
  width: 4px;
  height: 5px;
  border-radius: 2px;
  background: #cbd5e1;
}
.bulb.c1 {
  background: #ef4444;
  box-shadow: 0 0 12px 3px rgba(239, 68, 68, 0.75);
  animation-delay: 0.35s;
}
.bulb.c2 {
  background: #22c55e;
  box-shadow: 0 0 12px 3px rgba(34, 197, 94, 0.75);
  animation-delay: 0.7s;
}
.bulb.c3 {
  background: #38bdf8;
  box-shadow: 0 0 12px 3px rgba(56, 189, 248, 0.75);
  animation-delay: 1.05s;
}
@keyframes xmasBulbBlink {
  0%, 100% { opacity: 1; filter: brightness(1.05); }
  50% { opacity: 0.38; filter: brightness(0.8); }
}

/* ต้นคริสต์มาส */
.tree-wrap {
  position: absolute;
  bottom: 72px;
  z-index: 8;
}
.tree-wrap.left {
  left: 5vw;
  transform: scale(1.05);
}
.tree-wrap.mid {
  left: 18vw;
  bottom: 48px;
  transform: scale(0.72);
  opacity: 0.95;
}
.tree-wrap.right {
  right: 5vw;
  bottom: 66px;
  transform: scale(0.95);
}
.tree {
  position: relative;
  width: 150px;
  height: 230px;
  margin: 0 auto;
  filter: drop-shadow(0 10px 12px rgba(0, 0, 0, 0.35));
}
.tree .tier {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  width: 0;
  height: 0;
  border-style: solid;
}
.tree .tier.t1 {
  top: 34px;
  border-width: 0 52px 72px 52px;
  border-color: transparent transparent #166534 transparent;
}
.tree .tier.t2 {
  top: 82px;
  border-width: 0 68px 86px 68px;
  border-color: transparent transparent #15803d transparent;
}
.tree .tier.t3 {
  top: 136px;
  border-width: 0 86px 96px 86px;
  border-color: transparent transparent #166534 transparent;
}
.tree .snowcap {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  width: 62px;
  height: 9px;
  border-radius: 50%;
  background: rgba(248, 250, 252, 0.72);
  top: 154px;
  filter: blur(0.6px);
}
.tree .trunk {
  position: absolute;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 20px;
  height: 26px;
  border-radius: 4px;
  background: #78350f;
}
.tree .star {
  position: absolute;
  top: 2px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 30px;
  line-height: 1;
  filter: drop-shadow(0 0 10px rgba(253, 224, 71, 0.95));
  animation: xmasStarGlow 2.6s ease-in-out infinite;
}
@keyframes xmasStarGlow {
  0%, 100% { opacity: 1; transform: translateX(-50%) scale(1); }
  50% { opacity: 0.72; transform: translateX(-50%) scale(1.08); }
}
.tree .dot {
  position: absolute;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #fde047;
  box-shadow: 0 0 9px 2px rgba(253, 224, 71, 0.8);
  animation: xmasBulbBlink 2.2s infinite;
}
.tree .dot.red {
  background: #ef4444;
  box-shadow: 0 0 9px 2px rgba(239, 68, 68, 0.8);
  animation-delay: 0.5s;
}
.tree .dot.blue {
  background: #38bdf8;
  box-shadow: 0 0 9px 2px rgba(56, 189, 248, 0.8);
  animation-delay: 0.95s;
}

/* กล่องของขวัญ */
.gifts {
  position: absolute;
  bottom: 54px;
  z-index: 9;
  display: flex;
  align-items: flex-end;
  gap: 6px;
}
.left-gifts { left: 7vw; }
.right-gifts { right: 6vw; bottom: 58px; }
.gift {
  position: relative;
  border-radius: 5px;
  box-shadow: 0 8px 12px rgba(0, 0, 0, 0.3);
}
.gift::before {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 11px;
  transform: translateX(-50%);
  background: rgba(253, 224, 71, 0.92);
}
.gift::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 42%;
  height: 11px;
  background: rgba(253, 224, 71, 0.92);
}
.gift .bow {
  position: absolute;
  top: -11px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 18px;
  line-height: 1;
  z-index: 2;
}
.gift.g1 { width: 46px; height: 40px; background: #dc2626; }
.gift.g2 { width: 34px; height: 30px; background: #15803d; }
.gift.g3 { width: 28px; height: 24px; background: #2563eb; }

/* ซานต้ายืนอยู่กับฉาก */
.santa-stand {
  position: absolute;
  bottom: 66px;
  left: 31vw;
  z-index: 10;
  font-size: 86px;
  line-height: 1;
  transform-origin: 50% 100%;
  animation: xmasSantaSway 3.6s ease-in-out infinite;
  filter: drop-shadow(0 10px 10px rgba(0, 0, 0, 0.35));
}
@keyframes xmasSantaSway {
  0%, 100% { transform: rotate(-2.5deg); }
  50% { transform: rotate(2.5deg); }
}

@media (max-width: 900px) {
  .tree-wrap.left { left: 2vw; transform: scale(0.82); }
  .tree-wrap.right { right: 2vw; transform: scale(0.78); }
  .tree-wrap.mid, .santa-stand { display: none; }
  .gifts { transform: scale(0.85); }
  .left-gifts { left: 2vw; }
  .right-gifts { right: 2vw; }
}

@media (prefers-reduced-motion: reduce) {
  .bulb, .tree .dot, .tree .star, .santa-stand { animation: none !important; }
}
</style>
