<script setup>
/**
 * App — โครงหน้าเว็บทั้งหน้า
 *
 * โครงสร้าง DOM ตรงกับ public/index.html ของระบบเดิมทุกส่วน:
 *   header.topbar > .topbar-inner > .brand + .topbar-right
 *   main#app.app
 *   footer.footer
 *   #modal-root  #toast-root
 *
 * ต่างเพียงว่าส่วนที่ต้อง reactive (สิทธิ์ผู้ใช้, เส้นทาง) ย้ายมาอยู่ใน Vue
 * ส่วนเนื้อหาของแต่ละหน้ายังคงเป็นโค้ดเดิมที่ ViewHost เป็นคนเรียก
 */
import { computed, watch } from 'vue';
import { RouterView } from 'vue-router';
import TopBar from './components/TopBar.vue';
import AuthModals from './components/auth/AuthModals.vue';
import ChristmasEffects from './components/ChristmasEffects.vue';
import ChristmasLoginScene from './components/ChristmasLoginScene.vue';
import { useChristmasTheme } from './lib/use-christmas-theme.js';
import { useAuthStore } from './stores/auth.js';
import { session } from './stores/session.js';

/** โลโก้เสิร์ฟโดย backend (เดิมอ้างเป็น "logo.png" ใน index.html) */
const logoSrc = '/logo.png';

/* ธีมคริสต์มาส/ปีใหม่ชั่วคราว 26 ธ.ค. 69 – 4 ม.ค. 70 (ปิดเองอัตโนมัติหลังวันที่กำหนด) */
const authStore = useAuthStore();
const { christmasActive } = useChristmasTheme();
const loginOpen = computed(() => authStore.loginOpen);
const showTopbarLights = computed(() => christmasActive.value && session.loggedIn);

/* เพิ่มความเข้มพื้นหลังหน้าแอประหว่างช่วงธีมคริสต์มาส (เฉพาะตอนล็อกอินและไม่ได้เปิดหน้าต่าง login) */
watch(
  [christmasActive, () => session.loggedIn, loginOpen],
  ([active, logged, isLoginOpen]) => {
    document.body.classList.toggle('xmas-app-bg', !!(active && logged && !isLoginOpen));
  },
  { immediate: true },
);
</script>

<template>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand" title="กลับหน้าแรก" @click="$router.push('/')">
        <!-- ผูกแบบ dynamic เพื่อไม่ให้ Vite พยายาม bundle ไฟล์นี้
             (logo.png เสิร์ฟโดย backend ที่ /logo.png เหมือนระบบเดิม) -->
        <img class="brand-logo" :src="logoSrc" alt="P2-SMART" />
        <div class="brand-text">
          <div class="brand-title">P2-SMART</div>
          <div class="brand-sub">Online Management System</div>
        </div>

        <!-- ผู้ใช้สั่ง 24 พ.ย. 2569: โลโก้ สพป.แพร่ เขต 2 + ลิงก์เว็บไซต์หลัก
             อยู่ในกลุ่มเดียวกับโลโก้ P2-SMART · กดแล้วเปิดแท็บใหม่ -->
        <a
          id="brand-main-site"
          class="brand-ext"
          href="https://www.phrae2.go.th/"
          target="_blank"
          rel="noopener noreferrer"
          title="เว็บไซต์หลัก สพป.แพร่ เขต 2"
          @click.stop
        >
          <img class="brand-ext-logo" src="/phrae2-logo.png" alt="สพป.แพร่ เขต 2" />
          <span class="brand-ext-text">
            <span class="brand-ext-domain">phrae2.go.th</span>
            <span class="brand-ext-sub">เว็บไซต์หลัก สพป.แพร่ เขต 2</span>
          </span>
        </a>
      </div>
      <div class="topbar-right">
        <TopBar />
      </div>
    </div>
    <div v-if="showTopbarLights" class="xmas-topbar-lights" aria-hidden="true">
      <span
        v-for="i in 36"
        :key="i"
        class="xmas-mini-bulb"
        :class="'c' + (i % 4)"
        :style="{ animationDelay: (i * 0.09) + 's' }"
      ></span>
    </div>
  </header>

  <main id="app" class="app">
    <RouterView />
  </main>

  <footer class="footer">
    สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2 &nbsp;•&nbsp; ระบบริหารจัดการสำนักงานออนไลน์
  </footer>

  <!-- ธีมคริสต์มาส/ปีใหม่ชั่วคราว (26 ธ.ค. 69 – 4 ม.ค. 70) -->
  <ChristmasLoginScene v-if="christmasActive && loginOpen" />
  <ChristmasEffects />

  <!-- จุดวาง modal และ toast ของ UI kit (เหมือนระบบเดิม) -->
  <div id="modal-root"></div>
  <div id="toast-root"></div>

  <!-- หน้าต่างเข้าสู่ระบบ: เข้าสู่ระบบ · ลงทะเบียน · โปรไฟล์ · เลือกสถานศึกษา -->
  <AuthModals />
</template>

<style>
/* ทุกอย่างมาจาก styles/theme.css (style.css ของระบบเดิม)
   ยกเว้นความกว้างแถบบนด้านล่างซึ่ง override ไว้ที่นี่ */

/* ---- ให้แถบบนกว้างเท่าเนื้อหา ----
 *
 * theme.css กำหนด .topbar-inner = 1200px แต่ .app = 1400px
 * แถบบนจึงกว้างแคบกว่าเนื้อหา 200px ทำให้โลโก้ชิดขวากว่ากล่องนาฬิกา
 * และปุ่มฝั่งขวาชิดซ้ายกว่าขอบเนื้อหา ดูไม่เข้ากัน
 *
 * ค่า 1200px เป็นค่าของระบบเดิม (docs/legacy/source-v1/css/style.css:46)
 * แต่ theme.css ห้ามแก้ เพราะ verify-build เทียบ SHA256 กับไฟล์นั้น
 * จึงต้อง override ที่นี่แทน
 *
 * ⚠️ ต้องเขียนเป็น ".topbar .topbar-inner" ไม่ใช่ ".topbar-inner" เดี่ยว ๆ
 * เพราะ theme.css กับไฟล์นี้มี specificity เท่ากัน (0,1,0)
 * ถ้าใช้ชื่อเดียว ผลจะขึ้นกับว่า CSS ไหนโหลดทีหลัง และมันต่างกันระหว่างสองโหมด
 *   dev  : Vite inject ตามลำดับ import ใน main.js
 *          App.vue อยู่บรรทัด 15 แต่ theme.css อยู่บรรทัด 25
 *          → theme.css ทับกลับ ได้ 1200px
 *   build: แยกเป็นไฟล์ CSS คนละไฟล์ <link> theme มาก่อน main
 *          → 1400px ชนะ
 * การเขียน selector 2 ชั้นทำให้ชนะเสมอไม่ว่าโหมดไหน
 * (0,2,0) > (0,1,0)
 */
.topbar .topbar-inner { max-width: 1400px; }

/*
 * โลโก้ สพป.แพร่ เขต 2 + ลิงก์เว็บไซต์หลัก (ผู้ใช้สั่ง 24 พ.ย. 2569)
 *   อยู่ในกลุ่มเดียวกับโลโก้ P2-SMART (หลังข้อความ P2-SMART) มีเส้นคั่นบาง ๆ
 *   กดแล้วเปิดแท็บใหม่ไปที่ https://www.phrae2.go.th/
 */
.brand-ext {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: 4px;
  padding-left: 14px;
  border-left: 1px solid rgba(255, 255, 255, 0.45);
  text-decoration: none;
  color: #fff;
  cursor: pointer;
}
/* ไม่ขีดเส้นใต้ตอนเอาเมาส์วาง (ผู้ใช้สั่ง 24 พ.ย. 2569) */
.brand-ext,
.brand-ext:hover,
.brand-ext:focus,
.brand-ext:hover .brand-ext-domain {
  text-decoration: none;
}
.brand-ext-logo {
  width: 44px;
  height: 44px;
  object-fit: contain;
  background: rgba(255, 255, 255, 0.92);
  border: 1px solid rgba(255, 255, 255, 0.45);
  border-radius: 12px;
  padding: 3px;
  display: block;
}
.brand-ext-text {
  display: flex;
  flex-direction: column;
  /* เว้นช่องว่างระหว่าง "phrae2.go.th" กับบรรทัด "เว็บไซต์หลัก…" (ผู้ใช้สั่ง 24 พ.ย. 2569) */
  gap: 4px;
  line-height: 1.25;
}
.brand-ext-domain { font-size: 15px; font-weight: 800; letter-spacing: 0.2px; }
.brand-ext-sub { font-size: 12px; opacity: 0.9; margin-top: 0; }

/* จอแคบ: ซ่อนบรรทัดรอง เหลือชื่อเว็บไซต์ + โลโก้ */
@media (max-width: 860px) {
  .brand-ext-sub { display: none; }
  .brand-ext-logo { width: 36px; height: 36px; }
  .brand-ext { padding-left: 10px; }
}
@media (max-width: 520px) {
  .brand-ext-text { display: none; }
}

/* จอแคบ: .app ลด padding จาก 20px เหลือ 12px (theme.css:714)
   ต้องลดขอบแถบบนตามด้วย ไม่งั้นแถบบนจะเว้นขอบมากกว่าเนื้อหา 8px ทั้งสองด้าน */
@media (max-width: 640px) {
  .topbar .topbar-inner { padding: 10px 12px; }
}

/* ============================================================
   ธีมคริสต์มาส / ปีใหม่ 2570 ชั่วคราว (26 ธ.ค. 69 – 4 ม.ค. 70)
   ============================================================ */

/* ---------- พื้นหลังหน้าแอปโทนฤดูหนาว (เข้มขึ้นเล็กน้อยระหว่างธีมคริสต์มาส) ---------- */
body.xmas-app-bg {
  background:
    radial-gradient(1200px 520px at 50% -8%, rgba(15, 118, 110, 0.18), transparent 65%),
    linear-gradient(180deg, #d7e8e6 0%, #e2efed 45%, #e9f3f2 100%);
  background-attachment: fixed;
  min-height: 100vh;
}
@media print {
  body.xmas-app-bg { background: #fff; }
}

/* ---------- ไฟกระพริบบนแถบหัวเว็บ (เฉพาะเมื่อเข้าสู่ระบบแล้ว) ---------- */
.topbar .xmas-topbar-lights {
  position: absolute;
  left: 0;
  right: 0;
  bottom: -2px;
  display: flex;
  justify-content: space-around;
  padding: 0 8px;
  pointer-events: none;
  z-index: 2;
}
.xmas-mini-bulb {
  width: 7px;
  height: 9px;
  border-radius: 50%;
  background: #fde047;
  box-shadow: 0 0 8px 2px rgba(253, 224, 71, 0.65);
  animation: xmasMiniBlink 2s infinite;
}
.xmas-mini-bulb.c1 {
  background: #f87171;
  box-shadow: 0 0 8px 2px rgba(248, 113, 113, 0.65);
  animation-delay: 0.3s;
}
.xmas-mini-bulb.c2 {
  background: #4ade80;
  box-shadow: 0 0 8px 2px rgba(74, 222, 128, 0.6);
  animation-delay: 0.6s;
}
.xmas-mini-bulb.c3 {
  background: #7dd3fc;
  box-shadow: 0 0 8px 2px rgba(125, 211, 252, 0.65);
  animation-delay: 0.9s;
}
@keyframes xmasMiniBlink {
  0%, 100% { opacity: 1; filter: brightness(1.05); }
  50% { opacity: 0.38; filter: brightness(0.8); }
}

/* ---------- หน้าเข้าสู่ระบบ: พื้นหลังฉากคริสต์มาส + การ์ดโทนอุ่น ---------- */
.modal-backdrop.xmas-login-backdrop {
  background: transparent;
}
.modal-backdrop.xmas-login-backdrop .modal {
  max-width: 440px;
  background: linear-gradient(180deg, #fffdf8 0%, #fff7e8 100%);
  box-shadow: 0 26px 60px rgba(0, 0, 0, 0.42), 0 0 0 1px rgba(251, 191, 36, 0.28), inset 0 1px 0 #fff;
}
.modal-backdrop.xmas-login-backdrop .modal-head {
  background: transparent;
  border-bottom-color: rgba(214, 201, 174, 0.5);
  border-radius: 16px 16px 0 0;
}
.modal-backdrop.xmas-login-backdrop .modal-foot {
  background: linear-gradient(180deg, #fff7e8, #fff3da);
  border-top-color: rgba(214, 201, 174, 0.5);
  border-radius: 0 0 16px 16px;
}

/* ---------- ข้อความเอฟเฟกต์ต้อนรับปีใหม่ 2570 ---------- */
.ny-greeting {
  position: relative;
  display: block;
  width: fit-content;
  margin: 12px auto 2px;
  text-align: center;
  font-size: 21px;
  font-weight: 800;
  letter-spacing: 0.4px;
  line-height: 1.25;
  background: linear-gradient(90deg, #92400e, #f59e0b, #fde047, #f59e0b, #92400e);
  background-size: 220% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: nyShimmer 3.4s linear infinite, nyGlow 2.4s ease-in-out infinite;
  filter: drop-shadow(0 0 7px rgba(251, 191, 36, 0.35));
}
.ny-greeting::before,
.ny-greeting::after {
  content: "✦";
  display: inline-block;
  font-size: 14px;
  margin: 0 6px;
  color: #f59e0b;
  -webkit-text-fill-color: #f59e0b;
  animation: nyTwinkle 1.7s ease-in-out infinite;
}
.ny-greeting::after { animation-delay: 0.85s; }
@keyframes nyShimmer { to { background-position: 220% 0; } }
@keyframes nyGlow {
  0%, 100% { filter: drop-shadow(0 0 6px rgba(251, 191, 36, 0.35)); }
  50% { filter: drop-shadow(0 0 15px rgba(253, 224, 71, 0.75)); }
}
@keyframes nyTwinkle {
  0%, 100% { opacity: 0.35; transform: scale(0.8) rotate(0deg); }
  50% { opacity: 1; transform: scale(1.2) rotate(25deg); }
}
.ny-greeting.ny-greeting-login {
  font-size: 20px;
  margin: 0 auto 4px;
}
.ny-greeting.ny-greeting-app {
  margin: 8px 0 0;
  text-align: left;
  font-size: 17px;
  background: linear-gradient(90deg, #fde68a, #fbbf24, #fff7cc, #fbbf24, #fde68a);
  background-size: 220% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  filter: drop-shadow(0 0 8px rgba(253, 224, 71, 0.4));
}
.ny-greeting.ny-greeting-app::before,
.ny-greeting.ny-greeting-app::after {
  color: #fde68a;
  -webkit-text-fill-color: #fde68a;
}

@media (prefers-reduced-motion: reduce) {
  .xmas-mini-bulb,
  .ny-greeting,
  .ny-greeting::before,
  .ny-greeting::after { animation: none !important; }
}
</style>
