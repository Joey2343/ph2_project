'use strict';
/**
 * ทดสอบแจ้งเตือน Telegram ของเมนู "แจ้งเหตุ" (ผู้ใช้สั่ง 30 พ.ย. 2569)
 *
 * กติกาที่ต้องผ่าน
 *   ① แจ้งเหตุใหม่ → ข้อความถึง "เจ้าหน้าที่ที่ถูกกำหนด" (settings.incident_staff)
 *      · เฉพาะเจ้าหน้าที่ สพป. ที่ตั้ง Telegram ไว้ (ไม่ส่งถึงเจ้าหน้าที่สถานศึกษา/คนไม่มี chat id)
 *   ② เจ้าหน้าที่เปลี่ยนสถานะ → ข้อความถึง "เจ้าของเรื่อง"
 *
 * วิธีทดสอบ (ไม่ส่งข้อความจริง) — แทน fetch ด้วยตัวจับการเรียก
 * ใช้: node scripts/test-incident-telegram.js
 */
const path = require('path');

let pass = 0;
let fail = 0;
function check(ok, name, detail = '') {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; console.log(`  ✖ ${name}`); if (detail) console.log(`      ${detail}`); }
}

const ROOT = path.join(__dirname, '..');
delete process.env.TELEGRAM_DISABLED; // เทสต์นี้จับ fetch เอง ไม่ส่งจริง

(async () => {
  const db = require(path.join(ROOT, 'db.js'));
  await db.init();

  const TAG = `__tit_${Date.now().toString(36)}`;
  const madeUsers = [];
  const mkUser = async (name, token, chat, group = 'office') => {
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, first_name, last_name, full_name, status, role, user_group,
       can_approve, telegram_token, telegram_chat_id)
      VALUES (?,?,'นาย',?,?,?,'active','staff',?, 0, ?, ?)`)
      .run(`${TAG}_${name}`, 'TEST-ONLY-NOT-A-REAL-HASH', name, 'ทดสอบ', `${name} ทดสอบ`, group, token || null, chat || null);
    const id = Number(info.lastInsertRowid);
    madeUsers.push(id);
    return id;
  };

  const staffOk = await mkUser('staffok', 'TEST-TOKEN-STAFF', 'TEST-CHAT-STAFF');
  const staffSchool = await mkUser('staffschool', 'TEST-TOKEN-SCHOOL', 'TEST-CHAT-SCHOOL', 'school');
  const staffNoTg = await mkUser('staffnotg', null, null);
  const owner = await mkUser('owner', 'TEST-TOKEN-OWNER', 'TEST-CHAT-OWNER');
  const outsider = await mkUser('outsider', 'TEST-TOKEN-OUT', 'TEST-CHAT-OUT');

  const oldStaff = await db.prepare("SELECT value FROM settings WHERE `key` = 'incident_staff'").get();
  await db.prepare("INSERT INTO settings (`key`, value) VALUES ('incident_staff', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)")
    .run(JSON.stringify([staffOk, staffSchool, staffNoTg]));

  const ins = await db.prepare(`INSERT INTO disasters
    (type, title, location, district, date, time, detail, damage, status, user_id)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
    'ภัยดิจิทัล เทคโนโลยี และความมั่นคงปลอดภัยสารสนเทศ', 'ทดสอบแจ้งเตือนแจ้งเหตุ', 'โรงเรียนทดสอบ', 'ลอง',
    '2026-11-30', '09:30', 'รายละเอียดทดสอบ', 'ไม่มีความเสียหาย', 'reported', owner
  );
  const incidentId = Number(ins.lastInsertRowid);

  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    sent.push({ url: String(url), body: JSON.parse(opts.body) });
    return { ok: true, status: 200, text: async () => '{}' };
  };

  try {
    const telegram = require(path.join(ROOT, 'lib', 'telegram.js'));

    console.log('');
    console.log('① แจ้งเหตุใหม่ → ส่งถึงเจ้าหน้าที่ที่ถูกกำหนด (สพป. + มี Telegram)');
    sent.length = 0;
    await telegram.notifyIncidentReported(incidentId);
    const chats = sent.map((s) => s.body.chat_id);
    check(chats.includes('TEST-CHAT-STAFF'), 'ส่งถึงเจ้าหน้าที่ที่กำหนด', JSON.stringify(chats));
    check(!chats.includes('TEST-CHAT-SCHOOL'), 'ไม่ส่งถึงเจ้าหน้าที่สถานศึกษา');
    check(!chats.includes('TEST-CHAT-OWNER'), 'ไม่ส่งถึงเจ้าของเรื่องตอนแจ้งเหตุ');
    check(sent.length === 1, 'ส่งครั้งเดียว (เจ้าหน้าที่ที่มี Telegram)', `ส่งไป ${sent.length} ครั้ง`);
    const t1 = sent.length ? sent[0].body.text : '';
    check(t1.includes('มีการแจ้งเหตุใหม่'), 'ข้อความบอกว่ามีการแจ้งเหตุใหม่', t1.slice(0, 100));
    check(t1.includes('ทดสอบแจ้งเตือนแจ้งเหตุ'), 'ข้อความมีเรื่องที่แจ้ง');
    check(t1.includes('30/11/2569'), 'ข้อความมีวันที่แบบ พ.ศ.');

    console.log('');
    console.log('② เจ้าหน้าที่เปลี่ยนสถานะ → ส่งถึงเจ้าของเรื่อง');
    sent.length = 0;
    await telegram.notifyIncidentStatus(incidentId, 'เจ้าหน้าที่ทดสอบ', 'กำลังดำเนินการ');
    const chats2 = sent.map((s) => s.body.chat_id);
    check(chats2.includes('TEST-CHAT-OWNER'), 'ส่งถึงเจ้าของเรื่อง', JSON.stringify(chats2));
    check(!chats2.includes('TEST-CHAT-STAFF'), 'ไม่ส่งซ้ำถึงเจ้าหน้าที่');
    const t2 = sent.length ? sent[0].body.text : '';
    check(t2.includes('อัปเดตสถานะการแจ้งเหตุ'), 'ข้อความแจ้งอัปเดตสถานะ', t2.slice(0, 100));
    check(t2.includes('กำลังดำเนินการ'), 'ข้อความระบุสถานะใหม่');
    check(t2.includes('เจ้าหน้าที่ทดสอบ'), 'ข้อความระบุผู้ดำเนินการ');
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    globalThis.fetch = realFetch;
    try {
      await db.prepare('DELETE FROM disasters WHERE id = ?').run(incidentId);
      if (oldStaff === undefined || oldStaff === null) {
        await db.prepare("DELETE FROM settings WHERE `key` = 'incident_staff'").run();
      } else {
        await db.prepare("INSERT INTO settings (`key`, value) VALUES ('incident_staff', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)")
          .run(oldStaff.value);
      }
      for (const id of madeUsers) {
        try { await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
    } catch (e) {
      console.log('  – เก็บกวาดไม่สำเร็จ: ' + e.message);
    }
    await db.close();
  }

  console.log('');
  console.log(`ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('ทดสอบล้มเหลว:', e);
  process.exit(1);
});
