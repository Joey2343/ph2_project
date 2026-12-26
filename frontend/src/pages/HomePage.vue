<script setup>
/**
 * HomePage — หน้าแรก: การ์ดเมนูทั้งหมด + วิดเจ็ตลงเวลา + สรุปงานที่ค้าง
 *
 * ย้ายจาก src/views/HomeView.js (320 บรรทัด) เป็น Vue SFC — เป็นหน้าที่ย้ายท้ายสุด
 *
 * โครงหน้า (เรียงตามของเดิม)
 *   1. แบนเนอร์ต้อนรับ + กล่องลงเวลา (ซ่อนสำหรับสถานศึกษา เพราะไม่ใช้ระบบลงเวลา)
 *   2. สถิติรออนุมัติ (admin / ผู้มีสิทธิ์อนุมัติ) — การ์ดที่เป็น 0 ไม่แสดง
 *   3. การ์ดสถานะวันนี้ (ทุกคนฝั่งสำนักงาน) — คลิกดูรายชื่อ
 *   4. งานที่ค้าง / รออนุมัติของฉัน (deep-link ไปเมนูที่เกี่ยวข้อง)
  *      ส่วน "งานรอการอนุมัติจากฉัน" ถูกเอาออกแล้ว เพราะซ้ำกับป้ายแจ้งเตือน
  *      บนการ์ดเมนูหลัก (แต่ละใบมีป้ายแดงมุมขวาบนบอกจำนวนที่รอฉันอยู่)
 *   5. ตารางเมนูหลัก
 */
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import api from '../api/client.js';
import { UI } from '../ui/ui.js';
import { Auth } from '../stores/auth.js';
import { MENUS, canAccess } from '../router/menus.js';
// ขอตำแหน่ง GPS + แปลงชื่อสถานที่ทำงาน — ใช้ร่วมกับหน้า #/clock (src/lib/clock-geo.js)
import { getPosition, geoErrorMessage, workSiteLabel } from '../lib/clock-geo.js';
import AppModal from '../components/ui/AppModal.vue';
import { useChristmasTheme } from '../lib/use-christmas-theme.js';

const { christmasActive } = useChristmasTheme();

/* ---------- กล่องลงเวลา ---------- */
const isSchoolUser = computed(() => Auth.user && Auth.user.user_group === 'school');
const showClock = computed(() => Auth.isLoggedIn() && !isSchoolUser.value);

const clockNow = ref('--:--:--');
const clockDate = ref('');
const clockStatus = ref(null);
const clockRec = ref(null);
/** วันนี้ไปราชการ (ผู้ยื่นคำขอหรือคณะ) → ปิดปุ่มลงเวลา */
const clockOnTravel = ref(false);
/** วันนี้ลา (อนุมัติแล้ว) → ปิดปุ่มลงเวลา */
const clockOnLeave = ref(false);
const clockLeaveType = ref('');
const checking = ref(false);
let clockTimer = null;

const DAYS_TH = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

async function loadClock() {
  try {
    const data = await api.get('/time/today');
    const rec = data.record;
    clockRec.value = rec;
    clockOnTravel.value = !!data.on_travel;
    clockOnLeave.value = !!data.on_leave;
    clockLeaveType.value = data.leave_type || '';
    if (clockOnTravel.value) {
      clockStatus.value = {
        text: '✈ ไปราชการวันนี้ — ไม่ต้องลงเวลาทำงาน',
        bg: '#e0f2fe',
        color: '#0369a1',
      };
    } else if (clockOnLeave.value) {
      clockStatus.value = {
        text: `❋ ลา (${clockLeaveType.value}) วันนี้ — ไม่ต้องลงเวลาทำงาน`,
        bg: '#ffedd5',
        color: '#c2410c',
      };
    } else if (rec && rec.clock_out) {
      clockStatus.value = {
        text: `● ลงเวลาครบแล้ว (เข้า ${fmtTime(rec.clock_in)} • ออก ${fmtTime(rec.clock_out)})`,
        bg: '#dcfce7',
        color: '#15803d',
      };
    } else if (rec && rec.clock_in) {
      clockStatus.value = {
        text: `◷ เข้างานแล้ว ${fmtTime(rec.clock_in)} — อย่าลืมลงเวลาออกงาน`,
        bg: '#fef3c7',
        color: '#b45309',
      };
    } else {
      clockStatus.value = { text: 'ยังไม่ได้ลงเวลาเข้างานวันนี้', bg: '#fef3c7', color: '#b45309' };
    }
  } catch {
    /* โหลดสถานะไม่ได้ → ปล่อยเป็นค่าเริ่มต้น */
  }
}

function fmtTime(t) {
  return t ? String(t).slice(0, 5) : '-';
}

async function checkTime(type, note = '') {
  if (checking.value) return;
  checking.value = true;
  try {
    // ตรวจพิกัดด้วย GPS เฉพาะ "เข้างาน" — ออกงานไม่ต้องอ้างอิงพิกัด
    const payload = { type };
    if (type === 'in') {
      try {
        const pos = await getPosition();
        payload.lat = pos.coords.latitude;
        payload.lng = pos.coords.longitude;
      } catch (e) {
        return UI.toast(geoErrorMessage(e), 'error');
      }
      // หมายเหตุการเข้างาน (ไม่บังคับ) — ผู้ใช้สั่ง 4 ธ.ค. 2569
      if (note) payload.note = note;
    }
    const res = await api.post('/time/check', payload);
    const hasWarn = res.warning && res.warning.length;
    UI.toast(hasWarn ? res.message + ' — ' + res.warning.join('; ') : res.message, hasWarn ? 'warning' : 'success');
    await Promise.all([loadClock(), loadTodaySummary()]);
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    checking.value = false;
  }
}

/* ---------- หมายเหตุการเข้างาน (ผู้ใช้สั่ง 4 ธ.ค. 2569) ---------- */
/*
 * ลงเวลาเข้างานตั้งแต่ 08:31 เป็นต้นไป → เปิดหน้าต่าง "หมายเหตุ" ก่อน
 *   (ช่องข้อความไม่บังคับ + ปุ่ม "เข้างาน")
 */
const NOTE_FROM = '08:31';
const noteOpen = ref(false);
const noteText = ref('');

function needClockNote() {
  const now = new Date();
  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return hm >= NOTE_FROM;
}

function onClockIn() {
  if (needClockNote()) {
    noteText.value = '';
    noteOpen.value = true;
    return;
  }
  checkTime('in');
}

async function confirmClockIn() {
  const note = noteText.value.trim();
  noteOpen.value = false;
  await checkTime('in', note);
}

/* ---------- ทำงานล่วงเวลา (OT) — ผู้ใช้สั่ง 24 พ.ย. 2569 ---------- */
const otOpen = ref(false);
const otBusy = ref(''); // '' | 'in' | 'out'
const otIn = computed(() => (clockRec.value ? clockRec.value.ot_in : null));
const otOut = computed(() => (clockRec.value ? clockRec.value.ot_out : null));
/**
 * ลงเวลาเข้าล่วงเวลาไม่ได้ตอนนี้หรือไม่ (ผู้ใช้สั่ง 24 พ.ย. 2569)
 *   ลงเวลาเข้างานแล้วแต่ยังไม่ออกงาน → ต้องรอลงเวลาออกงานก่อน
 *   ยังไม่ได้ลงเวลาเข้างานเลย → ลงล่วงเวลาได้ตามปกติ
 */
const otInBlocked = computed(() => {
  const r = clockRec.value;
  return !!(r && r.clock_in && !r.clock_out);
});
/** วันหยุดเสาร์–อาทิตย์ (ใช้วันที่ของวันนี้จาก /today-summary หรือวันที่บนกล่องนาฬิกา) */
const otWeekend = computed(() => {
  const t = todaySummary.value && todaySummary.value.today;
  if (!t) return false;
  const dow = new Date(String(t).slice(0, 10) + 'T00:00:00').getDay();
  return dow === 0 || dow === 6;
});

async function doOt(type) {
  if (otBusy.value) return;
  if (otWeekend.value) {
    UI.toast('วันหยุด (เสาร์-อาทิตย์) ไม่ต้องลงเวลาทำงานล่วงเวลา', 'error');
    return;
  }
  otBusy.value = type;
  try {
    /*
     * ลงเวลาเข้าล่วงเวลาใช้พิกัด GPS ชุดเดียวกับ "ลงเวลาเข้างาน" (ผู้ใช้สั่ง 24 พ.ย. 2569)
     * ลงเวลาออกล่วงเวลาไม่ต้องมีพิกัด
     */
    const payload = { type };
    if (type === 'in') {
      try {
        const pos = await getPosition();
        payload.lat = pos.coords.latitude;
        payload.lng = pos.coords.longitude;
      } catch (e) {
        return UI.toast(geoErrorMessage(e), 'error');
      }
    }
    const res = await api.post('/time/overtime', payload);
    UI.toast(res.message);
    await Promise.all([loadClock(), loadTodaySummary()]);
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    otBusy.value = '';
  }
}

/* ---------- สถิติรออนุมัติ (admin / ผู้มีสิทธิ์อนุมัติ) ---------- */
const isManager = computed(
  () => Auth.isLoggedIn() && (Auth.isAdmin() || (Auth.user.can_approve && UI.isApprover())),
);
const dashboard = ref(null);

/** การ์ดที่มีค่า > 0 เท่านั้น (การ์ดที่เป็น 0 ไม่ต้องแสดง) */
const pendingStats = computed(() => {
  const d = dashboard.value;
  if (!d) return [];
  return [
    { icon: '◷', label: 'จองยานพาหนะรออนุมัติ', value: d.pendingVehicle, color: 'var(--info-light)' },
    { icon: '⬡', label: 'จองห้องประชุมรออนุมัติ', value: d.pendingRoom, color: 'var(--success-light)' },
    { icon: '✈', label: 'ไปราชการรออนุมัติ', value: d.pendingTravel, color: 'var(--warning-light)' },
    { icon: '❋', label: 'ขอลารออนุมัติ', value: d.pendingLeave, color: 'var(--danger-light)' },
    { icon: '⊕', label: 'รออนุมัติสมาชิกใหม่', value: d.pendingUsers, color: 'var(--accent-light)' },
    { icon: '◷', label: 'รออนุมัติทั้งหมด', value: d.pendingTotal, color: 'var(--warning-light)' },
    // ไม่มีการ์ด "มาทำงานวันนี้" ตรงนี้ เพราะ todayCards มีอยู่แล้ว
    // (นับคนเดียวกันจาก /api/today-summary และคลิกเปิดรายชื่อได้)
    // ถ้าใส่ทั้งสองใบจะขึ้นซ้ำติดกันในแถวเดียว
  ].filter((s) => s.value > 0);
});

/* ---------- การ์ดสถานะวันนี้ ---------- */
const todaySummary = ref(null);

async function loadTodaySummary() {
  if (isSchoolUser.value) return;
  try {
    const summary = await api.get('/today-summary');
    /*
     * การ์ด "มาทำงานวันนี้" ให้คนที่ลงเวลาเข้าล่าสุดอยู่บนสุด
     * (backend เรียงตามชื่อ — เรียงใหม่ที่นี่ที่เดียว ไม่ต้องแตะ API)
     * clock_in เป็น string 'HH:MM:SS' เพราะ connection ตั้ง dateStrings: true
     */
    if (summary && Array.isArray(summary.worked)) {
      summary.worked = summary.worked.slice().sort((a, b) => {
        const t1 = String(a.clock_in || '');
        const t2 = String(b.clock_in || '');
        if (!t1 && !t2) return 0;
        if (!t1) return 1;
        if (!t2) return -1;
        return t2.localeCompare(t1);
      });
    }
    todaySummary.value = summary;
    if (listOpen.value && listTitle.value.includes('มาทำงานวันนี้') && summary) {
      listRows.value = summary.worked || [];
    }
  } catch {
    /* ไม่แสดง */
  }
}

/** คอลัมน์ของแต่ละการ์ดสถานะวันนี้ — ใช้ร่วมกันกับหน้าต่างรายชื่อ */
const TODAY_COLS = {
  worked: [
    { key: 'full_name', label: 'ชื่อ-นามสกุล', cell: (p) => ({ text: UI.personName(p) }) },
    { key: 'position', label: 'ตำแหน่ง' },
    { key: 'workplace', label: 'กลุ่มงาน' },
    { key: 'work_site', label: 'สถานที่ทำงาน', cell: (p) => ({ text: workSiteLabel(p) }) },
    { key: 'clock_in', label: 'เวลาเข้า', cell: (p) => ({ text: UI.time(p.clock_in) }) },
    { key: 'clock_out', label: 'เวลาออก', cell: (p) => ({ text: UI.time(p.clock_out) }) },
  ],
  birthdays: [
    /* ผู้ใช้สั่ง 25 พ.ย. 2569: เอาคอลัมน์ "อายุ" ออก (เหลือชื่อ · ตำแหน่ง · กลุ่มงาน) */
    { key: 'full_name', label: 'ชื่อ-นามสกุล', cell: (p) => ({ text: UI.personName(p) }) },
    { key: 'position', label: 'ตำแหน่ง' },
    { key: 'workplace', label: 'กลุ่มงาน' },
  ],
  leave: [
    { key: 'full_name', label: 'ชื่อ-นามสกุล', cell: (p) => ({ text: UI.personName(p) }) },
    { key: 'leave_type', label: 'ประเภทการลา' },
    {
      key: 'date_from',
      label: 'วันลา',
      cell: (p) => ({ text: UI.date(p.date_from) + ' ถึง ' + UI.date(p.date_to) }),
    },
    { key: 'position', label: 'ตำแหน่ง' },
  ],
  travel: [
    { key: 'full_name', label: 'ชื่อ-นามสกุล', cell: (p) => ({ text: UI.personName(p) }) },
    { key: 'destination', label: 'สถานที่ไปราชการ' },
    {
      key: 'date_from',
      label: 'วันเดินทาง',
      cell: (p) => ({ text: UI.date(p.date_from) + ' ถึง ' + UI.date(p.date_to) }),
    },
    { key: 'position', label: 'ตำแหน่ง' },
  ],
  overtime: [
    { key: 'full_name', label: 'ชื่อ-นามสกุล', cell: (p) => ({ text: UI.personName(p) }) },
    { key: 'position', label: 'ตำแหน่ง' },
    { key: 'workplace', label: 'กลุ่มงาน' },
    { key: 'ot_in', label: 'เวลาทำงานล่วงเวลา', cell: (p) => ({ text: p.ot_in ? UI.time(p.ot_in) : '-' }) },
    { key: 'ot_out', label: 'เวลาออกงานล่วงเวลา', cell: (p) => ({ text: p.ot_out ? UI.time(p.ot_out) : 'ยังไม่ลง' }) },
  ],
};

const todayCards = computed(() => {
  const s = todaySummary.value;
  if (!s) return [];
  return [
    {
      key: 'worked',
      icon: '▭',
      label: 'มาทำงานวันนี้',
      count: s.worked.length,
      color: 'var(--success-light)',
      title: '▭ มาทำงานวันนี้',
      subtitle: `ผู้ที่ลงเวลาเข้างานวันนี้ ${UI.thaiDate(s.today)} — ${s.worked.length} คน`,
    },
    {
      key: 'birthdays',
      icon: '★',
      label: 'เกิดวันนี้',
      count: s.birthdays.length,
      color: 'var(--warning-light)',
      title: '★ วันเกิดวันนี้',
      subtitle: `ผู้ที่เกิดวันนี้ ${UI.thaiDate(s.today)} — ${s.birthdays.length} คน`,
    },
    {
      key: 'leave',
      icon: '❋',
      label: 'ลา',
      count: s.leave.length,
      color: 'var(--danger-light)',
      title: '❋ ลาวันนี้',
      subtitle: `ผู้ที่ลาวันนี้ ${UI.thaiDate(s.today)} — ${s.leave.length} คน`,
    },
    {
      key: 'travel',
      icon: '✈',
      label: 'ไปราชการ',
      count: s.travel.length,
      color: 'var(--info-light)',
      title: '✈ ไปราชการวันนี้',
      subtitle: `ผู้ที่ไปราชการวันนี้ ${UI.thaiDate(s.today)} — ${s.travel.length} คน`,
    },
    {
      /* ผู้ใช้สั่ง 24 พ.ย. 2569: การ์ดทำงานล่วงเวลา */
      key: 'overtime',
      icon: '⏱',
      label: 'ทำงานล่วงเวลา',
      count: (s.overtime || []).length,
      color: 'var(--info-light)',
      title: '⏱ ทำงานล่วงเวลาวันนี้',
      subtitle: `ผู้ที่ลงเวลาทำงานล่วงเวลาวันนี้ ${UI.thaiDate(s.today)} — ${(s.overtime || []).length} คน`,
    },
  ].filter((c) => c.count > 0);
});

/** การ์ดสถานะวันนี้ + การ์ดรออนุมัติของผู้จัดการอยู่แถวเดียวกัน */
const managerRow = computed(() =>
  isManager.value ? [...pendingStats.value, ...todayCards.value] : todayCards.value,
);

/* ---------- หน้าต่างรายชื่อ ---------- */
const listOpen = ref(false);
const listTitle = ref('');
const listSubtitle = ref('');
const listRows = ref([]);
const listCols = ref([]);

function openList(card) {
  listTitle.value = card.title;
  listSubtitle.value = card.subtitle;
  listRows.value = todaySummary.value[card.key] || [];
  listCols.value = TODAY_COLS[card.key] || [];
  listOpen.value = true;
}

/* ---------- ข้อมูลสรุปของฉัน (ใช้ทำป้ายแจ้งเตือนบนการ์ดเมนูหลัก) ---------- */
const myPending = ref(null);
const isSchool = computed(() => Auth.user && Auth.user.user_group === 'school');

/*
 * เคยมีส่วน "▭ งานที่ค้าง / รออนุมัติของฉัน" เป็นหัวข้อแยกต่างหาก
 * เอาออกแล้วเพราะผู้ใช้ไม่ต้องการเห็น
 *   · ซ้ำกับป้ายแจ้งเตือนบนการ์ดเมนูหลัก (การ์ดแต่ละใบมีป้ายแดงมุมขวาบนอยู่แล้ว)
 *   · ยอดรวมตรงบนหัวข้อมักยังไม่ตรงกับสิ่งที่เห็นในการ์ด ทำให้สับสน
 * ตอนนี้ผู้ใช้ดูงานที่ค้างจากป้ายแดงบนการ์ดเมนูได้จุดเดียว
 *
 * ข้อมูลใน /my-pending ยังต้องใช้ เพราะป้ายบนการ์ดอ่านจากที่นี่
 * (myCards / myTotal ถูกลบออกจากไฟล์นี้แล้ว)
 */

/*
 * เคยมีส่วน "◷ งานรอการอนุมัติจากฉัน" อยู่ตรงนี้
 * เอาออกแล้ว เพราะแสดงซ้ำกับป้ายแจ้งเตือนบนการ์ดเมนูหลัก
 * (การ์ดแต่ละใบมีป้ายแดงมุมขวาบนบอกจำนวนรายการที่รอฉันอนุมัติอยู่แล้ว)
 * ข้อมูลที่เคยใช้ตรงนี้ยังอยู่ใน /my-pending เพราะป้ายบนการ์ดใช้อยู่
 */

/* ---------- เมนูหลัก ---------- */
const gridMenus = computed(() => MENUS.filter((m) => !m.hideFromGrid && canAccess(m.key)));

/** รวมค่าของ approve ที่มีหลายขั้น (เช่น approve.vehicle = {1: 2, 2: 1}) */
function sumApprove(obj) {
  if (!obj || typeof obj !== 'object') return 0;
  let n = 0;
  for (const k of Object.keys(obj)) {
    if (k === 'group') continue; // ไม่ใช่ตัวเลข
    const v = obj[k];
    if (typeof v === 'number') n += v;
  }
  return n;
}

/**
 * ป้ายแจ้งเตือนมุมขวาบนของการ์ดเมนูหลัก
 *
 * นับเฉพาะ "รอฉันทำ" — คือรายการที่รอให้ผู้ใช้คนนี้อนุมัติ/ตรวจสอบ
 * ไม่รวมคำขอของผู้ใช้เองที่ยังรอผล (ดูได้จากป้ายบนการ์ดเมนูของแต่ละเมนู)
 *
 * เมนูไหนไม่มีงานรอ ไม่ต้องแสดงป้าย (0 = ไม่แสดง)
 */
const menuBadges = computed(() => {
  const p = myPending.value;
  if (!p) return {};
  const ap = p.approve || {};
  return {
    vehicles: sumApprove(ap.vehicle),
    rooms: sumApprove(ap.room),
    travel: sumApprove(ap.travel),
    'travel-school': sumApprove(ap.travel_school),
    leave: sumApprove(ap.leave),
    memos: sumApprove(ap.memo),
    documents: Number(p.documentsUnread) || 0,
    staff: Number(p.pendingUsers) || 0,
  };
});

/** ตัวเลขบนป้ายของการ์ดใบนี้ (0 = ไม่ต้องแสดงป้าย) */
function badgeOf(key) {
  return Number(menuBadges.value[key]) || 0;
}

/** เกิน 99 แสดงเป็น 99+ */
function badgeText(n) {
  return n > 99 ? '99+' : String(n);
}

/**
 * จำนวนหนังสือของฉันที่ สพป. ส่งกลับมาให้แก้ไข
 *
 * ⚠️ แยกจาก badgeOf('documents') เพราะคนละเรื่องกัน
 *   · documents = หนังสือเข้าที่ยังไม่ได้อ่าน (นับจาก document_recipients)
 *   · ตัวนี้ = หนังสือที่ฉันเป็นผู้ส่ง แล้วถูกส่งกลับมาให้แก้ (documents.status = 'returned')
 * ผู้ใช้ขอให้แสดงเป็น "อีกวงกลมสีแดงอันหนึ่ง" ที่กระพริบ
 *   → วางมุมซ้ายบน (ป้ายเดิมอยู่มุมขวาบน) ไม่ทับกัน
 */
function fixBadgeOf() {
  const p = myPending.value;
  return p ? Number(p.docReturned) || 0 : 0;
}

/**
 * ไปยังหน้าของเมนู
 *
 * ต้องเป็นฟังก์ชันใน script ไม่ใช่เรียก window.__P2_GO__ ใน template
 * เพราะ template ของ Vue เข้าถึงได้แค่ตัวแปรใน scope ของ component และ global ที่อนุญาต
 * (window ไม่ใช่หนึ่งในนั้น → ได้ ReferenceError ตอนคลิก)
 */
function goTo(key) {
  if (typeof window.__P2_GO__ === 'function') window.__P2_GO__(key);
}

/* ---------- โหลด ---------- */
onMounted(async () => {
  // นาฬิกาสด + สถานะลงเวลา
  if (showClock.value) {
    const d = new Date();
    clockDate.value = `${UI.thaiDate(UI.today())} • ${DAYS_TH[d.getDay()]}`;
    const tick = () => {
      clockNow.value = new Date().toTimeString().slice(0, 8);
    };
    tick();
    clockTimer = setInterval(tick, 1000);
    loadClock();
  }

  // สถิติรออนุมัติ — เฉพาะผู้จัดการฝั่งสำนักงาน
  if (isManager.value && !isSchoolUser.value) {
    try {
      dashboard.value = await api.get('/dashboard');
    } catch {
      /* การ์ดสถิติโหลดไม่ได้ → ไม่แสดง */
    }
  }

  // การ์ดสถานะวันนี้ — ทุกคนฝั่งสำนักงาน
  await loadTodaySummary();

  // งานที่ค้างของฉัน — ทุกคนที่ล็อกอิน (รวมสถานศึกษา)
  if (Auth.isLoggedIn()) {
    try {
      myPending.value = await api.get('/my-pending');
    } catch {
      /* ไม่แสดง */
    }
  }
});

// นาฬิกาต้องหยุดเมื่อออกจากหน้า ไม่งั้นจะยังเดินอยู่ในหลังเป็น
onBeforeUnmount(() => {
  if (clockTimer) {
    clearInterval(clockTimer);
    clockTimer = null;
  }
});

/** ข้อความต้อนรับตามสิทธิ์ */
const greeting = computed(() => {
  if (!Auth.isLoggedIn()) {
    return {
      title: 'ยินดีต้อนรับสู่ สพป.แพร่ เขต 2',
      desc: 'ระบบศูนย์กลางการบริหารจัดการภายในสำนักงาน — สมาชิกทั่วไปสามารถเข้าดูได้เฉพาะเมนูข้อมูลพื้นฐาน และพิกัดโรงเรียนในสังกัด',
    };
  }
  if (Auth.isAdmin()) {
    return {
      title: `ยินดีต้อนรับ คุณ${Auth.user.full_name}`,
      desc: 'คุณเป็นผู้ดูแลระบบ สามารถบริหารจัดการได้ทุกเมนูในระบบ',
    };
  }
  if (isSchoolUser.value) {
    return {
      title: `ยินดีต้อนรับ คุณ${Auth.user.full_name}`,
      desc: '🏫 เจ้าหน้าที่สถานศึกษา — สามารถเข้าดูได้เฉพาะเมนูข้อมูลพื้นฐาน พิกัดโรงเรียน และหนังสือราชการ',
    };
  }
  return {
    title: `ยินดีต้อนรับ คุณ${Auth.user.full_name}`,
    desc: `ยินดีต้อนรับสู่ระบบบริหารจัดการภายในสำนักงาน — สิทธิ์ของคุณ: ${Auth.user.role_label || 'เจ้าหน้าที่'}`,
  };
});
</script>

<template>
  <!-- ---------- แบนเนอร์ต้อนรับ + กล่องลงเวลา ---------- -->
  <div class="welcome-banner">
    <!--
      โลโก้เสิร์ฟอยู่ที่ root ของ backend (ไม่ได้อยู่ใน frontend/public)
      ต้องผูกเป็น runtime URL ถ้าใช้ src="..." ตรง ๆ
      Vite จะพยายามหาไฟล์ในโปรเจกต์ตอน build แล้ว fail
    -->
    <img class="banner-logo" :src="'logo.png'" alt="สพป.แพร่ เขต 2" />
    <div>
      <h2>{{ greeting.title }}</h2>
      <p>{{ greeting.desc }}</p>
      <!-- ข้อความเอฟเฟกต์ปีใหม่ชั่วคราว 26 ธ.ค. 69 – 4 ม.ค. 70 -->
      <div v-if="christmasActive" class="ny-greeting ny-greeting-app">สวัสดีปีใหม่ 2570</div>

      <!-- กล่องลงเวลา — สถานศึกษาไม่ใช้ระบบนี้ -->
      <div v-if="showClock" class="home-clock">
        <div class="home-clock-time">{{ clockNow }}</div>
        <div class="home-clock-date">{{ clockDate }}</div>
        <div v-if="clockStatus" class="home-clock-status">
          <span
            class="status-pill"
            :style="{
              background: clockStatus.bg,
              color: clockStatus.color,
              padding: '4px 12px',
              borderRadius: '999px',
              fontWeight: 700,
              fontSize: '12.5px',
            }"
            >{{ clockStatus.text }}</span
          >
        </div>
        <div class="home-clock-btns">
          <button
            id="home-clock-in"
            class="btn btn-clock-in btn-sm home-clock-btn home-clock-in"
            :class="{ 'home-clock-blink': !clockOnLeave && !(clockRec && clockRec.clock_in) }"
            :disabled="checking || clockOnLeave || !!(clockRec && clockRec.clock_in)"
            @click="onClockIn"
          >
            ⬡ เข้างาน
          </button>
          <button
            id="home-clock-out"
            class="btn btn-clock-out btn-sm home-clock-btn home-clock-out"
            :class="{ 'home-clock-blink': !clockOnLeave && !!(clockRec && clockRec.clock_in) && !clockRec.clock_out }"
            :disabled="checking || clockOnLeave || !clockRec || !clockRec.clock_in || !!clockRec.clock_out"
            @click="checkTime('out')"
          >
            🏁 ออกงาน
          </button>
          <!-- ผู้ใช้สั่ง 24 พ.ย. 2569: ปุ่มทำงานล่วงเวลา (สีฟ้า) ต่อจากปุ่มออกงาน
               อยู่ในบรรทัดเดียวกันกับปุ่มดูประวัติการลงเวลาเสมอ -->
          <span class="home-clock-extra">
            <button id="home-clock-ot" class="btn home-clock-ot" title="ลงเวลาทำงานล่วงเวลา" @click="otOpen = true">
              ⏱ ทำงานล่วงเวลา
            </button>
            <a class="home-clock-history" href="#/clock" title="ดูประวัติการลงเวลา" aria-label="ดูประวัติการลงเวลา">🕘</a>
          </span>
        </div>
        <!-- ทำงานล่วงเวลาวันนี้ (ถ้ามี) -->
        <div v-if="otIn || otOut" class="home-clock-ot-note">
          ⏱ ล่วงเวลาวันนี้: เข้า {{ otIn ? fmtTime(otIn) : '-' }} • ออก {{ otOut ? fmtTime(otOut) : 'ยังไม่ลง' }}
        </div>
      </div>
    </div>
  </div>

  <!-- ---------- การ์ดรออนุมัติ + สถานะวันนี้ (แถวเดียวกัน) ---------- -->
  <div v-if="managerRow.length" class="stat-grid">
    <div
      v-for="(c, i) in managerRow"
      :key="c.label"
      class="stat-card"
      :class="{ clickable: !!c.key, 'xmas-card': christmasActive }"
      :title="c.key ? 'ดูรายละเอียด' : undefined"
      @click="c.key && openList(c)"
    >
      <div class="stat-icon" :style="{ background: c.color }">{{ c.icon }}</div>
      <div>
        <div class="stat-value">{{ c.count }}</div>
        <div class="stat-label">{{ c.label }}</div>
      </div>
    </div>
  </div>

    <!--
    เคยมีส่วน "◷ งานรอการอนุมัติจากฉัน" ตรงนี้
    เอาออกแล้ว เพราะซ้ำกับป้ายแจ้งเตือนบนการ์ดเมนูหลักด้านล่าง
  -->

  <!-- ---------- ตารางเมนูหลัก ---------- -->
  <div class="section-title">▭ เมนูหลัก</div>
  <div class="menu-grid">
    <div
      v-for="m in gridMenus"
      :key="m.key"
      class="menu-card"
      :class="{ 'xmas-card': christmasActive }"
      @click="goTo(m.key)"
    >
      <!-- ป้ายแจ้งเตือนมุมขวาบน: รายการที่รอฉันอนุมัติ/ตรวจสอบ
           ใช้คลาส .menu-count ที่มีอยู่ใน theme.css ของเดิมอยู่แล้ว (ไม่ต้องเพิ่ม CSS) -->
      <span
        v-if="badgeOf(m.key)"
        class="menu-count"
        :title="'มี ' + badgeOf(m.key) + ' รายการที่รอคุณอนุมัติ/ตรวจสอบ'"
      >{{ badgeText(badgeOf(m.key)) }}</span>

      <!-- ป้ายที่สองบนการ์ดหนังสือราชการ: หนังสือที่ สพป. ส่งกลับมาให้แก้
           ผู้ใช้ขอให้เป็น "อีกวงกลมสีแดงอันหนึ่งที่กระพริบ"
           วางมุมซ้ายบนเพื่อไม่ทับป้ายเดิมที่อยู่มุมขวาบน
           CSS อยู่ใน <style scoped> ท้ายไฟล์ (theme.css แก้ไม่ได้) -->
      <span
        v-if="m.key === 'documents' && fixBadgeOf()"
        class="menu-count menu-count-fix"
        :title="'มี ' + fixBadgeOf() + ' ฉบับที่ สพป. ส่งกลับมาให้แก้ไข'"
      >{{ badgeText(fixBadgeOf()) }}</span>
      <div
        class="menu-icon"
        :style="{ background: m.grad, boxShadow: '0 4px 10px rgba(0,0,0,.15)' }"
      >
        {{ m.icon }}
      </div>
      <div class="menu-name">{{ m.title }}</div>
      <div class="menu-desc">{{ m.desc }}</div>
    </div>
  </div>

  <!-- ---------- หน้าต่างรายชื่อ (การ์ดสถานะวันนี้) ---------- -->
  <AppModal v-if="listOpen" :title="listTitle" size="lg" footer @close="listOpen = false">
    <p class="hint" style="margin-bottom: 12px">{{ listSubtitle }}</p>

    <div v-if="listRows.length === 0" class="empty-state"><span class="em">▭</span>ไม่มีรายการในวันนี้</div>

    <div v-else class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th v-for="c in listCols" :key="c.key">{{ c.label }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(r, i) in listRows" :key="i">
            <td v-for="c in listCols" :key="c.key">{{ c.cell ? c.cell(r).text : r[c.key] }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <template #footer>
      <button class="btn btn-outline" @click="listOpen = false">ปิด</button>
    </template>
  </AppModal>

  <!-- ---------- หมายเหตุการเข้างาน (ตั้งแต่ 08:31) — ผู้ใช้สั่ง 4 ธ.ค. 2569 ---------- -->
  <AppModal v-if="noteOpen" title="หมายเหตุ" footer @close="noteOpen = false">
    <div style="font-size: 14.5px">
      <div style="margin-bottom: 8px">
        ลงเวลาเข้างานวันที่ <b>{{ UI.thaiDate(todaySummary && todaySummary.today ? todaySummary.today : '') }}</b>
      </div>
      <div class="hint" style="margin-bottom: 10px; color: #b45309">
        ลงเวลาเข้างานหลัง 08:30 — กรุณาระบุหมายเหตุ (ไม่บังคับ)
      </div>
      <div class="form-group">
        <label>หมายเหตุ</label>
        <textarea
          id="home-clock-in-note"
          v-model="noteText"
          rows="3"
          maxlength="500"
          placeholder="เช่น ติดธุระส่วนตัว / เดินทางจากต่างอำเภอ / ฝนตกหนัก"
          style="width: 100%; box-sizing: border-box; padding: 8px 12px; font-size: 14px; border-radius: 6px; border: 1px solid #e2e8f0; resize: vertical"
        ></textarea>
      </div>
    </div>
    <template #footer>
      <button class="btn btn-outline" @click="noteOpen = false">ยกเลิก</button>
      <button id="home-clock-in-note-ok" class="btn btn-primary" :disabled="checking" @click="confirmClockIn">
        {{ checking ? '📡 กำลังตรวจสอบตำแหน่ง...' : 'เข้างาน' }}
      </button>
    </template>
  </AppModal>

  <!-- ---------- ลงเวลาทำงานล่วงเวลา (ผู้ใช้สั่ง 24 พ.ย. 2569) ---------- -->
  <AppModal v-if="otOpen" title="⏱ ลงเวลาทำงานล่วงเวลา" footer @close="otOpen = false">
    <div style="font-size: 15px">
      <div v-if="otWeekend" class="hint" style="color: #b45309; margin-bottom: 10px">
        วันนี้เป็นวันหยุด (เสาร์–อาทิตย์) — ไม่ต้องลงเวลาทำงานล่วงเวลา
      </div>
      <div v-else-if="otInBlocked" class="hint" style="color: #b45309; margin-bottom: 10px">
        ลงเวลาเข้างานแล้ว — กรุณาลงเวลาออกงานก่อน จึงจะลงเวลาทำงานล่วงเวลาได้
      </div>
      <div class="form-row">
        <div class="form-group" style="flex: 1">
          <label>เวลาทำงานล่วงเวลา (เข้า)</label>
          <div id="home-ot-in-time" style="font-weight: 700; color: #1d4ed8">{{ otIn ? UI.time(otIn) : 'ยังไม่ลง' }}</div>
        </div>
        <div class="form-group" style="flex: 1">
          <label>เวลาออกงานล่วงเวลา</label>
          <div id="home-ot-out-time" style="font-weight: 700; color: #1d4ed8">{{ otOut ? UI.time(otOut) : 'ยังไม่ลง' }}</div>
        </div>
      </div>
      <div style="display: flex; gap: 10px; flex-wrap: wrap; margin-top: 12px">
        <button
          id="home-ot-in-btn"
          class="btn btn-primary"
          :disabled="otWeekend || otInBlocked || !!otIn || otBusy === 'in'"
          @click="doOt('in')"
        >
          {{ otBusy === 'in' ? 'กำลังบันทึก...' : '⏱ ลงเวลาทำงานล่วงเวลา' }}
        </button>
        <button
          id="home-ot-out-btn"
          class="btn btn-outline"
          style="border-color: #2563eb; color: #2563eb"
          :disabled="otWeekend || !otIn || !!otOut || otBusy === 'out'"
          @click="doOt('out')"
        >
          {{ otBusy === 'out' ? 'กำลังบันทึก...' : '🏁 ลงเวลาออกงานล่วงเวลา' }}
        </button>
      </div>
      <div class="hint" style="margin-top: 10px">
        ลงเวลาเข้า–ออกล่วงเวลาได้ทุกเวลาของวันทำการ ·
        ลงเวลาเข้าล่วงเวลาใช้พิกัด GPS เหมือนลงเวลาเข้างาน (ออกงานไม่ต้องมีพิกัด)
      </div>
    </div>
    <template #footer>
      <button class="btn btn-outline" @click="otOpen = false">ปิด</button>
    </template>
  </AppModal>
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของเดิมทั้งหมด */

/*
 * ธีมคริสต์มาสชั่วคราว (26 ธ.ค. 69 – 4 ม.ค. 70): หมวกซานต้ามุมบนซ้ายของการ์ดแต่ละใบ
 * (การ์ดเมนูหลัก + การ์ดสถิติ/สถานะวันนี้) — SVG inline ไม่ต้องโหลดไฟล์เพิ่ม
 * pointer-events: none ไม่บังการคลิก และไม่แตะ theme.css
 */
.xmas-card {
  position: relative;
}
.xmas-card::before {
  content: "";
  position: absolute;
  top: 4px;
  left: 6px;
  width: 34px;
  height: 27px;
  background: url("data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2040%2032'%3E%3Cpath%20d='M5%2022C7%2012%2015%204%2028%205c5%20.5%208%204%207%209-8-3-18-1-23%2010z'%20fill='%23dc2626'/%3E%3Cpath%20d='M4%2021c8-3%2019-2%2032-7l1%206c-13%205-24%205-32%206z'%20fill='%23ffffff'/%3E%3Ccircle%20cx='34'%20cy='12'%20r='4.5'%20fill='%23ffffff'/%3E%3Cpath%20d='M8%2020C10%2012%2017%206%2027%206'%20fill='none'%20stroke='%23fca5a5'%20stroke-width='1.5'%20opacity='.55'/%3E%3C/svg%3E")
    center / contain no-repeat;
  pointer-events: none;
  z-index: 4;
  transform: rotate(-8deg);
  filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.2));
}

/*
 * ป้ายวงกลมสีแดงอันที่สองบนการ์ดหนังสือราชการ
 * = จำนวนหนังสือที่ สพป. ส่งกลับมาให้ผู้ใช้แก้ไข
 *
 * ผู้ใช้สั่งให้อยู่ใกล้กับป้ายวงกลมเตือนหนังสือเดิม
 *   → วางต่อกันลงล่างในมุมเดียวกัน (ขวาบน) ไม่ใช่ไปอีกมุมหนึ่ง
 *
 * ⚠️ ทำไมถึงวางลงล่าง ไม่ใช่ต่อกันทางซ้าย
 *   ป้ายเดิมกว้างไม่ตายตัว (min-width 22px · padding 0 6px)
 *   ถ้าตัวเลขเป็น 2 หลักขึ้นไป ("99+") จะกว้างถึง ~32px
 *   ถ้าเอาป้ายใหม่ไปต่อทางซ้าย ต้องเผื่อที่มากพอสำหรับ 32px
 *   แล้วตอนตัวเลขหลักเดียวจะห่างเกินไป ดูไม่เป็นกลุ่มเดียวกัน
 *   วางลงล่างแทน = ห่างคงที่ 7px ไม่ว่าตัวเลขจะกี่หลัก และไม่มีทางทับกัน
 *
 * ⚠️ theme.css ห้ามแก้ (verify:build เทียบ SHA256 กับ docs/legacy/source-v1/css/style.css)
 *   การเปลี่ยนแปลงทั้งหมดจึงอยู่ที่นี่
 *   ยืมรูปทรงจาก .menu-count ของเดิม (position/radius/size) เพื่อให้หน้าตาเหมือนกัน
 */
.menu-count-fix {
  /* 12 (ขอบบนตาม .menu-count) + 22 (ความสูงป้ายเดิม) + 7 (ช่องว่าง) = 41 */
  top: 41px;
  background: var(--danger);
  animation: ph2-fix-pulse 1.4s ease-in-out infinite;
}

/* วงแหวนที่ขยายออกแล้วจาง — ทำให้ "ต้องแก้" เด่นกว่าป้ายตัวเลขธรรมดา */
@keyframes ph2-fix-pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(220, 38, 38, 0.65); }
  50%      { box-shadow: 0 0 0 9px rgba(220, 38, 38, 0); }
}

/* ผู้ใช้ที่ตั้งค่าลดการเคลื่อนไหวของระบบไว้ → หยุดกระพริบ แสดงเป็นวงแหวนนิ่งแทน */
@media (prefers-reduced-motion: reduce) {
  .menu-count-fix {
    animation: none;
    box-shadow: 0 0 0 3px rgba(220, 38, 38, 0.35);
  }
}

/*
 * ปุ่มลงเวลาบนการ์ดหน้าแรก — ให้หน้าตา/จังหวะตรงกับหน้า #/clock
 * ─────────────────────────────────────────────────────────────
 * เข้างาน = เขียวอ่อน · ออกงาน = ส้ม
 * กระพริบช้า ๆ เฉพาะปุ่มที่ "ต้องกดเป็นลำดับถัดไป"
 *   ยังไม่เข้างาน → ปุ่มเข้างานกระพริบ
 *   เข้างานแล้ว   → ปุ่มออกงานกระพริบ
 *   ครบทั้งวัน     → ไม่กระพริบทั้งคู่
 * ขยายขึ้นเล็กน้อย (เดิม btn-sm = 5px 12px · 13px) ให้กดง่ายบนมือถือ
 * ⚠️ theme.css ห้ามแก้ → override เฉพาะใน component นี้
 */
.home-clock-in,
.home-clock-out {
  min-width: 96px;
  padding: 9px 18px;
  font-size: 14px;
  border-radius: 10px;
  font-weight: 700;
  border: 1px solid rgba(255, 255, 255, 0.55);
}
.home-clock-in {
  background: #dcfce7;
  color: #15803d;
  --hc-base: #dcfce7;
  --hc-flash: #bbf7d0;
}
.home-clock-in:hover:not(:disabled) {
  background: #bbf7d0;
  box-shadow: 0 4px 12px rgba(21, 128, 61, 0.35);
}
.home-clock-out {
  background: #f97316;
  color: #fff;
  --hc-base: #f97316;
  --hc-flash: #fb923c;
}
.home-clock-out:hover:not(:disabled) {
  background: #ea580c;
  box-shadow: 0 4px 12px rgba(249, 115, 22, 0.45);
}
.home-clock-blink {
  animation: home-clock-blink 1.8s ease-in-out infinite;
}
/* ปุ่มที่กดไม่ได้ (ลงเวลาแล้ว/ยังไม่ถึงลำดับ) ต้องไม่กระพริบค้าง
 * ⚠️ ลด opacity แรง ๆ ไม่ได้ — ปุ่มอยู่บนพื้นเขียวเข้ม ส้มจะกลายเป็นน้ำตาล
 *    ใช้ 0.85 + ตัดเงาออก = ยังเห็นเป็น "ส้ม/เขียวอ่อน" ตามที่ต้องการ แต่ดูแบนลง
 */
.home-clock-btn:disabled {
  animation: none;
  opacity: 0.85;
  box-shadow: none;
}
/*
 * กระพริบด้วย "สีพื้น" ไม่ใช่ opacity
 * ────────────────────────────────────
 * ปุ่มอยู่บนแบนเนอร์สีเขียวเข้ม ถ้าลด opacity ครึ่งหนึ่ง ส้มจะผสมกับเขียว
 * กลายเป็นสีน้ำตาล (เห็นชัดตอนทดสอบจริง) → ใช้สีพื้นอ่อนลงแทน
 * ทั้ง 2 สี จึงยังจำแนกได้ว่าเป็นปุ่มเขียว/ส้มตลอดจังหวะกระพริบ
 */
@keyframes home-clock-blink {
  0%,
  100% {
    background-color: var(--hc-base);
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
  }
  50% {
    background-color: var(--hc-flash);
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2), 0 0 0 6px rgba(255, 255, 255, 0.22);
  }
}
@media (prefers-reduced-motion: reduce) {
  .home-clock-blink {
    animation: none;
  }
}

/*
 * ปุ่ม "ทำงานล่วงเวลา" (ผู้ใช้สั่ง 24 พ.ย. 2569) — สีฟ้า ต่อจากปุ่มออกงาน
 * และบรรทัดสรุปเวลาล่วงเวลาของวันนี้
 */
.home-clock-ot {
  /* กว้างพอดีข้อความ (ไม่ล้นออกนอกปุ่ม) — ผู้ใช้สั่ง 24 พ.ย. 2569 */
  min-width: 0;
  padding: 9px 14px;
  font-size: 13.5px;
  background: #2563eb;
  color: #fff;
  border: 1px solid #2563eb;
  font-weight: 700;
  white-space: nowrap;
}
.home-clock-ot:hover {
  background: #1d4ed8;
}
/* ให้ปุ่มในกล่องลงเวลาเรียงบรรทัดเดียวกัน (ผู้ใช้สั่ง 24 พ.ย. 2569)
 * theme.css ตั้ง .home-clock max-width 330px → ปุ่ม 4 ตัวไม่พอดี (ตัดขึ้นบรรทัดใหม่)
 * override ใน component (ห้ามแก้ theme.css) ให้กว้างพอ + ไม่ตัดบรรทัด
 */
.home-clock {
  max-width: 430px;
}
.home-clock-btns {
  flex-wrap: nowrap;
  align-items: center;
}
/* ปุ่มทำงานล่วงเวลา + ปุ่มดูประวัติ ต้องอยู่บรรทัดเดียวกันเสมอ */
.home-clock-extra {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-wrap: nowrap;
}
/* จอแคบมาก (มือถือ) ปล่อยให้ตัดบรรทัดได้ กันปุ่มล้นออกนอกจอ */
@media (max-width: 560px) {
  .home-clock {
    max-width: none;
  }
  .home-clock-btns {
    flex-wrap: wrap;
  }
}
.home-clock-ot-note {
  margin-top: 8px;
  font-size: 13px;
  font-weight: 700;
  color: #dbeafe;
}
</style>
