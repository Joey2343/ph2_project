'use strict';
/**
 * หน้าข้อมูลพื้นฐาน สพป.: เรียงหัวข้อ/ลบหัวข้อได้ + ไม่เกิดแถวซ้ำ (ผู้ใช้สั่ง 8 ธ.ค. 2569)
 *   · PUT /office บันทึกตามลำดับที่ส่งมา (sort 1..n)
 *   · หัวข้อใหม่ (ไม่มี id/key) ถูกบันทึกด้วย key อัตโนมัติ (ไม่ปล่อย NULL → ไม่เกิดแถวซ้ำ)
 *   · หัวข้อที่ไม่อยู่ในรายการที่ส่งมา = ถูกลบ
 *   · คืนข้อมูลเดิมทุกครั้งหลังทดสอบ
 *
 * ใช้: node scripts/test-office-sections-order.js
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

  let original = [];

  const get = async () => {
    const res = await fetch(BASE + '/api/office');
    const body = await res.json().catch(() => ({}));
    return body.sections || [];
  };
  const put = async (cookie, sections) => {
    const res = await fetch(BASE + '/api/office', {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sections }),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  try {
    const admin = await db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
    const cookie = 'sid=' + (await auth.newSession(admin.id));

    original = await get();
    check(original.length > 0, 'มีหัวข้อเดิมให้ทดสอบ', String(original.length));

    console.log('');
    console.log('① สลับลำดับหัวข้อ → บันทึกตามลำดับใหม่');
    const reversed = original.slice().reverse().map((s, i) => ({
      id: s.id, key: s.key, title: s.title, content: s.content, sort: i + 1,
    }));
    const r1 = await put(cookie, reversed);
    check(r1.status === 200 && r1.body.ok, 'PUT สำเร็จ', JSON.stringify(r1.body).slice(0, 160));
    const after1 = await get();
    check(after1.map((s) => s.title).join('|') === reversed.map((s) => s.title).join('|'),
      'ลำดับที่บันทึกตรงกับที่ส่งไป', JSON.stringify(after1.map((s) => s.title).slice(0, 5)));

    console.log('');
    console.log('② เพิ่มหัวข้อใหม่ (ไม่มี id/key) → ได้ key อัตโนมัติ ไม่เกิดแถวซ้ำ');
    const beforeCount = after1.length;
    const withNew = after1.map((s, i) => ({ id: s.id, key: s.key, title: s.title, content: s.content, sort: i + 1 }));
    withNew.push({ id: null, key: null, title: `ทดสอบหัวข้อใหม่ ${Date.now()}`, content: 'เนื้อหาทดสอบ', sort: withNew.length + 1 });
    const r2 = await put(cookie, withNew);
    check(r2.status === 200 && r2.body.ok, 'PUT สำเร็จ', JSON.stringify(r2.body).slice(0, 160));
    const after2 = await get();
    check(after2.length === beforeCount + 1, 'จำนวนหัวข้อเพิ่ม 1', `${beforeCount} → ${after2.length}`);
    const added = after2.find((s) => String(s.title).includes('ทดสอบหัวข้อใหม่'));
    check(!!added, 'พบหัวข้อใหม่ที่เพิ่งเพิ่ม');
    check(!!added && String(added.key || '').trim() !== '', 'หัวข้อใหม่มี key (ไม่เป็น NULL)', JSON.stringify(added && added.key));

    // บันทึกซ้ำ (ส่ง id เดิมทั้งหมด) → ต้องไม่เกิดแถวซ้ำ
    const again = after2.map((s, i) => ({ id: s.id, key: s.key, title: s.title, content: s.content, sort: i + 1 }));
    await put(cookie, again);
    const after3 = await get();
    check(after3.length === after2.length, 'บันทึกซ้ำไม่ทำให้จำนวนแถวเพิ่ม', `${after2.length} → ${after3.length}`);

    console.log('');
    console.log('③ ลบหัวข้อ (ไม่ส่งมาในรายการ) → ถูกลบจริง');
    const withoutAdded = after3.filter((s) => s.id !== (added && added.id)).map((s, i) => ({
      id: s.id, key: s.key, title: s.title, content: s.content, sort: i + 1,
    }));
    await put(cookie, withoutAdded);
    const after4 = await get();
    check(after4.length === after3.length - 1, 'จำนวนหัวข้อลดลง 1', `${after3.length} → ${after4.length}`);
    check(!after4.some((s) => String(s.title).includes('ทดสอบหัวข้อใหม่')), 'หัวข้อที่ลบไม่อยู่แล้ว');

    console.log('');
    console.log('④ ส่งชื่อหัวข้อซ้ำมา → เซิร์ฟเวอร์ปฏิเสธ (กันหัวข้อซ้ำใหม่)');
    const dupPayload = after4.map((s, i) => ({ id: s.id, key: s.key, title: s.title, content: s.content, sort: i + 1 }));
    dupPayload.push({
      id: null, key: null, title: after4[0].title, content: 'ซ้ำ', sort: dupPayload.length + 1,
    });
    const r4 = await put(cookie, dupPayload);
    check(r4.status === 400, `PUT ถูกปฏิเสธ (ได้ ${r4.status})`, JSON.stringify(r4.body).slice(0, 160));
    const after5 = await get();
    check(after5.length === after4.length, 'จำนวนหัวข้อยังเท่าเดิม (ไม่มีแถวใหม่เกิดขึ้น)', `${after4.length} → ${after5.length}`);
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    // คืนข้อมูลเดิม (ลำดับ/ชื่อ/เนื้อหา/จำนวน) — สำคัญ: หน้าเว็บจริงใช้ข้อมูลชุดนี้
    try {
      if (original.length) {
        const admin = await db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
        const cookie = 'sid=' + (await auth.newSession(admin.id));
        const restore = original.map((s, i) => ({
          id: s.id, key: s.key, title: s.title, content: s.content, sort: Number(s.sort) || i + 1,
        }));
        const res = await fetch(BASE + '/api/office', {
          method: 'PUT',
          headers: { Cookie: cookie, 'Content-Type': 'application/json' },
          body: JSON.stringify({ sections: restore }),
        });
        if (!res.ok) console.log('  – คืนข้อมูลเดิมไม่สำเร็จ HTTP ' + res.status);
      }
    } catch (e) {
      console.log('  – คืนข้อมูลเดิมไม่สำเร็จ: ' + e.message);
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
