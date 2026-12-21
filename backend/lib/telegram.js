'use strict';
/**
 * แจ้งเตือนผ่าน Telegram Bot
 * ส่งข้อความไปยัง ChatID ของผู้ใช้ ตาม Telegram Token Key + ChatID
 * ที่สมาชิกกรอกไว้ในข้อมูลส่วนตัว (ตาราง users: telegram_token / telegram_chat_id)
 *
 * หมายเหตุ: Telegram API ไม่รองรับการระบุสีตัวอักษรโดยตรง
 * จึงใช้ 🟢/✅ (สีเขียว = อนุมัติ) และ 🔴/❌ (สีแดง = ไม่อนุมัติ) เป็นสัญลักษณ์สี
 *
 * TELEGRAM_API_BASE ใช้สำหรับทดสอบกับเซิร์ฟเวอร์จำลองในเครื่อง (ค่าเริ่มต้นคือ API จริง)
 *
 * ⚠️ TELEGRAM_DISABLED=1 = ปิดการส่งทั้งหมด (ไม่ยิง fetch ออกนอกเครื่องเลย)
 *    ใช้กับเซิร์ฟเวอร์ที่ชุดทดสอบ (`npm run verify`) เปิดขึ้นเอง
 *    เพราะฐาน dev ในเครื่องมี telegram_token/chat_id จริงของผู้ใช้
 *    เคยเกิดเหตุ: เทสต์อนุมัติคำขอลา/ไปราชการของผู้ใช้จริง → ผู้ใช้ได้ข้อความ
 *    "🟢✅ ... ได้รับการอนุมัติแล้ว" ของรายการที่เทสต์ลบไปแล้ว (25 ต.ค. 2569)
 */
const db = require('../db');
const approvals = require('./approvals');
const htmlText = require('./html-text');
const API_BASE = process.env.TELEGRAM_API_BASE || 'https://api.telegram.org';

/** แปลงวันที่ YYYY-MM-DD → DD/MM/PPPP (ปี พ.ศ. ไทย) */
function thaiDate(iso) {
  const parts = String(iso || '').split('-');
  if (parts.length !== 3) return iso || '-';
  const y = Number(parts[0]), m = Number(parts[1]), d = Number(parts[2]);
  if (!y || !m || !d) return iso || '-';
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y + 543}`;
}

/** แปลงช่วงวันที่ (ถ้าเท่ากันแสดงวันเดียว) */
function thaiDateRange(from, to) {
  if (!from && !to) return '-';
  const f = thaiDate(from), t = thaiDate(to);
  return from && to && from !== to ? `${f} ถึง ${t}` : f;
}

/** จัดรูปแบบชื่อ: คำนำหน้าชื่อ+ชื่อ ติดกัน เว้น 2 วรรค นามสกุล */
function personName(p) {
  const title = p.title || '';
  let first = p.first_name || '';
  let last = p.last_name || '';
  if (!first && !last && p.full_name) {
    const parts = String(p.full_name).trim().split(/\s+/);
    if (parts.length > 1) { last = parts.pop(); first = parts.join(' '); }
    else first = parts[0] || '';
  }
  if (!first && !last) return p.full_name || '';
  return `${title}${first}  ${last}`.trim();
}

/** ชื่อเรื่องของแต่ละระบบ */
function systemLabel(system) {
  return {
    room: 'การขอใช้ห้องประชุม',
    vehicle: 'การขอยืมยานพาหนะ',
    travel: 'การขออนุญาตไปราชการ',
    leave: 'การขออนุญาตลา',
    memo: 'บันทึกข้อความ',
  }[system] || system;
}

/** รายละเอียดแต่ละบรรทัดของแต่ละระบบ (b = แถวจากตารางพร้อม join) */
function detailLines(system, b) {
  const pad = (v) => (v === null || v === undefined || v === '' ? '-' : v);
  const lines = {
    room: [
      `• ห้องประชุม: ${pad(b.room_name)}`,
      `• วันที่: ${thaiDate(b.date)}`,
      `• เวลา: ${pad(b.start_time)} - ${pad(b.end_time)} น.`,
      `• หัวข้อการประชุม: ${pad(b.topic)}`,
      `• ผู้จอง: ${pad(personName(b))}`,
    ],
    vehicle: [
      `• ยานพาหนะ: ${b.vehicle_name ? `${b.vehicle_name}${b.vehicle_plate ? ` (ทะเบียน ${b.vehicle_plate})` : ''}` : 'มอบเจ้าหน้าที่จัดให้'}`,
      `• สถานที่ไปราชการ: ${pad(b.destination)}`,
      `• วัตถุประสงค์: ${pad(b.purpose)}`,
      `• ตั้งแต่วันที่: ${thaiDate(b.date)} เวลา ${pad(b.start_time)} น.`,
      `• ถึงวันที่: ${b.date_to ? `${thaiDate(b.date_to)} เวลา ${pad(b.end_time)} น.` : '-'}`,
      `• รวม: ${Number(b.total_days) || 1} วัน`,
      `• ผู้โดยสาร: ${Number(b.passenger_count) || 0} คน`,
      `• ผู้ควบคุมรถ: ${pad(b.controller)}`,
      `• พนักงานขับรถ: ${b.driver_name || (b.self_drive ? 'ผู้ขอขับเอง' : 'เจ้าหน้าที่จัดให้')}`,
      `• เชื้อเพลิง: ${pad(b.fuel_choice)}${b.fuel_project ? ` (โครงการ: ${b.fuel_project}${b.fuel_activity ? ` / กิจกรรม: ${b.fuel_activity}` : ''}${Number(b.fuel_amount) ? ` / ${Number(b.fuel_amount).toFixed(2)} บาท` : ''})` : ''}`,
      ...(b.self_drive ? ['• 🚗 ขออนุญาตเป็นผู้ขับรถคันดังกล่าว (มีใบอนุญาตขับขี่รถจากทางราชการ)'] : []),
      `• ผู้จอง: ${pad(personName(b))}`,
    ],
    travel: [
      `• เรื่อง: ${pad(b.title)}`,
      `• สถานที่ไปราชการ: ${pad(b.destination)}`,
      `• วันที่เดินทาง: ${thaiDateRange(b.date_from, b.date_to)}`,
      `• จำนวนวัน: ${Number(b.days) || 1} วัน`,
      `• ผู้ขอ: ${pad(personName({ title: b.person_title, first_name: b.first_name, last_name: b.last_name, full_name: b.full_name }))}`,
    ],
    leave: [
      `• ประเภทการลา: ${pad(b.leave_type)}`,
      `• วันที่ลา: ${thaiDateRange(b.date_from, b.date_to)}`,
      `• จำนวนวัน: ${Number(b.days) || 1} วัน`,
      `• เหตุผล: ${pad(b.reason)}`,
      `• ผู้ขอ: ${pad(personName(b))}`,
      ...(b.delegate_to ? [`• มอบหมายงานให้ผู้ทำหน้าที่แทน: ${personName({ title: b.delegate_title, first_name: b.delegate_first_name, last_name: b.delegate_last_name })}`] : []),
    ],
    memo: [
      `• เลขที่: ${pad(b.doc_no)}`,
      `• เรื่อง: ${pad(b.title)}`,
      `• ส่วนราชการ: ${pad(b.office)}`,
      `• วันที่: ${thaiDate(b.date)}`,
      `• ความเร่งด่วน: ${pad(b.urgency)}`,
      `• ผู้จัดทำ: ${pad(personName({ title: b.maker_title, first_name: b.first_name, last_name: b.last_name }))}`,
    ],
    document: [
      `• เลขที่หนังสือ: ${pad(b.reg_no || b.doc_no)}`,
      `• เรื่อง: ${pad(b.title)}`,
      `• จาก: ${pad(b.from_org)}`,
      `• ไป: ${pad(b.to_org)}`,
      `• วันที่: ${thaiDate(b.date)}`,
      `• ผู้ส่ง: ${pad(personName({ title: b.maker_title, first_name: '', last_name: '', full_name: b.full_name }))}`,
    ],
  };
  return lines[system] || [];
}

/** ประกอบข้อความแจ้งเตือน (approved=true → สีเขียว 🟢✅, false → สีแดง 🔴❌) — extra = บรรทัดเพิ่มเติม เช่น รายการบันทึกสั่งการ */
function requestText({ system, approved, b, deciderName, note, extra }) {
  const label = systemLabel(system);
  const status = approved
    ? `🟢✅ เรื่อง: ${label} ได้รับการอนุมัติแล้ว`
    : `🔴❌ เรื่อง: ${label} ถูกไม่อนุมัติ`;
  const lines = [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    status,
    '',
    '📋 รายละเอียด:',
    ...detailLines(system, b),
  ];
  if (!approved && note) lines.push(`• เหตุผล: ${note}`);
  if (deciderName) lines.push(`• ผู้พิจารณา: ${deciderName}`);
  if (Array.isArray(extra) && extra.length) lines.push(...extra);
  return lines.join('\n');
}

/** ดึงข้อมูลการจองห้องประชุมพร้อมชื่อห้อง/ผู้จอง/ค่า Telegram */
async function fetchRoomRow(id) {
  return await db.prepare(`SELECT r.*, u.title, u.full_name, u.first_name, u.last_name, u.telegram_token, u.telegram_chat_id, rm.name AS room_name
    FROM room_bookings r JOIN users u ON u.id = r.user_id JOIN rooms rm ON rm.id = r.room_id WHERE r.id = ?`).get(Number(id));
}

/** ข้อความแจ้งผู้อนุมัติขั้นต้นว่ามีคำขอจองห้องประชุมใหม่ */
function roomSubmittedText(b) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '🆕 มีคำขอจองห้องประชุมใหม่ รอการอนุมัติขั้นต้น',
    '',
    '📋 รายละเอียด:',
    ...detailLines('room', b),
  ].join('\n');
}

/** ข้อความแจ้งผู้อนุมัติขั้นถัดไปว่า ขั้นต้นได้อนุมัติแล้ว */
function roomLevelApprovedText(b, deciderName) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '⏳ มีการจองห้องประชุม — ผู้อนุมัติขั้นต้นได้อนุมัติขั้นต้นมาแล้ว รอการอนุมัติขั้นสุดท้าย',
    '',
    '📋 รายละเอียด:',
    ...detailLines('room', b),
    `• ผู้อนุมัติขั้นต้น: ${deciderName || '-'}`,
  ].join('\n');
}

/**
 * ส่งข้อความไปยังผู้อนุมัติทุกรายที่ได้รับมอบหมายขั้น level ของระบบ
 * (ข้ามผู้ที่ยังไม่ได้ตั้งค่า Telegram)
 */
async function notifyApprovers({ system, level, text }) {
  try {
    const approvers = await approvals.getSystemApprovers(system);
    const ids = (approvers[level] || []).map(Number);
    if (!ids.length) return;
    const users = await db.prepare(`SELECT id, telegram_token, telegram_chat_id FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
    for (const u of users) {
      if (u.telegram_token && u.telegram_chat_id) {
        await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text });
      }
    }
  } catch (e) {
    console.error('[telegram] notifyApprovers error:', e.message);
  }
}

/** ดึงข้อมูลบันทึกข้อความพร้อมผู้จัดทำ/ค่า Telegram */
async function fetchMemoRow(id) {
  return await db.prepare(`SELECT m.*, u.title AS maker_title, u.first_name, u.last_name, u.full_name, u.telegram_token, u.telegram_chat_id
    FROM memos m JOIN users u ON u.id = m.user_id WHERE m.id = ?`).get(Number(id));
}

/** ข้อความแจ้งผู้อนุมัติขั้นที่ 1 ว่ามีบันทึกข้อความใหม่ส่งเข้ามา */
function memoSubmittedText(b, level) {
  const lv = Number(level) || 1;
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    lv > 1
      ? `🆕 มีบันทึกข้อความใหม่ส่งถึงคุณ รอการพิจารณาขั้นที่ ${lv}`
      : '🆕 มีบันทึกข้อความใหม่ส่งถึงคุณ รอการอนุมัติขั้นต้น',
    '',
    '📋 รายละเอียด:',
    ...detailLines('memo', b),
  ].join('\n');
}

/** ข้อความแจ้งผู้อนุมัติขั้นถัดไปว่า ขั้นก่อนหน้าได้อนุมัติแล้ว */
function memoNextLevelText(b, deciderName, decide) {
  const lines = [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '⏳ มีบันทึกข้อความ — ขั้นก่อนหน้าได้อนุมัติมาแล้ว รอการพิจารณาขั้นถัดไป',
    '',
    '📋 รายละเอียด:',
    ...detailLines('memo', b),
    `• ผู้อนุมัติขั้นก่อนหน้า: ${deciderName || '-'}`,
  ];
  if (decide) lines.push(`• ความเห็นขั้นต้น: ${decide}`);
  return lines.join('\n');
}

/** ข้อความแจ้งผู้ที่ถูกเลือกเป็นผู้อนุมัติขั้นถัดไป (เรียนเสนอ / ผ่านเรื่อง/เสนอต่อ) ว่ามีบันทึกข้อความส่งถึงเขา */
function memoForwardedText(b, deciderName, decide, label) {
  const l = label || 'เรียนเสนอ';
  const lines = [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    `🆕 มีบันทึกข้อความส่งถึงคุณ (${l}) รอการพิจารณา`,
    '',
    '📋 รายละเอียด:',
    ...detailLines('memo', b),
  ];
  if (decide) lines.push(`• ความเห็น: ${decide}`);
  if (deciderName) lines.push(`• ผู้ส่งต่อ: ${deciderName}`);
  return lines.join('\n');
}

/** ข้อความแจ้งผู้จัดทำว่าบันทึกข้อความถูกส่งกลับเพื่อแก้ไข */
function memoReturnedText(b, deciderName, note) {
  // note อาจเป็น HTML (มีไฮไลท์สี) → Telegram ต้องได้ข้อความล้วน ไม่งั้นเห็นแท็กเต็มไปหมด
  const plain = htmlText.htmlToText(note);
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '↩️ บันทึกข้อความของคุณถูกส่งกลับเพื่อให้แก้ไข',
    '',
    '📋 รายละเอียด:',
    ...detailLines('memo', b),
    `• ผู้อนุมัติที่ส่งกลับ: ${deciderName || '-'}`,
    `• สิ่งที่ให้แก้ไข: ${plain || '-'}`,
  ].join('\n');
}

/** รายชื่อผู้มีสิทธิ์ขั้นที่ level จาก chain snapshot ของบันทึกข้อความนี้ */
function chainLevelIds(b, level) {
  try {
    const chain = JSON.parse(b.approval_chain || '[]');
    if (Array.isArray(chain)) {
      const lv = chain.find((x) => Number(x.level) === level);
      if (lv && Array.isArray(lv.ids)) return lv.ids.map(Number);
    }
  } catch (e) { /* ignore */ }
  return [];
}

/**
 * ขั้นแรกของสายอนุมัติ = ขั้นแรกที่มีผู้อนุมัติใน chain
 *   (ขั้นที่ ids ว่าง = ข้าม · เช่นผู้จัดทำเป็นผู้อนุมัติขั้นที่ 1 เอง → เริ่มที่ขั้นที่ 2)
 */
function chainStartLevel(b) {
  try {
    const chain = JSON.parse(b.approval_chain || '[]');
    if (Array.isArray(chain)) {
      const levels = chain
        .filter((x) => Array.isArray(x.ids) && x.ids.length)
        .map((x) => Number(x.level) || 0)
        .filter((n) => n > 0);
      if (levels.length) return Math.min(...levels);
    }
  } catch (e) { /* ignore */ }
  return 1;
}

/** ข้อความแจ้งผู้อนุมัติขั้นเดิมว่าบันทึกข้อความถูกแก้ไขแล้วและส่งกลับมา */
function memoResubmittedText(b, deciderName) {
  const lines = [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '↩️ บันทึกข้อความถูกแก้ไขแล้วและส่งกลับถึงคุณ รอการพิจารณา',
    '',
    '📋 รายละเอียด:',
    ...detailLines('memo', b),
  ];
  if (deciderName) lines.push(`• ผู้บันทึกข้อความ: ${deciderName}`);
  return lines.join('\n');
}

/**
 * แจ้งผู้อนุมัติขั้นเดิม (ขั้นที่ 2 หรือคนที่ถูกเรียนเสนอเลือกไว้) ว่าบันทึกข้อความที่ถูกคืน
 * ได้รับการแก้ไขแล้วและส่งกลับมา รอการพิจารณา
 */
async function notifyMemoResubmitted(id, deciderName) {
  try {
    const b = await fetchMemoRow(id);
    if (!b) return;
    const next = Number(b.approval_level) + 1;
    const text = memoResubmittedText(b, deciderName);
    // ส่งไปเฉพาะคนที่ถูกเรียนเสนอเลือกไว้ (ถ้ามี) — เรื่องต้องกลับมาที่คนนั้นทันที
    if (b.next_approver_id) {
      const u = await db.prepare('SELECT telegram_token, telegram_chat_id FROM users WHERE id = ?').get(Number(b.next_approver_id));
      if (u && u.telegram_token && u.telegram_chat_id) {
        await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text });
      }
      return;
    }
    // fallback: ผู้อนุมัติขั้นถัดไปตาม chain snapshot
    const ids = chainLevelIds(b, next);
    if (!ids.length) return;
    const users = await db.prepare(`SELECT telegram_token, telegram_chat_id FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
    for (const u of users) {
      if (u.telegram_token && u.telegram_chat_id) {
        await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text });
      }
    }
  } catch (e) {
    console.error('[telegram] notifyMemoResubmitted error:', e.message);
  }
}

/** แจ้งผู้อนุมัติของ "ผู้จัดทำ" ณ ขั้นแรกของสาย (ปกติขั้นที่ 1 · ถ้าผู้จัดทำเป็นผู้อนุมัติขั้นที่ 1 เอง = ขั้นที่ 2) */
async function notifyMemoSubmitted(id) {
  try {
    const b = await fetchMemoRow(id);
    if (!b) return;
    /*
     * ผู้ใช้สั่ง 1 ธ.ค. 2569: ผู้จัดทำที่เป็นผู้อนุมัติขั้นที่ 1 เอง → ขั้นที่ 1 ใน chain เป็นช่องว่าง (ข้าม)
     *   เริ่มที่ขั้นที่ 2 และถ้าเลือก "ส่งบันทึกข้อความถึง" ไว้ → ส่งตรงถึงคนที่เลือก
     */
    const start = chainStartLevel(b);
    const text = memoSubmittedText(b, start);
    if (b.next_approver_id) {
      const u = await db.prepare('SELECT telegram_token, telegram_chat_id FROM users WHERE id = ?').get(Number(b.next_approver_id));
      if (u && u.telegram_token && u.telegram_chat_id) {
        await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text });
      }
      return;
    }
    await notifyMemoApproversOf(b.user_id, start, text);
  } catch (e) {
    console.error('[telegram] notifyMemoSubmitted error:', e.message);
  }
}

/** แจ้งผู้อนุมัติของ "ผู้จัดทำ" ณ ขั้นถัดไป (รายบุคคล) ว่าขั้นก่อนหน้าได้อนุมัติแล้ว */
async function notifyMemoNextLevel(id, deciderName, decide) {
  try {
    const b = await fetchMemoRow(id);
    if (!b) return;
    const next = Number(b.approval_level) + 1;
    if (next > 3) return;
    await notifyMemoApproversOf(b.user_id, next, memoNextLevelText(b, deciderName, decide));
  } catch (e) {
    console.error('[telegram] notifyMemoNextLevel error:', e.message);
  }
}

/** ส่ง Telegram ไปยังผู้อนุมัติบันทึกข้อความของบุคคลหนึ่ง ณ ขั้นที่ level (fallback: ลำดับรวม) */
async function notifyMemoApproversOf(staffId, level, text) {
  try {
    const per = await approvals.getMemoApproversPerPerson();
    const v = Number((per[level] || {})[String(staffId)]) || 0;
    const ids = v ? [v] : (((await approvals.getSystemApprovers('memo'))[level] || []).map(Number));
    if (!ids.length) return;
    const users = await db.prepare(`SELECT telegram_token, telegram_chat_id FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
    for (const u of users) {
      if (u.telegram_token && u.telegram_chat_id) {
        await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text });
      }
    }
  } catch (e) {
    console.error('[telegram] notifyMemoApproversOf error:', e.message);
  }
}

/** แจ้งผู้ที่ถูกเลือกเป็นผู้อนุมัติขั้นถัดไป (เรียนเสนอ / ผ่านเรื่อง/เสนอต่อ) ว่ามีบันทึกข้อความส่งถึงเขา */
async function notifyMemoForwarded(id, targetUserId, deciderName, decide, label) {
  try {
    const b = await fetchMemoRow(id);
    if (!b) return;
    const u = await db.prepare('SELECT telegram_token, telegram_chat_id FROM users WHERE id = ?').get(Number(targetUserId));
    if (!u || !u.telegram_token || !u.telegram_chat_id) return;
    await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text: memoForwardedText(b, deciderName, decide, label) });
  } catch (e) {
    console.error('[telegram] notifyMemoForwarded error:', e.message);
  }
}

/**
 * ดึงข้อมูลหนังสือพร้อมผู้ส่ง/ค่า Telegram
 *
 * ⚠️ ต่างจาก fetchMemoRow ตรงที่หนังสือหนึ่งฉบับอาจมีผู้รับหลายคน
 *   ต้องแจ้ง "ผู้สร้าง" (created_by) เพราะเป็นคนที่ต้องแก้และส่งกลับมา
 *   ถ้าผู้สร้างไม่ได้ตั้ง Telegram → หาเจ้าหน้าที่ของโรงเรียนคนอื่นที่ตั้งไว้แทน
 */
async function fetchDocumentRow(id) {
  const row = await db.prepare(`SELECT d.*, u.title AS maker_title, u.first_name, u.last_name, u.full_name,
      u.telegram_token, u.telegram_chat_id
    FROM documents d LEFT JOIN users u ON u.id = d.created_by WHERE d.id = ?`).get(Number(id));
  if (!row) return null;
  if (row.telegram_token && row.telegram_chat_id) return row;
  const schoolCode = String(row.school_code || '').trim();
  if (!schoolCode) return row;
  // ⚠️ คำสั่งนี้มีตารางเดียว → check-sql-schema จะตรวจทุกคำ
  //   ถ้าใช้ alias (SELECT u.telegram_token ... FROM users u) ตัว u หน้า dot แรก
  //   จะถูกมองว่าเป็นคอลัมน์ที่ไม่ระบุตาราง → ไม่ผ่าน
  //   ทางแก้คือไม่ใช้ alias เลย (คำสั่งสั้น ไม่จำเป็นต้องอ่าน)
  const alt = await db.prepare(`SELECT telegram_token, telegram_chat_id
    FROM users
    WHERE school_code = ? AND telegram_token IS NOT NULL AND telegram_chat_id <> ''
    ORDER BY id LIMIT 1`).get(schoolCode);
  return alt ? Object.assign({}, row, alt) : row;
}

/**
 * ข้อความแจ้ง "มีหนังสือเข้ามาใหม่ในเมนูหนังสือรับ" (ผู้ใช้สั่ง 11 พ.ย. 2569)
 *   "เมื่อมีหนังสือเข้ามาในรายการหนังสือรับ จะมีข้อความแจ้งเตือน Telegram ว่า
 *    มีหนังสือส่งมาจาก....เรื่อง....ให้ตรวจสอบในเมนูหนังสือรับ"
 */
function incomingDocumentText(b) {
  // หนังสือลับ: ห้ามส่งชื่อเรื่อง/เลขที่ออกไป — ให้บอกแค่ว่ามีหนังสือลับ
  if (Number(b.is_secret)) {
    return [
      '📣 P2-SMART สพป.แพร่ 2',
      '',
      '🔒 มีหนังสือลับส่งเข้ามาใหม่',
      '',
      '• เรื่อง: หนังสือลับ (ต้องเปิดด้วยรหัส)',
      `• จาก: ${b.from_org || '-'}`,
      `• วันที่: ${thaiDate(b.date)}`,
      '',
      'กรุณาตรวจสอบในเมนู "หนังสือรับ"',
    ].join('\n');
  }
  const lines = [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    `📥 มีหนังสือส่งมาจาก ${b.from_org || '-'}`,
    `เรื่อง: ${b.title || '-'}`,
  ];
  const docNo = String(b.reg_no || b.doc_no || '').trim();
  if (docNo) lines.push(`เลขที่หนังสือ: ${docNo}`);
  lines.push(`วันที่: ${thaiDate(b.date)}`);
  lines.push('');
  lines.push('กรุณาตรวจสอบในเมนู "หนังสือรับ"');
  return lines.join('\n');
}

/**
 * แจ้งผู้รับหนังสือ (ทุกคนที่มีแถวใน document_recipients และตั้งค่า Telegram ไว้)
 *   ข้ามผู้สร้างเอง (ไม่ต้องแจ้งเตือนตัวเอง) และข้ามผู้ที่ยังไม่ได้ตั้งค่า Telegram
 */
async function notifyIncomingDocument(id) {
  try {
    const doc = await db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(id));
    if (!doc) return;
    const rows = await db.prepare(`
      SELECT user_id FROM document_recipients WHERE document_id = ?
    `).all(Number(id));
    const ids = [...new Set(rows.map((r) => Number(r.user_id)).filter((n) => n > 0))]
      .filter((uid) => uid !== Number(doc.created_by));
    if (!ids.length) return;
    const users = await db
      .prepare(`SELECT id, telegram_token, telegram_chat_id FROM users WHERE id IN (${ids.map(() => '?').join(',')})`)
      .all(...ids);
    const text = incomingDocumentText(doc);
    for (const u of users) {
      if (u.telegram_token && u.telegram_chat_id) {
        await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text });
      }
    }
  } catch (e) {
    console.error('[telegram] notifyIncomingDocument error:', e.message);
  }
}

/** ข้อความแจ้งโรงเรียนว่าหนังสือถูกส่งกลับเพื่อแก้ไข */function documentReturnedText(b, deciderName, note) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '↩ หนังสือของท่านถูกส่งกลับเพื่อให้แก้ไข',
    '',
    '📋 รายละเอียด:',
    ...detailLines('document', b),
    `• ผู้ส่งกลับ: ${deciderName || '-'}`,
    '',
    '❗ สาเหตุที่ส่งกลับเพื่อแก้ไข:',
    note || '-',
    '',
    'กรุณาแก้ไขตามที่ระบุ แล้วบันทึกส่งกลับมาที่ สพป. อีกครั้ง',
  ].join('\n');
}

/** แจ้งผู้ส่งหนังสือ (เจ้าหน้าที่โรงเรียน) ว่าหนังสือถูกส่งกลับเพื่อแก้ไข */
async function notifyDocumentReturned(id, deciderName, note) {
  try {
    const b = await fetchDocumentRow(id);
    if (!b) return;
    if (b.telegram_token && b.telegram_chat_id) {
      await sendTelegram({
        token: b.telegram_token,
        chatId: b.telegram_chat_id,
        text: documentReturnedText(b, deciderName, note),
      });
    }
  } catch (e) {
    console.error('[telegram] notifyDocumentReturned error:', e.message);
  }
}

/* ==================== แจ้งเหตุ (ผู้ใช้สั่ง 30 พ.ย. 2569) ==================== */

/** ดึงข้อมูลแจ้งเหตุ + ผู้แจ้ง (telegram ของผู้แจ้งอยู่ในแถวเดียวกัน) */
async function fetchIncidentRow(id) {
  return await db.prepare(`SELECT i.*, u.title AS reporter_title, u.full_name, u.first_name, u.last_name,
      u.telegram_token, u.telegram_chat_id
    FROM disasters i LEFT JOIN users u ON u.id = i.user_id WHERE i.id = ?`).get(Number(id));
}

/** ข้อความแจ้งเจ้าหน้าที่ว่ามีเหตุใหม่ */
function incidentReportedText(b) {
  const lines = [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '⚠ มีการแจ้งเหตุใหม่',
    '',
    '📋 รายละเอียด:',
    `• วันที่เกิดเหตุ: ${thaiDate(b.date)}${b.time ? ' ' + b.time : ''}`,
    `• ประเภท: ${b.type || '-'}`,
    `• เรื่อง: ${b.title || '-'}`,
    `• สถานที่: ${b.location || '-'}${b.district ? ' (' + b.district + ')' : ''}`,
    `• ผู้แจ้ง: ${[b.reporter_title || '', b.first_name || '', b.last_name || ''].join(' ').replace(/\s+/g, ' ').trim() || b.full_name || '-'}`,
  ];
  if (b.detail) lines.push('', '📝 รายละเอียด:', String(b.detail));
  if (b.damage) lines.push('', '💥 ความเสียหาย/ความช่วยเหลือ:', String(b.damage));
  lines.push('', 'กรุณาตรวจสอบในเมนู "แจ้งเหตุ" → ปุ่ม "ดำเนินการ"');
  return lines.join('\n');
}

/** ข้อความแจ้งเจ้าของเรื่องเมื่อสถานะเปลี่ยน */
function incidentStatusText(b, deciderName, statusLabel) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '▭ อัปเดตสถานะการแจ้งเหตุ',
    '',
    `• เรื่อง: ${b.title || '-'}`,
    `• วันที่เกิดเหตุ: ${thaiDate(b.date)}${b.time ? ' ' + b.time : ''}`,
    `• สถานะใหม่: ${statusLabel || '-'}`,
    `• ผู้ดำเนินการ: ${deciderName || '-'}`,
    '',
    'กรุณาตรวจสอบในเมนู "แจ้งเหตุ"',
  ].join('\n');
}

/**
 * ส่งแจ้งเตือนไปยังเจ้าหน้าที่ที่ถูกกำหนดใน "กำหนดเจ้าหน้าที่ (แจ้งเหตุ)"
 *   · ใช้ settings.incident_staff · เฉพาะคนที่ตั้ง Telegram ไว้
 *   · ไม่บล็อกการบันทึก (ฟังก์ชันจับ error เอง)
 */
async function notifyIncidentReported(id) {
  try {
    const b = await fetchIncidentRow(id);
    if (!b) return;
    const row = await db.prepare("SELECT value FROM settings WHERE `key` = 'incident_staff'").get();
    let ids = [];
    try { ids = JSON.parse(row ? row.value : '[]'); } catch (e) { ids = []; }
    ids = (Array.isArray(ids) ? ids : []).map(Number).filter((n) => n > 0);
    if (!ids.length) return;
    const users = await db.prepare(`SELECT telegram_token, telegram_chat_id FROM users
      WHERE id IN (${ids.map(() => '?').join(',')}) AND status = 'active'
        AND COALESCE(user_group, 'office') <> 'school'
        AND telegram_token IS NOT NULL AND telegram_token <> ''
        AND telegram_chat_id IS NOT NULL AND telegram_chat_id <> ''`).all(...ids);
    const text = incidentReportedText(b);
    for (const u of users) {
      await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text });
    }
  } catch (e) {
    console.error('[telegram] notifyIncidentReported error:', e.message);
  }
}

/** ส่งแจ้งเตือนไปยังเจ้าของเรื่องเมื่อเจ้าหน้าที่เปลี่ยนสถานะ */
async function notifyIncidentStatus(id, deciderName, statusLabel) {
  try {
    const b = await fetchIncidentRow(id);
    if (!b) return;
    if (!b.telegram_token || !b.telegram_chat_id) return;
    await sendTelegram({
      token: b.telegram_token,
      chatId: b.telegram_chat_id,
      text: incidentStatusText(b, deciderName, statusLabel),
    });
  } catch (e) {
    console.error('[telegram] notifyIncidentStatus error:', e.message);
  }
}

/**
 * แจ้งเตือนผู้ยื่นคำขอว่าคำขอไปราชการถูก "ส่งกลับเพื่อแก้ไข" (ผู้ใช้สั่ง 26 พ.ย. 2569)
 */async function notifyTravelReturned(id, deciderName, note) {
  try {
    const b = await fetchTravelRow(id);
    if (!b) return;
    if (!b.telegram_token || !b.telegram_chat_id) return;
    const text = [
      '📣 P2-SMART สพป.แพร่ 2',
      '',
      '↩ คำขออนุมัติ/อนุญาตเดินทางไปราชการ ถูกส่งกลับเพื่อแก้ไข',
      '',
      '📋 รายละเอียด:',
      ...detailLines('travel', b),
      '',
      '📝 สิ่งที่ให้แก้ไข:',
      String(note || '-'),
      '',
      `ผู้ส่งกลับ: ${deciderName || '-'}`,
      'กรุณาแก้ไขในเมนู "ขออนุญาตไปราชการ" แล้วส่งคำขอใหม่',
    ].join('\n');
    await sendTelegram({ token: b.telegram_token, chatId: b.telegram_chat_id, text });
  } catch (e) {
    console.error('[telegram] notifyTravelReturned error:', e.message);
  }
}

/** แจ้งเตือนผู้จัดทำว่าบันทึกข้อความถูกส่งกลับเพื่อแก้ไข (การ์ดหน้าแรก + Telegram) */
async function notifyMemoReturned(id, deciderName, note) {
  try {
    const b = await fetchMemoRow(id);
    if (!b) return;
    const u = { token: b.telegram_token, chatId: b.telegram_chat_id };
    if (u.token && u.chatId) {
      await sendTelegram({ token: u.token, chatId: u.chatId, text: memoReturnedText(b, deciderName, note) });
    }
  } catch (e) {
    console.error('[telegram] notifyMemoReturned error:', e.message);
  }
}

/** แจ้งผู้อนุมัติขั้นต้นว่ามีคำขอจองห้องประชุมใหม่ */
async function notifyRoomSubmitted(id) {
  try {
    const b = await fetchRoomRow(id);
    if (!b) return;
    await notifyApprovers({ system: 'room', level: 1, text: roomSubmittedText(b) });
  } catch (e) {
    console.error('[telegram] notifyRoomSubmitted error:', e.message);
  }
}

/** แจ้งผู้อนุมัติขั้นถัดไป (ขั้นสุดท้าย) ว่า ผู้อนุมัติขั้นต้นได้อนุมัติแล้ว */
async function notifyRoomNextLevel(id, deciderName) {
  try {
    const b = await fetchRoomRow(id);
    if (!b) return;
    await notifyApprovers({ system: 'room', level: 2, text: roomLevelApprovedText(b, deciderName) });
  } catch (e) {
    console.error('[telegram] notifyRoomNextLevel error:', e.message);
  }
}

/** ดึงข้อมูลคำขอยานพาหนะพร้อมชื่อรถ/ผู้จอง/ค่า Telegram */
async function fetchVehicleRow(id) {
  return await db.prepare(`SELECT v.*, u.title, u.full_name, u.first_name, u.last_name, u.telegram_token, u.telegram_chat_id, ve.name AS vehicle_name, ve.plate AS vehicle_plate
    FROM vehicle_bookings v JOIN users u ON u.id = v.user_id LEFT JOIN vehicles ve ON ve.id = v.vehicle_id WHERE v.id = ?`).get(Number(id));
}

/** ข้อความแจ้งผู้อนุมัติขั้นต้นว่ามีคำขอใช้ยานพาหนะใหม่ */
function vehicleSubmittedText(b) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '🆕 มีคำขอใช้ยานพาหนะใหม่ รอการอนุมัติขั้นต้น',
    '',
    '📋 รายละเอียด:',
    ...detailLines('vehicle', b),
  ].join('\n');
}

/** ข้อความแจ้งผู้อนุมัติขั้นถัดไปว่า ผู้อนุมัติขั้นต้นได้อนุมัติแล้ว */
function vehicleLevelApprovedText(b, deciderName) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '⏳ มีคำขอใช้ยานพาหนะ — ผู้อนุมัติขั้นต้นได้อนุมัติขั้นต้นมาแล้ว รอการอนุมัติขั้นสุดท้าย',
    '',
    '📋 รายละเอียด:',
    ...detailLines('vehicle', b),
    `• ผู้อนุมัติขั้นต้น: ${deciderName || '-'}`,
  ].join('\n');
}

/** ข้อความแจ้งพนักงานขับรถที่ถูกเลือก */
function vehicleDriverNotifiedText(b, deciderName) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    `🚗 ${deciderName || 'ผู้อนุมัติขั้นต้น'} ได้เลือกให้คุณเป็นพนักงานขับรถ`,
    '',
    '📋 รายละเอียด:',
    ...detailLines('vehicle', b),
  ].join('\n');
}

/** แจ้งผู้อนุมัติขั้นต้นว่ามีคำขอใช้ยานพาหนะใหม่ */
async function notifyVehicleSubmitted(id) {
  try {
    const b = await fetchVehicleRow(id);
    if (!b) return;
    await notifyApprovers({ system: 'vehicle', level: 1, text: vehicleSubmittedText(b) });
  } catch (e) {
    console.error('[telegram] notifyVehicleSubmitted error:', e.message);
  }
}

/** แจ้งผู้อนุมัติขั้นถัดไป (ขั้นสุดท้าย) ว่า ผู้อนุมัติขั้นต้นได้อนุมัติแล้ว */
async function notifyVehicleNextLevel(id, deciderName) {
  try {
    const b = await fetchVehicleRow(id);
    if (!b) return;
    await notifyApprovers({ system: 'vehicle', level: 2, text: vehicleLevelApprovedText(b, deciderName) });
  } catch (e) {
    console.error('[telegram] notifyVehicleNextLevel error:', e.message);
  }
}

/** แจ้งพนักงานขับรถที่ผู้อนุมัติขั้นต้นเลือก (ค้นหาจากชื่อ driver_name) */
async function notifyVehicleDriver(id, deciderName) {
  try {
    const b = await fetchVehicleRow(id);
    if (!b || !b.driver_name) return;
    const driver = await findVehicleUserByName(b.driver_name);
    if (!driver || !driver.telegram_token || !driver.telegram_chat_id) return;
    await sendTelegram({ token: driver.telegram_token, chatId: driver.telegram_chat_id, text: vehicleDriverNotifiedText(b, deciderName) });
  } catch (e) {
    console.error('[telegram] notifyVehicleDriver error:', e.message);
  }
}

/** ค้นหาผู้ใช้ที่เป็นพนักงานขับรถจากชื่อ (ตัดคำนำหน้า + ย่อช่องว่าง) — คืนแถว users พร้อมค่า Telegram */
async function findVehicleUserByName(name) {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const dn = norm(name);
  if (!dn) return null;
  const all = await db.prepare("SELECT id, full_name, telegram_token, telegram_chat_id FROM users WHERE status = 'active'").all();
  const byName = all.find((u) => norm(u.full_name) === dn);
  const bare = dn.replace(/^(ว่าที่ร้อยตรีหญิง|ว่าที่ร้อยตรี|นาย|นางสาว|นาง)\s*/, '');
  return byName || all.find((u) => norm(u.full_name) === bare || norm(u.full_name).includes(bare)) || null;
}

/** ข้อความแจ้งว่ามีการแก้ไขการจองยานพาหนะ (ส่งถึงผู้จอง / พนักงานขับรถเดิม) */
function vehicleEditedText(b, editorName) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '✏️ มีการแก้ไขการจองยานพาหนะ',
    '',
    '📋 รายละเอียดการจอง (หลังแก้ไข):',
    ...detailLines('vehicle', b),
    `• ผู้แก้ไข: ${editorName || '-'}`,
  ].join('\n');
}

/** ข้อความแจ้งพนักงานขับรถคนใหม่ที่ถูกเลือกหลังการแก้ไข */
function vehicleNewDriverText(b, editorName) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '🚗 มีการแก้ไขการจองยานพาหนะ — คุณถูกเปลี่ยนให้เป็นพนักงานขับรถ',
    '',
    '📋 รายละเอียดการจอง:',
    ...detailLines('vehicle', b),
    `• ผู้แก้ไข: ${editorName || '-'}`,
  ].join('\n');
}

/** ข้อความแจ้งว่ารายการจองยานพาหนะถูกยกเลิก */
function vehicleCancelledText(b, cancellerName) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '❌ ยกเลิกรายการจองยานพาหนะ',
    '',
    '📋 รายละเอียดการจองที่ถูกยกเลิก:',
    ...detailLines('vehicle', b),
    `• ผู้ยกเลิก: ${cancellerName || '-'}`,
  ].join('\n');
}

/** บันทึกข้อความแจ้งเตือนในระบบ (ตาราง vehicle_notices) ให้ผู้ใช้ */
async function addVehicleNotice({ userId, bookingId, type, text }) {
  try {
    await db.prepare('INSERT INTO vehicle_notices (booking_id, user_id, type, text) VALUES (?,?,?,?)')
      .run(bookingId || null, Number(userId), type === 'cancel' ? 'cancel' : 'edit', text);
  } catch (e) {
    console.error('[telegram] addVehicleNotice error:', e.message);
  }
}

/** ส่งข้อความในระบบ + Telegram ให้ผู้ใช้คนเดียว */
async function sendVehicleNotice({ userId, bookingId, type, text }) {
  const u = await db.prepare('SELECT telegram_token, telegram_chat_id FROM users WHERE id = ?').get(Number(userId));
  await addVehicleNotice({ userId, bookingId, type, text });
  if (u && u.telegram_token && u.telegram_chat_id) {
    await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text });
  }
}

/**
 * แจ้งเตือนว่ามีการแก้ไขการจองยานพาหนะ (ในระบบ + Telegram)
 * ส่งถึง: ผู้จอง, พนักงานขับรถเดิม, พนักงานขับรถคนใหม่ (ถ้าเปลี่ยนพนักงานขับรถ)
 */
async function notifyVehicleEdited(id, editorName, { oldDriver, newDriver } = {}) {
  try {
    const b = await fetchVehicleRow(id);
    if (!b) return;
    const driverChanged = oldDriver && newDriver && oldDriver !== newDriver;
    const recipients = [];
    // ผู้จอง
    recipients.push({ userId: b.user_id, type: 'edit', text: vehicleEditedText(b, editorName) });
    if (driverChanged) {
      // พนักงานขับรถเดิม
      const oldD = await findVehicleUserByName(oldDriver);
      if (oldD) recipients.push({ userId: oldD.id, type: 'edit', text: vehicleEditedText(b, editorName) });
      // พนักงานขับรถคนใหม่
      const newD = await findVehicleUserByName(newDriver);
      if (newD) recipients.push({ userId: newD.id, type: 'edit', text: vehicleNewDriverText(b, editorName) });
    }
    for (const r of recipients) {
      await sendVehicleNotice({ userId: r.userId, bookingId: b.id, type: r.type, text: r.text });
    }
  } catch (e) {
    console.error('[telegram] notifyVehicleEdited error:', e.message);
  }
}

/**
 * แจ้งเตือนว่ารายการจองยานพาหนะถูกยกเลิก (ในระบบ + Telegram)
 * ส่งถึง: ผู้จอง (ยกเว้นผู้จองยกเลิกเอง) และพนักงานขับรถ
 * @param row แถว vehicle_bookings ที่จะลบ (ต้องส่งข้อมูลครบพร้อม vehicle_name/vehicle_plate)
 */
async function notifyVehicleCancelled(row, cancellerName, { skipBooker } = {}) {
  try {
    if (!row) return;
    const b = { ...row, vehicle_name: row.vehicle_name || null, vehicle_plate: row.vehicle_plate || null };
    const text = vehicleCancelledText(b, cancellerName);
    const recipients = [];
    if (!skipBooker && row.user_id) recipients.push({ userId: row.user_id, type: 'cancel', text });
    if (row.driver_name) {
      const driver = await findVehicleUserByName(row.driver_name);
      if (driver) recipients.push({ userId: driver.id, type: 'cancel', text });
    }
    for (const r of recipients) {
      await sendVehicleNotice({ userId: r.userId, bookingId: row.id, type: r.type, text: r.text });
    }
  } catch (e) {
    console.error('[telegram] notifyVehicleCancelled error:', e.message);
  }
}

/**
 * ดึงข้อมูลคำขอ + ค่า Telegram ของผู้ขอ แล้วส่งข้อความแจ้งเตือน
 * (fire-and-forget — ไม่ throw ต่อให้ส่งไม่สำเร็จ)
 */
async function notifyRequest({ system, id, approved, deciderName, note, extra }) {
  try {
    const sql = {
      room: `SELECT r.*, u.title, u.full_name, u.first_name, u.last_name, u.telegram_token, u.telegram_chat_id, rm.name AS room_name
        FROM room_bookings r JOIN users u ON u.id = r.user_id JOIN rooms rm ON rm.id = r.room_id WHERE r.id = ?`,
      vehicle: `SELECT v.*, u.title, u.full_name, u.first_name, u.last_name, u.telegram_token, u.telegram_chat_id, ve.name AS vehicle_name, ve.plate AS vehicle_plate
        FROM vehicle_bookings v JOIN users u ON u.id = v.user_id LEFT JOIN vehicles ve ON ve.id = v.vehicle_id WHERE v.id = ?`,
      travel: `SELECT t.*, u.title AS person_title, u.full_name, u.first_name, u.last_name, u.telegram_token, u.telegram_chat_id
        FROM travel_requests t JOIN users u ON u.id = t.user_id WHERE t.id = ?`,
      leave: `SELECT l.*, u.title, u.full_name, u.first_name, u.last_name, u.telegram_token, u.telegram_chat_id
        FROM leave_requests l JOIN users u ON u.id = l.user_id WHERE l.id = ?`,
      memo: `SELECT m.*, u.title AS maker_title, u.first_name, u.last_name, u.full_name, u.telegram_token, u.telegram_chat_id
        FROM memos m JOIN users u ON u.id = m.user_id WHERE m.id = ?`,
    }[system];
    if (!sql) return;
    const b = await db.prepare(sql).get(Number(id));
    if (!b || !b.telegram_token || !b.telegram_chat_id) return;
    const text = requestText({ system, approved, b, deciderName, note, extra });
    await sendTelegram({ token: b.telegram_token, chatId: b.telegram_chat_id, text });
  } catch (e) {
    console.error('[telegram] notifyRequest error:', e.message);
  }
}

/**
 * ปิดการส่ง Telegram หรือไม่ (อ่านค่าทุกครั้งที่เรียก — เทสต์สลับค่าได้)
 * ตั้ง TELEGRAM_DISABLED=1 เมื่อต้องการให้ระบบไม่ส่งข้อความออกนอกเครื่องเลย
 */
function telegramDisabled() {
  return String(process.env.TELEGRAM_DISABLED || '').trim() === '1';
}

/**
 * ส่งข้อความ Telegram (token/chatId จากข้อมูลสมาชิก)
 * ไม่ throw ต่อให้ส่งไม่สำเร็จ (แจ้งเตือนล้มเหลวต้องไม่ขัดขวางการอนุมัติ)
 * @returns {Promise<boolean>} ส่งสำเร็จหรือไม่
 */
async function sendTelegram({ token, chatId, text }) {
  if (telegramDisabled()) return false;
  if (!token || !chatId || !text) return false;
  try {
    const resp = await fetch(`${API_BASE}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    if (!resp.ok) {
      console.error('[telegram] ส่งข้อความไม่สำเร็จ:', resp.status, await resp.text().catch(() => ''));
      return false;
    }
    return true;
  } catch (e) {
    console.error('[telegram] เกิดข้อผิดพลาดในการส่ง:', e.message);
    return false;
  }
}

// ========== ผู้ลงทะเบียนใหม่ (แจ้ง admin) ==========

/**
 * ข้อความแจ้ง admin ว่ามีผู้ลงทะเบียนใหม่ (ผู้ใช้สั่ง 19 พ.ย. 2569)
 *   "เมื่อมีผู้ลงทะเบียนใหม่ ให้มีข้อความเตือน Telegram แจ้งเตือน admin"
 */
function newRegistrationText(u) {
  const info = u || {};
  const groupLabel = String(info.user_group || '') === 'school'
    ? 'เจ้าหน้าที่สถานศึกษา'
    : 'เจ้าหน้าที่ สพป.แพร่ เขต 2';
  const lines = [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '🆕 มีผู้ลงทะเบียนใหม่ (รออนุมัติ)',
    '',
    '📋 รายละเอียด:',
    `• ชื่อ-สกุล: ${personName(info) || info.full_name || '-'}`,
    `• ประเภทบัญชี: ${groupLabel}`,
    `• ตำแหน่ง: ${info.position || '-'}`,
    `• สังกัด/หน่วยงาน: ${info.workplace || '-'}`,
  ];
  if (info.phone) lines.push(`• โทร: ${info.phone}`);
  if (info.username) lines.push(`• ชื่อผู้ใช้: ${info.username}`);
  lines.push('');
  lines.push('กรุณาตรวจสอบในเมนู "เจ้าหน้าที่ในระบบ" → แท็บ "รออนุมัติ"');
  return lines.join('\n');
}

/**
 * ส่งข้อความถึง admin ทุกคนที่ตั้งค่า Telegram ไว้
 *   ตัวฟังก์ชันจับ error เอง (ไม่ทำให้การลงทะเบียนล้ม)
 */
async function notifyNewRegistration(user) {
  try {
    const admins = await db.prepare(`SELECT id, telegram_token, telegram_chat_id
      FROM users
      WHERE role = 'admin' AND status = 'active'
        AND telegram_token IS NOT NULL AND telegram_token <> ''
        AND telegram_chat_id IS NOT NULL AND telegram_chat_id <> ''`).all();
    if (!admins.length) return 0;
    const text = newRegistrationText(user);
    let sent = 0;
    for (const a of admins) {
      const ok = await sendTelegram({ token: a.telegram_token, chatId: a.telegram_chat_id, text });
      if (ok) sent += 1;
    }
    return sent;
  } catch (e) {
    console.error('[telegram] notifyNewRegistration error:', e.message);
    return 0;
  }
}

// ========== ระบบลา ==========
/** ดึงข้อมูลคำขอลาพร้อมชื่อผู้ขอ/ค่า Telegram */
async function fetchLeaveRow(id) {
  return await db.prepare(`SELECT l.*, u.title, u.full_name, u.first_name, u.last_name, u.telegram_token, u.telegram_chat_id,
    d.title AS delegate_title, d.first_name AS delegate_first_name, d.last_name AS delegate_last_name,
    d.telegram_token AS delegate_telegram_token, d.telegram_chat_id AS delegate_chat_id
    FROM leave_requests l JOIN users u ON u.id = l.user_id LEFT JOIN users d ON d.id = l.delegate_to WHERE l.id = ?`).get(Number(id));
}

/** ข้อความแจ้งผู้ตรวจสอบว่ามีคำขอลาใหม่ */
function leaveSubmittedText(b) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '🆕 มีคำขออนุญาตลาใหม่ รอการตรวจสอบ',
    '',
    '📋 รายละเอียด:',
    ...detailLines('leave', b),
  ].join('\n');
}

/** ข้อความแจ้งผู้ได้รับมอบหมายงาน (ผู้ทำหน้าที่แทน) ว่ามีคำขอลาใหม่ */
function leaveDelegateText(b) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '🆕 มีคำขออนุญาตลาใหม่ — คุณได้รับมอบหมายงานให้ทำหน้าที่แทน',
    '',
    '📋 รายละเอียด:',
    ...detailLines('leave', b),
  ].join('\n');
}

/** ชื่อบทบาทของผู้พิจารณาตามขั้น — สายของแต่ละคนไม่เหมือนกัน อาจข้ามขั้นได้ */
const LEAVE_ROLE = {
  1: { doer: 'ผู้ตรวจสอบ', waiting: 'รอการอนุมัติขั้นต้น' },
  2: { doer: 'ผู้อนุมัติขั้นต้น', waiting: 'รอการอนุมัติ' },
  3: { doer: 'ผู้อนุมัติ', waiting: 'รอการพิจารณาต่อ' },
};

/**
 * ข้อความแจ้งผู้พิจารณาขั้นถัดไป
 * @param {number} doneLevel ขั้นที่เพิ่งเสร็จไป (1 = ตรวจสอบ, 2 = อนุมัติขั้นต้น)
 */
function leaveNextLevelText(b, deciderName, doneLevel) {
  const r = LEAVE_ROLE[doneLevel] || LEAVE_ROLE[2];
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    `⏳ มีคำขออนุญาตลา — ${r.doer}ได้ดำเนินการแล้ว ${r.waiting}`,
    '',
    '📋 รายละเอียด:',
    ...detailLines('leave', b),
    `• ${r.doer}: ${deciderName || '-'}`,
  ].join('\n');
}

/** key ตั้งค่าผู้อนุมัติการลา ตามกลุ่มผู้ขอ (สพป. = leave_approvers | สถานศึกษา = leave_approvers_school) */
async function leaveApproverKeyOf(userId) {
  try {
    const u = await db.prepare('SELECT user_group, school_code FROM users WHERE id = ?').get(Number(userId));
    const group = u ? (u.user_group || 'office') : 'office';
    return group === 'school' ? 'leave_approvers_school' : 'leave_approvers';
  } catch (e) { return 'leave_approvers'; }
}

/** หา id ผู้อนุมัติระดับที่กำหนดของผู้ขอ (รองรับทั้งฟอร์แมต per-requester map และ array เดิม) */
async function leaveApproverIds(key, level, requesterId) {
  const row = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(key);
  let obj = null;
  try { obj = JSON.parse(row ? row.value : '{}'); } catch (e) { obj = null; }
  const lv = obj ? obj[String(level)] : null;
  if (Array.isArray(lv)) return lv.map(Number);
  if (lv && typeof lv === 'object') {
    const r = Number(lv[String(requesterId)] || 0);
    return r ? [r] : [];
  }
  return [];
}
/** แจ้งผู้ตรวจสอบ (leave level 1) ว่ามีคำขอลาใหม่ */
async function notifyLeaveSubmitted(id) {
  try {
    const b = await fetchLeaveRow(id);
    if (!b) return;
    // ใช้ผู้ตรวจสอบ (level 1) ของผู้ขอ ตามตั้งค่าเจ้าหน้าที่การลา
    const ids = await leaveApproverIds(await leaveApproverKeyOf(b.user_id), 1, b.user_id);

    /*
     * ⚠️ ห้าม `if (!ids.length) return;` ตรงนี้
     *
     *   เคยมี และมันอยู่ก่อนบรรทัดแจ้งผู้ได้รับมอบหมายงาน
     *   → ถ้ายังไม่ได้ตั้งผู้ตรวจสอบการลา (settings ไม่มีคีย์ leave_approvers)
     *     หรือตั้งแล้วแต่ยังไม่ได้เลือกผู้ตรวจสอบของคนนี้ → ids = []
     *     → return ออกไปก่อน
     *     → ผู้ที่ได้รับเลือก "มอบหมายงานให้ทำหน้าที่แทน" ไม่เคยได้รับข้อความเลย
     *
     *   แก้แล้ว: ตัด early return ออก แล้วให้ผู้ตรวจสอบกับผู้รับมอบหมาย
     *   แจ้งแยกกัน — อันไหนไม่มีก็ข้ามเฉพาะอันนั้น
     */
    const users = ids.length
      ? await db.prepare(
        `SELECT id, telegram_token, telegram_chat_id FROM users WHERE id IN (${ids.map(() => '?').join(',')})`,
      ).all(...ids)
      : [];
    const text = leaveSubmittedText(b);
    const sentIds = new Set();
    for (const u of users) {
      if (u.telegram_token && u.telegram_chat_id) {
        await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text });
        sentIds.add(String(u.id));
      }
    }

    /*
     * แจ้งผู้ได้รับมอบหมายงานให้ทำหน้าที่แทน (ถ้ามีการเลือกไว้)
     *
     * ⚠️ ต้องส่งเสมอ แม้คนเดียวกันจะได้ข้อความแจ้งผู้ตรวจสอบไปแล้ว
     *
     *   เคยมีเงื่อนไข `!sentIds.has(String(b.delegate_to))` เพื่อกันส่งซ้ำ
     *   → ผิด เพราะสองข้อความคนละเรื่องกัน
     *       leaveSubmittedText = "มีคำขอลาใหม่ รอการตรวจสอบ"        (บทบาทผู้ตรวจสอบ)
     *       leaveDelegateText  = "คุณได้รับมอบหมายงานให้ทำหน้าที่แทน" (บทบาทผู้รับมอบหมาย)
     *
     *   เจอจริงบนระบบจริง: ผู้ขอคือ admin ผู้ตรวจสอบของเขาคือ เอกธิดล
     *   และผู้ขอเลือกมอบหมายงานให้ เอกธิดล คนเดียวกัน
     *   → เอกธิดลได้ข้อความ "รอการตรวจสอบ" ไปแล้ว
     *   → แต่ไม่เคยได้ข้อความ "คุณได้รับมอบหมายงาน" เลย เพราะติดเงื่อนไขกันซ้ำ
     *
     *   ตอนนี้ส่งทั้งสองข้อความ — คนละเนื้อหา คนละเหตุผล ไม่ถือเป็นสแปม
     */
    if (b.delegate_to && b.delegate_telegram_token && b.delegate_chat_id) {
      const alsoApprover = sentIds.has(String(b.delegate_to));
      const sent = await sendTelegram({
        token: b.delegate_telegram_token, chatId: b.delegate_chat_id, text: leaveDelegateText(b),
      });
      if (sent) {
        console.log(`[telegram] แจ้งผู้รับมอบหมายงาน id=${b.delegate_to} แล้ว (คำขอลา #${id})`
          + (alsoApprover ? ' · คนนี้เป็นผู้ตรวจสอบด้วย จึงได้ 2 ข้อความ' : ''));
      } else {
        console.error(`[telegram] แจ้งผู้รับมอบหมายงาน id=${b.delegate_to} ไม่สำเร็จ (คำขอลา #${id})`);
      }
    } else if (b.delegate_to) {
      console.warn(`[telegram] ผู้รับมอบหมายงาน id=${b.delegate_to} ยังไม่ได้ตั้ง Telegram (คำขอลา #${id})`);
    }
  } catch (e) {
    console.error('[telegram] notifyLeaveSubmitted error:', e.message);
  }
}

/**
 * แจ้งผู้พิจารณาขั้นถัดไปในสายของผู้ขอ
 * @param {number} nextLevel ขั้นที่ต้องแจ้ง (2 หรือ 3 — มาจาก chain ที่ตั้งไว้)
 * @param {number} doneLevel ขั้นที่เพิ่งเสร็จไป ใช้เลือกถ้อยคำในข้อความ
 */
async function notifyLeaveNextLevel(id, deciderName, nextLevel = 3, doneLevel = 2) {
  try {
    const b = await fetchLeaveRow(id);
    if (!b) return;
    // ผู้อนุมัติที่ถูกเลือกไว้ของคำขอใบนี้ (ขั้น 2 = ผู้อนุมัติขั้นต้น · ขั้น 3 = ผู้อนุมัติ)
    let ids = [];
    if (Number(nextLevel) === 2 && Number(b.chosen_level2_id)) {
      ids = [Number(b.chosen_level2_id)];
    } else if (Number(nextLevel) === 3 && Number(b.chosen_level3_id)) {
      ids = [Number(b.chosen_level3_id)];
    } else {
      ids = await leaveApproverIds(await leaveApproverKeyOf(b.user_id), nextLevel, b.user_id);
    }
    if (!ids.length) return;
    const users = await db.prepare(`SELECT id, telegram_token, telegram_chat_id FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
    const text = leaveNextLevelText(b, deciderName, doneLevel);
    for (const u of users) {
      if (u.telegram_token && u.telegram_chat_id) {
        await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text });
      }
    }
  } catch (e) {
    console.error('[telegram] notifyLeaveNextLevel error:', e.message);
  }
}

/** ข้อความแจ้งผู้ตรวจสอบว่ามีคำขอ 'ยกเลิกวันลา' รอพิจารณา */
function leaveCancelText(b) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '⚠️ มีคำขอยกเลิกวันลา — รอผู้ตรวจสอบพิจารณายกเลิก',
    '',
    '📋 รายละเอียด:',
    ...detailLines('leave', b),
    `• ผู้ขอยกเลิก: ${b.full_name || '-'}`,
  ].join('\n');
}

/** แจ้งผู้ตรวจสอบ (leave level 1) ว่ามีการขอยกเลิกวันลา */
async function notifyLeaveCancelRequested(id) {
  try {
    const b = await fetchLeaveRow(id);
    if (!b) return;
    const ids = await leaveApproverIds(await leaveApproverKeyOf(b.user_id), 1, b.user_id);
    if (!ids.length) return;
    const users = await db.prepare(`SELECT id, telegram_token, telegram_chat_id FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
    const text = leaveCancelText(b);
    for (const u of users) {
      if (u.telegram_token && u.telegram_chat_id) {
        await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text });
      }
    }
  } catch (e) {
    console.error('[telegram] notifyLeaveCancelRequested error:', e.message);
  }
}

/** ข้อความแจ้งผู้ขอว่าวันลาถูกยกเลิกแล้ว */
function leaveCancelledText(b, deciderName) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '✅ คำขอยกเลิกวันลาของคุณได้รับการยกเลิกเรียบร้อยแล้ว',
    '',
    '📋 รายละเอียด:',
    ...detailLines('leave', b),
    `• ผู้ดำเนินการยกเลิก: ${deciderName || '-'}`,
  ].join('\n');
}

/** แจ้งผู้ขอยกเลิกว่าวันลาถูกยกเลิกแล้ว (ส่งก่อนลบรายการ — ใช้ข้อมูลแถวเดิม) */
async function notifyLeaveCancelled(id, deciderName) {
  try {
    const b = await fetchLeaveRow(id);
    if (!b) return;
    if (b.telegram_token && b.telegram_chat_id) {
      await sendTelegram({ token: b.telegram_token, chatId: b.telegram_chat_id, text: leaveCancelledText(b, deciderName) });
    }
  } catch (e) {
    console.error('[telegram] notifyLeaveCancelled error:', e.message);
  }
}

// ===== Travel notifications =====

/** ดึงข้อมูล travel request พร้อม user info */
async function fetchTravelRow(id) {
  return await db.prepare(`SELECT r.*, u.title AS person_title, u.first_name, u.last_name, u.full_name, u.telegram_token, u.telegram_chat_id
    FROM travel_requests r JOIN users u ON u.id = r.user_id WHERE r.id = ?`).get(Number(id));
}

/** ข้อความแจ้งเมื่อมีคำขอไปราชการใหม่ → ส่งให้ผู้บังคับบัญชาขั้นต้น */
function travelSubmittedText(b) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '🆕 มีคำขออนุมัติ/อนุญาตเดินทางไปราชการใหม่ รอการตรวจสอบ',
    '',
    '📋 รายละเอียด:',
    ...detailLines('travel', b),
  ].join('\n');
}

/** ข้อความแจ้งเมื่อผู้บังคับบัญชาขั้นต้นตรวจสอบแล้ว → ส่งให้ผู้อนุมัติ */
function travelNextLevelText(b, deciderName) {
  return [
    '📣 P2-SMART สพป.แพร่ 2',
    '',
    '⏳ มีคำขออนุมัติ/อนุญาตเดินทางไปราชการ — ตรวจสอบแล้ว',
    '',
    '📋 รายละเอียด:',
    ...detailLines('travel', b),
    `• ผู้ตรวจสอบ: ${deciderName || '-'}`,
  ].join('\n');
}

/** ส่งแจ้งเตือนไปหาผู้บังคับบัญชาขั้นต้นเมื่อมีคำขอไปราชการใหม่ */
async function notifyTravelSubmitted(id) {
  try {
    const b = await fetchTravelRow(id);
    if (!b) return;
    const text = travelSubmittedText(b);
    // สายอนุมัติตามกลุ่มผู้ขอ: school → ผู้ตรวจสอบ (ขั้น 1) | office → ผู้บังคับบัญชาขั้นต้น (ขั้น 1)
    const gu = await db.prepare('SELECT user_group, school_code FROM users WHERE id = ?').get(b.user_id);
    const isSchool = gu && ((gu.user_group || 'office') === 'school');
    const settingRow = await db.prepare("SELECT value FROM settings WHERE `key` = ?").get(isSchool ? 'travel_approvers_school' : 'travel_approvers');
    let mapping = {};
    try { mapping = JSON.parse(settingRow ? settingRow.value : '{}'); } catch (e) { /* ignore */ }
    const entry = mapping[String(b.user_id)];
    /*
     * ผู้ยื่น (สาย สพป.) เลือกผู้บังคับบัญชาขั้นต้นเอง → แจ้งคนที่เลือก (ผู้ใช้สั่ง 30 พ.ย. 2569)
     */
    let supervisorId = isSchool ? Number(entry && entry.reviewer) : Number(entry && entry.supervisor);
    if (!isSchool && Number(b.chosen_supervisor_id)) supervisorId = Number(b.chosen_supervisor_id);
    if (!supervisorId) return;
    const u = await db.prepare('SELECT telegram_token, telegram_chat_id FROM users WHERE id = ?').get(supervisorId);
    if (u && u.telegram_token && u.telegram_chat_id) {
      await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text });
    }
  } catch (e) {
    console.error('[telegram] notifyTravelSubmitted error:', e.message);
  }
}

/**
 * ส่งแจ้งเตือนไปหาผู้พิจารณาขั้นถัดไปในสายของผู้ขอ
 * @param {number} nextLevel ขั้นที่ต้องแจ้ง (1/2/3 — มาจาก chain ที่ตั้งไว้)
 */
async function notifyTravelNextLevel(id, deciderName, nextLevel) {
  try {
    const b = await fetchTravelRow(id);
    if (!b) return;
    const text = travelNextLevelText(b, deciderName);
    // สายอนุมัติตามกลุ่มผู้ขอ: school → reviewer/supervisor/approver | office → supervisor/approver
    const gu = await db.prepare('SELECT user_group, school_code FROM users WHERE id = ?').get(b.user_id);
    const isSchool = gu && ((gu.user_group || 'office') === 'school');
    // ⚠️ ต้องระบุขั้นถัดไปมาจาก chain — เดิมเดาเองว่า "ขั้น 1 แล้วส่ง approver"
    //   ถ้าสายข้ามขั้น (เช่นตั้งแค่ supervisor+approver) จะแจ้งผิดคน
    const field = isSchool
      ? ['reviewer', 'supervisor', 'approver'][Number(nextLevel) - 1]
      : ['supervisor', 'approver'][Number(nextLevel) - 1];
    if (!field) return;
    /*
     * ผู้บังคับบัญชาขั้นต้นเลือกผู้อนุมัติเอง → แจ้งคนที่เลือก (ผู้ใช้สั่ง 26 พ.ย. 2569)
     *   travel_requests.final_approver_id ใช้เฉพาะสาย สพป. และเฉพาะขั้นผู้อนุมัติ
     */
    const finalLv = isSchool ? 3 : 2;
    const override = Number(b.final_approver_id) || 0;
    if (override && Number(nextLevel) === finalLv) {
      const uo = await db.prepare('SELECT telegram_token, telegram_chat_id FROM users WHERE id = ?').get(override);
      if (uo && uo.telegram_token && uo.telegram_chat_id) {
        await sendTelegram({ token: uo.telegram_token, chatId: uo.telegram_chat_id, text });
      }
      return;
    }
    /*
     * ผู้ตรวจสอบเลือกผู้บังคับบัญชาขั้นต้นเอง → แจ้งคนที่เลือก (ขั้นที่ 2 ของสายสถานศึกษา)
     */
    const supOverride = Number(b.chosen_supervisor_id) || 0;
    if (isSchool && supOverride && Number(nextLevel) === 2) {
      const us = await db.prepare('SELECT telegram_token, telegram_chat_id FROM users WHERE id = ?').get(supOverride);
      if (us && us.telegram_token && us.telegram_chat_id) {
        await sendTelegram({ token: us.telegram_token, chatId: us.telegram_chat_id, text });
      }
      return;
    }
    const settingRow = await db.prepare("SELECT value FROM settings WHERE `key` = ?").get(isSchool ? 'travel_approvers_school' : 'travel_approvers');
    let mapping = {};
    try { mapping = JSON.parse(settingRow ? settingRow.value : '{}'); } catch (e) { /* ignore */ }
    const entry = mapping[String(b.user_id)];
    if (!entry) return;
    const targetId = Number(entry[field]);
    if (!targetId) return;
    const u = await db.prepare('SELECT telegram_token, telegram_chat_id FROM users WHERE id = ?').get(targetId);
    if (u && u.telegram_token && u.telegram_chat_id) {
      await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text });
    }
  } catch (e) {
    console.error('[telegram] notifyTravelNextLevel error:', e.message);
  }
}

/**
 * แจ้ง "คณะผู้ร่วมเดินทาง" (พร้อมด้วยคณะ) เมื่อคำขอไปราชการได้รับการอนุมัติ
 *
 * ผู้ใช้ขอ: เมื่อคำขอไปราชการอนุมัติแล้ว ข้อความ Telegram ต้องส่งถึง
 * คนในรายชื่อที่เลือกไว้ในส่วน "พร้อมด้วยคณะ" ด้วย
 *
 * รายชื่อคณะมาจาก form_data
 *   - companion_ids   = id ของผู้ใช้ (แม่นยำ — ใช้ก่อน)
 *   - companion_names = ชื่อ (ข้อมูลเก่า → จับคู่กับ users)
 *
 * ข้ามผู้ยื่นคำขอ (เขาได้ข้อความจาก notifyRequest แล้ว) และข้ามคนที่ไม่ได้ตั้ง Telegram
 */
async function notifyTravelCompanions(id, { approved, deciderName, note } = {}) {
  try {
    const b = await fetchTravelRow(id);
    if (!b) return;

    let fd = {};
    try {
      fd = typeof b.form_data === 'string' ? JSON.parse(b.form_data || '{}') : (b.form_data || {});
    } catch (e) {
      fd = {};
    }

    const ids = Array.isArray(fd.companion_ids) ? fd.companion_ids.map(Number).filter(Boolean) : [];
    const names = Array.isArray(fd.companion_names)
      ? fd.companion_names.map((s) => String(s || '').replace(/\s+/g, ' ').trim()).filter(Boolean)
      : [];
    if (!ids.length && !names.length) return;

    const users = [];
    const seen = new Set([Number(b.user_id)]); // ไม่ส่งซ้ำถึงผู้ขอ
    if (ids.length) {
      const rows = await db.prepare(`SELECT id, telegram_token, telegram_chat_id FROM users
        WHERE id IN (${ids.map(() => '?').join(',')}) AND status = 'active'`).all(...ids);
      for (const u of rows) {
        if (seen.has(Number(u.id))) continue;
        seen.add(Number(u.id));
        users.push(u);
      }
    }
    if (names.length) {
      const all = await db.prepare(`SELECT id, title, first_name, last_name, full_name, telegram_token, telegram_chat_id
        FROM users WHERE status = 'active'`).all();
      const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
      for (const u of all) {
        if (seen.has(Number(u.id))) continue;
        const built = norm(`${u.title || ''}${u.first_name || ''}  ${u.last_name || ''}`);
        if (names.includes(built) || names.includes(norm(u.full_name))) {
          seen.add(Number(u.id));
          users.push(u);
        }
      }
    }

    const text = requestText({ system: 'travel', approved: approved !== false, b, deciderName, note });
    for (const u of users) {
      if (u.telegram_token && u.telegram_chat_id) {
        await sendTelegram({ token: u.telegram_token, chatId: u.telegram_chat_id, text });
      }
    }
  } catch (e) {
    console.error('[telegram] notifyTravelCompanions error:', e.message);
  }
}

// ========== แจ้งเตือนความปลอดภัย (ผลตรวจเหตุฉุกเฉิน) ==========

/**
 * ส่งข้อความถึง admin ทุกคนที่ตั้งค่า Telegram ไว้
 * (ใช้กับแจ้งเตือนความปลอดภัย/ผลตรวจที่พบสิ่งผิดปกติ)
 * @returns {Promise<number>} จำนวน admin ที่ส่งสำเร็จ
 */
async function notifyAdmins(text) {
  try {
    if (telegramDisabled()) return 0;
    if (!text) return 0;
    const admins = await db.prepare(`SELECT id, telegram_token, telegram_chat_id
      FROM users
      WHERE role = 'admin' AND status = 'active'
        AND telegram_token IS NOT NULL AND telegram_token <> ''
        AND telegram_chat_id IS NOT NULL AND telegram_chat_id <> ''`).all();
    if (!admins.length) return 0;
    let sent = 0;
    for (const a of admins) {
      const ok = await sendTelegram({ token: a.telegram_token, chatId: a.telegram_chat_id, text });
      if (ok) sent += 1;
    }
    return sent;
  } catch (e) {
    console.error('[telegram] notifyAdmins error:', e.message);
    return 0;
  }
}

/**
 * ข้อความแจ้ง admin เมื่อ scripts/incident-scan.sh พบสิ่งผิดปกติ
 * สรุปจาก stdout ของสคริปต์ (ไม่ส่งข้อมูลลับ/เนื้อหาไฟล์ทั้งหมด)
 */
function incidentScanAlertText(result) {
  const out = String((result && result.stdout) || '');
  const summaryRaw = (out.match(/^สรุปผลตรวจเหตุฉุกเฉิน:.+$/m) || [''])[0];
  const summary = summaryRaw ? summaryRaw.replace(/^สรุปผลตรวจเหตุฉุกเฉิน:\s*/, 'สรุป: ') : '';
  const findings = out.split(/\r?\n/)
    .filter((l) => /^\s*(✖|⚠)/.test(l))
    .slice(0, 10)
    .map((l) => '• ' + l.trim().replace(/\s+/g, ' ').slice(0, 160));
  const lines = [
    '🚨 P2-SMART แจ้งเตือนความปลอดภัย',
    '',
    'ผลการตรวจเหตุฉุกเฉินพบบางอย่างที่ต้องตรวจสอบ',
  ];
  if (summary) lines.push('', '📊 ' + summary);
  if (findings.length) lines.push('', '📋 รายการที่พบ:', ...findings);
  lines.push('', 'กรุณาเปิดระบบ → เมนู "เจ้าหน้าที่ในสำนักงาน" → แท็บ "🛡️ ความปลอดภัย & สำรองข้อมูล"');
  return lines.join('\n');
}

async function notifyIncidentScan(result) {
  try {
    const text = incidentScanAlertText(result);
    return await notifyAdmins(text);
  } catch (e) {
    console.error('[telegram] notifyIncidentScan error:', e.message);
    return 0;
  }
}

module.exports = {
  thaiDate, thaiDateRange, systemLabel, requestText,
  roomSubmittedText, roomLevelApprovedText, notifyApprovers,
  notifyRoomSubmitted, notifyRoomNextLevel,
  vehicleSubmittedText, vehicleLevelApprovedText, vehicleDriverNotifiedText,
  vehicleEditedText, vehicleNewDriverText, vehicleCancelledText,
  notifyVehicleSubmitted, notifyVehicleNextLevel, notifyVehicleDriver,
  notifyVehicleEdited, notifyVehicleCancelled,
  memoSubmittedText, memoNextLevelText, memoForwardedText, memoResubmittedText,
  notifyMemoSubmitted, notifyMemoNextLevel, notifyMemoForwarded, notifyMemoResubmitted, notifyMemoReturned,
  notifyTravelReturned,
  notifyIncidentReported, notifyIncidentStatus, incidentReportedText, incidentStatusText,
  notifyDocumentReturned,
  incomingDocumentText, notifyIncomingDocument,
  newRegistrationText, notifyNewRegistration,
  fetchLeaveRow, leaveSubmittedText, leaveDelegateText, leaveNextLevelText,
  notifyLeaveSubmitted, notifyLeaveNextLevel,
  notifyLeaveCancelRequested, notifyLeaveCancelled,
  travelSubmittedText, travelNextLevelText, notifyTravelSubmitted, notifyTravelNextLevel, notifyTravelCompanions,
  notifyRequest, sendTelegram, telegramDisabled,
  notifyAdmins, incidentScanAlertText, notifyIncidentScan,
};
