<script setup>
/**
 * VehiclesPage — เมนู 5: จองยานพาหนะ
 *
 * Phase 5: เขียนใหม่เป็น Vue component
 * (เดิมเป็น src/views/VehiclesView.js แบบ UI.h() — 1045 บรรทัด)
 *
 * ฟีเจอร์เท่าเดิมทุกอย่าง:
 *   - 2 แท็บ: การจองยานพาหนะ / รายการยานพาหนะ (พร้อมรูป)
 *   - ฟิลเตอร์ ทั้งหมด/ของฉัน + ปี พ.ศ. + Excel (เปิดหน้า = "ทั้งหมด" เสมอ)
 *   - มุมมองตาราง/ปฏิทิน + แจ้งเตือนการยกเลิก/แก้ไขการจอง
 *   - กันจองซ้ำ: เช็คก่อนส่ง + ก่อนอนุมัติ + ก่อนบันทึกการแก้ไข
 *   - อนุมัติ 2 ขั้น: ขั้นต้นเลือกพนักงานขับ+จัดยานพาหนะ · ขั้นสุดท้ายยืนยันซ้ำ
 *   - แก้ไข/ยกเลิกตามสิทธิ์ · แบบฟอร์มทางการ + พิมพ์
 *   - admin: เพิ่ม/แก้/ลบยานพาหนะ (มีรูป) + กำหนดผู้อนุมัติ
 */
import { ref, computed, onMounted, watch } from 'vue';
import api from '../api/client.js';
import { UI } from '../ui/ui.js';
import { Auth } from '../stores/auth.js';
import { ExportFilterDialog } from '../ui/ExportFilter.js';
import { applyRow, removeRow } from '../lib/row-update.js';
import AppModal from '../components/ui/AppModal.vue';
import StatusBadge from '../components/ui/StatusBadge.vue';
import ApprovalPill from '../components/ui/ApprovalPill.vue';
import ApprovalSteps from '../components/ui/ApprovalSteps.vue';
import BookingCalendar from '../components/ui/BookingCalendar.vue';
import Pagination from '../components/ui/Pagination.vue';
import ThaiDateField from '../components/ui/ThaiDateField.vue';
import VehicleDoc from '../components/ui/VehicleDoc.vue';

const LEVEL_NAMES = { 1: 'อนุมัติขั้นต้น', 2: 'อนุมัติขั้นสุดท้าย' };

/* ---------- สิทธิ์อนุมัติ ---------- */
const myLevels = ref([]);
const canApproveLevel = (level) => myLevels.value.includes(level);
const canDecideVehicle = computed(() => Auth.isAdmin() || myLevels.value.length > 0);

/* ---------- ข้อมูลหลัก ---------- */
const tab = ref('bookings'); // 'bookings' | 'list'
const vehicles = ref([]);

const curYear = new Date().getFullYear() + 543;
// ผู้ใช้สั่ง 5 พ.ย. 2569: เปิดหน้า จองยานพาหนะ → แท็บ "ทั้งหมด" เสมอ
//   → ไม่จำตัวกรองที่เคยเลือก (เดิมเก็บใน localStorage คีย์ vehicle_tab)
const myFilter = ref('all'); // 'all' | 'mine'
const yearFilter = ref('');
// มุมมอง (ตาราง/ปฏิทิน) — ผู้ใช้ขอ: "เข้าหน้าให้อยู่มุมมองตารางเสมอ"
//   → ไม่จำค่าไว้ใน localStorage อีก (เดิมจำแล้วเข้าหน้าครั้งถัดไปได้ปฏิทิน)
const calView = ref(false);
const calMonth = ref(new Date(new Date().getFullYear(), new Date().getMonth(), 1));

/** สลับมุมมองตาราง ↔ ปฏิทิน (ใช้ชั่วคราวในหน้านี้เท่านั้น) */
function toggleCalView() {
  calView.value = !calView.value;
}

const bookingsLoading = ref(true);
const bookingsError = ref('');
const bookings = ref([]);

const isMine = (r) => Auth.user && Number(r.user_id) === Number(Auth.user.id);

const visibleBookings = computed(() => {
  // เรียงจากเก่า → ใหม่ (backend ส่งมาใหม่ → เก่า) → หน้า 1 = รายการแรก
  const asc = bookings.value.slice().reverse();
  return myFilter.value === 'mine' ? asc.filter(isMine) : asc;
});

/*
 * แบ่งหน้า: หน้าละ 25 รายการ
 *   รายการเรียงใหม่ → เก่า (ORDER BY created_at DESC, id DESC) → หน้า 1 = ล่าสุด
 *   เปลี่ยนตัวกรอง/ปี/แท็บ → กลับไปหน้า 1
 */
const PER_PAGE = 25;
const page = ref(1);
const pageCount = computed(() => Math.max(1, Math.ceil(visibleBookings.value.length / PER_PAGE)));
const curPage = computed(() => Math.min(page.value, pageCount.value));
const pagedBookings = computed(() => {
  const start = (curPage.value - 1) * PER_PAGE;
  // แสดงจากล่างขึ้นบน: เลขรายการมาก (ใหม่กว่า) อยู่บนสุดของหน้านั้น
  return visibleBookings.value.slice(start, start + PER_PAGE).reverse();
});

/** โหลดแล้วไปหน้าสุดท้าย (รายการล่าสุด) — ใช้ตอนเปิดหน้า/เปลี่ยนตัวกรอง */
async function loadLatestBookings() {
  await loadBookings();
  page.value = pageCount.value;
}

onMounted(async () => {
  myLevels.value = Auth.isAdmin() ? [1, 2, 3] : [];
  try {
    const me = await api.get('/vehicle/approvers/me');
    myLevels.value = (me.levels || []).map(Number);
  } catch (e) {
    /* ignore */
  }
  try {
    const data = await api.get('/vehicles');
    vehicles.value = data.vehicles || [];
  } catch (e) {
    /* ignore */
  }
  if (tab.value === 'bookings') await loadLatestBookings();
});

async function loadBookings() {
  bookingsLoading.value = true;
  bookingsError.value = '';
  try {
    const url = yearFilter.value ? '/vehicle-bookings?year=' + yearFilter.value : '/vehicle-bookings';
    const data = await api.get(url);
    bookings.value = data.bookings || [];
  } catch (e) {
    bookingsError.value = e.message;
    bookings.value = [];
  } finally {
    bookingsLoading.value = false;
  }
}

watch([tab, yearFilter, myFilter], async (v) => {
  // เปลี่ยนตัวกรอง/ปี/แท็บ → ไปหน้าสุดท้าย (รายการล่าสุด)
  if (v[0] === 'bookings') await loadLatestBookings();
});

function setMyFilter(v) {
  myFilter.value = v;
}

function shiftMonth(delta) {
  const m = calMonth.value;
  calMonth.value = delta === 0 ? new Date(new Date().getFullYear(), new Date().getMonth(), 1) : new Date(m.getFullYear(), m.getMonth() + delta, 1);
}

/* ---------- ข้อความแจ้งเตือนในระบบ ---------- */
const notices = ref([]);
async function loadNotices() {
  try {
    const nres = await api.get('/vehicle-bookings/notices');
    notices.value = nres.notices || [];
  } catch (e) {
    /* ไม่ต้องแสดง error */
  }
}
onMounted(loadNotices);

async function markNoticesRead() {
  try {
    await api.put('/vehicle-bookings/notices/read', {});
    notices.value = [];
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

function noticeTime(created) {
  return new Date(String(created).replace(' ', 'T')).toLocaleString('th-TH');
}

/* ---------- รายละเอียด / เอกสาร ---------- */
const detail = ref(null);
const docFor = ref(null);

function openDetail(r) {
  detail.value = r;
}

const progressFor = ref(null);

/* ---------- ฟอร์มจอง ---------- */
const bookingOpen = ref(false);
const bookingSaving = ref(false);
const availableVehicles = computed(() => vehicles.value.filter((v) => v.status === 'available'));

const bk = ref(emptyBooking());
const conflict = ref([]);
const conflictBusy = ref(false);
let clashTimer = null;
/*
 * พนักงานขับรถซ้ำ (ชื่อ + วันที่ + เวลา ตรงกับรายการอื่น) — ผู้ใช้สั่ง 17 ธ.ค. 2569
 *   ใช้เมื่อติ๊ก "ขออนุญาตเป็นผู้ขับรถคันดังกล่าว..." แล้วเลือกพนักงานขับรถ
 *   เงื่อนไขเดียวกับหน้าอนุมัติขั้นต้น (ฟังก์ชัน runDriverConflictCheck)
 */
const driverConflict = ref(null);
const driverChecking = ref(false);
let driverTimer = null;
let driverSeq = 0;

function emptyBooking() {
  return {
    vehicle_id: '',
    date: UI.today(),
    start_time: '',
    date_to: UI.today(),
    end_time: '',
    total_days: 1,
    purpose: '',
    destination: '',
    passenger_count: 0,
    controller: Auth.user ? UI.personName(Auth.user) : '',
    fuel: { none: false, central: false, project: false },
    fuel_project: '',
    fuel_activity: '',
    fuel_amount: null,
    self_drive: false,
    /** พนักงานขับรถที่เลือกไว้ (แสดงในหน้าอนุมัติขั้นต้น) — ใช้เมื่อติ๊ก "ขออนุญาตเป็นผู้ขับรถ" */
    driver_name: '',
  };
}

const bookingUsers = ref([]);

async function openBookingForm() {
  bk.value = emptyBooking();
  conflict.value = [];
  clearTimeout(driverTimer);
  driverSeq += 1;
  driverConflict.value = null;
  driverChecking.value = false;
  bookingOpen.value = true;
  // รายชื่อพนักงานขับรถ = ชุดเดียวกับที่ผู้อนุมัติขั้นต้นใช้ (เจ้าหน้าที่ สพป.)
  try {
    const res = await api.get('/users/active');
    bookingUsers.value = (res.users || []).filter((u) => u.user_group !== 'school');
  } catch (e) {
    /* ignore */
  }
}

/** รูปยานพาหนะที่เลือก (ด้านบนฟอร์ม) */
const selectedVehicle = computed(() => vehicles.value.find((v) => String(v.id) === String(bk.value.vehicle_id)) || null);

/** คำนวณจำนวนวันรวมจาก ตั้งแต่ → ถึง */
function calcDays() {
  const { date, date_to } = bk.value;
  if (!date || !date_to) {
    bk.value.total_days = 1;
    return;
  }
  const a = new Date(date + 'T00:00:00');
  const b = new Date(date_to + 'T00:00:00');
  bk.value.total_days = b >= a ? Math.max(1, Math.round((b - a) / 86400000) + 1) : 1;
}

watch(() => [bk.value.date, bk.value.date_to], calcDays);

/** เช็คว่ายานพาหนะ + ช่วงเวลาที่เลือกถูกจองไว้แล้วหรือยัง (หน่วง 350 ms) */
function checkConflict() {
  clearTimeout(clashTimer);
  clashTimer = setTimeout(async () => {
    const { vehicle_id, date, date_to, start_time, end_time } = bk.value;
    conflict.value = [];
    if (!vehicle_id || !date) return;
    conflictBusy.value = true;
    try {
      const q = new URLSearchParams({
        vehicle_id,
        date,
        date_to: date_to || '',
        start_time: start_time || '',
        end_time: end_time || '',
      });
      const res = await api.get('/vehicle-bookings/conflicts?' + q.toString());
      conflict.value = res.conflicts || [];
    } catch (e) {
      /* ไม่ต้องแสดง error */
    } finally {
      conflictBusy.value = false;
    }
  }, 350);
}

watch(() => [bk.value.vehicle_id, bk.value.start_time, bk.value.end_time, bk.value.date, bk.value.date_to], checkConflict);

/**
 * เช็คพนักงานขับรถซ้ำ (ผู้ใช้สั่ง 17 ธ.ค. 2569)
 *   เงื่อนไขครบ 3 อย่าง: มีชื่อในคอลัมน์ "พนักงานขับรถ" ของรายการจองทั้งหมด
 *   + วันที่ทับ + เวลาทับ (รายการ pending/approved ที่ยังมีผล)
 *   → เก็บรายการที่ชนไว้ใน driverConflict เพื่อแสดงคำเตือนและปิดปุ่ม "ส่งคำขอยืม"
 */
async function runDriverConflictCheck() {
  const self = !!bk.value.self_drive;
  const name = String(bk.value.driver_name || '').trim();
  const { date, date_to, start_time, end_time } = bk.value;
  if (!self || !name || !date) {
    driverConflict.value = null;
    driverChecking.value = false;
    return null;
  }
  const mySeq = ++driverSeq;
  driverChecking.value = true;
  let hit = null;
  try {
    const q = new URLSearchParams({
      driver_name: name,
      date,
      date_to: date_to || '',
      start_time: start_time || '',
      end_time: end_time || '',
    });
    const res = await api.get('/vehicle-bookings/conflicts?' + q.toString());
    hit = res.driverConflict || null;
  } catch (e) {
    /* เช็คไม่สำเร็จ → ไม่บล็อกที่หน้าเว็บ แต่ backend กันซ้ำอีกชั้นตอนบันทึก */
    hit = null;
  }
  if (mySeq === driverSeq) {
    driverConflict.value = hit;
    driverChecking.value = false;
  }
  return hit;
}

function checkDriverConflict() {
  clearTimeout(driverTimer);
  const self = !!bk.value.self_drive;
  const name = String(bk.value.driver_name || '').trim();
  if (!self || !name || !bk.value.date) {
    driverSeq += 1;
    driverConflict.value = null;
    driverChecking.value = false;
    return;
  }
  driverChecking.value = true;
  driverTimer = setTimeout(runDriverConflictCheck, 300);
}

watch(
  () => [bk.value.self_drive, bk.value.driver_name, bk.value.date, bk.value.date_to, bk.value.start_time, bk.value.end_time],
  checkDriverConflict,
);

const FUEL_LABELS = {
  none: 'ไม่ขอใช้งบประมาณ',
  central: 'ขอใช้จากงบเชื้อเพลิงกลางของ สพท.',
  project: 'ขอใช้จากงบเชื้อเพลิงจากโครงการ',
};

async function submitBooking() {
  // กันจองซ้ำอีกชั้นตอนกดส่ง
  if (conflict.value.length) {
    const hit = conflict.value[0];
    return UI.toast(`ไม่สามารถจองได้ — ยานพาหนะคันนี้ถูกจองไว้แล้วในช่วงเวลานี้ (${hit.full_name} • ${hit.purpose})`, 'error');
  }
  const labels = Object.keys(FUEL_LABELS).filter((k) => bk.value.fuel[k]).map((k) => FUEL_LABELS[k]);
  const amount = bk.value.fuel_amount === '' || bk.value.fuel_amount === null ? 0 : Number(bk.value.fuel_amount);
  if (bk.value.fuel.project) {
    if (!bk.value.fuel_project.trim()) return UI.toast('กรุณากรอกชื่อโครงการ', 'error');
    if (!bk.value.fuel_activity.trim()) return UI.toast('กรุณากรอกชื่อกิจกรรม', 'error');
    if (!(amount > 0)) return UI.toast('กรุณากรอกจำนวนเงิน (บาท) ให้ถูกต้อง', 'error');
  }
  if (!bk.value.date) return UI.toast('กรุณาเลือกวันที่ (ตั้งแต่วันที่)', 'error');
  if (!bk.value.purpose.trim()) return UI.toast('กรุณากรอกวัตถุประสงค์', 'error');

  // กันพนักงานขับรถซ้ำอีกชั้นตอนกดส่ง (เช็คทันที ไม่รอ debounce) — ผู้ใช้สั่ง 17 ธ.ค. 2569
  if (bk.value.self_drive && String(bk.value.driver_name || '').trim()) {
    clearTimeout(driverTimer);
    const dHit = await runDriverConflictCheck();
    if (dHit) {
      return UI.toast(`พนักงานขับรถคนนี้มีรายการซ้ำ (${dHit.full_name} • ${dHit.purpose})`, 'error');
    }
  }

  bookingSaving.value = true;
  try {
    const res = await api.post('/vehicle-bookings', {
      vehicle_id: bk.value.vehicle_id,
      date: bk.value.date,
      start_time: bk.value.start_time,
      date_to: bk.value.date_to,
      end_time: bk.value.end_time,
      total_days: bk.value.total_days,
      purpose: bk.value.purpose.trim(),
      destination: bk.value.destination.trim(),
      passenger_count: parseInt(bk.value.passenger_count, 10) || 0,
      controller: bk.value.controller.trim(),
      fuel_choice: labels.join(', '),
      fuel_project: bk.value.fuel_project.trim(),
      fuel_activity: bk.value.fuel_activity.trim(),
      fuel_amount: amount,
      self_drive: bk.value.self_drive ? 1 : 0,
      // ผู้ขอเลือกพนักงานขับรถไว้ → ผู้อนุมัติขั้นต้นเห็นชื่อนี้ในช่อง "เลือกพนักงานขับรถ"
      driver_name: bk.value.self_drive ? String(bk.value.driver_name || '').trim() : '',
    });
    UI.toast(res.message);
    bookingOpen.value = false;
    await Promise.all([loadBookings(), loadNotices()]);
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    bookingSaving.value = false;
  }
}

/* ---------- อนุมัติขั้นต้น ---------- */
const l1Open = ref(false);
const l1Target = ref(null);
const l1Saving = ref(false);
const l1Users = ref([]);
const l1Driver = ref('');
const l1Vehicle = ref('');
const l1Conflict = ref(null);
/* พนักงานขับรถซ้ำในหน้าอนุมัติขั้นต้น (เงื่อนไขเดียวกับฟอร์มจอง) — ผู้ใช้สั่ง 17 ธ.ค. 2569 */
const l1DriverConflict = ref(null);
const l1DriverChecking = ref(false);
let l1DriverTimer = null;
let l1DriverSeq = 0;

/** กรณีผู้ขอเลือก "มอบเจ้าหน้าที่จัดให้" → ผู้อนุมัติขั้นต้นเลือกยานพาหนะให้ผู้ขอได้ */
const l1NeedVehicle = computed(() => l1Target.value && !l1Target.value.vehicle_id);

const l1Assignable = computed(() => vehicles.value.filter((v) => v.status === 'available'));

async function openApproveLevel1(r) {
  l1Target.value = r;
  l1Driver.value = r.driver_name || '';
  l1Vehicle.value = '';
  l1Conflict.value = null;
  l1DriverConflict.value = null;
  l1DriverChecking.value = false;
  try {
    const res = await api.get('/users/active');
    // พนักงานขับรถต้องเป็นเจ้าหน้าที่ สพป. (ไม่รวมสถานศึกษา)
    l1Users.value = (res.users || []).filter((u) => u.user_group !== 'school');
  } catch (e) {
    /* ignore */
  }
  l1Open.value = true;
  checkL1DriverConflict();
}

/**
 * เช็คพนักงานขับรถซ้ำในหน้าอนุมัติขั้นต้น (เงื่อนไขเดียวกับฟอร์มจอง — ผู้ใช้สั่ง 17 ธ.ค. 2569)
 *   exclude = id ของรายการที่กำลังอนุมัติ (ไม่นับตัวเอง)
 */
async function runL1DriverConflictCheck() {
  const r = l1Target.value;
  const name = String(l1Driver.value || '').trim();
  if (!r || !name) {
    l1DriverConflict.value = null;
    l1DriverChecking.value = false;
    return null;
  }
  const mySeq = ++l1DriverSeq;
  l1DriverChecking.value = true;
  let hit = null;
  try {
    const q = new URLSearchParams({
      driver_name: name,
      date: r.date,
      date_to: r.date_to || '',
      start_time: r.start_time || '',
      end_time: r.end_time || '',
      exclude: r.id,
    });
    const res = await api.get('/vehicle-bookings/conflicts?' + q.toString());
    hit = res.driverConflict || null;
  } catch (e) {
    hit = null;
  }
  if (mySeq === l1DriverSeq) {
    l1DriverConflict.value = hit;
    l1DriverChecking.value = false;
  }
  return hit;
}

function checkL1DriverConflict() {
  clearTimeout(l1DriverTimer);
  if (!l1Open.value || !l1Target.value || !String(l1Driver.value || '').trim()) {
    l1DriverSeq += 1;
    l1DriverConflict.value = null;
    l1DriverChecking.value = false;
    return;
  }
  l1DriverChecking.value = true;
  l1DriverTimer = setTimeout(runL1DriverConflictCheck, 300);
}

watch(l1Driver, checkL1DriverConflict);

/** เช็คว่ายานพาหนะที่เลือกจัดให้ซ้อนกับรายการอื่นหรือไม่ */
async function checkAssignConflict() {
  l1Conflict.value = null;
  const r = l1Target.value;
  if (!r || !l1Vehicle.value) return;
  try {
    const q = new URLSearchParams({
      date: r.date,
      date_to: r.date_to || '',
      start_time: r.start_time || '',
      end_time: r.end_time || '',
    });
    const res = await api.get('/vehicle-bookings/conflicts?vehicle_id=' + l1Vehicle.value + '&' + q.toString());
    l1Conflict.value = (res.conflicts || [])[0] || null;
  } catch (e) {
    /* ข้ามถ้าเช็คไม่สำเร็จ */
  }
}

async function submitApproveLevel1() {
  const r = l1Target.value;
  if (!r) return;
  // กันพนักงานขับรถซ้ำ (ชื่อ + วันที่ + เวลา) — ผู้ใช้สั่ง 17 ธ.ค. 2569
  if (String(l1Driver.value || '').trim()) {
    clearTimeout(l1DriverTimer);
    const dHit = await runL1DriverConflictCheck();
    if (dHit) {
      return UI.toast(`พนักงานขับรถคนนี้มีรายการซ้ำ (${dHit.full_name} • ${dHit.purpose})`, 'error');
    }
  }
  // กันจองซ้ำ: ถ้าเลือกยานพาหนะจัดให้แล้วซ้อนกับรายการอื่น → บล็อก
  if (l1Vehicle.value) {
    if (l1Conflict.value) {
      return UI.toast(`ไม่สามารถจัดยานพาหนะคันนี้ได้ — ถูกจองไว้แล้วในช่วงเวลาที่ขอ (${l1Conflict.value.full_name} • ${l1Conflict.value.purpose})`, 'error');
    }
    try {
      const q = new URLSearchParams({
        date: r.date,
        date_to: r.date_to || '',
        start_time: r.start_time || '',
        end_time: r.end_time || '',
      });
      const res = await api.get('/vehicle-bookings/conflicts?vehicle_id=' + l1Vehicle.value + '&' + q.toString());
      const hit = (res.conflicts || [])[0];
      if (hit) {
        return UI.toast(`ไม่สามารถจัดยานพาหนะคันนี้ได้ — ถูกจองไว้แล้วในช่วงเวลาที่ขอ (${hit.full_name} • ${hit.purpose})`, 'error');
      }
    } catch (e) {
      /* ข้ามถ้าเช็คไม่สำเร็จ — backend กันซ้ำอีกชั้น */
    }
  }
  const payload = { driver_name: (l1Driver.value || '').trim() };
  if (l1Vehicle.value) payload.vehicle_id = Number(l1Vehicle.value);
  l1Open.value = false;
  l1Saving.value = true;
  try {
    const res = await api.put(`/vehicle-bookings/${r.id}/approve`, payload);
    UI.toast(res.message);
    // backend คืนยานพาหนะ + พนักงานขับรถที่เลือกมาด้วย → อัปเดตเฉพาะแถวนี้
    if (!applyRow(bookings.value, r.id, res, null)) {
      await Promise.all([loadBookings(), loadNotices()]);
    } else {
      loadNotices();
    }
    /*
     * หน้าต่างรายละเอียด (เปิดจากปฏิทิน) ถือออบเจกต์เดิม → ชี้ไปที่แถวใหม่
     * ไม่งั้นสถานะ/ปุ่มอนุมัติในหน้าต่างจะค้าง (ผู้ใช้สั่ง 4 ธ.ค. 2569)
     */
    const fresh1 = bookings.value.find((x) => String(x.id) === String(r.id));
    if (fresh1 && detail.value && String(detail.value.id) === String(r.id)) detail.value = fresh1;
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    l1Saving.value = false;
  }
}

/* ---------- อนุมัติขั้นสุดท้าย ---------- */
const finalOpen = ref(false);
const finalTarget = ref(null);

function openFinalApprove(r) {
  finalTarget.value = r;
  finalOpen.value = true;
}

async function confirmFinalApprove() {
  finalOpen.value = false;
  await decideDirect(finalTarget.value, 'approve');
}

/** ปุ่มอนุมัติ/ไม่อนุมัติตามสิทธิ์ */
function buttonsFor(r) {
  const btns = [];
  const isPending = r.status === 'pending';
  const next = UI.approvalDone(r) + 1;
  const required = r.required_levels || 1;
  if (isPending && next <= required && canApproveLevel(next)) {
    if (next >= required) btns.push({ label: '● อนุมัติ', kind: 'final' });
    else btns.push({ label: '● อนุมัติขั้นต้น', kind: 'approve1' });
  }
  if (isPending && canDecideVehicle.value) btns.push({ label: '✕ ไม่อนุมัติ', kind: 'reject', danger: true });
  return btns;
}

function onButton(r, kind) {
  if (kind === 'final') openFinalApprove(r);
  else if (kind === 'approve1') openApproveLevel1(r);
  else decide(r, kind);
}

async function decide(r, action) {
  const label = action === 'approve' ? 'อนุมัติ' : 'ไม่อนุมัติ';
  const yes = await UI.confirm(
    `ต้องการ${label}การจองยานพาหนะ "${r.vehicle_name || 'มอบเจ้าหน้าที่จัดให้'}" วันที่ ${UI.date(r.date)} ใช่หรือไม่?`,
    { okText: label, danger: action !== 'approve' },
  );
  if (!yes) return;
  await decideDirect(r, action);
}

async function decideDirect(r, action) {
  if (!r) return;
  try {
    const res = await api.put(`/vehicle-bookings/${r.id}/${action}`, {});
    UI.toast(res.message);
    // อัปเดตเฉพาะแถวนี้ (รวมยานพาหนะ/พนักงานขับรถที่ backend คืนมาให้)
    // ถ้าอัปเดตไม่ได้ค่อยโหลดใหม่ — ประกันว่าข้อมูลตรงกับเซิร์ฟเวอร์เสมอ
    if (!applyRow(bookings.value, r.id, res, null)) {
      await Promise.all([loadBookings(), loadNotices()]);
    } else {
      loadNotices();
    }
    /*
     * หน้าต่างรายละเอียดถือออบเจกต์เดิม แต่ applyRow แทนที่ด้วยออบเจกต์ใหม่
     * → ต้องชี้ detail/finalTarget ไปที่แถวใหม่ ไม่งั้นสถานะในหน้าต่างค้าง (ผู้ใช้สั่ง 4 ธ.ค. 2569)
     */
    const fresh = bookings.value.find((x) => String(x.id) === String(r.id));
    if (fresh) {
      if (detail.value && String(detail.value.id) === String(r.id)) detail.value = fresh;
      if (finalTarget.value && String(finalTarget.value.id) === String(r.id)) finalTarget.value = fresh;
    }
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

async function removeBooking(r) {
  const yes = await UI.confirm(
    'ต้องการยกเลิกรายการจองยานพาหนะนี้ใช่หรือไม่?\n\nระบบจะลบรายการออกและแจ้งเตือนผู้จองและพนักงานขับรถ',
    { danger: true, okText: 'ยกเลิกรายการ' },
  );
  if (!yes) return;
  try {
    const res = await api.del('/vehicle-bookings/' + r.id);
    UI.toast(res.message);
    // เอาแถวออกทันที ตารางไม่ต้องหายไปทั้งหน้า
    if (!removeRow(bookings.value, r.id)) {
      await Promise.all([loadBookings(), loadNotices()]);
    } else {
      loadNotices();
    }
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

/**
 * ขอยกเลิก (เจ้าของรายการ) — ผู้ใช้สั่ง 11 ธ.ค. 2569
 *   ไม่ลบรายการทันที แต่ส่งเรื่องให้เจ้าหน้าที่ผู้ดูแลการจองยานพาหนะยืนยันอีกครั้ง
 *   (ผู้อนุมัติขั้นต้น/admin ยังลบเองได้ด้วยปุ่ม "✕ ยกเลิก")
 */
async function requestCancel(r) {
  const yes = await UI.confirm(
    'ต้องการส่งคำขอยกเลิกการจองยานพาหนะนี้ใช่หรือไม่?\n\nเจ้าหน้าที่จะได้รับเรื่องและยืนยันการยกเลิกอีกครั้ง',
    { danger: true, okText: 'ส่งคำขอยกเลิก' },
  );
  if (!yes) return;
  try {
    const res = await api.put(`/vehicle-bookings/${r.id}/cancel-request`, {});
    UI.toast(res.message || 'ส่งคำขอยกเลิกเรียบร้อย');
    if (!applyRow(bookings.value, r.id, res, null)) {
      await Promise.all([loadBookings(), loadNotices()]);
    } else {
      loadNotices();
    }
    const fresh = bookings.value.find((x) => String(x.id) === String(r.id));
    if (fresh && detail.value && String(detail.value.id) === String(r.id)) detail.value = fresh;
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

/**
 * เจ้าหน้าที่อนุมัติยกเลิก — ลบรายการทันที (ไม่ผ่านขั้นอนุมัติปกติ)
 *   backend แจ้ง Telegram ไปยังเจ้าของรายการ + พนักงานขับรถให้เอง
 */
async function confirmCancelRequest(r) {
  const yes = await UI.confirm(
    `ยืนยันการยกเลิกการจองยานพาหนะ "${r.vehicle_name || 'มอบเจ้าหน้าที่จัดให้'}" วันที่ ${UI.date(r.date)} ใช่หรือไม่?\n\nเมื่อยืนยันแล้วรายการนี้จะถูกลบออกจากระบบ และแจ้งเตือนผู้จองกับพนักงานขับรถ`,
    { danger: true, okText: 'อนุมัติยกเลิก' },
  );
  if (!yes) return;
  try {
    const res = await api.put(`/vehicle-bookings/${r.id}/cancel-confirm`, {});
    UI.toast(res.message || 'อนุมัติยกเลิกเรียบร้อย');
    // ลบแถวออกทันที (ไม่ต้องโหลดตารางใหม่)
    if (!removeRow(bookings.value, r.id)) {
      await Promise.all([loadBookings(), loadNotices()]);
    } else {
      loadNotices();
    }
    if (detail.value && String(detail.value.id) === String(r.id)) detail.value = null;
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

/* ---------- แก้ไขการจอง ---------- */
const editOpen = ref(false);
const editSaving = ref(false);
const editTarget = ref(null);
const editUsers = ref([]);
const eb = ref({ vehicle_id: '', date: '', date_to: '', start_time: '', end_time: '', total_days: 1, driver_name: '', driver_change_note: '' });
const editConflict = ref(null);
let editTimer = null;

async function openEditBooking(r) {
  editTarget.value = r;
  eb.value = {
    vehicle_id: r.vehicle_id ? String(r.vehicle_id) : '',
    date: r.date || '',
    date_to: r.date_to || r.date || '',
    start_time: r.start_time || '',
    end_time: r.end_time || '',
    total_days: r.total_days || 1,
    driver_name: r.driver_name || '',
    driver_change_note: r.driver_change_note || '',
  };
  editConflict.value = null;
  try {
    const res = await api.get('/users/active');
    // พนักงานขับรถต้องเป็นเจ้าหน้าที่ สพป. (ไม่รวมสถานศึกษา)
    editUsers.value = (res.users || []).filter((u) => u.user_group !== 'school');
  } catch (e) {
    /* ignore */
  }
  editOpen.value = true;
}

function calcEditDays() {
  if (!eb.value.date || !eb.value.date_to) {
    eb.value.total_days = 1;
    return;
  }
  const a = new Date(eb.value.date + 'T00:00:00');
  const b = new Date(eb.value.date_to + 'T00:00:00');
  eb.value.total_days = b >= a ? Math.max(1, Math.round((b - a) / 86400000) + 1) : 1;
}

function checkEditConflict() {
  clearTimeout(editTimer);
  editTimer = setTimeout(async () => {
    const r = editTarget.value;
    editConflict.value = null;
    if (!r || !eb.value.vehicle_id || !eb.value.date) return;
    try {
      const q = new URLSearchParams({
        vehicle_id: eb.value.vehicle_id,
        date: eb.value.date,
        date_to: eb.value.date_to || '',
        start_time: eb.value.start_time || '',
        end_time: eb.value.end_time || '',
        exclude: String(r.id),
      });
      const res = await api.get('/vehicle-bookings/conflicts?' + q.toString());
      editConflict.value = (res.conflicts || [])[0] || null;
    } catch (e) {
      /* ไม่ต้องแสดง error */
    }
  }, 350);
}

watch(
  () => [eb.value.vehicle_id, eb.value.date, eb.value.date_to, eb.value.start_time, eb.value.end_time],
  () => {
    calcEditDays();
    checkEditConflict();
  },
);

async function saveEditBooking() {
  const r = editTarget.value;
  if (!r) return;
  if (!eb.value.date) return UI.toast('กรุณาระบุวันที่', 'error');
  if (editConflict.value) {
    return UI.toast(`ไม่สามารถแก้ไขได้ — ยานพาหนะคันนี้ถูกจองไว้แล้วในช่วงเวลาที่แก้ไข (${editConflict.value.full_name} • ${editConflict.value.purpose})`, 'error');
  }
  editSaving.value = true;
  try {
    const res = await api.put(`/vehicle-bookings/${r.id}/edit`, {
      vehicle_id: eb.value.vehicle_id,
      date: eb.value.date,
      date_to: eb.value.date_to || '',
      start_time: eb.value.start_time,
      end_time: eb.value.end_time,
      driver_name: eb.value.driver_name,
      driver_change_note: eb.value.driver_change_note,
    });
    UI.toast(res.message);
    editOpen.value = false;
    await Promise.all([loadBookings(), loadNotices()]);
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    editSaving.value = false;
  }
}

/* ---------- แก้ไขรายการจองของฉัน (ผู้จอง) ----------
 * ผู้ใช้สั่ง 5 พ.ย. 2569: แท็บ "ของฉัน" ต้องแก้ไขรายการของตัวเองได้
 *   · แก้ได้เฉพาะ "ข้อมูลคำขอ" — วัน/เวลา · สถานที่ · วัตถุประสงค์ · จำนวนผู้โดยสาร
 *   · การจัดยานพาหนะ/พนักงานขับรถ ยังเป็นหน้าที่ของเจ้าหน้าที่/ผู้อนุมัติ (หน้าต่างอีกอัน)
 */
const myEditOpen = ref(false);
const myEditSaving = ref(false);
const myEditTarget = ref(null);
const myEditConflict = ref(null);
const me = ref({
  date: '',
  date_to: '',
  start_time: '',
  end_time: '',
  total_days: 1,
  destination: '',
  purpose: '',
  passenger_count: 0,
});
let myEditTimer = null;

function openMyEdit(r) {
  myEditTarget.value = r;
  me.value = {
    date: r.date || '',
    date_to: r.date_to || r.date || '',
    start_time: r.start_time || '',
    end_time: r.end_time || '',
    total_days: r.total_days || 1,
    destination: r.destination || '',
    purpose: r.purpose || '',
    passenger_count: r.passenger_count || 0,
  };
  myEditConflict.value = null;
  myEditOpen.value = true;
  checkMyEditConflict();
}

function calcMyEditDays() {
  if (!me.value.date || !me.value.date_to) {
    me.value.total_days = 1;
    return;
  }
  const a = new Date(me.value.date + 'T00:00:00');
  const b = new Date(me.value.date_to + 'T00:00:00');
  me.value.total_days = b >= a ? Math.max(1, Math.round((b - a) / 86400000) + 1) : 1;
}

/** เช็คว่าวัน/เวลาที่แก้ไข ยังไม่ชนกับรายการอื่นของรถคันเดิม (ถ้ามีการจัดรถแล้ว) */
function checkMyEditConflict() {
  clearTimeout(myEditTimer);
  myEditTimer = setTimeout(async () => {
    const r = myEditTarget.value;
    myEditConflict.value = null;
    if (!r || !r.vehicle_id || !me.value.date) return;
    try {
      const q = new URLSearchParams({
        vehicle_id: String(r.vehicle_id),
        date: me.value.date,
        date_to: me.value.date_to || '',
        start_time: me.value.start_time || '',
        end_time: me.value.end_time || '',
        exclude: String(r.id),
      });
      const res = await api.get('/vehicle-bookings/conflicts?' + q.toString());
      myEditConflict.value = (res.conflicts || [])[0] || null;
    } catch (e) {
      /* ไม่ต้องแสดง error */
    }
  }, 350);
}

watch(
  () => [me.value.date, me.value.date_to, me.value.start_time, me.value.end_time],
  () => {
    calcMyEditDays();
    checkMyEditConflict();
  },
);

async function saveMyEdit() {
  const r = myEditTarget.value;
  if (!r) return;
  if (!me.value.date) return UI.toast('กรุณาระบุวันที่', 'error');
  if (!String(me.value.purpose || '').trim()) return UI.toast('กรุณากรอกวัตถุประสงค์', 'error');
  if (myEditConflict.value) {
    return UI.toast(
      `ไม่สามารถบันทึกได้ — ยานพาหนะคันนี้ถูกจองไว้ในช่วงเวลาที่แก้ไข (${myEditConflict.value.full_name} • ${myEditConflict.value.purpose})`,
      'error',
    );
  }
  myEditSaving.value = true;
  try {
    const res = await api.put(`/vehicle-bookings/${r.id}/edit`, {
      date: me.value.date,
      date_to: me.value.date_to || '',
      start_time: me.value.start_time,
      end_time: me.value.end_time,
      destination: String(me.value.destination || '').trim(),
      purpose: String(me.value.purpose || '').trim(),
      passenger_count: parseInt(me.value.passenger_count, 10) || 0,
    });
    UI.toast(res.message);
    myEditOpen.value = false;
    await Promise.all([loadBookings(), loadNotices()]);
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    myEditSaving.value = false;
  }
}

/* ---------- ฟอร์มยานพาหนะ (admin) ---------- */
const vFormOpen = ref(false);
const vSaving = ref(false);
const editingVehicle = ref(null);
const vPhoto = ref(null);
const vRemovePhoto = ref(false);
const vf = ref(emptyVehicle());

/** URL ของรูปที่เพิ่งเลือก (ต้อง revoke เมื่อเปลี่ยน/ปิด เพื่อไม่รั่ว object URL) */
const vPhotoUrl = ref('');
watch(
  vPhoto,
  (f) => {
    if (vPhotoUrl.value) URL.revokeObjectURL(vPhotoUrl.value);
    vPhotoUrl.value = f ? URL.createObjectURL(f) : '';
  },
);
watch(vFormOpen, (open) => {
  if (!open && vPhotoUrl.value) {
    URL.revokeObjectURL(vPhotoUrl.value);
    vPhotoUrl.value = '';
    vPhoto.value = null;
  }
});

function emptyVehicle() {
  return { id: null, name: '', plate: '', type: '', capacity: 1, status: 'available', notes: '', photo: '' };
}

function openVehicleCreate() {
  editingVehicle.value = null;
  vf.value = emptyVehicle();
  vPhoto.value = null;
  vRemovePhoto.value = false;
  vFormOpen.value = true;
}

/** คลิกรูปในคอลั่ม "รูป" เพื่อดูขนาดเต็ม (ช่องเล็ก เห็นรายละเอียดไม่ครบ) */
function viewVehiclePhoto(v) {
  if (!v || !v.photo) return;
  window.open('/uploads/' + UI.encodePath(v.photo), '_blank', 'noopener');
}

function openVehicleEdit(v) {
  editingVehicle.value = v;
  vf.value = {
    id: v.id,
    name: v.name || '',
    plate: v.plate || '',
    type: v.type || '',
    capacity: v.capacity || 1,
    status: v.status || 'available',
    notes: v.notes || '',
    photo: v.photo || '',
  };
  vPhoto.value = null;
  vRemovePhoto.value = false;
  vFormOpen.value = true;
}

async function saveVehicle() {
  if (!vf.value.name.trim()) return UI.toast('กรุณากรอกชื่อยานพาหนะ', 'error');
  const fd = new FormData();
  fd.append('name', vf.value.name.trim());
  fd.append('plate', vf.value.plate.trim());
  fd.append('type', vf.value.type.trim());
  fd.append('capacity', parseInt(vf.value.capacity, 10) || 0);
  fd.append('status', vf.value.status);
  fd.append('notes', vf.value.notes.trim());
  // ⚠️ ต้องเป็น vRemovePhoto.value — ถ้าเขียน vRemovePhoto เฉย ๆ จะได้ตัว ref
  //    ซึ่งเป็น object จึงเป็นจริงเสมอ → ส่ง photo='' ทุกครั้งที่บันทึก
  //    → backend เข้าใจว่า "ให้ลบรูป" แล้วตั้ง photo = NULL + ลบไฟล์ทิ้ง
  //    (บั๊กจริง: แก้ไขยานพาหนะโดยไม่เปลี่ยนอะไร รูปหายไปทุกครั้ง)
  if (vPhoto.value) fd.append('photo', vPhoto.value);
  else if (vRemovePhoto.value) fd.append('photo', '');
  vSaving.value = true;
  try {
    const res = vf.value.id ? await api.putForm('/vehicles/' + vf.value.id, fd) : await api.postForm('/vehicles', fd);
    UI.toast(res.message);
    vFormOpen.value = false;
    const data = await api.get('/vehicles');
    vehicles.value = data.vehicles || [];
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    vSaving.value = false;
  }
}

async function removeVehicle(v) {
  const yes = await UI.confirm(`ต้องการลบยานพาหนะ "${v.name}" ใช่หรือไม่?`, { danger: true, okText: 'ลบ' });
  if (!yes) return;
  try {
    const res = await api.del('/vehicles/' + v.id);
    UI.toast(res.message);
    const data = await api.get('/vehicles');
    vehicles.value = data.vehicles || [];
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

/* ---------- ผู้อนุมัติ (admin) ---------- */
const apprOpen = ref(false);
const apprSaving = ref(false);
const apprStaff = ref([]);
const apprL1 = ref([]);
const apprL2 = ref([]);

async function openApprovers() {
  try {
    const data = await api.get('/vehicle/approvers');
    const cur = data.approvers || { 1: [], 2: [] };
    apprStaff.value = data.staff || [];
    apprL1.value = (cur[1] || []).map(Number);
    apprL2.value = (cur[2] || []).map(Number);
    apprOpen.value = true;
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

async function saveApprovers() {
  apprSaving.value = true;
  try {
    const res = await api.put('/vehicle/approvers', { level1: apprL1.value, level2: apprL2.value });
    UI.toast(res.message);
    apprOpen.value = false;
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    apprSaving.value = false;
  }
}

/* ---------- Excel ---------- */
const STATUS_TH = { pending: 'รออนุมัติ', approved: 'อนุมัติแล้ว', rejected: 'ไม่อนุมัติ', cancelled: 'ยกเลิก' };

function openExportDialog() {
  ExportFilterDialog.open({
    years: [new Date().getFullYear() + 543, new Date().getFullYear() + 542],
    title: 'จองยานพาหนะ',
    getRows: async (yBE, m, wkStart, wkEnd) => {
      const url = '/vehicle-bookings' + (yBE ? '?year=' + yBE : '');
      const data = await api.get(url);
      const rows = ExportFilterDialog.filterRows(data.bookings || [], 'date', yBE, m, wkStart, wkEnd);
      const headers = [
        'วันที่', 'ถึงวันที่', 'ผู้จอง', 'ยานพาหนะ', 'ทะเบียน', 'เวลา', 'รวม (วัน)',
        'พนักงานขับรถ', 'ผู้โดยสาร', 'วัตถุประสงค์', 'สถานที่ไปราชการ', 'สถานะ',
      ];
      const out = rows.map((r) => [
        r.date ? UI.date(r.date) : '',
        r.date_to ? UI.date(r.date_to) : '',
        r.full_name || '',
        r.vehicle_name || 'มอบเจ้าหน้าที่จัดให้',
        r.plate || '',
        `${UI.time(r.start_time)} - ${UI.time(r.end_time)}`,
        r.total_days || 1,
        r.driver_name || (r.self_drive ? 'ผู้ขอขับเอง' : ''),
        r.passenger_count || '',
        r.purpose || '',
        r.destination || '',
        STATUS_TH[r.status] || r.status || '',
      ]);
      return { rows: out, headers, fileName: 'จองยานพาหนะ' };
    },
  });
}

/* ---------- ตัวช่วยแสดงผล ---------- */

/** วันที่ (รองรับช่วงหลายวัน) */
function dateCell(r) {
  return r.date_to && r.date_to !== r.date ? `${UI.date(r.date)} → ${UI.date(r.date_to)}` : UI.date(r.date);
}

function vehicleCell(r) {
  return r.vehicle_name
    ? { title: r.vehicle_name, hint: r.plate }
    : { title: '🤝 มอบเจ้าหน้าที่จัดให้', hint: 'รอเจ้าหน้าที่จัดรถ' };
}

function driverCell(r) {
  return r.driver_name || (r.self_drive ? 'ผู้ขอขับเอง' : '-');
}

function passengerCell(r) {
  return r.passenger_count ? `${r.passenger_count} คน` : '-';
}

/** แก้ไขได้: ผู้อนุมัติขั้นต้น/admin และรายการยังรออนุมัติหรืออนุมัติแล้ว */
function canEditRow(r) {
  return (Auth.isAdmin() || canApproveLevel(1)) && (r.status === 'pending' || r.status === 'approved');
}

/**
 * ผู้จองแก้ไขรายการของตัวเองได้ (ผู้ใช้สั่ง 5 พ.ย. 2569)
 *   · เฉพาะรายการที่ยัง **ไม่มีใครอนุมัติเลย** (approval_level = 0 และ status = pending)
 *   · อนุมัติขั้นต้นแล้ว (ขั้นที่ 1) → แก้ไม่ได้ · อนุมัติครบทุกขั้น (approved) → แก้ไม่ได้
 *   · ถ้าเป็นผู้อนุมัติ/admin ใช้หน้าต่าง "แก้ไขการจอง" (จัดรถ/พนักงานขับ) แทน
 */
function canEditOwn(r) {
  if (canEditRow(r)) return false;
  return isMine(r) && r.status === 'pending' && !Number(r.approval_level || 0);
}

/** ยกเลิกได้ทันที: ผู้อนุมัติขั้นต้น/admin (ทุกรายการ) — เจ้าของใช้ปุ่ม "ขอยกเลิก" แทน */
function canCancelRow(r) {
  return Auth.isAdmin() || canApproveLevel(1);
}

/**
 * เจ้าของรายการ "ขอยกเลิก" ได้ (ผู้ใช้สั่ง 11 ธ.ค. 2569)
 *   · เฉพาะรายการที่รออนุมัติหรืออนุมัติแล้ว และยังไม่ได้ส่งคำขอค้างอยู่
 *   · ถ้าเป็น admin/ผู้อนุมัติ จะใช้ปุ่ม "✕ ยกเลิก" (ลบได้ทันที) — ไม่ต้องขอยกเลิก
 */
function canRequestCancel(r) {
  if (Auth.isAdmin() || canApproveLevel(1)) return false;
  if (!isMine(r)) return false;
  if (!['pending', 'approved'].includes(String(r.status || ''))) return false;
  return String(r.cancel_status || '') !== 'cancel_requested';
}

/** เจ้าหน้าที่ผู้ดูแลการจองยานพาหนะเห็นปุ่ม "✓ อนุมัติยกเลิก" เมื่อมีคำขอค้าง */
function canConfirmCancel(r) {
  return canDecideVehicle.value && String(r.cancel_status || '') === 'cancel_requested';
}

/** มีคำขอยกเลิกค้างอยู่ (แสดงป้ายให้ทุกคนเห็น) */
function isCancelRequested(r) {
  return String(r.cancel_status || '') === 'cancel_requested';
}
</script>

<template>
  <div class="page-head">
    <div>
      <div class="page-title"><span class="pi">🚐</span>จองยานพาหนะ</div>
      <div class="page-desc">ขอใช้ยานพาหนะของทางราชการ รอผู้ดูแลระบบอนุมัติ</div>
    </div>
    <div v-if="Auth.isAdmin()" style="display: flex; gap: 10px; flex-wrap: wrap">
      <button class="btn btn-primary" @click="openVehicleCreate">+ เพิ่มยานพาหนะ</button>
      <button class="btn btn-outline" @click="openApprovers">+ เพิ่มเจ้าหน้าที่</button>
    </div>
  </div>

  <!-- ---------- แท็บ ---------- -->
  <div class="tabs">
    <button id="v-tab-bookings" class="tab" :class="{ active: tab === 'bookings' }" @click="tab = 'bookings'">
      ◷ การจองยานพาหนะ
    </button>
    <button id="v-tab-list" class="tab" :class="{ active: tab === 'list' }" @click="tab = 'list'">
      🚐 รายการยานพาหนะ
    </button>
  </div>

  <!-- ---------- แท็บ: รายการยานพาหนะ ---------- -->
  <div v-if="tab === 'list'" class="card">
    <div class="card-title">🚐 รายการยานพาหนะ ({{ vehicles.length }} คัน)</div>
    <div v-if="vehicles.length === 0" class="empty-state"><span class="em">🚐</span>ยังไม่มีข้อมูลยานพาหนะ</div>
    <div v-else class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th class="vehicle-thumb-cell">รูป</th>
            <th>ชื่อยานพาหนะ</th>
            <th>ทะเบียน</th>
            <th>ประเภท</th>
            <th class="num">ที่นั่ง</th>
            <th>สถานะ</th>
            <th v-if="Auth.isAdmin()">จัดการ</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="v in vehicles" :key="v.id">
            <td class="vehicle-thumb-cell">
              <img
                v-if="v.photo"
                class="vehicle-thumb"
                :src="'/uploads/' + UI.encodePath(v.photo)"
                :alt="v.name"
                title="คลิกเพื่อดูรูปขนาดเต็ม"
                @click="viewVehiclePhoto(v)"
              />
              <span v-else class="vehicle-thumb ph">🚐</span>
            </td>
            <td>{{ v.name }}</td>
            <td>{{ v.plate }}</td>
            <td>{{ v.type }}</td>
            <td class="num">{{ v.capacity }}</td>
            <td><StatusBadge :status="v.status" /></td>
            <td v-if="Auth.isAdmin()">
              <div class="status-btns">
                <button class="btn btn-xs btn-outline" @click="openVehicleEdit(v)">✎</button>
                <button class="btn btn-xs btn-outline danger-btn" @click="removeVehicle(v)">✕</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <!-- ---------- แท็บ: การจอง ---------- -->
  <template v-else>
    <div class="toolbar">
      <button class="btn btn-primary" @click="openBookingForm">🚐 จองยานพาหนะ</button>
      <div class="seg">
        <button id="v-filter-all" class="seg-btn" :class="{ active: myFilter === 'all' }" @click="setMyFilter('all')">
          ทั้งหมด
        </button>
        <button id="v-filter-mine" class="seg-btn" :class="{ active: myFilter === 'mine' }" @click="setMyFilter('mine')">
          ของฉัน
        </button>
      </div>
      <select id="vb-year" v-model="yearFilter" style="width: fit-content">
        <option value="">ทุกปี</option>
        <option :value="String(curYear + 1)">{{ curYear + 1 }}</option>
        <option :value="String(curYear)">{{ curYear }}</option>
        <option :value="String(curYear - 1)">{{ curYear - 1 }}</option>
      </select>
      <button id="vb-view-toggle" class="btn btn-outline" @click="toggleCalView">
        {{ calView ? '▭ มุมมองตาราง' : '🗓️ มุมมองปฏิทิน' }}
      </button>
      <button
        class="btn btn-primary"
        style="background: #059669; margin-left: auto"
        title="ดาวน์โหลดข้อมูลเป็นไฟล์ Excel ตามตัวกรอง"
        @click="openExportDialog"
      >
        ⬇ ดาวน์โหลดข้อมูล
      </button>
    </div>

    <!-- ข้อความแจ้งเตือนในระบบ -->
    <div
      v-if="notices.length"
      class="card"
      style="border: 1px solid #fcd34d; background: #fffbeb; margin-bottom: 14px"
    >
      <div class="card-title">📢 แจ้งเตือนการจองยานพาหนะ ({{ notices.length }} ข้อความ)</div>
      <div
        v-for="(n, i) in notices"
        :key="i"
        style="padding: 10px 12px; border-bottom: 1px solid #fde68a; white-space: pre-wrap; font-size: 13px; line-height: 1.6"
      >
        <span style="color: #92400e; font-weight: 600">{{ n.type === 'cancel' ? '✕ ยกเลิกการจอง' : '✎ แก้ไขการจอง' }}</span>
        — {{ noticeTime(n.created_at) }}
        {{ n.text }}
      </div>
      <div style="padding: 10px 12px; text-align: right">
        <button class="btn btn-outline btn-sm" @click="markNoticesRead">✔️ อ่านแล้วทั้งหมด</button>
      </div>
    </div>

    <div class="card">
      <div v-if="bookingsLoading" class="center-load"><span class="spin"></span> กำลังโหลดข้อมูล...</div>
      <div v-else-if="bookingsError" class="empty-state"><span class="em">⚠️</span>{{ bookingsError }}</div>

      <!-- มุมมองปฏิทิน -->
      <template v-else-if="calView">
        <div class="card-title">🗓️ มุมมองปฏิทิน{{ myFilter === 'mine' ? ' (ของฉัน)' : '' }}</div>
        <BookingCalendar
          kind="vehicles"
          :bookings="visibleBookings"
          :month="calMonth"
          @pick="openDetail"
          @shift="shiftMonth"
        />
      </template>

      <!-- มุมมองตาราง -->
      <template v-else>
        <div class="card-title">
          ▭ {{ myFilter === 'mine' ? 'รายการจองของฉัน' : 'รายการจองทั้งหมด' }} ({{ visibleBookings.length }})
        </div>
        <!-- เลขหน้า (ด้านบนขวา · หน้าละ 25 รายการ · หน้า 1 = รายการแรก · หน้าสุดท้าย = ล่าสุด) -->
        <Pagination :total="visibleBookings.length" :per-page="PER_PAGE" :page="curPage" @update:page="page = $event" />
        <div v-if="visibleBookings.length === 0" class="empty-state"><span class="em">🚐</span>ยังไม่มีรายการจอง</div>
        <div v-else class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>วันที่</th>
                <th>เวลา</th>
                <th>วันเขียนจอง</th>
                <th>ผู้จอง</th>
                <th>ยานพาหนะ</th>
                <th class="num">รวม (วัน)</th>
                <th>พนักงานขับรถ</th>
                <th class="num">ผู้โดยสาร</th>
                <th>วัตถุประสงค์</th>
                <th>สถานที่ไปราชการ</th>
                <th>รายละเอียด</th>
                <th>สถานะ</th>
                <th>จัดการ</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in pagedBookings" :key="r.id">
                <td>{{ dateCell(r) }}</td>
                <td>{{ UI.time(r.start_time) }} - {{ UI.time(r.end_time) }}</td>
                <td class="nowrap">{{ UI.date(r.created_at) }}</td>
                <td class="nowrap">{{ UI.personName(r) }}</td>
                <td>
                  <div>{{ vehicleCell(r).title }}</div>
                  <div class="hint">{{ vehicleCell(r).hint }}</div>
                </td>
                <td class="num">{{ r.total_days || 1 }} วัน</td>
                <td>{{ driverCell(r) }}</td>
                <td class="num">{{ passengerCell(r) }}</td>
                <td><div class="clamp-2" :title="r.purpose">{{ r.purpose }}</div></td>
                <td>{{ r.destination }}</td>
                <td>
                  <button class="btn btn-xs btn-outline" @click="docFor = r">▭ รายละเอียด</button>
                </td>
                <td>
                  <div>
                    <StatusBadge :status="r.status" />
                    <!-- ป้าย "ขอยกเลิก" — เจ้าของส่งคำขอแล้ว รอเจ้าหน้าที่ยืนยัน (ผู้ใช้สั่ง 11 ธ.ค. 2569) -->
                    <div
                      v-if="isCancelRequested(r)"
                      title="เจ้าของรายการขอยกเลิก — รอเจ้าหน้าที่อนุมัติยกเลิก"
                      style="display: inline-block; margin-top: 4px; padding: 2px 8px; border-radius: 999px; background: #fef3c7; color: #92400e; font-size: 11.5px; font-weight: 700"
                    >
                      ↻ ขอยกเลิก
                    </div>
                    <div style="cursor: pointer" title="ดูความคืบหน้าการอนุมัติ" @click="progressFor = r">
                      <ApprovalPill :row="r" />
                    </div>
                  </div>
                </td>
                <td>
                  <div class="status-btns">
                    <!-- เจ้าหน้าที่: ยืนยันยกเลิกตามคำขอ (ไม่ผ่านขั้นอนุมัติ) -->
                    <button
                      v-if="canConfirmCancel(r)"
                      class="btn btn-xs btn-primary"
                      title="อนุมัติยกเลิก — ลบรายการและแจ้งเตือนผู้จองกับพนักงานขับรถ"
                      @click="confirmCancelRequest(r)"
                    >
                      ✓ อนุมัติยกเลิก
                    </button>
                    <button
                      v-for="(b, bi) in buttonsFor(r)"
                      :key="bi"
                      class="btn btn-xs btn-outline"
                      :class="{ 'danger-btn': b.danger }"
                      @click="onButton(r, b.kind)"
                    >
                      {{ b.label }}
                    </button>
                    <button v-if="canEditRow(r)" class="btn btn-xs btn-outline" @click="openEditBooking(r)">
                      ✎ แก้ไข
                    </button>
                    <button
                      v-else-if="canEditOwn(r)"
                      class="btn btn-xs btn-outline"
                      title="แก้ไขรายการจองของฉัน"
                      @click="openMyEdit(r)"
                    >
                      ✎ แก้ไข
                    </button>
                    <button
                      v-if="canCancelRow(r)"
                      class="btn btn-xs btn-outline danger-btn"
                      @click="removeBooking(r)"
                    >
                      ✕ ยกเลิก
                    </button>
                    <!-- เจ้าของรายการ: ขอยกเลิก (ส่งเรื่องให้เจ้าหน้าที่) -->
                    <button
                      v-else-if="canRequestCancel(r)"
                      class="btn btn-xs btn-outline danger-btn"
                      title="ส่งคำขอยกเลิกไปยังเจ้าหน้าที่"
                      @click="requestCancel(r)"
                    >
                      ✕ ขอยกเลิก
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-for="r in visibleBookings.filter((x) => x.note)" :key="'n' + r.id" class="hint" style="margin-top: 10px">
          หมายเหตุรายการ {{ r.id }}: {{ r.note }}
        </div>
      </template>
    </div>
  </template>

  <!-- ---------- รายละเอียดการจอง ---------- -->
  <!--
    ปุ่มอนุมัติ/ไม่อนุมัติอยู่ในหน้าต่างนี้ด้วย (ผู้ใช้สั่ง 4 ธ.ค. 2569)
    เพราะมุมมองปฏิทินเปิดรายละเอียดจากชิปในปฏิทิน ไม่มีปุ่มในตารางให้กด
  -->
  <AppModal v-if="detail" title="▭ รายละเอียดการจอง" size="lg" footer @close="detail = null">
    <div class="form-grid">
      <div class="form-group">
        <label>ยานพาหนะ</label>
        <div>{{ detail.vehicle_name ? `${detail.vehicle_name}${detail.plate ? ` (${detail.plate})` : ''}` : '🤝 มอบเจ้าหน้าที่จัดให้' }}</div>
      </div>
      <div class="form-group">
        <label>วันที่</label>
        <div>{{ dateCell(detail) }}</div>
      </div>
      <div class="form-group">
        <label>เวลา</label>
        <div>{{ UI.time(detail.start_time) }} - {{ UI.time(detail.end_time) }}</div>
      </div>
      <div class="form-group">
        <label>ผู้จอง</label>
        <div>{{ UI.personName(detail) }}</div>
      </div>
      <div class="form-group">
        <label>พนักงานขับรถ</label>
        <div>{{ driverCell(detail) }}</div>
      </div>
      <div class="form-group">
        <label>ผู้โดยสาร</label>
        <div>{{ detail.passenger_count || 0 }} คน</div>
      </div>
      <div class="form-group full">
        <label>สถานที่ไปราชการ</label>
        <div>{{ detail.destination || '-' }}</div>
      </div>
      <div class="form-group full">
        <label>วัตถุประสงค์</label>
        <div>{{ detail.purpose }}</div>
      </div>
      <div class="form-group">
        <label>สถานะ</label>
        <div><StatusBadge :status="detail.status" /></div>
      </div>
      <div class="form-group full">
        <label>ความคืบหน้าการอนุมัติ</label>
        <ApprovalSteps :record="detail" :level-names="LEVEL_NAMES" />
      </div>
    </div>
    <template #footer>
      <button class="btn btn-outline" @click="detail = null">ปิด</button>
      <button
        v-for="(b, bi) in buttonsFor(detail)"
        :key="bi"
        class="btn"
        :class="b.danger ? 'btn-danger' : 'btn-primary'"
        :data-kind="b.kind"
        @click="onButton(detail, b.kind)"
      >
        {{ b.label }}
      </button>
    </template>
  </AppModal>

  <!-- ---------- ความคืบหน้าการอนุมัติ (คลิกที่ป้าย) ---------- -->
  <AppModal v-if="progressFor" title="▭ ความคืบหน้าการอนุมัติ" @close="progressFor = null">
    <ApprovalSteps :record="progressFor" :level-names="LEVEL_NAMES" />
  </AppModal>

  <!-- ---------- แบบฟอร์มทางการ ---------- -->
  <VehicleDoc
    v-if="docFor"
    :booking-id="docFor.id"
    :vehicle-name="docFor.vehicle_name"
    :plate="docFor.plate"
    @close="docFor = null"
  />

  <!-- ---------- ฟอร์มจอง ---------- -->
  <AppModal v-if="bookingOpen" title="🚐 จองยานพาหนะ" size="lg" footer @close="bookingOpen = false">
    <!-- รูปยานพาหนะที่เลือก -->
    <div class="form-group full">
      <div class="vehicle-booking-photo">
        <img v-if="selectedVehicle && selectedVehicle.photo" :src="'/uploads/' + UI.encodePath(selectedVehicle.photo)" :alt="selectedVehicle.name" />
        <div v-else class="vehicle-booking-photo-empty">🚐</div>
      </div>
    </div>

    <div class="form-grid">
      <div class="form-group full">
        <label>ยานพาหนะ <span class="req"> *</span></label>
        <select id="vb-vehicle" v-model="bk.vehicle_id">
          <option value="">🤝 มอบเจ้าหน้าที่จัดให้</option>
          <option v-for="v in availableVehicles" :key="v.id" :value="v.id">{{ v.name }} ({{ v.plate || '-' }})</option>
        </select>
        <div class="hint">เลือก "มอบเจ้าหน้าที่จัดให้" หากยังไม่ระบุรถเฉพาะ เจ้าหน้าที่จะจัดรถให้</div>
      </div>

      <div class="form-group full">
        <label>สถานที่ไปราชการ</label>
        <input id="vb-dest" v-model="bk.destination" placeholder="เช่น กรุงเทพมหานคร" />
      </div>

      <div class="form-group full">
        <label>เพื่อวัตถุประสงค์ <span class="req"> *</span></label>
        <input id="vb-purpose" v-model="bk.purpose" placeholder="เช่น ไปราชการส่งเอกสารที่ สพฐ." />
      </div>

      <div class="form-group">
        <label>ตั้งแต่วันที่ <span class="req"> *</span></label>
        <ThaiDateField id="vb-date-from" v-model="bk.date" :min="UI.today()" />
      </div>

      <div class="form-group">
        <label>ตั้งแต่เวลา</label>
        <input id="vb-time-from" v-model="bk.start_time" type="time" />
      </div>

      <div class="form-group">
        <label>ถึงวันที่</label>
        <ThaiDateField id="vb-date-to" v-model="bk.date_to" :min="UI.today()" />
      </div>

      <div class="form-group">
        <label>ถึงเวลา</label>
        <input id="vb-time-to" v-model="bk.end_time" type="time" />
      </div>

      <!-- แจ้งเตือนช่วงเวลาชน -->
      <div v-if="conflict.length" class="form-group full">
        <div style="background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; border-radius: 10px; padding: 12px 14px">
          <div style="font-weight: 700; margin-bottom: 6px">⚠️ ยานพาหนะคันนี้ถูกจองไว้ก่อนแล้ว — ไม่สามารถจองซ้ำได้</div>
          <div>ผู้จอง: {{ conflict[0].full_name }} • {{ conflict[0].purpose }}</div>
        </div>
      </div>
      <div v-else-if="conflictBusy" class="hint full">กำลังตรวจสอบช่วงเวลาว่าง...</div>

      <div class="form-group">
        <label>รวม (วัน)</label>
        <input id="vb-total" v-model.number="bk.total_days" type="number" min="1" readonly />
      </div>

      <div class="form-group">
        <label>มีผู้โดยสารทั้งหมด (คน)</label>
        <input id="vb-passengers" v-model.number="bk.passenger_count" type="number" min="0" />
      </div>

      <div class="form-group full">
        <label>ผู้ควบคุมรถคือ</label>
        <input id="vb-controller" v-model="bk.controller" />
      </div>

      <div class="form-group full">
        <label>เชื้อเพลิง</label>
        <div class="fuel-opts">
          <label class="fuel-opt"><input v-model="bk.fuel.none" type="checkbox" /> ไม่ขอใช้งบประมาณ</label>
          <label class="fuel-opt"><input v-model="bk.fuel.central" type="checkbox" /> ขอใช้จากงบเชื้อเพลิงกลางของ สพท.</label>
          <label class="fuel-opt"><input v-model="bk.fuel.project" type="checkbox" /> ขอใช้จากงบเชื้อเพลิงจากโครงการ</label>
        </div>
      </div>

      <div v-if="bk.fuel.project" class="form-group full" id="vb-fuel-project-box">
        <div class="form-grid" style="margin-top: 8px">
          <div class="form-group">
            <label>ชื่อโครงการ</label>
            <input id="vb-fuel-pname" v-model="bk.fuel_project" placeholder="เช่น โครงการนิเทศติดตาม" />
          </div>
          <div class="form-group">
            <label>ชื่อกิจกรรม</label>
            <input id="vb-fuel-act" v-model="bk.fuel_activity" placeholder="เช่น กิจกรรมนิเทศภายใน" />
          </div>
          <div class="form-group">
            <label>จำนวนเงิน (บาท)</label>
            <input id="vb-fuel-amt" v-model.number="bk.fuel_amount" type="number" min="0" step="0.01" placeholder="0.00" />
          </div>
        </div>
      </div>

      <div class="form-group full">
        <label style="color: var(--danger); font-weight: 700">⚠️ กรณีไม่มีพนักงานขับรถ</label>
        <label class="fuel-opt" style="margin-top: 6px">
          <input id="vb-selfdrive" v-model="bk.self_drive" type="checkbox" />
          ขออนุญาตเป็นผู้ขับรถคันดังกล่าว ซึ่งได้รับใบอนุญาตในการขับขี่รถจากทางราชการประเภทนี้
        </label>

        <!-- ติ๊กขอขับเอง → เลือกพนักงานขับรถ (รายชื่อชุดเดียวกับหน้าอนุมัติขั้นต้น) -->
        <div v-if="bk.self_drive" style="margin-top: 10px">
          <label>เลือกพนักงานขับรถ</label>
          <!--
            ผู้ใช้สั่ง 9 พ.ย. 2569: ต้อง "พิมพ์ชื่อได้อิสระ" และพิมพ์คำค้นเพื่อกรองรายชื่อได้
            → ใช้ input + datalist (พิมพ์อะไรก็ได้ + เบราว์เซอร์กรองตัวเลือกให้ตามคำที่พิมพ์)
          -->
          <input
            id="vb-booking-driver"
            v-model="bk.driver_name"
            type="text"
            list="vb-booking-driver-list"
            class="vb-driver-select"
            placeholder="พิมพ์ชื่อเพื่อค้นหา หรือพิมพ์ชื่อได้อิสระ"
            autocomplete="off"
          />
          <datalist id="vb-booking-driver-list">
            <option v-for="u in bookingUsers" :key="'bd' + u.id" :value="UI.personName(u)" />
          </datalist>
          <div class="hint">
            รายชื่อชุดเดียวกับที่ผู้อนุมัติขั้นต้นใช้เลือก — พิมพ์คำค้นเพื่อกรอง หรือพิมพ์ชื่อเองได้ ·
            เมื่อเลือกแล้วจะไปแสดงในช่อง "เลือกพนักงานขับรถ" ของหน้าอนุมัติขั้นต้น
          </div>
          <!-- พนักงานขับรถซ้ำ (ชื่อ + วันที่ + เวลา) — ผู้ใช้สั่ง 17 ธ.ค. 2569 -->
          <div v-if="driverConflict" id="vb-booking-driver-conflict" style="margin-top: 8px">
            <div style="background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; border-radius: 10px; padding: 10px 12px">
              <div style="font-weight: 700; margin-bottom: 4px">⚠️ พนักงานขับรถคนนี้มีรายการซ้ำ — ไม่สามารถส่งคำขอได้</div>
              <div>ผู้จอง: {{ driverConflict.full_name }} • {{ driverConflict.purpose }}</div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="bookingSaving" @click="bookingOpen = false">ยกเลิก</button>
      <button
        class="btn btn-primary"
        :disabled="bookingSaving || conflict.length > 0 || driverChecking || !!driverConflict"
        @click="submitBooking"
      >
        {{ bookingSaving ? 'กำลังส่ง...' : '📨 ส่งคำขอยืม' }}
      </button>
    </template>
  </AppModal>

  <!-- ---------- อนุมัติขั้นต้น ---------- -->
  <AppModal
    v-if="l1Open"
    title="● อนุมัติขั้นต้น — การใช้ยานพาหนะ"
    size="lg"
    footer
    @close="l1Open = false"
  >
    <div v-if="l1Target" class="form-grid">
      <!-- กรณีผู้ขอเลือกมอบเจ้าหน้าที่จัดให้ → ต้องเลือกยานพาหนะให้ -->
      <div v-if="l1NeedVehicle" class="form-group">
        <label>ยานพาหนะ (จัดให้ผู้ขอ)</label>
        <select id="vb-vehicle-assign" v-model="l1Vehicle" class="vb-assign-select" @change="checkAssignConflict">
          <option value="">🤝 มอบเจ้าหน้าที่จัดให้</option>
          <option v-for="v in l1Assignable" :key="v.id" :value="v.id">
            {{ v.name }}{{ v.plate ? ` (${v.plate})` : '' }}
          </option>
        </select>
        <div v-if="l1Conflict" id="vb-assign-conflict" style="margin-top: 8px">
          <div style="background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; border-radius: 10px; padding: 10px 12px">
            <div style="font-weight: 700; margin-bottom: 4px">⚠️ ยานพาหนะคันนี้ถูกจองไว้ก่อนแล้วในช่วงเวลาที่ขอ — ไม่สามารถจัดให้ได้</div>
            <div>ผู้จอง: {{ l1Conflict.full_name }} • {{ l1Conflict.purpose }}</div>
          </div>
        </div>
        <div class="hint">
          ผู้ขอเลือกมอบเจ้าหน้าที่จัดให้ — กรุณาเลือกยานพาหนะที่จัดให้ผู้ขอ
          (เลือกแล้วระบบจะเช็ควัน/เวลาที่ขอว่าซ้อนกับรายการอื่นหรือไม่)
        </div>
      </div>
      <div v-else class="form-group">
        <label>ยานพาหนะ</label>
        <div>{{ l1Target.vehicle_name ? `${l1Target.vehicle_name} (${l1Target.plate || '-'})` : '🤝 มอบเจ้าหน้าที่จัดให้' }}</div>
      </div>

      <div class="form-group">
        <label>ตั้งแต่วันที่</label>
        <div>{{ UI.date(l1Target.date) }}</div>
      </div>
      <div class="form-group">
        <label>ตั้งแต่เวลา</label>
        <div>{{ UI.time(l1Target.start_time) || '-' }}</div>
      </div>
      <div class="form-group">
        <label>ถึงวันที่</label>
        <div>{{ l1Target.date_to ? UI.date(l1Target.date_to) : '-' }}</div>
      </div>
      <div class="form-group">
        <label>ถึงเวลา</label>
        <div>{{ UI.time(l1Target.end_time) || '-' }}</div>
      </div>
      <div class="form-group">
        <label>รวม (วัน)</label>
        <div>{{ l1Target.total_days || 1 }} วัน</div>
      </div>
      <div class="form-group">
        <label>ผู้ควบคุมรถ</label>
        <div>{{ l1Target.controller || '-' }}</div>
      </div>
      <div class="form-group">
        <label>ผู้โดยสาร</label>
        <div>{{ l1Target.passenger_count || 0 }} คน</div>
      </div>
      <div class="form-group">
        <label>สถานที่ไปราชการ</label>
        <div>{{ l1Target.destination || '-' }}</div>
      </div>
      <div class="form-group">
        <label>ผู้จอง</label>
        <div>{{ UI.personName(l1Target) }}</div>
      </div>
      <div class="form-group full">
        <label>วัตถุประสงค์</label>
        <div>{{ l1Target.purpose }}</div>
      </div>
      <div class="form-group">
        <label>เชื้อเพลิง</label>
        <div>{{ l1Target.fuel_choice || '-' }}</div>
      </div>
      <div class="form-group">
        <label>ขับรถเอง</label>
        <div>{{ l1Target.self_drive ? '● ขออนุญาตเป็นผู้ขับรถ' : '-' }}</div>
      </div>

      <div class="form-group full">
        <label>เลือกพนักงานขับรถ</label>
        <input
          id="vb-driver"
          v-model="l1Driver"
          type="text"
          list="vb-driver-list"
          class="vb-driver-select"
          placeholder="พิมพ์ชื่อเพื่อค้นหา หรือเลือกจากรายการ"
          autocomplete="off"
        />
        <datalist id="vb-driver-list">
          <option v-for="u in l1Users" :key="u.id" :value="UI.personName(u)" />
        </datalist>
        <div class="hint">พิมพ์ชื่อเพื่อกรองรายชื่อ หรือเลือกจากรายการ (ปล่อยว่าง = เจ้าหน้าที่จัดให้)</div>
        <!-- พนักงานขับรถซ้ำ (ชื่อ + วันที่ + เวลา) — ผู้ใช้สั่ง 17 ธ.ค. 2569 -->
        <div v-if="l1DriverConflict" id="vb-driver-conflict" style="margin-top: 8px">
          <div style="background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; border-radius: 10px; padding: 10px 12px">
            <div style="font-weight: 700; margin-bottom: 4px">⚠️ พนักงานขับรถคนนี้มีรายการซ้ำ — ไม่สามารถอนุมัติขั้นต้นได้</div>
            <div>ผู้จอง: {{ l1DriverConflict.full_name }} • {{ l1DriverConflict.purpose }}</div>
          </div>
        </div>
      </div>

      <div class="form-group full">
        <label>ความคืบหน้าการอนุมัติ</label>
        <ApprovalSteps :record="l1Target" :level-names="LEVEL_NAMES" />
      </div>
    </div>

    <p class="hint" style="margin-top: 12px">
      ตรวจสอบรายละเอียดให้ครบถ้วน แล้วกดอนุมัติขั้นต้นเพื่อส่งเรื่องต่อไปยังผู้อนุมัติขั้นถัดไป
    </p>

    <template #footer>
      <button class="btn btn-outline" :disabled="l1Saving" @click="l1Open = false">ยกเลิก</button>
      <button class="btn btn-primary" :disabled="l1Saving || l1DriverChecking || !!l1DriverConflict" @click="submitApproveLevel1">
        {{ l1Saving ? 'กำลังบันทึก...' : '● อนุมัติขั้นต้น' }}
      </button>
    </template>
  </AppModal>

  <!-- ---------- ยืนยันอนุมัติขั้นสุดท้าย ---------- -->
  <AppModal v-if="finalOpen" title="● อนุมัติการใช้ยานพาหนะ" size="lg" footer @close="finalOpen = false">
    <div v-if="finalTarget" class="form-grid">
      <div class="form-group">
        <label>ยานพาหนะ</label>
        <div>{{ finalTarget.vehicle_name ? `${finalTarget.vehicle_name} (${finalTarget.plate || '-'})` : '🤝 มอบเจ้าหน้าที่จัดให้' }}</div>
      </div>
      <div class="form-group">
        <label>ตั้งแต่วันที่</label>
        <div>{{ UI.date(finalTarget.date) }}</div>
      </div>
      <div class="form-group">
        <label>ตั้งแต่เวลา</label>
        <div>{{ UI.time(finalTarget.start_time) || '-' }}</div>
      </div>
      <div class="form-group">
        <label>ถึงวันที่</label>
        <div>{{ finalTarget.date_to ? UI.date(finalTarget.date_to) : '-' }}</div>
      </div>
      <div class="form-group">
        <label>ถึงเวลา</label>
        <div>{{ UI.time(finalTarget.end_time) || '-' }}</div>
      </div>
      <div class="form-group">
        <label>รวม (วัน)</label>
        <div>{{ finalTarget.total_days || 1 }} วัน</div>
      </div>
      <div class="form-group">
        <label>ผู้ควบคุมรถ</label>
        <div>{{ finalTarget.controller || '-' }}</div>
      </div>
      <div class="form-group">
        <label>พนักงานขับรถ</label>
        <div>{{ finalTarget.driver_name || (finalTarget.self_drive ? 'ผู้ขอขับเอง' : 'เจ้าหน้าที่จัดให้') }}</div>
      </div>
      <div class="form-group">
        <label>ผู้โดยสาร</label>
        <div>{{ finalTarget.passenger_count || 0 }} คน</div>
      </div>
      <div class="form-group">
        <label>สถานที่ไปราชการ</label>
        <div>{{ finalTarget.destination || '-' }}</div>
      </div>
      <div class="form-group">
        <label>ผู้จอง</label>
        <div>{{ UI.personName(finalTarget) }}</div>
      </div>
      <div class="form-group full">
        <label>วัตถุประสงค์</label>
        <div>{{ finalTarget.purpose }}</div>
      </div>
      <div class="form-group">
        <label>เชื้อเพลิง</label>
        <div>{{ finalTarget.fuel_choice || '-' }}</div>
      </div>
      <div v-if="finalTarget.fuel_project" class="form-group">
        <label>โครงการ</label>
        <div>{{ finalTarget.fuel_project }}</div>
      </div>
      <div v-if="finalTarget.fuel_activity" class="form-group">
        <label>กิจกรรม</label>
        <div>{{ finalTarget.fuel_activity }}</div>
      </div>
      <div v-if="Number(finalTarget.fuel_amount)" class="form-group">
        <label>จำนวนเงิน</label>
        <div>{{ Number(finalTarget.fuel_amount).toFixed(2) }} บาท</div>
      </div>
      <div class="form-group">
        <label>ขับรถเอง</label>
        <div>{{ finalTarget.self_drive ? '● ขออนุญาตเป็นผู้ขับรถ' : '-' }}</div>
      </div>
      <div class="form-group full">
        <label>ความคืบหน้าการอนุมัติ</label>
        <ApprovalSteps :record="finalTarget" :level-names="LEVEL_NAMES" />
      </div>
    </div>
    <p class="hint" style="margin-top: 12px">
      กรุณาตรวจสอบรายละเอียดให้ครบถ้วนก่อนกดยืนยัน — เมื่ออนุมัติแล้วจะถือเป็นการสิ้นสุดการอนุมัติ
    </p>

    <template #footer>
      <button class="btn btn-outline" @click="finalOpen = false">ยกเลิก</button>
      <button class="btn btn-primary" @click="confirmFinalApprove">● ยืนยันอนุมัติ</button>
    </template>
  </AppModal>

  <!-- ---------- แก้ไขการจอง ---------- -->
  <AppModal v-if="editOpen" title="✎ แก้ไขการจองยานพาหนะ" size="lg" footer @close="editOpen = false">
    <div class="form-grid">
      <div class="form-group full">
        <label>ยานพาหนะ</label>
        <select id="vb-edit-vehicle" v-model="eb.vehicle_id">
          <option value="">🤝 มอบเจ้าหน้าที่จัดให้</option>
          <option v-for="v in vehicles" :key="v.id" :value="v.id">
            {{ v.name }} ({{ v.plate || '-' }}){{ v.status === 'maintenance' ? ' [ซ่อมบำรุง]' : '' }}
          </option>
        </select>
        <div class="hint">เปลี่ยนยานพาหนะได้ — ระบบจะเช็ควัน/เวลาที่แก้ไขว่าซ้อนกับรายการอื่นหรือไม่</div>
      </div>

      <div class="form-group">
        <label>ตั้งแต่วันที่</label>
        <ThaiDateField id="vb-edit-date-from" v-model="eb.date" />
      </div>
      <div class="form-group">
        <label>ตั้งแต่เวลา</label>
        <input id="vb-edit-time-from" v-model="eb.start_time" type="time" />
      </div>
      <div class="form-group">
        <label>ถึงวันที่</label>
        <ThaiDateField id="vb-edit-date-to" v-model="eb.date_to" />
      </div>
      <div class="form-group">
        <label>ถึงเวลา</label>
        <input id="vb-edit-time-to" v-model="eb.end_time" type="time" />
      </div>
      <div class="form-group">
        <label>รวม (วัน)</label>
        <input id="vb-edit-total" v-model.number="eb.total_days" type="number" min="1" readonly />
      </div>

      <div v-if="editConflict" class="form-group full" id="vb-edit-conflict">
        <div style="background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; border-radius: 10px; padding: 12px 14px">
          <div style="font-weight: 700; margin-bottom: 6px">⚠️ ยานพาหนะคันนี้ถูกจองไว้ก่อนแล้วในช่วงเวลาที่แก้ไข</div>
          <div>ผู้จอง: {{ editConflict.full_name }} • {{ editConflict.purpose }}</div>
        </div>
      </div>

      <div class="form-group full">
        <label>พนักงานขับรถ</label>
        <input
          id="vb-edit-driver"
          v-model="eb.driver_name"
          type="text"
          list="vb-edit-driver-list"
          placeholder="พิมพ์ชื่อเพื่อค้นหา หรือเลือกจากรายการ"
          autocomplete="off"
        />
        <datalist id="vb-edit-driver-list">
          <option v-for="u in editUsers" :key="u.id" :value="UI.personName(u)" />
        </datalist>
        <div class="hint">เปลี่ยนพนักงานขับรถได้ — ระบบจะแจ้งเตือนพนักงานขับรถเดิมและคนใหม่</div>
      </div>

      <div class="form-group full">
        <label for="vb-edit-driver-change-note">กรณีเปลี่ยนแปลงพนักงานขับรถ (ใส่ชื่อพนักงานขับรถ พร้อมเหตุผลที่เปลี่ยน)</label>
        <textarea
          id="vb-edit-driver-change-note"
          v-model="eb.driver_change_note"
          rows="2"
          maxlength="2000"
          placeholder="เช่น เปลี่ยนจาก นายสมชาย ใจดี เป็น นายสมศรี มีสุข เนื่องจากพนักงานขับรถเดิมติดภารกิจ"
        ></textarea>
      </div>

      <div v-if="editTarget" class="form-group full">
        <label>ผู้จอง</label>
        <div>{{ UI.personName(editTarget) }}</div>
      </div>
      <div v-if="editTarget" class="form-group full">
        <label>ความคืบหน้าการอนุมัติ</label>
        <ApprovalSteps :record="editTarget" :level-names="LEVEL_NAMES" />
      </div>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="editSaving" @click="editOpen = false">ยกเลิก</button>
      <button class="btn btn-primary" :disabled="editSaving || editConflict" @click="saveEditBooking">
        {{ editSaving ? 'กำลังบันทึก...' : '▽ บันทึกการแก้ไข' }}
      </button>
    </template>
  </AppModal>

  <!-- ---------- แก้ไขรายการจองของฉัน (ผู้จอง) ---------- -->
  <AppModal
    v-if="myEditOpen"
    title="✎ แก้ไขรายการจองของฉัน"
    size="lg"
    footer
    @close="myEditOpen = false"
  >
    <div class="form-grid">
      <div class="form-group">
        <label>ตั้งแต่วันที่</label>
        <ThaiDateField id="vb-myedit-date-from" v-model="me.date" />
      </div>
      <div class="form-group">
        <label>ตั้งแต่เวลา</label>
        <input id="vb-myedit-time-from" v-model="me.start_time" type="time" />
      </div>
      <div class="form-group">
        <label>ถึงวันที่</label>
        <ThaiDateField id="vb-myedit-date-to" v-model="me.date_to" />
      </div>
      <div class="form-group">
        <label>ถึงเวลา</label>
        <input id="vb-myedit-time-to" v-model="me.end_time" type="time" />
      </div>
      <div class="form-group">
        <label>รวม (วัน)</label>
        <input id="vb-myedit-total" v-model.number="me.total_days" type="number" min="1" readonly />
      </div>

      <div class="form-group full">
        <label>สถานที่</label>
        <input id="vb-myedit-dest" v-model="me.destination" placeholder="เช่น กรุงเทพมหานคร" />
      </div>
      <div class="form-group full">
        <label>วัตถุประสงค์ <span class="req"> *</span></label>
        <input id="vb-myedit-purpose" v-model="me.purpose" placeholder="เช่น ไปราชการส่งเอกสารที่ สพฐ." />
      </div>
      <div class="form-group">
        <label>จำนวนผู้โดยสาร (คน)</label>
        <input id="vb-myedit-passengers" v-model.number="me.passenger_count" type="number" min="0" />
      </div>

      <div v-if="myEditTarget && myEditTarget.vehicle_name" class="form-group full">
        <label>ยานพาหนะที่จัดให้</label>
        <div>{{ myEditTarget.vehicle_name }}{{ myEditTarget.plate ? ` (${myEditTarget.plate})` : '' }}</div>
        <div class="hint">การเปลี่ยนยานพาหนะ/พนักงานขับรถ เป็นหน้าที่ของเจ้าหน้าที่หรือผู้อนุมัติ</div>
      </div>

      <div v-if="myEditConflict" class="form-group full" id="vb-myedit-conflict">
        <div style="background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; border-radius: 10px; padding: 12px 14px">
          <div style="font-weight: 700; margin-bottom: 6px">⚠️ ยานพาหนะคันนี้ถูกจองไว้ก่อนแล้วในช่วงเวลาที่แก้ไข</div>
          <div>ผู้จอง: {{ myEditConflict.full_name }} • {{ myEditConflict.purpose }}</div>
        </div>
      </div>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="myEditSaving" @click="myEditOpen = false">ยกเลิก</button>
      <button
        id="vb-myedit-save"
        class="btn btn-primary"
        :disabled="myEditSaving || !!myEditConflict"
        @click="saveMyEdit"
      >
        {{ myEditSaving ? 'กำลังบันทึก...' : '▽ บันทึกการแก้ไข' }}
      </button>
    </template>
  </AppModal>

  <!-- ---------- ฟอร์มยานพาหนะ ---------- -->
  <AppModal
    v-if="vFormOpen"
    :title="vf.id ? '✎ แก้ไขยานพาหนะ' : '+ เพิ่มยานพาหนะ'"
    footer
    @close="vFormOpen = false"
  >
    <div class="form-grid">
      <div class="form-group">
        <label>ชื่อยานพาหนะ <span class="req"> *</span></label>
        <input id="vf-name" v-model="vf.name" placeholder="เช่น รถตู้โดยสาร 12 ที่นั่ง" />
      </div>
      <div class="form-group">
        <label>ทะเบียน</label>
        <input id="vf-plate" v-model="vf.plate" placeholder="เช่น กฉ 1234 แพร่" />
      </div>
      <div class="form-group">
        <label>ประเภท</label>
        <input id="vf-type" v-model="vf.type" placeholder="เช่น รถตู้ / รถยนต์ / รถกระบะ" />
      </div>
      <div class="form-group">
        <label>จำนวนที่นั่ง</label>
        <input id="vf-cap" v-model.number="vf.capacity" type="number" min="1" />
      </div>
      <div class="form-group">
        <label>สถานะ</label>
        <select id="vf-status" v-model="vf.status">
          <option value="available">พร้อมใช้</option>
          <option value="maintenance">ซ่อมบำรุง</option>
        </select>
      </div>

      <div class="form-group full">
        <label>รูปภาพยานพาหนะ</label>
        <div id="vf-photo-wrap">
          <div class="file-preview">
            <img
              v-if="vPhoto || (vf.photo && !vRemovePhoto)"
              class="preview-thumb"
              :src="vPhoto ? vPhotoUrl : '/uploads/' + UI.encodePath(vf.photo)"
              alt="preview"
            />
          </div>
          <input
            id="vf-photo"
            type="file"
            accept="image/*"
            @change="vPhoto = $event.target.files[0] || null; vRemovePhoto = false"
          />
          <div class="hint">
            {{ vf.photo && !vRemovePhoto ? 'รูปปัจจุบันแสดงด้านบน — เลือกไฟล์เพื่อแทนที่ หรือกดปุ่มลบรูปด้านล่าง' : 'ไฟล์ภาพ (jpg, png, gif, webp)' }}
          </div>
          <button
            v-if="vf.photo && !vPhoto"
            class="btn btn-outline btn-sm"
            id="vf-photo-clear"
            style="margin-top: 6px"
            @click="vRemovePhoto = true"
          >
            ✕ ลบรูปภาพ
          </button>
        </div>
      </div>

      <div class="form-group full">
        <label>หมายเหตุ</label>
        <input id="vf-notes" v-model="vf.notes" />
      </div>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="vSaving" @click="vFormOpen = false">ยกเลิก</button>
      <button class="btn btn-primary" :disabled="vSaving" @click="saveVehicle">
        {{ vSaving ? 'กำลังบันทึก...' : '▽ บันทึก' }}
      </button>
    </template>
  </AppModal>

  <!-- ---------- ผู้อนุมัติยานพาหนะ ---------- -->
  <AppModal
    v-if="apprOpen"
    title="+ เพิ่มเจ้าหน้าที่ (สิทธิ์อนุมัติการจองห้องประชุม/ยานพาหนะ)"
    size="lg"
    footer
    @close="apprOpen = false"
  >
    <p class="hint" style="margin-bottom: 12px">
      เลือกเจ้าหน้าที่และกำหนดสิทธิ์การอนุมัติ — ผู้อนุมัติขั้นต้น (ขั้นที่ 1) และ ผู้อนุมัติ
      (ขั้นสุดท้าย) ใช้ร่วมกันทั้งการจองยานพาหนะและจองห้องประชุม ผู้ดูแลระบบมีสิทธิ์ครบทุกขั้นอยู่แล้ว
    </p>
    <div class="table-wrap" style="max-height: 380px; overflow-y: auto">
      <table class="tbl">
        <thead>
          <tr>
            <th>ชื่อ-นามสกุล</th>
            <th>ตำแหน่ง</th>
            <th style="text-align: center">ผู้อนุมัติขั้นต้น</th>
            <th style="text-align: center">ผู้อนุมัติ</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="u in apprStaff" :key="u.id">
            <td>{{ UI.personName(u) }}</td>
            <td>{{ u.position || '-' }}</td>
            <td style="text-align: center"><input v-model="apprL1" class="va-l1" type="checkbox" :value="u.id" /></td>
            <td style="text-align: center"><input v-model="apprL2" class="va-l2" type="checkbox" :value="u.id" /></td>
          </tr>
        </tbody>
      </table>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="apprSaving" @click="apprOpen = false">ยกเลิก</button>
      <button class="btn btn-primary" :disabled="apprSaving" @click="saveApprovers">
        {{ apprSaving ? 'กำลังบันทึก...' : '▽ บันทึกสิทธิ์' }}
      </button>
    </template>
  </AppModal>
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของระบบเดิมทั้งหมด */

/*
 * รูปยานพาหนะในคอลั่ม "รูป" ของรายการยานพาหนะ
 *
 * ปัญหาเดิม 2 ชั้น ต้องแก้ทั้งสองชั้นถึงจะพอดี
 *
 * 1. theme.css ตั้ง .vehicle-thumb { position:absolute; width:100%; height:100%; object-fit:cover }
 *    คือยืดภาพให้เต็มช่องแล้ว "ตัดส่วนที่เกินออก" ทิ้ง
 *    ช่องสูงแค่ ~49px รูปแนวนอนจึงถูกตัดทิ้งราว 1 ใน 3 มองไม่ออกว่าเป็นรถคันไหน
 *
 * 2. พอเปลี่ยนเป็น contain แล้ว รูปก็ไม่ถูกตัด แต่กลับเหลือ "พื้นที่ว่าง" แทน
 *    เพราะรูปกว้างกว่าช่องสูงมาก พอ scale ให้สูงเต็มช่อง ด้านข้างเหลือคนละ ~22px
 *    ขณะที่ .vehicle-thumb-cell ยังบังคับ min-width:100px ไว้
 *    ผลคือคอลั่มกว้าง 120px แต่ตัวรูปจริงแค่ 76px เหลือพื้นเทาว่างสองข้าง
 *
 * วิธีแก้: ให้รูปกำหนดความกว้างคอลั่มเอง แทนที่จะไปขยายช่องแล้วค่อยจัดรูปให้พอดี
 *   - ถอด position:absolute ออก ให้รูปไหลตามปกติแล้วค่อยจำกัดขนาดด้วย max-*
 *   - ถอด min-width ของช่องออก คอลั่มจะหดตามความกว้างรูปที่กว้างที่สุดในคอลั่ม
 *   - เก็บ object-fit:contain ไว้ เผื่อมีรูปแนวตั้งหรือสี่เหลี่ยมที่กว้างเกิน
 *     รูปจะย่อตัวให้พอดีช่องโดยไม่ถูกตัด
 *
 * ผลกับรูปจริงในระบบ (500x320 = อัตราส่วน 1.56)
 *   ก่อน: คอลั่ม 120px · ตัวรูป 76px · เหลือว่างข้าง 22px ทั้งสองฝั่ง
 *   หลัง:  คอลั่ม 77px  · ตัวรูป 76px · เหลือว่างรวมไม่ถึง 1px
 *
 * ⚠️ แก้ที่นี่ ไม่แก้ theme.css เพราะไฟล์นั้นห้ามแตะ
 *    (verify-build เทียบ SHA256 กับ docs/legacy/source-v1/css/style.css)
 *    scoped ของ SFC เติม [data-v-xxx] เพิ่ม specificity จึงชนะเสมอ
 */

/* ถอด min-width ของ theme.css เพื่อให้คอลั่มหดตามรูป */
.vehicle-thumb-cell {
  min-width: 0;
  width: 1px;
}

img.vehicle-thumb {
  position: static;
  display: block;
  width: auto;
  height: auto;
  max-width: 160px;
  max-height: 52px;
  object-fit: contain;
  cursor: pointer;
}

/* ช่องที่ไม่มีรูป (🚐) — กำหนดความสูงเท่ากันเพื่อให้ทุกแถวสูงเท่ากัน */
.vehicle-thumb.ph {
  position: static;
  display: flex;
  align-items: center;
  justify-content: center;
  width: auto;
  height: 52px;
  min-width: 52px;
  cursor: default;
}
</style>
