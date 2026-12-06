'use strict';
/**
 * "ส่งต่อ" หนังสือจากรายการหนังสือรับภายในเขต (ผู้ใช้สั่ง 6 ธ.ค. 2569)
 *   · ผู้รับหนังสือ (เจ้าหน้าที่ สพป.) กดส่งต่อ → สร้างใบส่งต่อภายใน (is_dispatch = 1)
 *     ที่มีผู้รับตามที่เลือก
 *   · ใบส่งต่อไปแสดงที่ "หนังสือรับภายในเขต" ของผู้รับแต่ละคน
 *   · ผู้ส่งเองก็เห็นใบที่ตัวเองส่ง
 *
 * ใช้: node scripts/test-doc-forward.js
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
  const madeUsers = [];
  const madeDocs = [];

  const mkUser = async (tag) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzfwd_${tag}_${stamp}`, hash, 'นาย', `ทดสอบ ส่งต่อ ${tag}`, 'เจ้าหน้าที่',
      'กลุ่มทดสอบส่งต่อ', 'staff', 'active', 'office',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const idsOf = async (p, cookie) => {
    const res = await fetch(BASE + p, { headers: { Cookie: cookie } });
    const body = await res.json().catch(() => ({}));
    return (body.documents || []).map((d) => Number(d.id));
  };

  try {
    const sender = await mkUser('sender');
    const recvB = await mkUser('b');
    const recvC = await mkUser('c');
    const nameOf = async (id) => {
      const u = await db.prepare('SELECT title, full_name FROM users WHERE id = ?').get(id);
      return `${u.title || ''} ${u.full_name || ''}`.trim();
    };

    // หนังสือต้นฉบับ (ใบส่งต่อภายในที่ sender ได้รับ)
    const origin = await db.prepare(`INSERT INTO documents
      (doc_type, doc_no, reg_no, title, from_org, to_org, date, created_by, sender_type, body_text, created_at, is_dispatch)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      'outgoing', 'ทดสอบ/ต้นฉบับ/' + stamp, 'รับ-' + stamp,
      `ทดสอบส่งต่อหนังสือ ${stamp}`, 'กลุ่มต้นทาง', 'ส่งถึงผู้รับ',
      '2026-12-06', recvB, 'office', 'เนื้อหาต้นฉบับ', '2026-12-06 09:00:00', 1
    );
    const originId = Number(origin.insertId);
    madeDocs.push(originId);
    await db.prepare('INSERT INTO document_recipients (document_id, user_id) VALUES (?,?)').run(originId, sender);

    const cSender = 'sid=' + (await auth.newSession(sender));
    const cB = 'sid=' + (await auth.newSession(recvB));
    const cC = 'sid=' + (await auth.newSession(recvC));

    console.log('');
    console.log('① ผู้รับกด "ส่งต่อ" → สร้างใบส่งต่อภายในให้ผู้รับที่เลือก');
    const fd = new FormData();
    fd.append('doc_type', 'outgoing');
    fd.append('title', `ทดสอบส่งต่อหนังสือ ${stamp}`);
    fd.append('doc_no', 'ทดสอบ/ต้นฉบับ/' + stamp);
    fd.append('reg_no', 'รับ-' + stamp);
    fd.append('from_org', 'ผู้ส่งต่อ (ทดสอบ)');
    fd.append('workgroup', 'กลุ่มทดสอบส่งต่อ');
    fd.append('to_org', `${await nameOf(recvB)}, ${await nameOf(recvC)}`);
    fd.append('date', '2026-12-06');
    fd.append('body_text', 'เนื้อหาต้นฉบับ');
    fd.append('sender_type', 'office');
    fd.append('is_dispatch', '1');

    const res = await fetch(BASE + '/api/documents', { method: 'POST', headers: { Cookie: cSender }, body: fd });
    const body = await res.json().catch(() => ({}));
    const newId = Number(body.id);
    if (newId) madeDocs.push(newId);
    check(res.status === 200 && newId > 0, 'สร้างใบส่งต่อสำเร็จ', JSON.stringify(body).slice(0, 180));

    const row = newId ? await db.prepare('SELECT is_dispatch, reg_no, doc_no, title, sender_type FROM documents WHERE id = ?').get(newId) : null;
    check(row && Number(row.is_dispatch) === 1, 'ใบใหม่เป็นใบส่งต่อภายใน (is_dispatch = 1)', JSON.stringify(row));
    check(row && String(row.reg_no || '') === 'รับ-' + stamp, 'คงเลขหนังสือรับของต้นฉบับ', JSON.stringify(row && row.reg_no));

    const recips = newId
      ? (await db.prepare('SELECT user_id FROM document_recipients WHERE document_id = ?').all(newId)).map((r) => Number(r.user_id)).sort()
      : [];
    const wantRecips = [recvB, recvC].sort();
    check(JSON.stringify(recips) === JSON.stringify(wantRecips), 'ผู้รับ = คนที่เลือกทั้ง 2 คน',
      JSON.stringify({ got: recips, want: wantRecips }));

    console.log('');
    console.log('② ใบส่งต่อไปแสดงที่ "หนังสือรับภายในเขต" ของผู้รับ');
    const bIds = await idsOf('/api/my-incoming?source=office', cB);
    const cIds = await idsOf('/api/my-incoming?source=office', cC);
    check(bIds.includes(newId), 'ผู้รับ B เห็นใบส่งต่อ', JSON.stringify(bIds.slice(0, 5)));
    check(cIds.includes(newId), 'ผู้รับ C เห็นใบส่งต่อ', JSON.stringify(cIds.slice(0, 5)));

    const sIds = await idsOf('/api/my-incoming?source=office', cSender);
    check(!sIds.includes(newId), 'ผู้ส่ง "ไม่เห็น" ใบที่ตัวเองส่งต่อในกล่องรับ (ส่งถึงผู้รับเท่านั้น)',
      JSON.stringify(sIds.slice(0, 5)));

    const bSchool = await idsOf('/api/my-incoming?source=school', cB);
    check(!bSchool.includes(newId), 'ไม่ปนไปแท็บ "จากสถานศึกษา"', JSON.stringify(bSchool.slice(0, 5)));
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
