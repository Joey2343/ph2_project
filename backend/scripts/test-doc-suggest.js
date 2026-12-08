'use strict';
/**
 * GET /doc-suggest — คำที่เคยพิมพ์ในฟอร์มลงทะเบียนรับหนังสือ (ผู้ใช้สั่ง 8 ธ.ค. 2569)
 *   kind=from     → from_org ที่เคยกรอก (ใหม่ → เก่า · ไม่ซ้ำ)
 *   kind=filename → ชื่อไฟล์แนบที่เคยตั้ง (แยกด้วยจุลภาค · ไม่ซ้ำ)
 *
 * ใช้: node scripts/test-doc-suggest.js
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

  const stamp = Date.now();
  const madeDocs = [];
  const madeUsers = [];

  const mkUser = async () => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzsugg_${stamp}`, hash, 'นาย', 'ทดสอบ คำแนะนำ', 'เจ้าหน้าที่',
      'กลุ่มทดสอบคำแนะนำ', 'staff', 'active', 'office',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const mkDoc = async (creator, fromOrg, fileNames) => {
    const info = await db.prepare(`INSERT INTO documents
      (doc_type, doc_no, title, from_org, to_org, date, created_by, sender_type,
       body_text, created_at, file_names)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      'incoming', 'ทดสอบ/คำแนะนำ/' + stamp, 'ทดสอบคำแนะนำ', fromOrg, 'สพป.แพร่ เขต 2',
      '2026-12-08', creator, 'school', 'เนื้อหา', '2026-12-08 09:00:00', fileNames
    );
    const id = Number(info.insertId);
    madeDocs.push(id);
    return id;
  };

  const get = async (p, cookie) => {
    const res = await fetch(BASE + p, { headers: { Cookie: cookie } });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  try {
    const user = await mkUser();
    const cookie = 'sid=' + (await auth.newSession(user));

    const fromA = `ทดสอบหน่วยงาน ก ${stamp}`;
    const fromB = `ทดสอบหน่วยงาน ข ${stamp}`;
    await mkDoc(user, fromA, `ใบนำส่ง, หนังสือเชิญประชุม ${stamp}`);
    await mkDoc(user, fromB, 'ใบนำส่ง');
    await mkDoc(user, fromB, ''); // ซ้ำ + ไม่มีชื่อไฟล์ → ต้องไม่เพิ่ม
    // ข้อมูลแบบ JSON array (รูปแบบที่หน้าเว็บบันทึกจริง) — ต้องไม่ติด " [ ]
    await mkDoc(user, `${fromA} JSON`, JSON.stringify([`ใบนำส่ง JSON ${stamp}`, 'รายงานประชุม.pdf']));

    console.log('');
    console.log('① kind=from → หน่วยงานที่เคยกรอก (ใหม่ → เก่า · ไม่ซ้ำ)');
    const r1 = await get('/api/doc-suggest?kind=from', cookie);
    check(r1.status === 200, 'ตอบ 200', String(r1.status));
    const items1 = r1.body.items || [];
    check(items1.includes(fromA) && items1.includes(fromB), 'มีทั้ง 2 รายการที่สร้าง',
      JSON.stringify(items1.slice(0, 5)));
    check(items1.filter((x) => x === fromB).length === 1, 'ไม่แสดงค่าซ้ำ', JSON.stringify(items1.filter((x) => x === fromB).length));
    check(items1.length <= 50, 'ไม่เกิน 50 รายการ', String(items1.length));

    console.log('');
    console.log('② kind=filename → ชื่อไฟล์ที่เคยตั้ง (แยกด้วยจุลภาค)');
    const r2 = await get('/api/doc-suggest?kind=filename', cookie);
    check(r2.status === 200, 'ตอบ 200', String(r2.status));
    const items2 = r2.body.items || [];
    check(items2.includes('ใบนำส่ง'), 'มีชื่อไฟล์ "ใบนำส่ง"', JSON.stringify(items2.slice(0, 5)));
    check(items2.includes(`หนังสือเชิญประชุม ${stamp}`), 'แยกชื่อที่คั่นด้วยจุลภาคถูกต้อง',
      JSON.stringify(items2.slice(0, 5)));
    check(items2.filter((x) => x === 'ใบนำส่ง').length === 1, 'ไม่แสดงชื่อซ้ำ', String(items2.filter((x) => x === 'ใบนำส่ง').length));

    console.log('');
    console.log('③ ชื่อไฟล์แบบ JSON array → ไม่มีเครื่องหมาย [ ] " ติดมา');
    check(items2.includes(`ใบนำส่ง JSON ${stamp}`), 'แยกชื่อจาก JSON array ได้',
      JSON.stringify(items2.slice(0, 6)));
    check(items2.includes('รายงานประชุม.pdf'), 'มีชื่อไฟล์ตัวที่ 2 ของ array');
    check(items2.every((x) => !/[[\]"]/.test(x)), 'ไม่มีอักขระ [ ] " ในรายการแนะนำ',
      JSON.stringify(items2.filter((x) => /[[\]"]/.test(x)).slice(0, 5)));

    console.log('');
    console.log('④ ไม่ล็อกอิน → 401');
    const anon = await fetch(BASE + '/api/doc-suggest?kind=from');
    check(anon.status === 401, `ตอบ 401 (ได้ ${anon.status})`);
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeDocs) {
        try { await db.prepare('DELETE FROM document_recipients WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM document_school_targets WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM documents WHERE id = ?').run(id); } catch (e) { /* ignore */ }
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
  console.error(e);
  process.exit(1);
});
