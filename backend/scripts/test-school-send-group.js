'use strict';
/**
 * โรงเรียนส่งหนังสือถึง "กลุ่มงาน" ใน สพป. (ผู้ใช้สั่ง 4 ธ.ค. 2569)
 *   · ค่าเริ่มต้น = ส่งถึงเจ้าหน้าที่สารบัญเขต → ลงทะเบียนรับ (reg_no มีค่า)
 *   · เลือกกลุ่มงาน → ส่งถึงบุคลากรในกลุ่มนั้นตรง ๆ · ไม่ผ่านสารบัญเขต · ไม่ลงทะเบียนรับ
 *
 * ใช้: node scripts/test-school-send-group.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const SCHOOL_CODE = '99000811';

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
  const madeDocs = [];

  const mkSchoolUser = async () => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzsendgrp_${Date.now()}`, hash, 'นาย', 'ทดสอบ ส่งเข้ากลุ่ม', 'ครู',
      `${SCHOOL_CODE} โรงเรียนทดสอบส่งกลุ่ม`, 'staff', 'active', 'school', SCHOOL_CODE,
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const post = async (cookie, fields) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    const res = await fetch(BASE + '/api/documents', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: fd,
    });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  };

  const recips = async (docId) => {
    return db.prepare(`SELECT r.user_id, u.workplace, COALESCE(u.user_group, 'office') AS ug
                         FROM document_recipients r JOIN users u ON u.id = r.user_id
                        WHERE r.document_id = ?`).all(docId);
  };

  try {
    const groupRows = await db.prepare(`SELECT workplace, COUNT(*) AS c FROM users
      WHERE COALESCE(user_group, 'office') <> 'school' AND status = 'active'
        AND COALESCE(workplace, '') <> ''
      GROUP BY workplace ORDER BY c DESC`).all();
    const group = groupRows.length ? String(groupRows[0].workplace) : '';
    const groupUsers = group
      ? (await db.prepare(`SELECT id FROM users WHERE COALESCE(user_group,'office') <> 'school'
                            AND status = 'active' AND workplace = ?`).all(group)).map((r) => Number(r.id))
      : [];
    const clerks = (await db.prepare("SELECT user_id FROM document_staff WHERE staff_type = 'office'").all())
      .map((r) => Number(r.user_id));

    const schoolId = await mkSchoolUser();
    const cookie = 'sid=' + (await auth.newSession(schoolId));

    console.log('');
    console.log('① เลือกกลุ่มงาน → ส่งถึงบุคลากรในกลุ่มนั้นตรง ๆ');
    if (!group) {
      check(false, 'พบกลุ่มงานของเจ้าหน้าที่ สพป. ในฐานข้อมูลทดสอบ');
    } else {
      const r1 = await post(cookie, {
        doc_type: 'outgoing', doc_no: 'ทดสอบ/ส่งกลุ่ม/1', title: 'ทดสอบส่งถึงกลุ่มงาน',
        from_org: `${SCHOOL_CODE} โรงเรียนทดสอบส่งกลุ่ม`, to_org: 'กลุ่ม:' + group,
        date: '2026-12-04', body_text: 'เนื้อหา', sender_type: 'school',
      });
      const docId = Number(r1.body && r1.body.id);
      if (docId) madeDocs.push(docId);
      check(r1.status === 200 && docId > 0, 'บันทึกหนังสือสำเร็จ', JSON.stringify(r1.body).slice(0, 200));

      const row = docId ? await db.prepare('SELECT reg_no, is_registered, to_org FROM documents WHERE id = ?').get(docId) : null;
      check(!!row, 'พบหนังสือที่บันทึก');
      check(row && String(row.reg_no || '') === '', 'ไม่ลงทะเบียนรับ (ไม่มีเลขหนังสือรับ)', JSON.stringify(row && row.reg_no));
      check(row && Number(row.is_registered) === 0, 'is_registered = 0', JSON.stringify(row && row.is_registered));

      const list = docId ? await recips(docId) : [];
      const gotIds = list.map((r) => Number(r.user_id)).sort();
      const wantIds = [...groupUsers].sort();
      check(JSON.stringify(gotIds) === JSON.stringify(wantIds),
        'ผู้รับ = บุคลากรทุกคนในกลุ่มงานนั้น', JSON.stringify({ got: gotIds, want: wantIds, group }));
      check(list.every((r) => String(r.workplace) === group),
        'ผู้รับเป็นของกลุ่มงานที่เลือกเท่านั้น', JSON.stringify(list.map((r) => r.workplace)));
      check(list.every((r) => String(r.ug) !== 'school'),
        'ไม่มีผู้รับฝั่งสถานศึกษาปนเข้ามา', JSON.stringify(list.map((r) => r.ug)));
      check(groupUsers.length > 1 && list.length === groupUsers.length,
        'ไม่ได้ส่งถึงเฉพาะเจ้าหน้าที่สารบัญเขต (ส่งถึงทุกคนในกลุ่ม)',
        JSON.stringify({ groupUsers: groupUsers.length, recipients: list.length, clerks }));

      console.log('');
      console.log('② ไม่เลือก (ค่าเริ่มต้น) → ส่งถึงเจ้าหน้าที่สารบัญเขต + ลงทะเบียนรับ');
      const r2 = await post(cookie, {
        doc_type: 'outgoing', doc_no: 'ทดสอบ/ส่งกลุ่ม/2', title: 'ทดสอบส่งถึงสารบัญเขต',
        from_org: `${SCHOOL_CODE} โรงเรียนทดสอบส่งกลุ่ม`,
        to_org: 'สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2',
        date: '2026-12-04', body_text: 'เนื้อหา', sender_type: 'school',
      });
      const docId2 = Number(r2.body && r2.body.id);
      if (docId2) madeDocs.push(docId2);
      check(r2.status === 200 && docId2 > 0, 'บันทึกหนังสือสำเร็จ', JSON.stringify(r2.body).slice(0, 200));

      const row2 = docId2 ? await db.prepare('SELECT reg_no FROM documents WHERE id = ?').get(docId2) : null;
      check(!!row2 && String(row2.reg_no || '').trim() !== '', 'ได้เลขหนังสือรับอัตโนมัติ (ลงทะเบียนรับ)',
        JSON.stringify(row2 && row2.reg_no));
      const list2 = docId2 ? await recips(docId2) : [];
      const got2 = list2.map((r) => Number(r.user_id)).sort();
      const want2 = [...new Set(clerks)].sort();
      check(clerks.length > 0 && JSON.stringify(got2) === JSON.stringify(want2),
        'ผู้รับ = เจ้าหน้าที่สารบัญเขต', JSON.stringify({ got: got2, want: want2 }));
    }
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
