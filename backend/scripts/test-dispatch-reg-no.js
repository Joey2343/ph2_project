'use strict';
/**
 * ทดสอบ "ใบส่งต่อภายในต้องมีเลขหนังสือรับของต้นฉบับ" (ผู้ใช้แจ้ง 3 ธ.ค. 2569)
 *
 * อาการ: กลุ่มนิเทศฯ ไม่เห็นเลขรับ 15879 ในรายการหนังสือรับ เพราะใบส่งต่อที่สร้างจาก
 *        หน้าส่งไปรณีย์ไม่มีเลขรับของต้นฉบับ
 *
 * กติกาที่ผ่าน
 *   ① ใบส่งต่อที่ยังไม่มีเลขรับ + มีหนังสือลงทะเบียนเรื่องเดียวกัน → backfill เติมเลขให้
 *   ② ถ้าเจอหนังสือลงทะเบียนหลายฉบับเรื่องเดียวกัน (ไม่ชัดเจน) → ไม่เติม (กันเลขผิดฉบับ)
 *   ③ ใบส่งต่อที่ group ได้รับ มองเห็นเลขรับใน /my-incoming
 *
 * ใช้: node scripts/test-dispatch-reg-no.js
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
  const madeDocs = [];
  const stamp = String(Date.now());

  const mkUser = async (tag, workplace) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzdreg_${tag}_${Date.now()}`, hash, 'นาย', `ทดสอบ ใบส่งต่อ ${tag}`, 'เจ้าหน้าที่',
      workplace, 'staff', 'active', 'office', '', '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const mkDoc = async (fields, recipients) => {
    const info = await db.prepare(`INSERT INTO documents
      (doc_type, doc_no, reg_no, title, from_org, to_org, date, created_by, sender_type,
       is_registered, is_dispatch, body_text, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      fields.doc_type || 'outgoing', fields.doc_no || '', fields.reg_no || '', fields.title,
      fields.from_org || '', fields.to_org || '', fields.date || '2026-12-03',
      fields.created_by, fields.sender_type || 'office',
      Number(fields.is_registered) ? 1 : 0, Number(fields.is_dispatch) ? 1 : 0,
      'เนื้อหา', '2026-12-03 09:00:00'
    );
    const id = Number(info.insertId);
    madeDocs.push(id);
    for (const uid of recipients || []) {
      await db.prepare('INSERT INTO document_recipients (document_id, user_id) VALUES (?,?)').run(id, uid);
    }
    return id;
  };

  const findRow = (body, id) => (body && body.documents ? body.documents : []).find((d) => Number(d.id) === id) || null;

  try {
    const clerk = await mkUser('clerk', 'กลุ่มอำนวยการ');
    const staff = await mkUser('staff', 'กลุ่มนิเทศติดตามและประเมินผลการจัดการศึกษา');

    console.log('');
    console.log('① backfill เติมเลขรับให้ใบส่งต่อ (จับคู่ด้วยเรื่อง + วันที่)');
    const titleA = `ทดสอบเชิญประชุม ${stamp}`;
    const srcA = await mkDoc({
      doc_type: 'incoming', doc_no: 'ที่ ศธ 04110.011/580', reg_no: '15879', title: titleA,
      from_org: '54020085 โรงเรียนทดสอบ', to_org: 'สพป.แพร่ เขต 2', created_by: clerk,
      sender_type: 'school', is_registered: 1,
    });
    const dispatchA = await mkDoc({
      title: titleA, from_org: 'กลุ่มอำนวยการ', to_org: 'กลุ่ม:กลุ่มนิเทศติดตามและประเมินผลการจัดการศึกษา',
      created_by: clerk, is_dispatch: 1,
    }, [staff]);

    await db.migrate();

    const rowA = await db.prepare('SELECT reg_no, doc_no FROM documents WHERE id = ?').get(dispatchA);
    check(String(rowA.reg_no || '') === '15879', 'ใบส่งต่อได้เลขรับของต้นฉบับ', JSON.stringify(rowA));
    check(String(rowA.doc_no || '') === 'ที่ ศธ 04110.011/580', 'ได้เลขที่หนังสือของต้นฉบับด้วย', JSON.stringify(rowA));

    console.log('');
    console.log('② เรื่องเดียวกันหลายฉบับ (ไม่ชัดเจน) → ไม่เติม');
    const titleB = `ทดสอบกำกวม ${stamp}`;
    await mkDoc({ doc_type: 'incoming', reg_no: '20001', title: titleB, created_by: clerk, sender_type: 'school', is_registered: 1 });
    await mkDoc({ doc_type: 'incoming', reg_no: '20002', title: titleB, created_by: clerk, sender_type: 'school', is_registered: 1 });
    const dispatchB = await mkDoc({ title: titleB, created_by: clerk, is_dispatch: 1 }, [staff]);

    await db.migrate();
    const rowB = await db.prepare('SELECT reg_no FROM documents WHERE id = ?').get(dispatchB);
    check(!String(rowB.reg_no || '').trim(), 'ไม่เติมเมื่อจับคู่ไม่ชัดเจน', JSON.stringify(rowB));

    console.log('');
    console.log('③ ผู้รับ (กลุ่ม) เห็นเลขรับในรายการหนังสือรับ');
    const cookie = 'sid=' + (await auth.newSession(staff));
    const res = await fetch(BASE + '/api/my-incoming', { headers: { Cookie: cookie } });
    const body = await res.json().catch(() => ({}));
    const row = findRow(body, dispatchA);
    check(!!row, 'กลุ่มเห็นใบส่งต่อในรายการ', JSON.stringify(res.status));
    check(row && String(row.reg_no || '') === '15879', 'และเห็นเลขหนังสือรับ 15879', JSON.stringify(row && row.reg_no));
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
