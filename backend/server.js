'use strict';
/**
 * ระบบศูนย์กลางการบริหารจัดการ สพป.แพร่ เขต 2 — จุดเริ่มต้นเซิร์ฟเวอร์
 *
 * ใช้ MariaDB 11.4 — ต้องตั้ง DATABASE_URL ใน backend/.env ก่อน
 *
 * การเปลี่ยนแปลงจากรุ่นเดิม:
 *   1. เชื่อมต่อฐานข้อมูก่อนเปิดพอร์ต (เดิมทำงานตอน require)
 *   2. ห่อ async route handler ให้ error เข้า error handler
 *   3. เสิร์ฟ frontend ที่ build แล้วจาก ../frontend/dist (ถ้ามี)
 *   4. ย้ายไปใช้ mysql2 ผ่าน db/index.js
 */
require('dotenv').config();
// เวลาท้องถิ่น = ไทย (กันเซิร์ฟเวอร์ที่ตั้งเป็น UTC ทำให้เตือนผิดเวลา)
process.env.TZ = process.env.TZ || 'Asia/Bangkok';

const path = require('path');
const fs = require('fs');
const express = require('express');
const db = require('./db');
const auth = require('./lib/auth');
const security = require('./lib/security');
const { wrapHandler } = require('./lib/async-route');
const clockReminder = require('./lib/clock-reminder');
const clockAutoOut = require('./lib/clock-autoout');

require('./lib/simdate').install(); // นาฬิกาจำลอง (settings: sim_today) — ต้องมาก่อนโค้ดที่ใช้ Date

/*
 * ตาข่ายนิรภัย: error ที่หลุดไม่ได้ไม่ควรทำให้ทั้งเซิร์ฟเวอร์ล่ม
 *
 * เคยเจอจริง — หน้า "หนังสือรับ" ของฝั่งสถานศึกษาใช้คำสั่ง SQL ที่ MariaDB ไม่รู้จัก
 * error ไม่มีใคร catch → unhandled rejection → Node ปิดตัวเอง
 * ผลคือผู้ใช้ทุกคนหลุดจากระบบพร้อมกัน แม้จะเป็นบั๊กของหน้าเดียว
 *
 * การไม่ให้ Node ตาย ไม่ได้แปลว่าปล่อยให้เกิด — ต้อง log ให้เห็นชัด
 */
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
});

const app = express();
app.disable('x-powered-by');
// อยู่หลัง reverse proxy ของ Apache บนโฮสต์จริง → อ่าน IP ผู้ใช้จาก X-Forwarded-For (เฉพาะ loopback)
app.set('trust proxy', 'loopback');
app.use(security.securityHeaders);
app.use(security.sameOriginGuard);
// ใช้ PORT จาก environment ถ้าเป็นตัวเลขที่ถูกต้องเท่านั้น (ค่าเริ่มต้น 3000)
const PORT = Number(process.env.PORT) > 0 ? Number(process.env.PORT) : 3000;

// ── ไฟล์สถานะ ────────────────────────────────────────────────────────────────
// โฟลเดอร์ public/ ของ backend — เหลือแค่ uploads/ (ไฟล์ที่ผู้ใช้อัปโหลดระหว่างใช้งาน)
// logo.png, form/ และ fonts/ ย้ายไปอยู่ที่ frontend/public/ แล้ว เพื่อให้ Vite
// copy เข้า dist/ แล้ว Apache ที่ public_html เสิร์ฟได้เองโดยไม่ต้อง proxy
const BACKEND_PUBLIC = path.join(__dirname, 'public');
// ผลลัพธ์ build ของ frontend (npm run build ในโฟลเดอร์ frontend)
const FRONTEND_DIST = path.join(__dirname, '..', 'frontend', 'dist');
const FRONTEND_EXISTS = fs.existsSync(path.join(FRONTEND_DIST, 'index.html'));
// ไฟล์ static ฝั่ง frontend (ย้ายมาจาก backend เดิม) — ใช้เป็น fallback
// ตอนรันแบบ dev ที่ยังไม่ได้ build หรืออ้าง path ที่ไม่ได้อยู่ใน dist
const FRONTEND_PUBLIC = path.join(__dirname, '..', 'frontend', 'public');

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// ผูกผู้ใช้จาก session cookie
app.use(wrapHandler(auth.attachUser));

// Health check เบา ๆ (ไม่แตะฐานข้อมูล) — ใช้กับ watchdog/self-heal บนเซิร์ฟเวอร์ (ผู้ใช้สั่ง 25 ธ.ค. 2569)
app.get('/api/health', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, service: 'p2-smart', time: new Date().toISOString() });
});

// API routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api', require('./routes/content'));
app.use('/api', require('./routes/ops'));
app.use('/api', require('./routes/requests'));
app.use('/api', require('./routes/admin'));

// ไฟล์ static ฝั่ง frontend — logo.png, fonts/ (ฟอนต์เครื่องมือจัดการข้อความ)
// และ form/ (รูปครุฑ แบบฟอร์มต้นฉบับ)
// ทั้งสามกลุ่มนี้เดิมอยู่ใน backend แล้วย้ายมาที่ frontend/public/
// เพื่อให้ Vite copy เข้า dist/ แล้ว Apache ที่ public_html เสิร์ฟได้เอง
// ตัวนี้เป็น fallback สำหรับตอนยังไม่ได้ build (เช่น ตอน dev ที่ใช้ Vite ตรง ๆ)
app.use(express.static(FRONTEND_PUBLIC, { index: false }));

// ไฟล์จาก frontend ที่ build แล้ว (มี hash ชื่อไฟล์ จึง cache ได้ยาว)
if (FRONTEND_EXISTS) {
  app.use(
    express.static(FRONTEND_DIST, {
      setHeaders: (res, filePath) => {
        // index.html ต้องไม่ cache เพื่อให้เห็น build ใหม่ทันที
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      },
    })
  );
}

// uploads/ และไฟล์อื่นใน backend/public (cache ได้) — ตอนนี้เหลือแค่ uploads
// ต้องวาง uploadSafetyHeaders ก่อน static เพื่อกันไฟล์ HTML/SVG/JS ถูกเปิดเป็นหน้าเว็บ
app.use('/uploads', security.uploadSafetyHeaders);
app.use(
  express.static(BACKEND_PUBLIC, {
    index: false,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html') || filePath.endsWith('.js') || filePath.endsWith('.css')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
    },
  })
);

// ไฟล์อัปโหลดที่ไม่พบ → 404 ตรง ๆ
// ⚠️ ถ้าปล่อยให้ตกไปที่ SPA fallback ด้านล่าง เบราว์เซอร์จะได้ index.html (200)
//    แทนรูป/ไฟล์แนบ → <img> ขึ้นรูปเสียโดยไม่มีสาเหตุให้ตรวจ และนักพัฒนาจะคิดว่าไฟล์ยังอยู่
//    (ตอนกู้ระบบ 22 ต.ค. ไฟล์แนบหายทั้งโฟลเดอร์ จึงต้องเห็น 404 ชัด ๆ)
app.use('/uploads', (req, res) => {
  res.status(404).type('text/plain; charset=utf-8').send('ไม่พบไฟล์นี้ (อาจถูกลบหรือย้ายไปแล้ว)');
});

// Fallback — SPA: ส่ง index.html ของ frontend (ถ้ายังไม่ได้ build จะแนะนำให้ build)
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  if (!FRONTEND_EXISTS) {
    return res
      .status(503)
      .type('html')
      .send(
        '<meta charset="utf-8">' +
          '<body style="font-family:sans-serif;padding:40px;line-height:1.7">' +
          '<h2>ยังไม่ได้ build หน้าเว็บ</h2>' +
          '<p>รันคำสั่งนี้เพื่อสร้าง frontend:</p>' +
          '<pre style="background:#f1f5f9;padding:12px;border-radius:8px">cd frontend\nnpm install\nnpm run build</pre>' +
          '<p>ระหว่างพัฒนาใช้ <code>npm run dev</code> ในโฟลเดอร์ frontend แทน ' +
          '(Vite proxy จะยิง API มาที่พอร์ตนี้)</p>' +
          '</body>'
      );
  }
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(FRONTEND_DIST, 'index.html'));
});

// Error handler
app.use((err, req, res, next) => {
  console.error('[error]', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่' });
});

/**
 * ตั้งตัวล้างเซสชันที่หมดอายุ
 *
 * ⚠️ เดิมไม่มีที่ไหนเลยทั้งระบบ → ตาราง sessions โตทางเดียว
 *    ทุกครั้งที่ล็อกอิน INSERT 1 แถว ไม่เคยลบ แม้แต่แถวที่หมดอายุไปนานแล้ว
 *    (getSessionUser ลบเฉพาะตอนที่เจอ token ของคนที่กำลังยิงเข้ามาพอดี)
 *
 * อายุเซสชันตอนนี้คือ 1 ชั่วโมงนับจากการใช้งานล่าสุด
 * (ดู SESSION_IDLE_MINUTES ใน lib/auth.js) → แถวเก่าต้องถูกล้างเป็นระยะ
 *
 * unref() ไว้เพื่อไม่ให้ timer เป็นเหตุผลที่ process ค้างไม่ยอบจบ
 * (สำคัญตอนรันสคริปต์ที่ require server.js แล้วจบการทำงาน)
 */
function startSessionPurge() {
  const PURGE_EVERY_MS = 30 * 60 * 1000;
  const run = async () => {
    try {
      const n = await auth.purgeExpiredSessions();
      if (n) console.log(`[sessions] ล้างเซสชันหมดอายุ ${n} รายการ`);
    } catch (e) {
      // ล้างไม่สำเร็จไม่ควรทำให้เซิร์ฟเวอร์ล่ม — รอบถัดไปลองใหม่
      console.error('[sessions] ล้างเซสชันหมดอายุไม่สำเร็จ:', e.message);
    }
  };
  setTimeout(run, 5000).unref();
  setInterval(run, PURGE_EVERY_MS).unref();
}

/** เปิดการเชื่อมต่อ + สร้าง schema แล้วจึงเริ่มฟังพอร์ต */
async function start() {
  await db.init();
  await db.bootstrap();
  startSessionPurge();
  // เตือนลงเวลาทำงานผ่าน Telegram (จ-ศ 08:20 เข้างาน / 16:30 ออกงาน)
  // + ลงเวลาออกงานอัตโนมัติ 17:00 น.
  // ปิดได้ด้วย TELEGRAM_DISABLED=1 (เซิร์ฟเวอร์ทดสอบ)
  if (String(process.env.TELEGRAM_DISABLED || '').trim() !== '1') {
    clockReminder.startClockReminders();
    clockAutoOut.startAutoClockOut();
  }

  app.listen(PORT, () => {
    console.log('==============================================');
    console.log('  ระบบศูนย์กลางการบริหารจัดการ สพป.แพร่ เขต 2');
    console.log(`  เข้าถึงระบบได้ที่: http://localhost:${PORT}`);
    console.log(`  ฐานข้อมูล: ${db.connectionInfo}`);
    console.log(
      `  หน้าเว็บ: ${FRONTEND_EXISTS ? FRONTEND_DIST : '(ยังไม่ได้ build — ใช้ frontend dev server)'}`
    );
    console.log('  ผู้ดูแลระบบ: admin');
    console.log('==============================================');
  });
}

start().catch((err) => {
  console.error('เริ่มระบบไม่สำเร็จ:', err);
  process.exit(1);
});

module.exports = app;
