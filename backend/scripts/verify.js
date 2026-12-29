'use strict';
/**
 * ตรวจความถูกต้องทั้งระบบด้วยคำสั่งเดียว
 *
 * ระบบใช้ MariaDB 11.4 ตัวเดียว จึงไม่มีการเทียบระหว่าง dialect แล้ว
 *
 * ตัวแปรที่ต้องตั้ง:
 *   DATABASE_URL         ฐานข้อมูลจริง (ใช้ตรวจ schema)   เช่น .../admin_ph2
 *   SMOKE_DATABASE_URL   ฐานทดสอบ (ชื่อต้องลงท้าย _test)   เช่น .../admin_ph2_test
 *
 * ใช้: node scripts/verify.js
 */

require('dotenv').config();

const { spawnSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const BACKEND = path.join(__dirname, '..');
const PROJECT = path.join(BACKEND, '..');
const DATABASE_URL = process.env.DATABASE_URL || '';

/**
 * ชุดทดสอบต้องยิงเข้าที่ "เซิร์ฟเวอร์ทดสอบ" ที่ไฟล์นี้เปิดขึ้นเองเท่านั้น
 *
 * ทำไม — บนเครื่อง dev ฐานข้อมูลมี telegram_token/chat_id จริงของผู้ใช้
 * ถ้าเทสต์ไปกดอนุมัติที่เซิร์ฟเวอร์ dev (พอร์ต 3000) ระบบจะส่งข้อความ Telegram
 * จริงออกไป แล้วเทสต์ลบรายการทิ้ง → ผู้ใช้ได้ข้อความอนุมัติของ "รายการที่ไม่มีอยู่"
 * (เจอจริง 25 ต.ค. 2569 · มาจาก test-leave-chain / test-travel-chain)
 *
 * → เซิร์ฟเวอร์ทดสอบถูกเปิดด้วย TELEGRAM_DISABLED=1 เสมอ และใช้พอร์ตสุ่ม
 *   เพื่อไม่ให้ไปชน/ไปต่อกับเซิร์ฟเวอร์ dev ที่ผู้พัฒนากำลังเปิดอยู่
 */
/*
 * พอร์ตของเซิร์ฟเวอร์ทดสอบ
 *   ⚠️ เคยชนกับ MariaDB ของเครื่อง dev (3308) → เทสต์ทั้งชุดล้มเพราะเปิดเซิร์ฟเวอร์ไม่ได้
 *     (เจอจริง 3 ธ.ค. 2569) → เริ่มที่ 3311 (ข้าม 3306 MySQL/MariaDB และ 3308 ของ docker-compose)
 */
const TEST_PORT = Number(process.env.TEST_SERVER_PORT || (3311 + Math.floor(Math.random() * 189)));
const TEST_BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

/** เปิดเซิร์ฟเวอร์ทดสอบ (ปิด Telegram) แล้วรอจน /api/office ตอบ 200 */
async function startTestServer() {
  console.log('\n[เซิร์ฟเวอร์ทดสอบ]');
  const child = spawn(process.execPath, ['server.js'], {
    cwd: BACKEND,
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      TELEGRAM_DISABLED: '1',
      NODE_NO_WARNINGS: '1',
      // หน้าผู้ดูแลระบบ "ความปลอดภัย & สำรองข้อมูล" ใช้โหมดจำลองในเซิร์ฟเวอร์ทดสอบ
      // (ไม่สร้าง backup จริง / ไม่สั่ง rollback จริง)
      P2_MAINTENANCE_DRY_RUN: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  const collect = (d) => { out = (out + d.toString()).slice(-8000); };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  let dead = false;
  child.on('exit', () => { dead = true; });
  // กันโปรเซสผี: ไม่ว่าจบทางไหน (process.exit / throw / Ctrl+C) ต้องปิดเซิร์ฟเวอร์ทดสอบ
  process.on('exit', () => { try { child.kill(); } catch (e) { /* ignore */ } });

  for (let i = 0; i < 60; i += 1) {
    if (dead) break;
    try {
      const r = await fetch(`${TEST_BASE_URL}/api/office`, { signal: AbortSignal.timeout(2000) });
      if (r.status === 200) {
        console.log(`  ✔ ${TEST_BASE_URL} พร้อม (TELEGRAM_DISABLED=1 → ไม่ส่งข้อความจริง)`);
        return child;
      }
    } catch (e) { /* ยังไม่พร้อม — รอต่อ */ }
    await new Promise((r) => setTimeout(r, 500));
  }

  try { child.kill(); } catch (e) { /* ignore */ }
  console.log('  ✖ เปิดเซิร์ฟเวอร์ทดสอบไม่สำเร็จ (พอร์ต ' + TEST_PORT + ')');
  out.split('\n').filter((l) => l.trim()).slice(-12).forEach((l) => console.log('      ' + l));
  return null;
}

function run(label, args, opts = {}) {
  process.stdout.write(`  ${label} … `);
  const r = spawnSync(process.execPath, args, {
    cwd: opts.cwd || BACKEND,
    encoding: 'utf8',
    // TELEGRAM_DISABLED=1 ให้ทุกโปรเซสลูก — กันเทสต์ที่เรียก lib/telegram.js ตรง ๆ
    env: { ...process.env, NODE_NO_WARNINGS: '1', TELEGRAM_DISABLED: '1', ...opts.env },
  });
  const ok = r.status === 0;
  process.stdout.write(ok ? 'ผ่าน\n' : 'ไม่ผ่าน\n');
  if (!ok && r.stdout) {
    const lines = r.stdout.split('\n').filter((l) => l.trim()).slice(-12);
    lines.forEach((l) => console.log(`      ${l}`));
  }
  if (!ok && r.stderr) {
    const lines = r.stderr.split('\n').filter((l) => l.trim()).slice(-8);
    lines.forEach((l) => console.log(`      ${l}`));
  }
  return ok;
}

function nodeVersionOk() {
  const major = Number(process.versions.node.split('.')[0]);
  return { ok: major >= 22, major, text: `${process.versions.node}` };
}

async function main() {
  console.log('\nตรวจความถูกต้องระบบ P2-SMART\n');
  const results = [];
  console.log('[สภาพแวดล้อม]');
  const v = nodeVersionOk();
  console.log(`  Node.js ${v.text} ${v.ok ? '✔ (ต้อง >= 22)' : '✖ (ต้อง >= 22)'}`);
  results.push(v.ok);

  console.log('\n[โครงสร้างโปรเจกต์]');
  for (const f of [
    'backend/server.js',
    'backend/db.js',
    'backend/db/index.js',
    'backend/db/driver-mysql.js',
    'backend/lib/async-route.js',
    'backend/routes/admin.js',
    'docker-compose.yml',
    '.npmrc',
  ]) {
    const ok = fs.existsSync(path.join(PROJECT, f));
    console.log(`  ${ok ? '✔' : '✖'} ${f}`);
    results.push(ok);
  }

  console.log('\n[ฐานข้อมูล]');
  const envPath = path.join(BACKEND, '.env');
  if (fs.existsSync(envPath)) {
    console.log('  ✔ มี .env');
  } else {
    console.log('  – ไม่มี .env → จะใช้ค่าจาก DATABASE_URL ในสภาพแวดล้อม');
    console.log('      คัดลอก .env.example เป็น .env ได้ถ้ายังไม่ได้ตั้งค่า');
  }
  console.log(`  ${DATABASE_URL ? '✔' : '✖'} DATABASE_URL ถูกตั้งค่า`);
  results.push(Boolean(DATABASE_URL));

  // เซิร์ฟเวอร์ทดสอบของชุดทดสอบเอง (ปิด Telegram) — ต้องมีก่อนเทสต์ที่ยิง HTTP
  const testServer = await startTestServer();
  results.push(Boolean(testServer));

  console.log('\n[ตรวจ syntax ทุกไฟล์]');
  results.push(
    run('acorn parse', [path.join(__dirname, 'check-syntax.js')])
  );

  console.log('\n[ตรวจ return ที่หลุดออกจากลูป]');
  results.push(run('check-returns', [path.join(__dirname, 'check-returns.js')]));

  console.log('\n[ตรวจ Promise หลุดเข้าไปในคำสั่ง SQL — ทำให้ API ตอบ 500]');
  results.push(run('check-await-in-sql', [path.join(__dirname, 'check-await-in-sql.js')]));

  console.log('\n[ตรวจ SQL เทียบ schema จริง]');
  results.push(run('check-sql-schema', [path.join(__dirname, 'check-sql-schema.js')]));

  console.log('\n[ทดสอบ await precedence]');
  results.push(run('test-await-parens', [path.join(__dirname, 'test-await-parens.js')]));

  console.log('\n[ทดสอบ async route error ไม่ทำให้เซิร์ฟเวอร์ล่ม]');
  results.push(run('test-async-route', [path.join(__dirname, 'test-async-route.js')]));

  console.log('\n[ทดสอบ array ที่หลุด Promise — ทำให้ API คืน [{}]]');
  results.push(run('test-async-map', [path.join(__dirname, 'test-async-map.js')]));

  console.log('\n[ทดสอบ callback ของ approveRequest ถูก await — กันอนุมัติขั้นสุดท้ายพัง]');
  results.push(run('test-async-callback', [path.join(__dirname, 'test-async-callback.js')]));

  console.log('\n[ทดสอบสิทธิ์หน้าวันลาพักผ่อนสะสม — GET/PUT ต้องตรงกัน]');
  results.push(run('test-leave-balance-perm', [path.join(__dirname, 'test-leave-balance-perm.js')]));

  console.log('\n[ทดสอบชื่อไฟล์แนบ — ต้องตรงลำดับไฟล์เสมอ]');
  results.push(run('test-file-names', [path.join(__dirname, 'test-file-names.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบลบหนังสือแล้วไฟล์แนบต้องหายจากดิสก์ — ไม่ใช่ค้างทุกครั้ง]');
  results.push(run('test-upload-cleanup', [path.join(__dirname, 'test-upload-cleanup.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบ endpoint เปลี่ยนสถานะต้องคืนค่าจริงของแถว — ให้หน้าเว็บอัปเดตทันที]');
  results.push(run('test-row-patch', [path.join(__dirname, 'test-row-patch.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบส่งกลับหนังสือจากสถานศึกษาให้ไปแก้ไข + ตัวเลขการ์ดหน้าแรกต้องเป็นตัวเลขจริง]');
  results.push(run('test-doc-return', [path.join(__dirname, 'test-doc-return.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบทะเบียนหนังสือส่งของสถานศึกษา — ต้องเป็นของโรงเรียน ไม่ใช่ของบัญชีผู้ใช้]');
  results.push(run('test-school-outgoing-register', [path.join(__dirname, 'test-school-outgoing-register.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบเลขหนังสือสถานศึกษา — ผู้ใช้ทุกคนในโรงเรียนใช้เลขชุดเดียวกัน]');
  results.push(run('test-school-prefix-shared', [path.join(__dirname, 'test-school-prefix-shared.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบแก้ไขรูปโปรไฟล์ของฉัน — ชื่อไฟล์ใหม่ทุกครั้ง ไม่ติดแคชรูปเก่า]');
  results.push(run('test-profile-photo', [path.join(__dirname, 'test-profile-photo.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบปุ่มทดสอบส่งข้อความ Telegram ในหน้าต่างแก้ไขข้อมูลเจ้าหน้าที่]');
  results.push(run('test-staff-test-telegram', [path.join(__dirname, 'test-staff-test-telegram.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบเลขที่เอกสารพิมพ์เองได้ — คำสั่ง/เกียรติบัตร/หนังสือรับ + เลขถัดไปต่อจากเดิม]');
  results.push(run('test-doc-no-editable', [path.join(__dirname, 'test-doc-no-editable.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบส่งหนังสือเป็นกลุ่มโรงเรียน — ต้องส่งเฉพาะโรงเรียนในกลุ่มที่เลือก]');
  results.push(run('test-doc-school-group', [path.join(__dirname, 'test-doc-school-group.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบหนังสือถึงสถานศึกษา — ทุกคนในโรงเรียนเห็น · เฉพาะสารบัญที่เปิดดูแล้วจึงเป็นอ่านแล้ว]');
  results.push(run('test-school-incoming-all-users', [path.join(__dirname, 'test-school-incoming-all-users.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบงานหนังสือราชการของสำนักงานเขต — เปลี่ยนตัวสารบัญเขตแล้วต้องเห็นงานเดิมครบ]');
  results.push(run('test-office-doc-handover', [path.join(__dirname, 'test-office-doc-handover.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบผู้จองแก้ไขรายการจองยานพาหนะของตัวเอง — ห้ามเปลี่ยนรถ/แก้ของคนอื่น]');
  results.push(run('test-vehicle-owner-edit', [path.join(__dirname, 'test-vehicle-owner-edit.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบลบหนังสือแยกฝั่งต้นทาง/ปลายทาง — อีกฝ่ายยังเห็นรายการเหมือนเดิม]');
  results.push(run('test-doc-delete-sides', [path.join(__dirname, 'test-doc-delete-sides.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบพนักงานขับรถซ้ำ — ชื่อ + วันที่ + เวลา ตรงกับรายการอื่น → แจ้งเตือนและบล็อก]');
  results.push(run('test-vehicle-driver-clash', [path.join(__dirname, 'test-vehicle-driver-clash.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบขอยกเลิกการจองยานพาหนะ — เจ้าของขอยกเลิก เจ้าหน้าที่อนุมัติแล้วลบรายการ]');
  results.push(run('test-vehicle-cancel-request', [path.join(__dirname, 'test-vehicle-cancel-request.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบผู้ขอแก้ไขคำขอไปราชการของตัวเอง — อนุมัติขั้นต้นแล้วแก้ไม่ได้]');
  results.push(run('test-travel-owner-edit', [path.join(__dirname, 'test-travel-owner-edit.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบผู้บังคับบัญชาขั้นต้นเลือกผู้อนุมัติเอง — คนที่เลือกเป็นผู้อนุมัติขั้นสุดท้าย]');
  results.push(run('test-travel-final-approver', [path.join(__dirname, 'test-travel-final-approver.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบผู้ตรวจสอบเลือกผู้บังคับบัญชาขั้นต้นเอง — สายสถานศึกษา ขั้นที่ 2]');
  results.push(run('test-travel-supervisor-choose', [path.join(__dirname, 'test-travel-supervisor-choose.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบผู้อนุมัติขั้นต้น (สถานศึกษา) เลือกผู้อนุมัติเอง — ขั้นที่ 3]');
  results.push(run('test-travel-school-approver-choose', [path.join(__dirname, 'test-travel-school-approver-choose.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบส่งกลับคำขอไปราชการเพื่อให้แก้ไข — ผู้ยื่นแก้แล้วกลับเข้าสายอนุมัติ]');
  results.push(run('test-travel-return', [path.join(__dirname, 'test-travel-return.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบบันทึกข้อความ "เรียนเสนอ" — เลือกผู้อนุมัติขั้นที่ 2 แล้วส่งถึงคนนั้น]');
  results.push(run('test-memo-next-approver', [path.join(__dirname, 'test-memo-next-approver.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบผู้จัดทำที่เป็นผู้อนุมัติขั้นที่ 1 เอง — บันทึกเริ่มที่ขั้นที่ 2]');
  results.push(run('test-memo-skip-level1', [path.join(__dirname, 'test-memo-skip-level1.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบผู้ยื่นคำขอไปราชการ (สพป.) เลือกผู้บังคับบัญชาขั้นต้นเอง]');
  results.push(run('test-travel-chosen-supervisor', [path.join(__dirname, 'test-travel-chosen-supervisor.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบเมนูแจ้งเหตุ — แจ้ง/แก้ไข/เปลี่ยนสถานะ/กำหนดเจ้าหน้าที่]');
  results.push(run('test-incidents', [path.join(__dirname, 'test-incidents.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบ Telegram แจ้งเหตุ — แจ้งใหม่ถึงเจ้าหน้าที่ · เปลี่ยนสถานะถึงเจ้าของเรื่อง]');
  results.push(run('test-incident-telegram', [path.join(__dirname, 'test-incident-telegram.js')]));

  console.log('\n[ทดสอบตำแหน่งที่เลือกตอนอนุมัติคำขอลา — ต้องบันทึกลง approval_data]');
  results.push(run('test-leave-approve-position', [path.join(__dirname, 'test-leave-approve-position.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบตำแหน่งที่เลือกตอนอนุมัติบันทึกข้อความ (ปฏิบัติราชการฯ) — ต้องบันทึกลง approval_data]');
  results.push(run('test-memo-approve-position', [path.join(__dirname, 'test-memo-approve-position.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบหนังสือรับของสถานศึกษา — เห็นหนังสือที่ส่งถึงโรงเรียน แม้ไม่ได้เป็นผู้รับรายคน]');
  results.push(run('test-school-incoming-by-target', [path.join(__dirname, 'test-school-incoming-by-target.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบสิทธิ์เห็นหนังสือของสถานศึกษา — สารบัญเห็นทั้งหมด · ผู้ใช้ใหม่เห็นเฉพาะตั้งแต่ตัวเองเข้ามา]');
  results.push(run('test-school-clerk-scope', [path.join(__dirname, 'test-school-clerk-scope.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบคอลัมน์ผู้รับของหนังสือส่ง สพป. — แสดงสถานศึกษาละ 1 คน (เจ้าหน้าที่สารบัญ)]');
  results.push(run('test-doc-recipients-clerk', [path.join(__dirname, 'test-doc-recipients-clerk.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบอ่านแล้วแยกโรงเรียน — สารบัญคนเดียวหลายโรงเรียนต้องไม่ปนสถานะกัน]');
  results.push(run('test-school-multi-school-read', [path.join(__dirname, 'test-school-multi-school-read.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบเจ้าหน้าที่วันลาพักผ่อนสะสม — กำหนดได้หลายคน · เฉพาะคนที่กำหนดจึงแก้ไขได้]');
  results.push(run('test-leave-balance-staff', [path.join(__dirname, 'test-leave-balance-staff.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบสิทธิ์ลบหนังสือของโรงเรียน — เจ้าหน้าที่สารบัญสถานศึกษาลบหนังสือของโรงเรียนได้]');
  results.push(run('test-school-clerk-delete', [path.join(__dirname, 'test-school-clerk-delete.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบสารบัญสถานศึกษาอ่านแล้ว — คนอื่นในโรงเรียนเดียวกันเป็นอ่านแล้วด้วย]');
  results.push(run('test-school-clerk-read-all', [path.join(__dirname, 'test-school-clerk-read-all.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบปั้มรับทับไฟล์เดิม + คืนไฟล์แนบทั้งหมดให้หน้าส่งไปรษณีย์]');
  results.push(run('test-doc-stamp-replace', [path.join(__dirname, 'test-doc-stamp-replace.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบปั้มรับ = เขียนทับไฟล์เดิม (ไม่สร้างไฟล์ใหม่) + ไม่ rasterize หน้า]');
  results.push(run('test-doc-stamp-inplace', [path.join(__dirname, 'test-doc-stamp-inplace.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบลบไฟล์เดิมในหน้าต่างลงทะเบียนรับหนังสือ (remove_files)]');
  results.push(run('test-doc-file-remove', [path.join(__dirname, 'test-doc-file-remove.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบใบส่งต่อภายในมีเลขหนังสือรับของต้นฉบับ — กลุ่มผู้รับเห็นเลขรับ]');
  results.push(run('test-dispatch-reg-no', [path.join(__dirname, 'test-dispatch-reg-no.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบหนังสือรับของเจ้าหน้าที่ สพป. แยก 2 แท็บ (จากสถานศึกษา / ภายในเขต)]');
  results.push(run('test-incoming-source-tabs', [path.join(__dirname, 'test-incoming-source-tabs.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบหนังสือส่งของเจ้าหน้าที่ สพป. แยก 2 แท็บ (ไปสถานศึกษา / ภายในเขต)]');
  results.push(run('test-outgoing-source-tabs', [path.join(__dirname, 'test-outgoing-source-tabs.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบหมายเหตุการเข้างาน (ตั้งแต่ 08:31) + คอลัมน์หมายเหตุ]');
  results.push(run('test-clock-note', [path.join(__dirname, 'test-clock-note.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบหน้า ✎ แก้ไขเวลาลงเวลา: สถานที่ทำงาน + หมายเหตุ]');
  results.push(run('test-clock-edit-site-note', [path.join(__dirname, 'test-clock-edit-site-note.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบผู้อนุมัติจองห้องประชุมลบ/ยกเลิกรายการได้]');
  results.push(run('test-room-approver-delete', [path.join(__dirname, 'test-room-approver-delete.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบ admin แก้ไขคำขอไปราชการที่อนุมัติแล้ว + แก้ผลการพิจารณา]');
  results.push(run('test-travel-admin-edit', [path.join(__dirname, 'test-travel-admin-edit.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบ admin แก้ไขคำขอลาได้ทุกขั้นตอนอนุมัติ — เปลี่ยนผู้อนุมัติ/ตำแหน่ง/ปุ่มติ๊ก โดยไม่กระทบการอนุมัติเดิม]');
  results.push(run('test-leave-admin-edit', [path.join(__dirname, 'test-leave-admin-edit.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบ admin แก้ไขคำขอไปราชการแล้วคงขั้นตอนเดิม]');
  results.push(run('test-travel-admin-keep-step', [path.join(__dirname, 'test-travel-admin-keep-step.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบหน้าข้อมูลพื้นฐาน: เรียงหัวข้อ/ลบหัวข้อ ไม่เกิดแถวซ้ำ]');
  results.push(run('test-office-sections-order', [path.join(__dirname, 'test-office-sections-order.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบคำแนะนำคำที่เคยพิมพ์ในฟอร์มลงทะเบียนรับหนังสือ]');
  results.push(run('test-doc-suggest', [path.join(__dirname, 'test-doc-suggest.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบป้ายแจ้งเตือนรายแท็บของเมนูหนังสือราชการ]');
  results.push(run('test-doc-badges', [path.join(__dirname, 'test-doc-badges.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบ "ส่งต่อ" หนังสือรับภายในเขต ให้ผู้รับที่เลือก]');
  results.push(run('test-doc-forward', [path.join(__dirname, 'test-doc-forward.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบทะเบียนหนังสือรับ: ทุกคนเห็น แต่แก้/ลบได้เฉพาะเจ้าหน้าที่สารบัญเขต]');
  results.push(run('test-incoming-registry-readonly', [path.join(__dirname, 'test-incoming-registry-readonly.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบโรงเรียนส่งหนังสือถึงกลุ่มงานใน สพป. (ไม่ผ่านสารบัญเขต · ไม่ลงทะเบียนรับ)]');
  results.push(run('test-school-send-group', [path.join(__dirname, 'test-school-send-group.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบแจ้งเตือน Telegram เมื่อมีหนังสือเข้าเมนูหนังสือรับ]');
  results.push(run('test-doc-incoming-telegram', [path.join(__dirname, 'test-doc-incoming-telegram.js')]));

  console.log('\n[ทดสอบขนาดไฟล์แนบหนังสือราชการ — แต่ละไฟล์ไม่เกิน 20 MB]');
  results.push(run('test-doc-upload-limit', [path.join(__dirname, 'test-doc-upload-limit.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบ "เรื่อง" ที่เคยพิมพ์ — ตัวเลือกแนะนำในช่องเรื่อง]');
  results.push(run('test-doc-subjects', [path.join(__dirname, 'test-doc-subjects.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบเก็บคีย์เวิร์ด เรื่อง/หนังสือจาก/ถึง/หมายเหตุ ไว้แนะนำตลอด]');
  results.push(run('test-doc-keywords', [path.join(__dirname, 'test-doc-keywords.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบเลขหนังสือรับในแท็บหนังสือรับ — ดึงจากทะเบียนหนังสือรับ]');
  results.push(run('test-incoming-reg-no', [path.join(__dirname, 'test-incoming-reg-no.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบหนังสือรับของเจ้าหน้าที่ สพป. — เห็นของทุกกลุ่มงานที่สารบัญเขตส่งให้]');
  results.push(run('test-incoming-office-all-groups', [path.join(__dirname, 'test-incoming-office-all-groups.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบชื่อไฟล์แนบภาษาไทย — คอลัมน์ file_names ต้องเป็น utf8mb4]');
  results.push(run('test-doc-file-names-charset', [path.join(__dirname, 'test-doc-file-names-charset.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบแก้ไขหนังสือส่ง: ดึงไฟล์แนบเดิม + ชื่อไฟล์ · ลบ/เพิ่ม/แก้ชื่อไฟล์ (merge_files) + ฟอร์มส่งไปรษณีย์ตั้งชื่อไฟล์ไทย]');
  results.push(run('test-outgoing-edit-files', [path.join(__dirname, 'test-outgoing-edit-files.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบเจ้าหน้าที่การลาสายสถานศึกษา — ข้อมูล public ต้องแยกสายให้ถูก]');
  results.push(run('test-leave-approvers-public', [path.join(__dirname, 'test-leave-approvers-public.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบตัวเลขแจ้งเตือนบนแท็บหน้า #/leave — แยกตามแท็บจริง]');
  results.push(run('test-leave-tab-badges', [path.join(__dirname, 'test-leave-tab-badges.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบตำแหน่งที่เลือกตอนอนุมัติขั้นต้น (สายสถานศึกษา) — ไปราชการ + ลา]');
  results.push(run('test-school-approve-position', [path.join(__dirname, 'test-school-approve-position.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบวันลาพักผ่อนสะสมของใบลา — ยอดของผู้ขอลา + ปีของใบลา]');
  results.push(run('test-leave-balance-user', [path.join(__dirname, 'test-leave-balance-user.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบ snapshot ตัวตนเจ้าหน้าที่ — เปลี่ยนลายเซ็น/ลบเจ้าหน้าที่แล้วเอกสารเก่าต้องไม่เปลี่ยน]');
  results.push(run('test-user-snapshot', [path.join(__dirname, 'test-user-snapshot.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบ "ถึงวันที่" ของการจองห้องประชุม — จองหลายวัน + ตรวจช่วงเวลาชน]');
  results.push(run('test-room-date-to', [path.join(__dirname, 'test-room-date-to.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบแจ้งเตือน Telegram เมื่อมีผู้ลงทะเบียนใหม่ (แจ้ง admin)]');
  results.push(run('test-register-telegram', [path.join(__dirname, 'test-register-telegram.js')]));

  console.log('\n[ทดสอบตัวกรอง "ชื่อบุคลากร" ของรายงานการลงเวลาทำงาน]');
  results.push(run('test-time-report-user-filter', [path.join(__dirname, 'test-time-report-user-filter.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบภาพรวมการลงเวลาวันนี้ — นับเฉพาะเจ้าหน้าที่ สพป.]');
  results.push(run('test-time-stats-scope', [path.join(__dirname, 'test-time-stats-scope.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบลงเวลาทำงานล่วงเวลา (OT) — วันทำการเท่านั้น + เข้า/ออกได้ทุกเวลา]');
  results.push(run('test-overtime-clock', [path.join(__dirname, 'test-overtime-clock.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบ driver ฐานข้อมูล — tx.prepare ต้องมีจริง]');
  results.push(run('test-db-transaction', [path.join(__dirname, 'test-db-transaction.js')]));

  console.log('\n[ทดสอบดาวน์โหลดรายชื่อเจ้าหน้าที่เป็น Excel]');
  results.push(run('test-staff-export', [path.join(__dirname, 'test-staff-export.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบบทบาทฝั่งสถานศึกษา แยกจากฝั่ง สพป.]');
  results.push(run('test-school-roles', [path.join(__dirname, 'test-school-roles.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบลำดับรายชื่อเจ้าหน้าที่ทุกจุดที่ให้เลือก]');
  results.push(run('test-staff-list-order', [path.join(__dirname, 'test-staff-list-order.js')]));

  // ผู้ใช้สั่ง: ลงเวลาด้วย GPS ของอุปกรณ์ เทียบกับพิกัดที่ทำงาน 2 แห่ง และเอา IP ออก
  console.log('\n[ทดสอบตั้งค่าตำแหน่งที่ทำงาน 2 แห่ง + ลงเวลาด้วย GPS เท่านั้น]');
  results.push(run('test-clock-geo-sites', [path.join(__dirname, 'test-clock-geo-sites.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบลงเวลาออกงานอัตโนมัติ 17:00 น.]');
  results.push(run('test-clock-auto-out', [path.join(__dirname, 'test-clock-auto-out.js')]));

  console.log('\n[ทดสอบรายการบันทึกเวลาทำงานแสดงผู้ที่ไปราชการของวันนั้น]');
  results.push(run('test-clock-travel-rows', [path.join(__dirname, 'test-clock-travel-rows.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบผู้ที่ลา: ลงเวลาไม่ได้ + แสดงในรายการบันทึกเวลาพร้อมประเภทการลา]');
  results.push(run('test-clock-leave-rows', [path.join(__dirname, 'test-clock-leave-rows.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบแจ้ง Telegram ถึงคณะผู้ร่วมเดินทางเมื่ออนุมัติไปราชการ]');
  results.push(run('test-travel-companion-notify', [path.join(__dirname, 'test-travel-companion-notify.js')]));

  console.log('\n[ทดสอบรายชื่อ "ไม่ได้ลงชื่อปฏิบัติงาน" หลังเวลา 17:01]');
  results.push(run('test-clock-absent-rows', [path.join(__dirname, 'test-clock-absent-rows.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบวงจรชีวิต session — ไม่บล็อก event loop · ไม่รั่ว · หมดอายุเมื่อไม่ใช้งาน 1 ชม.]');
  results.push(run('test-session-lifecycle', [path.join(__dirname, 'test-session-lifecycle.js')]));

  console.log('\n[ทดสอบ Telegram แจ้งผู้ได้รับมอบหมายงานให้ทำหน้าที่แทน]');
  results.push(run('test-telegram-delegate', [path.join(__dirname, 'test-telegram-delegate.js')]));

  console.log('\n[ทดสอบว่าชุดทดสอบส่ง Telegram จริงไม่ได้ — TELEGRAM_DISABLED ต้องปิดการส่ง]');
  results.push(run('test-telegram-guard', [path.join(__dirname, 'test-telegram-guard.js')]));

  console.log('\n[ทดสอบมาตรการป้องกันความปลอดภัย — security headers / same-origin / login rate limit / uploads]');
  results.push(run('test-security-hardening', [path.join(__dirname, 'test-security-hardening.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบหน้าผู้ดูแลระบบ ความปลอดภัย & สำรองข้อมูล — backup/rollback/security-check/clear-sessions]');
  results.push(run('test-maintenance-api', [path.join(__dirname, 'test-maintenance-api.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบสิทธิ์อนุมัติ — callback ต้องถูก await ทุกตัว]');
  results.push(run('test-approval-perm', [path.join(__dirname, 'test-approval-perm.js')]));

  console.log('\n[ทดสอบป้ายแจ้งเตือนบนการ์ดลานับเฉพาะคำขอที่ฉันเป็นผู้อนุมัติจริง]');
  results.push(run('test-leave-badge-count', [path.join(__dirname, 'test-leave-badge-count.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบยื่นลา + สายอนุมัติการลา ตั้งแต่ต้นจนจบ]');
  results.push(run('test-leave-flow', [path.join(__dirname, 'test-leave-flow.js')], {
    env: { TEST_BASE_URL },
  }));

  // คนละเรื่องกับ test-leave-flow: ตัวนั้นจบที่ "ผู้ตรวจสอบกดตรวจสอบได้"
  // ยังไม่เคยกดอนุมัติต่อ — พอดีกับจุดที่พังจริง
  console.log('\n[ทดสอบสายอนุมัติการลา: จำนวนขั้นต้องมาจากที่ตั้งรายคน]');
  results.push(run('test-leave-chain', [path.join(__dirname, 'test-leave-chain.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบส่งต่อคำขอลาไปยังผู้อนุมัติที่เลือกได้ — ผู้ตรวจสอบเลือกขั้นต้น + ขั้นต้นเลือกผู้อนุมัติ]');
  results.push(run('test-leave-choose-approver', [path.join(__dirname, 'test-leave-choose-approver.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบตรวจสอบคำขอลาพักผ่อน: ข้ามผู้อนุมัติขั้นต้น → ส่งถึงผู้อนุมัติทันที]');
  results.push(run('test-leave-vacation-skip-level2', [path.join(__dirname, 'test-leave-vacation-skip-level2.js')], {
    env: { TEST_BASE_URL },
  }));

  // บั๊กชนิดเดียวกัน: approval_travel เป็นค่ากลาง ทำให้คอลัมน์ "ผู้อนุมัติ" ที่ตั้งไว้ไม่เคยถูกใช้
  console.log('\n[ทดสอบสายอนุมัติไปราชการ: จำนวนขั้นต้องมาจากคอลัมน์ที่ตั้งรายคน]');
  results.push(run('test-travel-chain', [path.join(__dirname, 'test-travel-chain.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบวันหยุดราชการ — admin เพิ่ม/แก้ไข/ลบ + งดเตือนลงเวลาในวันหยุด]');
  results.push(run('test-holidays', [path.join(__dirname, 'test-holidays.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบหนังสือลับแบบไม่ใส่รหัส — สถานะลับแต่เปิดได้ทันที (secret_code_hash = NULL)]');
  results.push(run('test-doc-secret-no-code', [path.join(__dirname, 'test-doc-secret-no-code.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบกันเลขที่หนังสือส่งของ สพป. ซ้ำ — เซิร์ฟเวอร์ตอบ 409 + เลขถัดไปที่ว่าง]');
  results.push(run('test-outgoing-doc-no-dup', [path.join(__dirname, 'test-outgoing-doc-no-dup.js')], {
    env: { TEST_BASE_URL },
  }));

  console.log('\n[ทดสอบ endpoint บน MariaDB]');
  const smokeUrl = process.env.SMOKE_DATABASE_URL || '';
  if (!smokeUrl) {
    console.log('  – ข้าม: ต้องตั้ง SMOKE_DATABASE_URL (ฐานทดสอบที่ลงท้าย _test)');
  } else {
    /*
     * พอร์ตสุ่มของ smoke — ต้องไม่ชน MariaDB (3308) และพอร์ต dev ที่ใช้บ่อย
     * ⚠️ เดิมสุ่ม 3301–3500 → มีโอกาสออก 3308 = พอร์ต MariaDB ของ docker-compose
     *    ทำให้ smoke ล้มด้วย EADDRINUSE ทั้งที่โค้ดถูก (เจอจริง 9 ธ.ค. 2569)
     *    ใช้ช่วงเดียวกับ TEST_PORT (3311–3499) ซึ่งไม่ทับ 3308
     */
    const port = 3311 + Math.floor(Math.random() * 189);
    results.push(
      run('smoke', [path.join(BACKEND, 'test', 'smoke.js')], {
        env: { PORT: String(port), SMOKE_DATABASE_URL: smokeUrl, DATABASE_URL: smokeUrl },
      })
    );
  }

  // ปิดเซิร์ฟเวอร์ทดสอบก่อนสรุปผล (ไม่ให้ค้างเป็นโปรเซสผี)
  if (testServer) {
    try { testServer.kill(); } catch (e) { /* ignore */ }
  }

  const pass = results.filter(Boolean).length;
  const total = results.length;
  console.log(`\n${'='.repeat(50)}`);
  console.log(`ผ่าน ${pass}/${total}`);
  console.log('='.repeat(50) + '\n');

  process.exit(pass === total ? 0 : 1);
}

main().catch((e) => {
  console.error('\nตรวจไม่สำเร็จ:', e && e.message ? e.message : e);
  process.exit(1);
});
