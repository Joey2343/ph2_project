'use strict';
/**
 * ทดสอบ "เก็บคีย์เวิร์ด เรื่อง / หนังสือจาก / ถึง / หมายเหตุ ไว้ตลอด" (ผู้ใช้สั่ง 15 ธ.ค. 2569)
 *
 * ① สร้างหนังสือ → ค่าที่กรอกถูกเก็บใน doc_keywords และอยู่ในคำแนะนำทุกช่อง
 * ② ลบหนังสือ → คีย์เวิร์ดยังอยู่ (ไม่หายตามเอกสาร)
 * ③ แก้ไขหนังสือ → ค่าใหม่ถูกเก็บเพิ่ม
 * ④ หนังสือลับ (is_secret=1) → ไม่ถูกเก็บเป็นคีย์เวิร์ด (กันข้อมูลลับรั่ว)
 *
 * ใช้: node scripts/test-doc-keywords.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const TAG = 'zzkw' + Date.now();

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
  const admin = await db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
  const cookie = 'sid=' + (await auth.newSession(admin.id));
  const madeDocs = [];

  const getJson = async (url) => {
    const r = await fetch(BASE + url, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(20000) });
    try { return await r.json(); } catch (e) { return {}; }
  };
  const postDoc = async (fields) => {
    const fd = new FormData();
    Object.entries(fields).forEach(([k, v]) => fd.append(k, String(v)));
    const r = await fetch(BASE + '/api/documents', { method: 'POST', headers: { Cookie: cookie }, body: fd, signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (j.id) madeDocs.push(j.id);
    return { status: r.status, body: j };
  };
  const has = (arr, value) => Array.isArray(arr) && arr.some((x) => String(x) === value);

  try {
    check(!!admin, 'พบบัญชีผู้ดูแลระบบ');

    console.log('');
    console.log('① สร้างหนังสือ → เก็บคีย์เวิร์ดครบ 4 ช่อง');
    const title = `${TAG} เรื่อง`;
    const from = `${TAG} หนังสือจาก`;
    const to = `${TAG} ถึง`;
    const note = `${TAG} หมายเหตุ`;
    const created = await postDoc({
      doc_type: 'outgoing', sender_type: 'registered', date: '2026-12-15',
      title, from_org: from, to_org: to, note,
    });
    check(created.status === 200 && created.body.id, `POST /documents → 200 (ได้ ${created.status})`, JSON.stringify(created.body));
    const docId = Number(created.body.id);

    for (const [kind, value] of [['title', title], ['from', from], ['to', to], ['note', note]]) {
      const r = await getJson('/api/doc-suggest?kind=' + kind);
      check(has(r.items, value), `คำแนะนำ kind=${kind} มีค่าที่เพิ่งบันทึก`, JSON.stringify((r.items || []).slice(0, 5)));
    }
    const subj = await getJson('/api/doc-subjects?kind=documents&scope=all');
    check(has(subj.subjects, title), 'ช่อง "เรื่อง" (/doc-subjects) มีค่าที่เพิ่งบันทึก');

    console.log('');
    console.log('② ลบหนังสือ → คีย์เวิร์ดยังอยู่ตลอด');
    const del = await fetch(BASE + '/api/documents/' + docId, { method: 'DELETE', headers: { Cookie: cookie }, signal: AbortSignal.timeout(20000) });
    check(del.status === 200, `DELETE /documents/:id → 200 (ได้ ${del.status})`);
    madeDocs.splice(madeDocs.indexOf(docId), 1);
    const afterDel = await getJson('/api/doc-suggest?kind=to');
    check(has(afterDel.items, to), 'ลบหนังสือแล้วช่อง "ถึง" ยังแนะนำค่าเดิม');

    console.log('');
    console.log('③ แก้ไขหนังสือ → เก็บค่าใหม่เพิ่ม');
    const doc2 = await postDoc({
      doc_type: 'outgoing', sender_type: 'registered', date: '2026-12-15',
      title: `${TAG} เรื่อง 2`, to_org: to, note: `${TAG} หมายเหตุ เดิม`,
    });
    check(doc2.status === 200 && doc2.body.id, `สร้างหนังสือฉบับที่ 2 (ได้ ${doc2.status})`);
    const noteNew = `${TAG} หมายเหตุ แก้ไข`;
    const fd = new FormData();
    fd.append('note', noteNew);
    const put = await fetch(BASE + '/api/documents/' + doc2.body.id, { method: 'PUT', headers: { Cookie: cookie }, body: fd, signal: AbortSignal.timeout(20000) });
    check(put.status === 200, `PUT /documents/:id → 200 (ได้ ${put.status})`);
    const afterPut = await getJson('/api/doc-suggest?kind=note');
    check(has(afterPut.items, noteNew), 'แก้ไขแล้วช่อง "หมายเหตุ" มีค่าใหม่เป็นคำแนะนำ');

    console.log('');
    console.log('④ หนังสือลับ → ไม่เก็บเป็นคีย์เวิร์ด');
    const secretTitle = `${TAG} เรื่องลับ`;
    const sec = await postDoc({
      doc_type: 'outgoing', sender_type: 'registered', date: '2026-12-15',
      title: secretTitle, to_org: `${TAG} ถึง`, note: `${TAG} หมายเหตุลับ`,
      is_secret: 1, secret_code: 'test1234',
    });
    check(sec.status === 200 && sec.body.id, `สร้างหนังสือลับ (ได้ ${sec.status})`, JSON.stringify(sec.body));
    const secretSuggest = await getJson('/api/doc-suggest?kind=title');
    check(!has(secretSuggest.items, secretTitle), 'หนังสือลับไม่ถูกเก็บในคำแนะนำ');
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 5).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeDocs) {
        try { await fetch(BASE + '/api/documents/' + id, { method: 'DELETE', headers: { Cookie: cookie } }); } catch (e) { /* ignore */ }
      }
      // ล้างคีย์เวิร์ดของเทสต์ (ตารางเก็บถาวรโดยตั้งใจ — แต่ไม่ควรมีขยะของเทสต์ค้าง)
      try { await db.prepare("DELETE FROM doc_keywords WHERE value LIKE ?").run('%' + TAG + '%'); } catch (e) { /* ignore */ }
    } catch (e) { console.log('  – เก็บกวาดไม่สำเร็จ: ' + e.message); }
    await db.close();
  }

  console.log('');
  console.log(`ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
