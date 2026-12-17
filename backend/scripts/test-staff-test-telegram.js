'use strict';
/**
 * ทดสอบ POST /staff/:id/test-telegram — ปุ่ม "📣 ทดสอบส่งข้อความ" ในหน้าต่าง ✎ แก้ไขข้อมูลเจ้าหน้าที่ (ผู้ใช้สั่ง 17 ธ.ค. 2569)
 *
 *  ① ไม่ใช่ admin → 403
 *  ② ไม่พบเจ้าหน้าที่ → 404
 *  ③ ไม่มี Token/Chat ID ทั้งฟอร์มและฐานข้อมูล → 400 เตือนให้กรอกก่อนทดสอบ
 *  ④ ส่ง Token/Chat ID จากฟอร์ม (ยังไม่บันทึก) → เรียกส่ง (ในเซิร์ฟเวอร์ทดสอบ Telegram ถูกปิด → 400 ส่งไม่สำเร็จ)
 *  ⑤ ไม่ส่งในฟอร์ม แต่มีค่าที่บันทึกไว้ใน users → ใช้ค่าที่บันทึกไว้ (ไม่ใช่ 400 ให้กรอกก่อน)
 *
 * ใช้: node scripts/test-staff-test-telegram.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
let pass = 0;
let fail = 0;
function check(ok, name, detail = '') {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; console.log(`  ✖ ${name}`); if (detail) console.log(`      ${detail}`); }
}

(async () => {
  console.log('');
  const db = require(path.join(__dirname, '..', 'db.js'));
  await db.init();
  const madeUsers = [];
  const admin = await db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
  check(!!admin, 'พบบัญชีผู้ดูแลระบบ');

  const mkUser = async (tag, role) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, school_code, telegram_token, telegram_chat_id, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzstafftg_${tag}_${Date.now()}`, hash, 'นาย', `ทดสอบ Telegram ${tag}`, 'เจ้าหน้าที่',
      'กลุ่มทดสอบ Telegram', role || 'staff', 'active', 'office', '', '', '', '2026-10-01 09:00:00', '2026-10-01 09:00:00',
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };
  const post = async (cookie, id, body) => {
    const r = await fetch(`${BASE}/api/staff/${id}/test-telegram`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body || {}), signal: AbortSignal.timeout(15000),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  try {
    const adminCookie = 'sid=' + (await auth.newSession(admin.id));
    const target = await mkUser('target', 'staff');
    const nonAdmin = await mkUser('nonadmin', 'staff');
    const cNon = 'sid=' + (await auth.newSession(nonAdmin));

    console.log('');
    console.log('①–③ สิทธิ์/ข้อมูลที่ต้องกรอก');
    const r1 = await post(cNon, target, { telegram_token: '123:abc', telegram_chat_id: '999' });
    check(r1.status === 403, `ไม่ใช่ admin → 403 (ได้ ${r1.status})`, JSON.stringify(r1.body));
    const r2 = await post(adminCookie, 999999999, { telegram_token: '123:abc', telegram_chat_id: '999' });
    check(r2.status === 404, `ไม่พบเจ้าหน้าที่ → 404 (ได้ ${r2.status})`, JSON.stringify(r2.body));
    const r3 = await post(adminCookie, target, {});
    check(r3.status === 400 && String(r3.body.error || '').includes('กรุณากรอก Telegram Token Key และ Telegram Chat ID ก่อนทดสอบ'),
      `ไม่มี Token/Chat ID → 400 เตือนกรอกก่อนทดสอบ (ได้ ${r3.status})`, JSON.stringify(r3.body));

    console.log('');
    console.log('④ ใช้ค่าจากฟอร์ม (ยังไม่บันทึก)');
    const r4 = await post(adminCookie, target, { telegram_token: '123456:TEST_TOKEN', telegram_chat_id: '123456789' });
    check(r4.status === 400 && String(r4.body.error || '').includes('ส่งข้อความไม่สำเร็จ'),
      `มีค่าจากฟอร์ม → เรียกส่งข้อความ (ในเซิร์ฟเวอร์ทดสอบ Telegram ถูกปิด → 400 ส่งไม่สำเร็จ) (ได้ ${r4.status})`,
      JSON.stringify(r4.body));

    console.log('');
    console.log('⑤ ใช้ค่าที่บันทึกไว้ใน users เมื่อฟอร์มไม่ส่งมา');
    await db.prepare('UPDATE users SET telegram_token = ?, telegram_chat_id = ? WHERE id = ?')
      .run('654321:SAVED_TOKEN', '987654321', target);
    const r5 = await post(adminCookie, target, {});
    check(r5.status === 400 && String(r5.body.error || '').includes('ส่งข้อความไม่สำเร็จ'),
      'ไม่ส่งค่าในฟอร์ม แต่มีค่าใน users → ใช้ค่าที่บันทึกไว้ (ไม่เตือนให้กรอก)',
      JSON.stringify(r5.body));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeUsers) {
        try { await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
    } catch (e) { console.log('  – เก็บกวาดไม่สำเร็จ: ' + e.message); }
    await db.close();
  }

  console.log('');
  console.log(`ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
